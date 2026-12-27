// The official High1 player serves HTTP HLS on a fixed IP and non-standard
// port. Workers fetch() cannot fetch an IP literal. Only read these 18 feeds.
export async function high1Live(channel,file,open) {
  if (!/^(?:[1-9]|1[0-8])$/.test(channel) ||
      !/^(?:playlist\.m3u8|chunklist_w\d+\.m3u8|media_w\d+_\d+\.ts)$/.test(file)) throw Error('Invalid camera');
  const hostname='59.30.12.195',port=1935;
  const socket=open({hostname,port});
  const timer=setTimeout(()=>socket.close().catch(()=>{}),15000);
  try {
    const writer=socket.writable.getWriter();
    await writer.write(new TextEncoder().encode(
      'GET /live/ch'+channel+'.stream/'+file+' HTTP/1.0\r\nHost: '+hostname+':'+port+'\r\nConnection: close\r\n\r\n'));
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
        if(!/^HTTP\/1\.[01] 200 /.test(header)||/\r\ntransfer-encoding:/i.test(header))throw Error('HTTP');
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
    }else{
      const lines=new TextDecoder().decode(data).trim().split(/\r?\n/);
      if(lines[0]!=='#EXTM3U'||!lines.some(x=>x&&!x.startsWith('#'))||
         lines.some(x=>/URI\s*=/i.test(x)||!/^($|#|chunklist_w\d+\.m3u8$|media_w\d+_\d+\.ts$)/.test(x)))throw Error('Invalid HLS');
    }
    return new Response(data,{headers:{'Content-Type':video?'video/mp2t':'application/vnd.apple.mpegurl','Cache-Control':video?'public, max-age=10':'no-store'}});
  } finally {
    clearTimeout(timer);
    socket.close().catch(()=>{});
  }
}
