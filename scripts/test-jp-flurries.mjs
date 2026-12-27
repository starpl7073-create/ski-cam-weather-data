import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {jpSensor} from '../dist/server/jp-sensors.mjs';
const {decide,streaks,radar}=createRequire(import.meta.url)('../dist/client/jp-flurries.js');
const now=Date.parse('2026-12-27T12:49Z'), item={at:now,data:{weather_code:1}};
const w={weather_code:3,temperature_2m:-4,wind_speed_10m:1};
const h={t:-54,s:100,p:7,persistent:true};
const a={at:now-240000,near:2,mask:3},b={at:now-540000,near:3,mask:7};
const quiet=[{...a,near:0,mask:0},{...b,near:0,mask:0}];
const station={at:now-600000,humidity:90,temp:-3,wind:2};
test('cold weak snow forecast plus changing echoes',()=>{
  assert.equal(decide(now,item,w,h,a,b),'radar');
  for(const old of [null,a,{...b,mask:3},{...b,near:1}])assert.equal(decide(now,item,w,h,a,old),'');
  assert.equal(decide(now+480000,item,w,h,a,b),'');
});
test('trace stays forecast-only and is not inferred from missing tiles',()=>{
  assert.equal(decide(now,item,w,h,...quiet),'trace');
  for(const x of [{p:4},{s:90},{persistent:false},{p:0}])assert.equal(decide(now,item,w,{...h,...x},...quiet),'');
  assert.equal(decide(now,item,w,h,undefined,undefined),'');
});
test('no replacement of strong wind, rain, mixed, existing snow, warm or invalid observations',()=>{
  for(const weather_code of [45,61,68,71,73,75,85,95])assert.equal(decide(now,item,{...w,weather_code},h,a,b),'');
  for(const x of [{temperature_2m:0},{wind_speed_10m:6},{temperature_2m:null},{_hirafu:true}])
    assert.equal(decide(now,item,{...w,...x},h,a,b),'');
  for(const i of [{...item,at:now+1},{...item,failedAt:now},{...item,at:now-1800000},{...item,data:{weather_code:61}}])
    assert.equal(decide(now,i,w,h,a,b),'');
  for(const v of [{t:0},{p:null},{s:25},{s:110}])assert.equal(decide(now,item,w,{...h,...v},a,b),'');
});
test('camera corroboration needs nearby echo or repeated dispersed changes with a moist cold station',()=>{
  assert.equal(decide(now,item,w,h,{...a,near:1},b,now),'camera');
  assert.equal(decide(now,item,w,h,{...a,near:1},b,now-600000),'');
  assert.equal(decide(now,item,w,h,...quiet,now,station,true),'local');
  assert.equal(decide(now,item,w,h,...quiet,now,station,false),'trace');
  for(const x of [{humidity:77},{humidity:null},{temp:1},{wind:6},{at:now-1300000}]){
    assert.equal(decide(now,item,w,h,...quiet,now,{...station,...x},true),'trace');
  }
});
test('synthetic: reject fixed lamps, localized snow gun, horizontal streaks, whole-scene change',()=>{
  const empty=new Uint8Array(480*270);
  function tracks(dx,dy,local=false){
    const data=empty.slice();
    for(let i=0;i<12;i++)for(let j=0;j<7;j++){
      const x=24+i*(local?4:36)+dx*j,y=52+(local?0:i%3*45)+dy*j;
      data[y*480+x]=160;
    }
    return data;
  }
  const snow=tracks(0,1);
  assert.ok(streaks(snow,empty));
  for(const [x,y] of [[snow,snow],[tracks(0,1,true),empty],[tracks(1,0),empty],[empty.slice().fill(255),empty]])
    assert.ok(!streaks(x,y));
});
test('JMA faintest color, adjacent coordinates and unknown gray mask',()=>{
  const tile={at:now,data:new Uint8Array(256*256*4)};
  const offset=(34*256+21)*4;
  tile.data.set([242,242,255,255],offset);
  assert.equal(radar(tile,[36.56,137.842]).near,1);
  assert.equal(radar(tile,[36.593,137.836]).near,0);
  tile.data.set([128,128,128,255],offset);
  assert.equal(radar(tile,[36.56,137.842]),null);
});
test('fixed tile destinations, bounded time, fresh camera only and fail closed',async t=>{
  t.mock.method(Date,'now',()=>now);
  const catalog=new Map([['cortina',{latitude:36.56,longitude:137.842}]]);
  const read=(type,id='cortina',lag=0)=>jpSensor(new Request('https://example.org/?type='+type+'&id='+id+'&lag='+lag),catalog);
  let calls=[],modified=now-60000;
  t.mock.method(globalThis,'fetch',async url=>{
    calls.push(url);
    if(url.endsWith('.json'))return Response.json([{basetime:'20261227124500',validtime:'20261227124500',elements:['hrpns']}]);
    return new Response('test',{headers:{'content-type':url.endsWith('.jpg')?'image/jpeg':'image/png','last-modified':new Date(modified).toUTCString()}});
  });
  assert.equal((await read('cam','https://example.com')).status,400);
  assert.equal((await read('radar','cortina',12)).status,204);
  assert.equal(calls.length,0);
  assert.equal((await read('radar','cortina',1)).status,200);
  assert.match(calls.at(-1),/124000\/surf\/hrpns\/10\/904\/400.png$/);
  assert.equal((await read('cam')).status,200);
  modified=now-600000;
  assert.equal((await read('cam')).status,204);
});
test('Kiroro crosses a tile seam: require simultaneous adjoining tile and count its nearest echo',()=>{
  const point=[43.069,140.989],center={at:now,data:new Uint8Array(256*256*4)};
  const next={at:now,data:center.data.slice()};
  next.data.set([242,242,255,255],9*4);
  assert.equal(radar(center,point),null);
  assert.equal(radar(center,point,{'0,1':{...next,at:now-300000}}),null);
  assert.equal(radar(center,point,{'0,1':next}).near,1);
});
test('cannot request arbitrary radar tiles via resort id',async t=>{
  t.mock.method(globalThis,'fetch',()=>assert.fail('invalid offset reached network'));
  const catalog=new Map([['kiroro',{latitude:43.069,longitude:140.989}]]);
  for(const q of ['dy=-1','dy=2','dx=1','dx=bad','dx=0.2']){
    const req=new Request('https://example.org/?type=radar&id=kiroro&lag=0&'+q);
    assert.equal((await jpSensor(req,catalog)).status,204);
  }
  assert.equal(globalThis.fetch.mock.callCount(),0);
});
test('a transient model 503 cannot silently disable JP radar on first load; retry once, respect backoff',async()=>{
  const {readFileSync}=await import('node:fs');
  const source=readFileSync(new URL('../dist/client/factory-phase.js',import.meta.url),'utf8');
  for(const [status,after,success,count] of [[503,0,true,2],[503,0,false,2],[503,60,false,1],[404,0,false,1]]){
    let calls=0;
    const window={drawWeather(){}};
    const now=Date.parse('2026-12-27T12:50:00Z');
    const fetch=async()=>++calls===2&&success?Response.json({updated:new Date(now).toISOString(),start:'2026-12-27T20:00',
      resorts:{test:{p:[5,10,8,3],t:[-73,-69,-72,-78],s:[100,100,100,100]}}}):new Response('',{status,headers:{'Retry-After':String(after)}});
    new Function('window','fetch','setTimeout','Date',source)(window,fetch,fn=>fn(),class extends Date{static now(){return now}});
    window.drawWeather('test');
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(calls,count);
    assert.equal(window.jpSnowPhase('test')?.p,success?8:undefined);
  }
});
