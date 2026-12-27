import {test} from 'node:test';
import assert from 'node:assert/strict';
import {high1Live} from '../dist/server/high1-live.mjs';
function upstream(body,span=''){
 return ({hostname,port})=>{
  assert.equal(hostname,'59.30.12.195');assert.equal(port,1935);
  const start='HTTP/1.1 '+(span?'206 Partial Content\r\nContent-Range: bytes '+span:'200 OK')+'\r\nContent-Length: '+body.length+'\r\n\r\n';
  return {close:async()=>{},writable:new WritableStream({write(x){assert.match(new TextDecoder().decode(x),/^GET \/live\/ch3\.stream\//)}}),
   readable:new ReadableStream({start(c){c.enqueue(Buffer.from(start.slice(0,-1)));c.enqueue(Buffer.concat([Buffer.from('\n'),body]));c.close()}})};
 };
}
test('fixed camera playlist, split HTTP headers and TS packets',async()=>{
 const body=Buffer.from('#EXTM3U\nchunklist_w123.m3u8\n');
 assert.equal(await (await high1Live('3','playlist.m3u8',upstream(body))).text(),body.toString());
 const data=Buffer.alloc(188);data[0]=71;
 assert.equal((await high1Live('3','media_w123_5.ts',upstream(data))).headers.get('Content-Type'),'video/mp2t');
});
test('no arbitrary camera, host, key or media redirect',async()=>{
 for(const [id,path] of [['19','playlist.m3u8'],['3','../playlist.m3u8']])await assert.rejects(high1Live(id,path),/Invalid camera/);
 for(const tail of ['https://example.org/','../other.ts','#EXT-X-KEY:URI="bad"\nmedia_w1_2.ts'])
  await assert.rejects(high1Live('3','playlist.m3u8',upstream(Buffer.from('#EXTM3U\n'+tail))));
});
test('four aligned ranges reassemble in order and wrong offsets fail',async()=>{
 const bytes=Buffer.alloc(516*188);
 for(let i=0;i<516;i++){bytes[188*i]=71;bytes[188*i+1]=i%256}
 let i=0;
 const open=addr=>{
  const a=i,b=i===0?512*188:i+188;i=b;
  return upstream(bytes.subarray(a,b),a+'-'+(b-1)+'/'+bytes.length)(addr);
 };
 const res=await high1Live('3','media_w1_2.ts',open);
 assert.deepEqual(Buffer.from(await res.arrayBuffer()),bytes);
 await assert.rejects(high1Live('3','media_w1_2.ts',upstream(bytes,'1-12/13')),/Invalid range/);
});
test('High1 video codec identifiers match High profile SPS levels 4.0 and 4.2',async()=>{
  for(const [level,codec] of [[40,'640028'],[42,'64002a']]){
    const body=Buffer.from('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=3133922,CODECS="avc1.100.'+level+'"\nchunklist_w123.m3u8\n');
    const r=await high1Live('3','playlist.m3u8',upstream(body));
    assert.equal(await r.text(),body.toString().replace('100.'+level,codec));
  }
});
test('mobile probes, cross-packet, suffix and invalid byte ranges',async()=>{
  const size=188*1024;
  const data=Buffer.alloc(size);
  for(let i=0;i<size;i++)data[i]=i%188?i%253:71;
  for(const [range,lo,hi] of [['bytes=0-1',0,1],['bytes=96255-96261',96255,96261],
    ['bytes=100001-152033',100001,152033],['bytes=-101',size-101,size-1],['bytes=101001-',101001,size-1],
    ['bytes=190000-990000',190000,size-1],['bytes=999999-',null,null],['bytes=4-3',null,null]]){
    let calls=0;
    const open=()=>{
      calls++;
      const pipe=new TransformStream();
      return {close:async()=>{},readable:pipe.readable,writable:new WritableStream({write(msg){
        const [,a,b]=new TextDecoder().decode(msg).match(/bytes=(\d+)-(\d+)/).map(Number);
        assert.equal(a%188,0);assert.equal((b+1)%188,0);
        const w=pipe.writable.getWriter();
        w.write(Buffer.concat([Buffer.from('HTTP/1.1 206 Partial Content\r\nContent-Range: bytes '+a+'-'+b+'/'+size+'\r\nContent-Length: '+(b-a+1)+'\r\n\r\n'),data.subarray(a,b+1)]));
        w.close();
      }})};
    };
    const r=await high1Live('3','media_w123_9.ts',open,range);
    assert.equal(r.status,lo===null?416:206);
    assert.equal(r.headers.get('Content-Range'),'bytes '+(lo===null?'*':lo+'-'+hi)+'/'+size);
    if(lo!==null)assert.deepEqual(Buffer.from(await r.arrayBuffer()),data.subarray(lo,hi+1));
    assert.ok(calls<=5);
    if(lo===0)assert.equal(calls,1);
  }
});
test('Each aligned mobile block takes only one upstream socket, including the clipped tail',async()=>{
 const packet=188, limit=6144*packet, size=limit+20*packet;
 const data=Buffer.alloc(size);
 for(let i=0;i<size;i++) data[i]=i%packet?i%251:71;
 for(const a of [0,limit]){
   let calls=0;
   const end=Math.min(a+limit,size);
   const open=addr=>{
     calls++;
     return upstream(data.subarray(a,end),a+'-'+(end-1)+'/'+size)(addr);
   };
   const res=await high1Live('3','media_w1_2.ts',open,'bytes='+a+'-'+(a+limit-1));
   assert.equal(calls,1);
   assert.equal(res.status,206);
   assert.deepEqual(Buffer.from(await res.arrayBuffer()),data.subarray(a,end));
 }
});
