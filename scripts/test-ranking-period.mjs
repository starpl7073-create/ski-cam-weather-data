import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const page=readFileSync(new URL('../dist/client/index.html',import.meta.url),'utf8');
const sum=runInNewContext(page.slice(page.indexOf('function rankedSnowTotal('),page.indexOf('function homeSnowTotal('))+';rankedSnowTotal');
const rows=[[4,0,1],[0,3,1],[1,0,1],[0,4,1],[0,1,1],[0,1,1],[0,1,1],[0,0,100]];
test('fixed height per period, ignoring later days',()=>{
 assert.equal(sum(rows,0,3),5);
 assert.equal(sum(rows,0,7),10);
 assert.equal(sum(rows,1,7),106);
});
test('only complete nonnegative series qualify',()=>{
 assert.equal(sum([[null,1,2],[20,2,-1],[9,3,0]],0,3),6);
 assert.equal(sum(rows,2,7),null);
 assert.equal(sum([[null,-1,NaN]],0,1),null);
 assert.equal(sum([[0,0,0]],0,1),0);
 assert.equal(sum([[0.1,0,0],[0.2,0.3,0]],0,2),0.3);
});
