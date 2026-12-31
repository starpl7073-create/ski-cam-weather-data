import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {timeline,imageURL,precipMap} from '../dist/server/precip-map.mjs';

const t=Date.UTC(2026,11,29,21), min=60000;
const frame=(kind,lead=0)=>({kind,base:t,at:t+lead*min});
const img=(kind,lead,extra={})=>imageURL(new URLSearchParams({...frame(kind,lead),x:56,y:24,z:6,...extra}),t);
const obs=tm=>({tm,url:'/w/cgi-bin/rdr_new/nph-vs_rdr_cmp_img?tm='+tm+'&cmp=SFC&obs=HSR&x'});
const data=[obs('202612300600'),obs('202612300600'),obs('202612300455'),obs('202612300500'),obs('202612300601')];
assert.deepEqual(timeline('kr','past',data,t),[{kind:'obs',base:t-60*min,at:t-60*min},frame('obs')]);
assert.equal(timeline('kr','past',data,t+21*min).length,0);
assert.match(img('obs',0),/tm=202612300600&cmp=SFC&obs=HSR/);
const qpf={data:{timetype:'UTC',times:[0,10,20,60,90,360,370].map(v=>['20261229','2100',v,v===20?0:1])}};
assert.deepEqual(timeline('kr','short',qpf,t),[frame('qpf',10),frame('qpf',60)]);
assert.deepEqual(timeline('kr','long',qpf,t),[60,90,360].map(v=>frame('qpf',v)));
assert.match(img('qpf',10),/202612300600_m010_1453.png$/);
const jp=(v,member='none')=>({basetime:'20261229210000',validtime:v+'00',member,elements:['hrpns','rasrf']});
const j=[jp('202612292100'),jp('202612292105','immed'),jp('202612292200','immed'),jp('202612300900'),jp('202612301000')];
assert.deepEqual(timeline('jp','past',j,t),[frame('radar')]);
assert.deepEqual(timeline('jp','short',j,t),[frame('nowc',5),frame('nowc',60)]);
assert.deepEqual(timeline('jp','long',j.slice(2),t),[frame('early',60),frame('late',720)]);
assert.match(img('nowc',10),/nowc\/20261229210000\/none\/20261229211000\/surf\/hrpns\/6\/56\/24.png$/);
assert.match(img('early',60),/rasrf\/20261229210000\/immed\//);
assert.match(img('late',720),/none\/20261230090000\/surf\/rasrf/);
for(const args of [['xxx',0],['obs',5],['qpf',370],['radar',0,{z:7}],['radar',0,{x:1000}],['nowc',65],['late',-60],['early',420]])assert.equal(img(...args),undefined);
const url='https://example.com/api/weather/precip-map';
assert.equal((await precipMap(new Request(url+'?area=bad&mode=long'))).status,400);
assert.equal((await precipMap(new Request(url,{method:'POST'}))).status,405);
const src=readFileSync(new URL('../dist/client/precip-map.js',import.meta.url),'utf8');
const ramps=vm.runInNewContext(src.slice(src.indexOf('const palette'),src.indexOf('function paint('))+';ramps');
for(const [ramp,count,blue] of [[ramps[0],25,7],[ramps[1],8,3]]){
  assert.equal(ramp.size,count);
  assert.ok([...ramp.values()].every(c=>c?.length===4 && c.every(n=>Number.isInteger(n)&&n>=0&&n<=255)));
  const light=[...ramp.values()].slice(0,blue);
  assert.equal(new Set(light.map(c=>c.join(','))).size,blue);
  assert.ok(light.every(([r,g,b,a])=>b>g && b>r && a>=180 && a<255));
  assert.ok(!ramp.has(0) && !ramp.has(0xffffff));
}
console.log('PASS KMA and JMA blue bands, opacity and unclassified colors');
const grid=vm.runInNewContext(src.slice(src.indexOf('let krLookup'),src.indexOf('const palette'))+';koreaGrid()');
for(const [lat,lon,u,v] of [[37.646,128.681,419,180],[37.216,127.345,347,211]]){
  const m=y=>Math.asinh(Math.tan(y*Math.PI/180));
  const x=Math.floor((lon-120.5)/12.7*768),y=Math.floor((m(40.4)-m(lat))/(m(40.4)-m(30.6))*768);
  const val=grid[y*768+x];
  assert.ok(Math.abs((val&65535)*640/65536-u)<1.5);
  assert.ok(Math.abs((val>>>16)*640/65536-v)<1.5);
}
console.log('PASS precipitation map timelines, KST/UTC, URL validation, stale/missing frames, KMA grid');
// New timeline visible, images not yet published. Only the older valid run can be returned.
const originalNow=Date.now,originalFetch=globalThis.fetch;
try{
  Date.now=()=>t+10*min;
  globalThis.fetch=async url=>{
    if(url.includes('BUFD'))return new Response(null,{status:404});
    return Response.json({data:{timetype:'UTC',times:[['20261229',url.endsWith('2100')?'2100':'2110',30,1]]}});
  };
  const res=await precipMap(new Request(url+'?area=kr&mode=long'));
  assert.equal(res.status,200);
  assert.deepEqual((await res.json()).frames,[frame('qpf',30)]);
}finally{Date.now=originalNow;globalThis.fetch=originalFetch}
console.log('PASS late publication fallback');
try{
  const calls=[];
  Date.now=()=>t;
  globalThis.fetch=async url=>{
    calls.push(url);
    if(calls.length===1)throw new DOMException('Timed out','TimeoutError');
    return new Response(new Uint8Array([137,80,78,71]),{headers:{'Content-Type':'image/png'}});
  };
  const req=new Request(url+'?'+new URLSearchParams(frame('qpf',60)));
  assert.equal((await precipMap(req)).status,200);
  assert.deepEqual(calls,[img('qpf',60),img('qpf',60)+'?v=1']);
  globalThis.fetch=async url=>{calls.push(url);return new Response(null,{status:404})};
  assert.equal((await precipMap(req)).status,503);
  assert.equal(calls.length,3);
}finally{Date.now=originalNow;globalThis.fetch=originalFetch}
console.log('PASS exact frame transport retry and missing image handling');

// A valid base map may be outside either provider's footprint. This is
// neither a failed request nor a reason to move the user back to the resorts.
const tileSource=src.slice(src.indexOf('function tiles('),src.indexOf('function raster('));
const krBounds=[[30.6,120.5],[40.4,133.2]];
function visibleTiles(area,lat,lon){
  const bounds={
    intersects:([[south,west],[north,east]])=>lat>=south&&lat<=north&&lon>=west&&lon<=east
  };
  const context={area,krBounds,api:url+'?',URLSearchParams,map:{getZoom:()=>6,getBounds:()=>bounds}};
  return vm.runInNewContext(tileSource+';tiles({kind:"obs"})',context);
}
assert.equal(visibleTiles('kr',37,127).length,1);
assert.equal(visibleTiles('kr',37,140).length,0);
assert.equal(visibleTiles('jp',37,155).length,0);
assert.equal(visibleTiles('jp',52,140).length,0);
console.log('PASS free panning outside KMA and JMA coverage skips out-of-range requests');
