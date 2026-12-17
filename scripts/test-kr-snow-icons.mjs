import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const src=readFileSync(new URL('../dist/client/index.html',import.meta.url),'utf8');
const section=(from,to)=>src.slice(src.indexOf(from),src.indexOf(to,src.indexOf(from)+1));
const base=Date.parse('2026-12-16T18:49:00+09:00');
function simulate({flags={},id='o2',age=0,cacheAge=0,report,offset=0,data={},failed=false}={}){
 const clock=base+offset;
 const item={at:clock-cacheAge,failedAt:failed?clock:undefined,data:{weather_code:71,_factoryNow:true,temperature_2m:0,cloud_cover:100,time:'2026-12-16T18:45',...data}};
 const run=new Function('id','item','flags','age','report','clock',`
 const Date=class extends globalThis.Date {static now(){return clock}};
 const snowEyeLanguage={isEnglish:()=>false},weatherTTL=1800000,resorts=[];
 ${section('const krDetectors=','function applyCurrentReports(')}
 ${section('let krCloudAt=','async function refreshKrMinute(')}
 ${section('function precipitationKind(','function matchesPrecipitation(')}
 ${section('function weatherLabel(','function drawWeather(')}
 krMinute={at:clock-age,stations:{42:true,...flags}};
 currentReports=parseCurrentReports(report||{},clock);
 return krCurrent(id,item);
 `);
 return run(id,item,flags,age,report,clock);
}
test('all seven detector groups preserve current snow on absent readings',()=>{
 for(const id of ['o2','yongpyong','alpensia','welli','high1','oak','muju']){
  const w=simulate({id});assert.equal(w.weather_code,71,id);assert.equal(w.krLabel,'눈 예보');
  assert.ok(!w.krPartial);
 }
});
test('dry, conflicting, partial or stale readings do not trigger the exception',()=>{
 for(const flags of [{318:false,100:false},{318:false},{318:true},{318:false,100:true}])
  assert.equal(simulate({id:'yongpyong',flags}).weather_code,3);
 for(const v of [{age:600001},{age:-1},{failed:true},{cacheAge:1800000},{cacheAge:-1},
 {data:{_factoryNow:false}},{data:{time:'2026-12-16T18:00'}},{data:{time:'2026-12-16T19:00'}},{data:{time:null}}])
  assert.equal(simulate(v).weather_code,3);
});
test('wet, rain, mixed precipitation and unlinked resorts keep previous behavior',()=>{
 assert.equal(simulate({flags:{216:true}}).krLabel,'눈');
 for(const code of [61,68])assert.equal(simulate({data:{weather_code:code}}).weather_code,3);
 assert.equal(simulate({id:'phoenix'}).weather_code,71);
 assert.equal(simulate({id:'hirafu',data:{weather_code:3}}).weather_code,3);
});
test('operator reports take precedence only during the original half-hour',()=>{
 const report={o2:{weatherCode:71,observedAt:'2026-12-16T18:49:00+09:00'}};
 const expired=simulate({report,offset:1800000,data:{time:'2026-12-16T19:15'}});
 assert.equal(expired.krLabel,'눈 예보');
 assert.equal(expired.krInfo,undefined);
 for(const offset of [-1,0,1799999,1800000,1860000])
  assert.equal(simulate({report,offset,flags:{216:false}}).weather_code,offset>=0&&offset<1800000?71:3);
});

const needsRefresh=new Function('id','item','clock','force',`
 const Date=class extends globalThis.Date {static now(){return clock}};
 const weatherHour=3600000,weatherTTL=1800000;
 ${section('const krDetectors=','function applyCurrentReports(')}
 ${section('function needsCurrentWeather(','async function updateWeatherCards(')}
 return needsCurrentWeather(item,force,id);
`);
const atMinute=m=>Date.parse('2026-12-16T19:00:00+09:00')+60000*m;
test('refresh when the 15-minute source reaches age 30, even after a late page load',()=>{
 const item={at:atMinute(14),data:{time:'2026-12-16T19:00'}};
 for(const id of ['o2','alpensia','yongpyong','high1','welli','oak','muju','phoenix']){
  assert.equal(needsRefresh(id,item,atMinute(30)-1),false);
  assert.equal(needsRefresh(id,item,atMinute(30)),true);
 }
 for(const id of ['jisan','hirafu']){
  assert.equal(needsRefresh(id,item,atMinute(30)),false);
  assert.equal(needsRefresh(id,item,atMinute(44)),true);
 }
});
test('stale responses are throttled without overriding hourly, failure or backup policies',()=>{
 const due=(at,m,extra={},force)=>needsRefresh('o2',{at:atMinute(at),data:{time:'2026-12-16T19:00'},...extra},atMinute(m),force);
 assert.equal(due(30,34),false);
 assert.equal(due(30,35),true);
 assert.equal(due(40,45),true);
 assert.equal(due(45,50),false);
 assert.equal(due(59,60),true);
 assert.equal(due(14,31,{failedAt:atMinute(30)}),false);
 assert.equal(due(14,32,{failedAt:atMinute(30)}),true);
 assert.equal(due(30,31,{},true),true);
 assert.equal(due(30,31,{failedAt:atMinute(30)},'reconnect'),true);
 assert.equal(due(0,5,{data:{_weather_source:'MET'}}),true);
 assert.equal(due(14,30,{data:{time:'invalid'}}),false);
 assert.equal(due(14,30,{data:{time:'2026-12-16T19:45'}}),false);
});
test('every start minute keeps a continuous fresh snow forecast with timely responses',()=>{
 for(let start=0;start<60;start++){
  let item;
  for(let m=start;m<start+60;m++){
   const clock=atMinute(m);
   if(needsRefresh('o2',item,clock)){
    const time=new Date(Math.floor(clock/900000)*900000+9*3600000).toISOString().slice(0,16);
    item={at:clock,data:{time}};
   }
   assert.ok(clock-Date.parse(item.data.time+':00+09:00')<1800000,'start '+start+' minute '+m);
  }
 }
});

