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
 for(const id of ['o2','alpensia','yongpyong','high1','welli','oak','muju','phoenix','konjiam','jisan','vivaldi','elysian']){
  assert.equal(needsRefresh(id,item,atMinute(30)-1),false);
  assert.equal(needsRefresh(id,item,atMinute(30)),true);
 }
 for(const id of ['eden','hirafu']){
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
async function replaySky({id='yongpyong',p=52,s=100,code=3,updated=base-4*3600000,flags={318:true,100:true},age=0,report={},extra={},conditions={},failed=false}={}){
 const item={at:base,failedAt:failed?base:undefined,data:{time:'2026-12-16T18:45',temperature_2m:1,cloud_cover:97,weather_code:code,...extra}};
 const payload={updated:new Date(updated).toISOString(),start:'2026-12-16T19:00',
  resorts:{[id]:{t:[4,4],s:[s,0],p:[p,0]}}};
 const run=new Function('id','item','payload','report','base','conditions',`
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
  krMinute={at:clock-age,stations:flags,conditions};
  window.drawWeather(id);
  return krCurrent(id,item);
 };
 `);
 const sample=run(id,item,payload,report,base,conditions);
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

import {parseResortNow} from '../dist/server/resort-now.mjs';
const hour=Date.parse('2026-12-20T19:00:00+09:00');
const hi=word=>'<now>2026-12-20 19:00:00</now><weather>'+word+'</weather><weather1>눈</weather1>';
const yp=word=>'<em class="nowTime">19시 현재</em><span class="nowWt">'+word+'</span>관측시간 12/20 19:00';
test('Weatheri parses only present snow at the indicated resort and observation hour',()=>{
 for(const [id,make] of [['high1',hi],['yongpyong',yp]]){
  for(const word of [' 눈 ','약한 눈','소낙눈'])
   assert.deepEqual(parseResortNow(id,make(word),hour+1799999),{[id]:{code:71,at:hour}});
  for(const delta of [-1,1800000,86400000])assert.deepEqual(parseResortNow(id,make('눈'),hour+delta),{});
  for(const word of ['진눈깨비','눈비','흐리고 한때 눈',''])assert.deepEqual(parseResortNow(id,make(word),hour),{});
  assert.equal(parseResortNow(id,make('흐 림'),hour+3600000)[id].code,3);
 }
 assert.deepEqual(parseResortNow('yongpyong',yp('눈').replace('19시','18시'),hour),{});
});

function fixture(){
 const obs={station_id:'100',distance_km:4.8,temperature_c:-2.8,humidity_pct:93,cloud_total:10,wind_ms:0.1,status:'ok'};
 const row=(d,i)=>({observed_at_kst:new Date(hour-i*3600000).toISOString(),resorts:{yongpyong:{...obs,snow_depth_cm:d}}});
 return {...row(34,0),recent_hours:[row(33.9,1),row(33.9,2),row(33.7,3)]};
}
const view=new Function('data','clock','official','report','flags','code','phase','id',`
 const Date=class extends globalThis.Date{static now(){return clock}};
 const snowEyeLanguage={isEnglish:()=>false},weatherTTL=1800000,resorts=[{id,country:'kr'}],snowState={kr:{data}};
 ${section('const krDetectors=','function applyCurrentReports(')}
 ${section('let krCloudAt=','async function refreshKrMinute(')}
 ${section('function precipitationKind(','function matchesPrecipitation(')}
 ${section('function weatherLabel(','function drawWeather(')}
 krMinute={at:clock,stations:flags};krHourlySnowForecast=()=>phase;
 currentReports=parseCurrentReports(report,clock);
 resortNowData=parseCardWeather(official,false,clock);
 const item={at:clock,data:{weather_code:code,time:resortHourMinute(clock),temperature_2m:-3,_factoryNow:true}};
 const w=krCurrent(id,item);
 return [w.weather_code,precipitationKind(w),krSnowOutlook(id,item,w,clock),w.krLabel];
`);
function check({data=fixture(),age=1,official={},report={},flags={100:false,318:false},code=3,phase=true,id='yongpyong'}={}){
 return view(data,hour+age,official,report,flags,code,phase,id);
}
test('weak hourly snow is a separate outlook, including with a cloudy widget; never current snow',()=>{
 assert.deepEqual(check({official:{yongpyong:{at:hour,code:3}},code:2}),[3,'','눈 예보','흐림']);
 assert.equal(check({phase:false})[2],'');
 for(const age of [-1,4200000])assert.equal(check({age})[2],'');
 for(const code of [61,68,71,95])assert.equal(check({code})[2],'');
 for(const id of ['jisan','hirafu','o2'])assert.equal(check({id})[2],'');
});
test('decline missing, duplicate, nonmonotone, stale or distant station observations and a flat last hour',()=>{
 for(const edit of [
  d=>d.recent_hours.pop(), d=>d.recent_hours.push(d.recent_hours[0]),
  d=>d.recent_hours[1].resorts.yongpyong.station_id='216',
  d=>d.recent_hours[0].resorts.yongpyong.snow_depth_cm=34,
  d=>d.recent_hours[1].resorts.yongpyong.snow_depth_cm=34,
  d=>d.recent_hours[2].resorts.yongpyong.snow_depth_cm=33.8,
  d=>d.recent_hours[2].resorts.yongpyong.snow_depth_cm=null,
  d=>d.recent_hours[2].resorts.yongpyong.snow_depth_cm=-1]){
  const data=fixture();edit(data);assert.equal(check({data})[2],'');
 }
 for(const bad of [{distance_km:5.1},{wind_ms:5},{humidity_pct:89},{temperature_c:0.1},{temperature_c:null},{cloud_total:8},{wind_ms:null},{status:'error'}]){
  const data=fixture();Object.assign(data.resorts.yongpyong,bad);assert.equal(check({data})[2],'');
 }
});
test('reported snow reaches cards and filter together, expires, respects mixed reports and competing rain',()=>{
 for(const id of ['high1','yongpyong']){
  const official={[id]:{at:hour,code:71}};
  assert.deepEqual(check({official,id}),[71,'snow','','눈']);
  assert.equal(check({official,id,age:1800000})[1],'');
  for(const code of [61,68,95])assert.notEqual(check({official,id,code})[1],'snow');
  const report={[id]:{observedAt:'2026-12-20T19:00:00+09:00',levels:{base:68,mid:71,top:71}}};
  assert.equal(check({official,id,report})[3],'중·상단 눈');
 }
 assert.deepEqual(check({flags:{42:true},code:71}),[71,'','','눈 예보']);
});
test('Korean model-only snow stays visible but cannot populate the live snow list',()=>{
 for(const id of ['eden','konjiam','elysian','jisan','vivaldi','phoenix']){
  assert.deepEqual(check({id,code:71}),[71,'','','눈 예보']);
 }
 assert.equal(check({id:'phoenix',code:71,flags:{660:true}})[1],'snow');
 assert.equal(check({id:'eden',code:61})[1],'rain');
 assert.equal(simulate({id:'hirafu',data:{weather_code:71}}).krLabel,undefined);
});
test('weak snow requires local recent cold wet AWS and current phase',async()=>{
 for(const [id,n] of [['konjiam',460],['jisan',461],['vivaldi',558],['elysian',588]]){
  const opts={id,code:0,p:2,flags:{[n]:true},conditions:{[n]:{t:-2}},extra:{temperature_2m:-3}};
  const {w,sample}=await replaySky(opts);
  assert.equal(w.weather_code,71,id);
  assert.equal(sample({[n]:false},0).weather_code,0);
  for(const change of [{p:0},{age:300001},{conditions:{}},{conditions:{[n]:{t:1}}},{s:0},{extra:{temperature_2m:1}}])
    assert.equal((await replaySky({...opts,...change})).w.weather_code,0);
 }
});
test('split Muju sensors require summit humidity and a summit label',async()=>{
 const opts={id:'muju',p:9,flags:{314:true,735:false},conditions:{314:{t:-11.4,rh:95}},extra:{temperature_2m:-5}};
 assert.equal((await replaySky(opts)).w.krLabel,'상단 눈');
 opts.conditions[314].rh=80;
 assert.notEqual((await replaySky(opts)).w.weather_code,71);
});
test('Gangwon field observations override dry sensors for 30 minutes without spreading to neighbours',()=>{
 const report=Object.fromEntries(['yongpyong','phoenix','welli'].map(id=>[id,{observedAt:'2026-12-16T18:49:00+09:00',weatherCode:71}]));
 const flags={318:false,100:false,660:false,338:false};
 const read=(id,offset)=>simulate({id,offset,report,flags,data:{weather_code:2}}).weather_code;
 for(const id of Object.keys(report)){
  assert.equal(read(id,0),71);
  assert.equal(read(id,1799999),71);
  assert.notEqual(read(id,1800000),71);
 }
 assert.notEqual(read('alpensia',0),71);
});
test('Alpensia needs local cold wet YongSan and snow phase to resolve conflicting detectors with a Yongpyong report',async()=>{
 const report={yongpyong:{observedAt:'2026-12-16T18:49:00+09:00',weatherCode:71}};
 const opts={id:'alpensia',flags:{318:true,100:false},conditions:{318:{t:-8}},p:10,extra:{temperature_2m:-8},report};
 assert.equal((await replaySky(opts)).w.weather_code,71);
 for(const change of [{report:{}},{p:0},{flags:{318:false,100:false}},{s:0},{age:300001},{conditions:{318:{t:2}}}])
  assert.notEqual((await replaySky({...opts,...change})).w.weather_code,71);
});
