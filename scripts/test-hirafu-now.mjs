import test from 'node:test';
import assert from 'node:assert/strict';
import {parseHirafu,hirafuNow} from '../dist/server/hirafu-now.mjs';
const base='{place: "山麓", condition: "晴れ", celsius: -0.5, wind: "南西 1m/s",}';
const top='{place: "山頂", condition: "曇り", celsius: -2, wind: "西 8m/s",}';
const page=(a=top,b=base)=>'<span class="p-information-ski__live-badge">LIVE</span><time data-snow-datetime>08:04</time><script>var weatherData = ['+a+', '+b+',];</script>';
test('elevation by label, signed decimals, no snow timestamp',()=>{
  const x=parseHirafu(page());
  assert.deepEqual(x,parseHirafu(page(base,top)));
  assert.deepEqual(x,{base:{temperature_2m:-0.5,weather_code:0,wind_speed_10m:1},top:{temperature_2m:-2,weather_code:3,wind_speed_10m:8}});
});
test('official precipitation and cloud categories',()=>{
  for(const [label,code] of [['快晴',0],['薄曇り',2],['曇り',3],['雨',61],['小雨',61],['雪',71],['小雪',71],['みぞれ雪',68],['みぞれ雨',68]]){
    assert.equal(parseHirafu(page().replace('晴れ',label)).base.weather_code,code);
  }
  assert.equal(parseHirafu(page().replace('南西 1m/s','-')).base.wind_speed_10m,null);
});
test('no partial, ambiguous, malformed or executable input',()=>{
  for(const html of [page(base,base),page(top,''),page().replace('晴れ','?'),page().replace('-0.5','null'),page().replace('-0.5','999'),page().replace('-0.5','f()'),page()+page(),''])assert.throws(()=>parseHirafu(html));
});
test('origin failure or stale edge response does not become current',async t=>{
  const f=t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:502}));
  assert.equal((await hirafuNow()).status,503);
  f.mock.mockImplementation(async()=>new Response(page(),{headers:{Date:new Date(Date.now()-600000).toUTCString()}}));
  assert.equal((await hirafuNow()).status,503);
  f.mock.mockImplementation(async()=>new Response(page(),{headers:{Age:'400'}}));
  assert.equal((await hirafuNow()).status,503);
});
test('a stable report stays valid after successful revalidation',async t=>{
  const first=Date.parse('2026-12-16T09:00:00+09:00');
  let at=first,body=page(),copy;
  t.mock.method(Date,'now',()=>at);
  globalThis.caches={default:{match:async()=>copy?.clone(),put:async(k,v)=>{copy=v}}};
  t.after(()=>{delete globalThis.caches});
  const f=t.mock.method(globalThis,'fetch',async()=>new Response(body));
  assert.equal((await (await hirafuNow()).json()).fetchedAt,first);
  at+=60000;
  assert.equal((await hirafuNow()).status,200);
  assert.equal(f.mock.callCount(),1);
  at=first+10800000;
  const stable=await (await hirafuNow()).json();
  assert.equal(stable.firstSeen,first);
  assert.equal(stable.fetchedAt,at);
  body=page().replace('晴れ','小雪');
  at+=125000;
  const updated=await (await hirafuNow()).json();
  assert.equal(updated.live.base.weather_code,71);
  assert.equal(updated.firstSeen,at);
});
