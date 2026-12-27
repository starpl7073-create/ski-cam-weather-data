// The official High1 player serves HTTP HLS on a fixed IP and non-standard
// port. Workers fetch() cannot fetch an IP literal. Only read these 18 feeds.
export async function high1Live(channel,file,open,range=null) {
  if (!/^(?:[1-9]|1[0-8])$/.test(channel) ||
      !/^(?:playlist\.m3u8|chunklist_w\d+\.m3u8|media_w\d+_\d+\.ts)$/.test(file)) throw Error('Invalid camera');
  if(!file.endsWith('.ts'))return readFeed(channel,file,open);
  // Pass a bounded, packet-aligned mobile request through one socket.
  // The origin range and byte count are verified again by readFeed.
  const aligned=range?.match(/^bytes=(\d+)-(\d+)$/i);
  if(aligned){
    const a=Number(aligned[1]),b=Number(aligned[2]);
    if(a%188===0&&(b+1)%188===0&&a<=b&&b<12*1024*1024&&b-a<188*6144){
      const {data,total}=await readFeed(channel,file,open,a,b);
      const end=Math.min(b,total-1);
      return new Response(data.subarray(0,end-a+1),{status:206,headers:{
        'Content-Type':'video/mp2t','Accept-Ranges':'bytes','Cache-Control':'no-store',
        'Content-Range':'bytes '+a+'-'+end+'/'+total
      }});
    }
  }
  // HD segments are ~4 MB. A single long transfer can exceed the live window.
  // Read a small aligned prefix and then four bounded ranges, checking every offset.
  const first=await readFeed(channel,file,open,0,188*512-1);
  const {total}=first;
  const headers={'Content-Type':'video/mp2t','Accept-Ranges':'bytes','Cache-Control':'public, max-age=10'};
  let lo=0,hi=total-1;
  // Safari probes a segment with bytes=0-1. Never cache a partial response as a whole segment.
  const span=range?.match(/^bytes=(\d*)-(\d*)$/i);
  if(span&&(span[1]||span[2])){
    lo=span[1]?Number(span[1]):Math.max(0,total-Number(span[2]));
    if(span[1]&&span[2])hi=Math.min(hi,Number(span[2]));
    headers['Cache-Control']='no-store';
    if(lo>hi)return new Response(null,{status:416,headers:{...headers,'Content-Range':'bytes */'+total}});
    headers['Content-Range']='bytes '+lo+'-'+hi+'/'+total;
  }
  // Keep upstream reads packet-aligned; the downstream byte range need not be aligned.
  const start=Math.max(first.data.length,Math.floor(lo/188)*188);
  const end=Math.ceil((hi+1)/188)*188;
  const step=Math.max(188,Math.ceil((end-start)/(4*188))*188);
  const pending=[];
  for(let i=start;i<end;i+=step)pending.push(readFeed(channel,file,open,i,Math.min(i+step,end)-1));
  const parts=await Promise.all(pending);
  if(parts.some(x=>x.total!==total))throw Error('Segment changed');
  const bytes=[first.data.subarray(lo,hi+1)];
  let cursor=start;
  for(const {data} of parts){
    bytes.push(data.subarray(Math.max(0,lo-cursor),hi+1-cursor));
    cursor+=data.length;
  }
  const body=new Blob(bytes);
  if(body.size!==hi-lo+1)throw Error('Truncated range');
  return new Response(body,{status:headers['Content-Range']?206:200,headers});
}

async function readFeed(channel,file,open,start,end){
  const range=start===undefined?'':'Range: bytes='+start+'-'+end+'\r\n';
  const hostname='59.30.12.195',port=1935;
  const socket=open({hostname,port});
  const timer=setTimeout(()=>socket.close().catch(()=>{}),15000);
  try {
    const writer=socket.writable.getWriter();
    await writer.write(new TextEncoder().encode(
      'GET /live/ch'+channel+'.stream/'+file+' HTTP/1.0\r\nHost: '+hostname+':'+port+'\r\n'+range+'Connection: close\r\n\r\n'));
    writer.releaseLock();
    const reader=socket.readable.getReader();
    const video=file.endsWith('.ts'),limit=video?12*1024*1024:16384;
    let header='',length=null,size=0;
    const parts=[];
    while(true){
      let {value,done}=await reader.read();
      if(done)break;
      if(!header.endsWith('\r\n\r\n')){
        let i=0;
        while(i<value.length&&!header.endsWith('\r\n\r\n')){
          header+=String.fromCharCode(value[i++]);
          if(header.length>8192)throw Error('Headers');
        }
        if(!header.endsWith('\r\n\r\n'))continue;
        if(!/^HTTP\/1\.[01] (200|206) /.test(header)||/\r\ntransfer-encoding:/i.test(header))throw Error('HTTP');
        const count=header.match(/\r\ncontent-length:\s*(\d+)\r\n/i);
        if(count)length=Number(count[1]);
        value=value.subarray(i);
      }
      if(!value.length)continue;
      size+=value.length;
      if(size>limit)throw Error('Oversize');
      parts.push(value);
      if(size===length)break;
    }
    if(!size||(length!==null&&size!==length))throw Error('Truncated');
    const data=new Uint8Array(size);
    let offset=0;
    for(const part of parts){data.set(part,offset);offset+=part.length}
    if(video){
      if(size%188||data[0]!==71)throw Error('Invalid TS');
      if(/^HTTP\/1\.[01] 200 /.test(header)&&start===0)return {data,total:size};
      const match=header.match(/\r\ncontent-range: bytes (\d+)-(\d+)\/(\d+)\r\n/i);
      const total=Number(match?.[3]);
      if(!match||total>limit||total%188||Number(match[1])!==start||Number(match[2])!==Math.min(total-1,end)||
         start+size!==Number(match[2])+1)throw Error('Invalid range');
      return {data,total};
    }else{
      const lines=new TextDecoder().decode(data).trim().split(/\r?\n/);
      if(lines[0]!=='#EXTM3U'||!lines.some(x=>x&&!x.startsWith('#'))||
         lines.some(x=>/URI\s*=/i.test(x)||!/^($|#|chunklist_w\d+\.m3u8$|media_w\d+_\d+\.ts$)/.test(x)))throw Error('Invalid HLS');
    }
    // Wowza sends legacy decimal AVC attributes. The camera SPS has flags 0x00.
    const playlist=new TextDecoder().decode(data).replace(/"avc1\.100\.(40|42)"/g,
      (_,level)=>'"avc1.6400'+Number(level).toString(16)+'"');
    return new Response(playlist,{headers:{'Content-Type':'application/vnd.apple.mpegurl','Cache-Control':'no-store'}});
  } finally {
    clearTimeout(timer);
    socket.close().catch(()=>{});
  }
}
