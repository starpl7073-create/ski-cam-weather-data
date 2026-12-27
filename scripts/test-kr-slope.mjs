import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const html=readFileSync(new URL('../dist/client/index.html',import.meta.url),'utf8');
const view=html.slice(html.indexOf('let krSlopeFeed='),html.indexOf('async function loadSlopeFeed('));
const run=new Function('v','item','w','now','krMinute',`
const weatherTTL=1800000,krSnowDetectors={yongpyong:[318]},snowEyeLanguage={isEnglish:()=>false};
${view}
krSlopeFeed={time:1000,sites:{yongpyong:v}};
return slopeSignal('yongpyong',item,w,now);
`);
function check(part={},weather={},clock=1050,obs=null){
 const data={temperature_2m:-4,weather_code:3,...weather};
 return run({at:900,temp:-6,basis:'cam',until:1400,radar:660,pixels:5,wind:3,rh:81,
   cams:{0:[920,'one',2],1:[940,'two',1]},...part},{at:990000,data},data,clock*1000,obs);
}
test('Korean cards require two distinct clips or repeated AWS with radar',()=>{
 assert.equal(check().weather_code,71);
 assert.equal(check({tilted:true,cams:{0:[920,'one',1.5],1:[940,'two',1]}}).weather_code,71);
 assert.equal(check({basis:'aws',wet:true,cams:{}}).krForecastOnly,false);
 for(const v of [{basis:'aws',wet:false},{pixels:2},{cams:{0:[920,'one',2]}},{wind:6},{temp:0},
  {cams:{0:[920,'one',1],1:[940,'two',1]}},{cams:{0:[920,'one',2],1:[940,'one',2]}},
  {at:null},{radar:1100},{until:1049},{at:300},{radar:100}])assert.equal(check(v),null);
});
test('new dry AWS, stale, warm base, mixed/rain and storms take priority',()=>{
 assert.equal(check({basis:'aws',wet:true},{},1050,{at:1040000,stations:{318:false}}),null);
 for(const code of [45,61,68,75,95])assert.equal(check({},{weather_code:code}),null);
 for(const sec of [999,1400,2900])assert.equal(check({},{},sec),null);
 assert.equal(check({},{temperature_2m:1}),null);
});

test('weak radar edge with two cameras is advisory only',()=>{
 const v=check({basis:'trace',pixels:1});
 assert.equal(v.krLabel,'눈발');assert.equal(v.krForecastOnly,true);
 assert.equal(check({basis:'trace',pixels:0}),null);
 assert.equal(check({basis:'trace',pixels:1,cams:{0:[920,'one',1],1:[940,'two',1]}}),null);
});
test('only supersede an older sky-only report when every new input is later',()=>{
 const allow=new Function('v','official',`const validCardTime=()=>true;${view}return slopeCanUpdateSky(v,official,1100000)`);
 const v={basis:'cam',at:900,radar:700,cams:{0:[910],1:[920]}};
 assert.ok(allow(v,{code:3,at:600000}));
 for(const code of [61,68,71,95])assert.ok(!allow(v,{code,at:600000}));
 for(const at of [700000,850000,950000])assert.ok(!allow(v,{code:3,at}));
 assert.ok(!allow({...v,cams:{0:[520]}},{code:3,at:600000}));
});
