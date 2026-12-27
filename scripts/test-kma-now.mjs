import test from 'node:test';
import assert from 'node:assert/strict';
import {decodeMinute,parseMinute,kmaNow} from '../dist/server/kma-now.mjs';
const time=Date.parse('2026-12-16T07:30:00+09:00');
const row=(id,sign)=>'<tr><td><a href="stn_select('+id+')">'+id+'</a></td><td>site</td><td>800m</td><td><font>'+sign+'</font></td>'+'<td>0</td>'.repeat(6)+'</tr>';
const text='<span class=ehead>[ AWS ] 2026.12.16.07:30</span>'+row(314,'○')+row(735,'●')+row(318,'.');
test('conflicting sites and missing sensor despite identical zero totals',()=>{
  assert.deepEqual(parseMinute(text,time),{at:time,stations:{314:false,735:true}});
});
test('legacy KMA response encoding',()=>{
  const bytes=Buffer.from(text.replace('○','\xa1\xdb').replace('●','\xa1\xdc'),'latin1');
  assert.deepEqual(parseMinute(decodeMinute(bytes),time),parseMinute(text,time));
});
test('invalid and stale reports never indicate dry conditions',()=>{
  for(const dt of [-1,600001])assert.throws(()=>parseMinute(text,time+dt));
  assert.throws(()=>parseMinute('',time));
  assert.throws(()=>parseMinute(text.split('<tr>')[0],time));
});
test('upstream outage',async t=>{
  t.mock.method(globalThis,'fetch',async()=>new Response(null,{status:502}));
  assert.equal((await kmaNow()).status,503);
});
test('minute conditions keep humidity and signed temperature separate from rain totals',()=>{
 const cells=['-11.4',240,'WSW',5,236,'WSW',6,95,1021,'address'].map(x=>'<td>'+x+'</td>').join('');
 const html=text.replace('</tr>',cells+'</tr>');
 assert.deepEqual(parseMinute(html,time).conditions[314],{t:-11.4,rh:95});
 assert.equal(parseMinute(html.replace('-11.4','-'),time).conditions,undefined);
});
