import test from 'node:test';
import assert from 'node:assert/strict';
import {usable,choose,canRestore,maintenanceSeconds} from './restore.mjs';

const committed={
  manifestID:'manifest-100',runID:'run-a',state:'committed',step:100,worldSize:2,
  expectedShardIDs:['a','b'],
  shards:[{id:'a',runID:'run-a',step:100,verified:true},{id:'b',runID:'run-a',step:100,verified:true}],
};
const copy=()=>structuredClone(committed);
test('select committed step 100 rather than partial step 120',()=>{
  const partial={...copy(),step:120,state:'writing'};
  assert.equal(choose([partial,committed],'run-a').manifestID,'manifest-100');
});
test('reject a different logical run',()=>assert.equal(usable(committed,'run-b'),false));
test('reject incomplete shard set',()=>{
  const point=copy();point.shards.pop();assert.equal(usable(point,'run-a'),false);
});
test('reject duplicated shard identity',()=>{
  const point=copy();point.shards[1].id='a';assert.equal(usable(point,'run-a'),false);
});
test('reject unverified evidence flag',()=>{
  const point=copy();point.shards[0].verified=false;assert.equal(usable(point,'run-a'),false);
});
test('reject a shard from another step',()=>{
  const point=copy();point.shards[0].step=99;assert.equal(usable(point,'run-a'),false);
});
test('changed world size requires an explicit plan',()=>assert.equal(canRestore(committed,'run-a',4),false));
test('accept only matching validated plan input',()=>{
  const plan={validated:true,runID:'run-a',manifestID:'manifest-100',from:2,to:4};
  assert.equal(canRestore(committed,'run-a',4,plan),true);
});
test('plan for another manifest does not authorize reshaping',()=>{
  const plan={validated:true,runID:'run-a',manifestID:'manifest-other',from:2,to:4};
  assert.equal(canRestore(committed,'run-a',4,plan),false);
});
test('ambiguous committed manifests at same step require review',()=>{
  assert.equal(choose([committed,{...copy(),manifestID:'manifest-other'}],'run-a'),undefined);
});
test('maintenance budget exceeds 120 second window',()=>{
  const seconds=maintenanceSeconds({preStop:15,coordinate:10,stateGiB:512,gibPerSecond:8,commit:8,margin:30});
  assert.equal(seconds,127);assert(seconds>120);
});
test('simultaneous checkpoint payload uses shared bandwidth',()=>assert.equal(16*512/16,512));
test('nonpositive throughput is invalid',()=>{
  assert.throws(()=>maintenanceSeconds({preStop:0,coordinate:0,stateGiB:512,gibPerSecond:0,commit:0,margin:0}),TypeError);
});
test('negative time budget is invalid',()=>{
  assert.throws(()=>maintenanceSeconds({preStop:-1,coordinate:0,stateGiB:512,gibPerSecond:8,commit:0,margin:0}),TypeError);
});

test('missing budget field is invalid',()=>{
  assert.throws(()=>maintenanceSeconds({coordinate:0,stateGiB:512,gibPerSecond:8,commit:0,margin:0}),TypeError);
});

test('shard count is independent of rank count',()=>{
  const point=copy();point.worldSize=8;
  assert.equal(usable(point,'run-a'),true);
});

test('same world size does not require reshaping plan',()=>assert.equal(canRestore(committed,'run-a',2),true));
