import {test} from 'node:test';
import assert from 'node:assert/strict';
import {high1Live} from '../dist/server/high1-live.mjs';
function upstream(body){
 return ({hostname,port})=>{
  assert.equal(hostname,'59.30.12.195');assert.equal(port,1935);
  const start='HTTP/1.1 200 OK\r\nContent-Length: '+body.length+'\r\n\r\n';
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
