import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {cloudAgreement,parseCloud,models,resorts} from '../dist/server/kr-cloud.mjs';
const at=Date.parse('2026-12-17T17:00:00+09:00');
test('cloud rule requires four valid inputs, 3 at 60 and 2 at 80',()=>{
  assert.equal(cloudAgreement([98,89,55,66]),true);
  assert.equal(cloudAgreement([60,0,80,80]),true);
  for(const v of [[59,0,80,80],[100,79,60,70],[100,100,100],[100,100,null,100],[101,80,60,80],[100,90,70,'80']])
    assert.equal(cloudAgreement(v),false);
});
test('same hour, location and units, no substitution for missing cloud',()=>{
  const points=new Map(resorts.map((id,i)=>[id,{latitude:36+i/10,longitude:128}]));
  const rows=resorts.map(id=>({...points.get(id),utc_offset_seconds:32400,
    hourly_units:Object.fromEntries(models.map(m=>['cloud_cover_'+m,'%'])),
    hourly:{time:['2026-12-17T17:00'],...Object.fromEntries(models.map(m=>['cloud_cover_'+m,[99]]))}}));
  assert.deepEqual(parseCloud(rows,points,at).ids,resorts);
  assert.deepEqual(parseCloud(rows,points,at+3600000).ids,[]);
  rows[1].hourly.time.push(rows[1].hourly.time[0]);
  rows[2].hourly.cloud_cover_gfs_seamless[0]=null;
  rows[3].hourly_units.cloud_cover_icon_seamless='unknown';
  assert.deepEqual(parseCloud(rows,points,at).ids,[resorts[0],...resorts.slice(4)]);
  assert.throws(()=>parseCloud(rows.slice(1),points,at));
  assert.throws(()=>parseCloud(rows.reverse(),points,at));
});
const src=readFileSync(new URL('../dist/client/index.html',import.meta.url),'utf8');
const section=(a,b)=>src.slice(src.indexOf(a),src.indexOf(b,src.indexOf(a)));
const simulate=new Function('resorts','at','id','data','delta','station','reports','official','reviewed',[
 'let clock=at+delta;const Date=class extends globalThis.Date{static now(){return clock}};',
 'const weatherTTL=1800000,snowEyeLanguage={isEnglish:()=>false};',
 section('const krDetectors=','function applyCurrentReports('),
 section('let krCloudAt=','async function refreshKrMinute('),
 section('function precipitationKind(','function matchesPrecipitation('),
 section('function weatherLabel(','function drawWeather('),
 'krMinute={at:clock,stations:station};krCloudIds.add(id);krCloudAt=at;',
 'currentReports=parseCurrentReports(reports,clock);',
 'resortNowData=parseCardWeather(official,false,clock);reviewedSky=parseCardWeather(reviewed,true,clock);',
 'return krCurrent(id,{at:clock,data});'].join('\n'));
const items=resorts.map(id=>({id,country:'kr'}));
function card({id='o2',code=1,delta=0,stations={},reports={},official={},reviewed={},other={}}={}){
  return simulate(items,at,id,Object.freeze({weather_code:code,temperature_2m:1,cloud_cover:20,...other}),delta,stations,reports,official,reviewed);
}
test('dry sky changes only for the matching hour and Korean card',()=>{
  for(const id of resorts)assert.equal(card({id,delta:3599999}).krLabel,'구름 많음');
  for(const delta of [-1,3600000])assert.equal(card({delta}).weather_code,1);
  assert.equal(card({id:'appi'}).weather_code,1);
  assert.equal(card({id:'eden',code:0,other:{is_day:0}}).is_day,0);
});
test('precipitation, fog, alarms and wet sensor retain priority',()=>{
  for(const code of [45,48,61,68,71,85,95,99])assert.equal(card({id:'jisan',code}).weather_code,code);
  assert.equal(card({stations:{216:true}}).weather_code,0); // legacy sensor fallback at 20% cloud
  assert.equal(card({other:{snowfall:0.2}}).weather_code,1);
  assert.equal(card({other:{precipitation:0.1}}).weather_code,1);
});
test('operator report, reviewed webcam and dated widget have priority',()=>{
  assert.equal(card({reports:{o2:{observedAt:'2026-12-17T17:00:00+09:00',weatherCode:71}}}).weather_code,71);
  assert.equal(card({reviewed:{o2:{at,code:3}}}).krLabel,'흐림');
  assert.equal(card({id:'high1',official:{high1:{at,code:3}}}).krLabel,'흐림');
});
test('snow reviewed on webcam expires in 15 minutes, stays local and yields to a newer report',()=>{
  const reviewed={yongpyong:{at,code:71}},args={id:'yongpyong',reviewed,stations:{318:false,100:false}};
  const w=card({...args,delta:899999});
  assert.equal(w.weather_code,71);
  assert.match(w.krInfo,/웹캠/);
  assert.notEqual(card({...args,delta:900000}).weather_code,71);
  assert.notEqual(card({...args,id:'alpensia'}).weather_code,71);
  assert.notEqual(card({...args,delta:2000,official:{yongpyong:{at:at+1000,code:3}}}).weather_code,71);
  assert.notEqual(card({...args,code:68}).weather_code,71);
});
