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
