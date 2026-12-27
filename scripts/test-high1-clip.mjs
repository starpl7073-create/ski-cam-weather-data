import test from 'node:test';
import assert from 'node:assert/strict';
import {latestSegments, high1Clip, progressiveMP4} from '../dist/client/korea-webcam/high1-clip.mjs';

test('Only the latest contiguous camera pair can form a High1 clip',()=>{
  const playlist='#EXTM3U\nmedia_w7_4.ts\nmedia_w7_5.ts\n';
  assert.deepEqual(latestSegments(playlist+'#EXTINF:10,\nmedia_w7_6.ts'),['media_w7_5.ts','media_w7_6.ts']);
  for(const next of ['media_w7_7.ts','media_w8_6.ts','#EXT-X-DISCONTINUITY\nmedia_w7_6.ts']){
    assert.deepEqual(latestSegments(playlist+next),[next.split('\n').at(-1)]);
  }
});
test('Camera clips reject redirects, bad channels and broken media', async()=>{
  for(const entry of ['../media_w1_1.ts','https://example.org/media_w1_1.ts','media_w1_1.ts?q']){
    assert.throws(()=>latestSegments('#EXTM3U\n'+entry));
  }
  await assert.rejects(high1Clip('19',new AbortController().signal),/channel/);
  assert.throws(()=>progressiveMP4(new Uint8Array(8),new Uint8Array(0)),/size/);
});
test('Standalone High1 MP4 indexes one chunk, keeps the sample bytes and rejects truncation',()=>{
  function ints(...ns){const bytes=Buffer.alloc(ns.length*4);ns.forEach((n,i)=>bytes.writeUInt32BE(n,i*4));return bytes;}
  function box(name,...parts){const data=Buffer.concat([Buffer.from(name),...parts]);return Buffer.concat([ints(data.length+4),data]);}
  const stbl=box('stbl',box('stsd',ints(0,1),box('avc1')));
  const mdia=box('mdia',box('mdhd',ints(0,0,0,90000,0)),box('hdlr'),box('minf',box('vmhd'),box('dinf'),stbl));
  const init=Buffer.concat([box('ftyp'),box('moov',box('mvhd',ints(0,0,0,90000,0)),box('trak',box('tkhd',ints(0,0,0,1,0,0)),mdia))]);
  const fragment=Buffer.concat([box('moof',box('traf',box('trun',ints(0xf01,2,0,3000,2,0x2000000,0,3000,2,0x1010000,0)))),box('mdat',ints(97))]);
  const out=Buffer.from(progressiveMP4(new Uint8Array(init),fragment));
  assert.equal(out.readUInt32BE(out.indexOf('mvhd')+20),6000);
  assert.equal(out.readUInt32BE(out.indexOf('stss')+8),1);
  assert.equal(out.readUInt32BE(out.indexOf('stco')+12),out.length-4);
  assert.equal(out.readUInt32BE(out.length-4),97);
  assert.throws(()=>progressiveMP4(init,fragment.subarray(0,-1)),/size/);
});
