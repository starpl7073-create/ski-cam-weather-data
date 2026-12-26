import test from 'node:test';
import assert from 'node:assert/strict';
import {confirmHakuba} from '../dist/server/resort-now.mjs';
const data={tsugaike:{at:1,code:71},goryu:{at:1,code:3}};
for(const mm of [0,null,0.5]){
 test('Hakuba gauge '+mm,()=>{
  const obs={'48141':{precipitation1h:[mm,0],precipitation10m:[0,0],temp:[-8,0]}};
  const out=confirmHakuba(data,obs);
  assert.deepEqual(out.tsugaike,data.tsugaike);
  assert.equal(out.goryu.code,mm?71:3);
 });
}
