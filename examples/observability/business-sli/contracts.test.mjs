import test from 'node:test';
import assert from 'node:assert/strict';
import {classify,report} from './contracts.mjs';

const operation=(overrides={})=>({id:'op-a',scope:'tenant-a',definitionVersion:'v1',
  acceptedAt:0,deadlineAt:120000,graceMs:30000,eligible:true,authoritySource:'ledger',...overrides});
const evidence=(overrides={})=>({operationID:'op-a',scope:'tenant-a',definitionVersion:'v1',
  source:'ledger',trusted:true,kind:'terminal',eventID:'event-a',payloadHash:'hash-a',revision:1,
  state:'completed',completedAt:119000,receivedAt:125000,...overrides});
const window={definitionVersion:'v1',start:0,end:150000,asOf:180000};

test('on-time business completion with later receipt is good',()=>assert.equal(classify(operation(),[evidence()],150000),'good'));
test('completion at exact deadline is good',()=>assert.equal(classify(operation(),[evidence({completedAt:120000})],150000),'good'));
test('late completion inside evidence grace is bad',()=>assert.equal(classify(operation(),[evidence({completedAt:130000,receivedAt:140000})],150000),'bad'));
test('not yet mature is pending',()=>assert.equal(classify(operation(),[evidence()],149999),'pending'));
test('receipt at cutoff is included',()=>assert.equal(classify(operation(),[evidence({receivedAt:150000})],150000),'good'));
test('receipt after cutoff stays unknown in initial revision',()=>assert.equal(classify(operation(),[evidence({receivedAt:150001})],999999),'unknown'));
test('missing evidence does not disappear',()=>assert.equal(classify(operation(),[],150000),'unknown'));
test('untrusted input cannot establish success',()=>assert.equal(classify(operation(),[evidence({trusted:false})],150000),'unknown'));
test('wrong authority cannot establish success',()=>assert.equal(classify(operation(),[evidence({source:'other'})],150000),'unknown'));
test('another operation cannot establish success',()=>assert.equal(classify(operation(),[evidence({operationID:'op-b'})],150000),'unknown'));
test('duplicate delivery has no second outcome',()=>assert.equal(classify(operation(),[evidence(),evidence({receivedAt:126000})],150000),'good'));
test('same event identity with different content is unknown',()=>assert.equal(classify(operation(),[evidence(),evidence({payloadHash:'different'})],150000),'unknown'));
test('conflicting facts at same business revision are unknown',()=>assert.equal(classify(operation(),[evidence(),evidence({eventID:'event-b',state:'rejected'})],150000),'unknown'));
test('normalized revision wins rather than delivery order',()=>{
  const newer=evidence({eventID:'event-new',revision:2,receivedAt:124000});
  const older=evidence({state:'rejected',receivedAt:126000});
  assert.equal(classify(operation(),[newer,older],150000),'good');
});
test('authoritative rejection counts against this completion contract',()=>assert.equal(classify(operation(),[evidence({state:'rejected'})],150000),'bad'));
test('negative elapsed business time is unknown',()=>assert.equal(classify(operation({acceptedAt:1000}),[evidence({completedAt:999})],150000),'unknown'));
test('completion after receipt is inconsistent evidence',()=>assert.equal(classify(operation(),[evidence({completedAt:130000})],150000),'unknown'));
test('compensation does not erase late completion',()=>{
  const late=evidence({completedAt:130000,receivedAt:140000});
  assert.equal(classify(operation(),[late,evidence({kind:'compensation',eventID:'refund',revision:2})],150000),'bad');
});
test('same population row is deduplicated',()=>assert.equal(report([operation(),operation()],[evidence()],window).valid,1));
test('conflicting immutable population is rejected',()=>assert.throws(()=>report([operation(),operation({eligible:false})],[],window),/Conflicting population/));
test('same local ID in different scopes counts twice',()=>assert.equal(report([operation(),operation({scope:'tenant-b'})],[],window).valid,2));
test('definition versions are not mixed',()=>assert.equal(report([operation(),operation({definitionVersion:'v2'})],[],window).valid,1));
test('window end is exclusive',()=>assert.equal(report([operation({deadlineAt:150000})],[],window).valid,0));
test('empty denominator yields null bounds',()=>{
  const result=report([],[],window);assert.equal(result.lower,null);assert.equal(result.upper,null);
});
test('cohort fixture has two good one bad one unknown',()=>{
  const ops=['a','b','c','d','e','f'].map(id=>operation({id:`op-${id}`,
    ...(id==='d'?{deadlineAt:320000,acceptedAt:200000}:{}),...(id==='e'?{eligible:false}:{})}));
  const events=[evidence(),evidence({operationID:'op-b',eventID:'event-b',payloadHash:'hash-b',completedAt:130000,receivedAt:140000}),
    evidence({operationID:'op-f',eventID:'event-f',payloadHash:'hash-f',completedAt:120000,receivedAt:150000})];
  const result=report(ops,events,window);
  assert.deepEqual([result.valid,result.good,result.bad,result.unknown],[4,2,1,1]);
  assert.deepEqual([result.lower,result.upper,result.coverage],[0.5,0.75,0.75]);
});
test('pending remains separate from matured denominator',()=>{
  const result=report([operation()],[],{...window,asOf:149999});
  assert.equal(result.pending,1);assert.equal(result.valid,0);
});
test('invalid negative grace is rejected',()=>assert.throws(()=>classify(operation({graceMs:-1}),[],150000)));