test('one simultaneous field report separates base sleet and snow higher up',()=>{
 const entry={observedAt:'2026-12-16T18:49:00+09:00',levels:{base:68,mid:71,top:71}};
 const report={yongpyong:entry},flags={318:false};
 const sample=(extra={})=>simulate({id:'yongpyong',report,flags,...extra});
 for(const offset of [0,1799999]){
  const w=sample({offset});
  assert.equal(w.weather_code,71);
  assert.equal(w.krLabel,'중·상단 눈');
  assert.equal(w.krBase,'하단 진눈깨비');
  assert.ok(w.krInfo.includes('18:49 KST'));
 }
 for(const offset of [-1,1800000])assert.equal(sample({offset}).weather_code,3);
 assert.equal(sample({id:'alpensia'}).weather_code,3);
 for(const levels of [null,{}, {base:68,top:71},{base:68,mid:71,top:61},{base:'68',mid:71,top:71}]){
  assert.equal(sample({report:{yongpyong:{...entry,levels}}}).weather_code,3);
 }
});

const factory=readFileSync(new URL('../dist/client/factory-phase.js',import.meta.url),'utf8');
async function replaySky({id='yongpyong',p=52,s=100,code=3,updated=base-4*3600000,flags={318:true,100:true},age=0,report={},extra={},failed=false}={}){
 const item={at:base,failedAt:failed?base:undefined,data:{time:'2026-12-16T18:45',temperature_2m:1,cloud_cover:97,weather_code:code,...extra}};
 const payload={updated:new Date(updated).toISOString(),start:'2026-12-16T19:00',
  resorts:{[id]:{t:[4,4],s:[s,0],p:[p,0]}}};
 const run=new Function('id','item','payload','report','base',`
 let clock=base;
 const Date=class extends globalThis.Date {static now(){return clock}};
 const snowEyeLanguage={isEnglish:()=>false},weatherTTL=1800000,resorts=[];
 ${section('const krDetectors=','function applyCurrentReports(')}
 ${section('let krCloudAt=','async function refreshKrMinute(')}
 ${section('function precipitationKind(','function matchesPrecipitation(')}
 ${section('function weatherLabel(','function drawWeather(')}
 const weatherCache=new Map([[id,item]]),window={drawWeather(){}};
 const fetch=async()=>({ok:true,json:async()=>payload});
 ${factory}
 return (flags,age,delta=0)=>{
  clock=base+delta;
  currentReports=parseCurrentReports(report,clock);
  krMinute={at:clock-age,stations:flags};
  window.drawWeather(id);
  return krCurrent(id,item);
 };
 `);
 const sample=run(id,item,payload,report,base);
 await new Promise(resolve=>setImmediate(resolve));
 return {w:sample(flags,age),sample,item};
}
test('cloudy model plus recent detection and hourly snow, without caching the override',async()=>{
 const {w,sample,item}=await replaySky();
 assert.equal(w.weather_code,71);
 assert.equal(item.data.weather_code,3);
 assert.equal(sample({100:true},300000).weather_code,71);
 for(const flags of [{318:true,100:false},{318:false},{},{100:false,318:false}]){
  assert.equal(sample(flags,0).weather_code,3);
 }
 assert.equal(sample({318:true},0).weather_code,71);
 assert.equal(sample({100:true},0,11*60000).weather_code,3);
});
test('respect sensor, model, phase, water equivalent and freshness limits',async()=>{
 for(const args of [{age:-1},{age:300001},{s:49},{s:101},{p:9},{s:50,p:19},
  {p:null},{s:null},{s:'100'},{failed:true},{updated:base+1},{updated:base-13*3600000},
  {extra:{time:'2026-12-16T18:15'}},{extra:{time:'2026-12-16T19:00'}},{extra:{_weather_source:'MET'}}])
  assert.equal((await replaySky(args)).w.weather_code,3,JSON.stringify(args));
 for(const args of [{s:50,p:20},{s:100,p:10},{code:45},{code:2}]){
  assert.equal((await replaySky(args)).w.weather_code,71);
 }
});
test('Phoenix detection is local, rain, operator reports and other regions keep their paths',async()=>{
 const flags={660:true};
 assert.equal((await replaySky({id:'phoenix',flags})).w.weather_code,71);
 assert.equal((await replaySky({id:'phoenix',flags:{100:true}})).w.weather_code,3);
 for(const id of ['yongpyong','welli','hirafu','jisan'])
  assert.equal((await replaySky({id,flags})).w.weather_code,3);
 assert.equal((await replaySky({id:'phoenix',flags:{660:false},code:61,s:0})).w.weather_code,61);
 assert.equal((await replaySky({code:61,s:0})).w.weather_code,61);
 const report={yongpyong:{observedAt:'2026-12-16T18:49:00+09:00',levels:{base:68,mid:71,top:71}}};
 assert.equal((await replaySky({report})).w.krBase,'하단 진눈깨비');
});
