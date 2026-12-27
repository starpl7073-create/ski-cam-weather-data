import test from 'node:test';
import assert from 'node:assert/strict';
import {lowerReading} from '../dist/server/kma-now.mjs';
const stamp='202612271300';
const sample=(mm,rh)=>'735 (660m)<tr><td><a href="stn_tm_select(4135,'+stamp+')">13:00</a></td>'+
  [0,mm,...Array(11).fill(0),rh,1000].map(x=>'<td>'+x+'</td>').join('')+'</tr>';
test('735 reads hourly precipitation, humidity and exact stamp',()=>{
  assert.deepEqual(lowerReading(sample(0.5,90),stamp),{station:735,stamp,mm:0.5,rh:90});
  assert.equal(lowerReading(sample(0,90),stamp).mm,0);
  assert.equal(lowerReading(sample(1,95),'202612271400'),null);
  assert.equal(lowerReading(sample(1,95).replace('735','314'),stamp),null);
  for(const v of [sample('-',92),sample('',50),sample(-1,99),sample(1,101)])assert.equal(lowerReading(v,stamp),null);
});
import {lowerTable} from '../dist/server/kma-now.mjs';
test('matched KMA station table excludes 15 min and 3h columns',()=>{
 const header='<span class=ehead> 2026.12.25.05:00</span>';
 const fields=['<a href="stn_select(735)">735</a>','station','660m','●',0,0.5,1,1.5,1.5,1,0.7,29.1,'NNE',.9,23.3,'NNE',.4,96,1019.7,'region'];
 const html=header+'<tr>'+fields.map(v=>'<td>'+v+'</td>').join('')+'</tr>';
 assert.deepEqual(lowerTable(html,'202612250500'),{station:735,stamp:'202612250500',mm:.5,rh:96});
 assert.equal(lowerTable(html,'202612250600'),null);
 assert.equal(lowerTable(html.replace('>96<','>.<'),'202612250500'),null);
});
