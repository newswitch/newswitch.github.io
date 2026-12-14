import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {downstreamRates,sqlRate,cpuBudget,meanInFlight,poolBudget,retryFactor,
  requiredReplicas,survivingCapacity,fluidStep,drainSeconds,queueBytes,readLowerBound,mm1MeanSeconds} from './contracts.mjs';

const scenario=JSON.parse(fs.readFileSync(new URL('./scenario.json',import.meta.url),'utf8'));
const approx=(actual,expected)=>assert(Math.abs(actual-expected)<1e-9,`${actual} != ${expected}`);
test('base mixed traffic yields per-dependency demand',()=>{
  assert.deepEqual(downstreamRates(1000,scenario.mix,scenario.calls),{catalog:1200,inventory:400,payment:200});
});
test('same offered rate with a different mix changes work',()=>{
  assert.deepEqual(downstreamRates(1000,{browse:0.5,order:0.5},scenario.calls),{catalog:1500,inventory:1000,payment:500});
});
test('zero offered load has zero downstream work',()=>assert.equal(downstreamRates(0,scenario.mix,scenario.calls).catalog,0));
test('invalid mix is rejected rather than silently normalized',()=>assert.throws(()=>downstreamRates(1000,{browse:0.8,order:0.3},scenario.calls)));
test('negative call count is rejected',()=>assert.throws(()=>downstreamRates(1,{browse:1},{browse:{catalog:-1}})));
test('warm cache SQL counting budget input is 720',()=>assert.equal(sqlRate(1200,0.1,200,3),720));
test('colder cache requires 1080 SQL per second',()=>assert.equal(sqlRate(1200,0.4,200,3),1080));
test('SQL count allowance is not an SLO certificate',()=>{
  assert(sqlRate(1200,0.1,200,3)<=scenario.database_sql_admission_budget_per_second);
  assert(sqlRate(1200,0.4,200,3)>scenario.database_sql_admission_budget_per_second);
});
test('CPU demand and utilization budget use CPU seconds',()=>assert.equal(cpuBudget(1200,0.002,0.6),4));
test('transaction lifetime gives mean active connections',()=>approx(meanInFlight(320,0.04),12.8));
test('connection budget covers maximum simultaneous replicas',()=>assert.equal(poolBudget(300,60,120,12),10));
test('negative remaining connection budget fails',()=>assert.throws(()=>poolBudget(100,60,120,12)));
test('bounded independent retry expectation is 1.24',()=>approx(retryFactor(0.2,3),1.24));
test('no failures cause one attempt',()=>assert.equal(retryFactor(0,3),1));
test('all attempts fail but finite cap remains three',()=>assert.equal(retryFactor(1,3),3));
test('invalid failure probability is rejected',()=>assert.throws(()=>retryFactor(1.01,3)));
test('catalog single replica failure requires four replicas',()=>assert.equal(requiredReplicas(1200,500,1),4));
test('one zone out of two-by-two leaves insufficient capacity',()=>{
  const remaining=survivingCapacity(scenario.catalog_replicas_by_zone,['zone-a'],500);
  assert.equal(remaining,1000);assert(remaining<1200);
});
test('one zone out of three-by-three leaves 1500',()=>assert.equal(survivingCapacity({'zone-a':3,'zone-b':3},['zone-b'],500),1500));
test('unknown failure domain is not silently ignored',()=>assert.throws(()=>survivingCapacity(scenario.catalog_replicas_by_zone,['typo'],500)));
test('thirty seconds of excess work creates nine thousand backlog',()=>assert.equal(fluidStep(0,1500,1200,30).queue,9000));
test('drain calculation uses spare capacity',()=>assert.equal(drainSeconds(9000,800,1200),22.5));
test('balanced service cannot clear existing backlog',()=>assert.equal(drainSeconds(9000,1200,1200),null));
test('fluid queue never becomes negative or processes nonexistent work',()=>assert.deepEqual(fluidStep(10,2,20,1),{queue:0,processed:12}));
test('scaling arrival and backlog timeline totals 270 seconds',()=>{
  const backlog=fluidStep(0,2000,1200,90).queue;
  assert.equal(backlog,72000);assert.equal(drainSeconds(backlog,2000,2400),180);
  assert.equal(90+drainSeconds(backlog,2000,2400),270);
});
test('queue payload alone requires 56.25 MiB',()=>assert.equal(queueBytes(2400,24*1024)/1024**2,56.25));
test('read lower bound uses available shared bandwidth',()=>{
  assert.equal(readLowerBound(8*20,2),80);assert.equal(readLowerBound(8*20,1),160);
});
test('zero bandwidth cannot imply instant warmup',()=>assert.throws(()=>readLowerBound(160,0)));
test('M/M/1 mean increases near saturation only under its assumptions',()=>{
  assert.equal(mm1MeanSeconds(90,100),0.1);assert.equal(mm1MeanSeconds(99,100),1);
});
test('unstable M/M/1 input is rejected',()=>assert.throws(()=>mm1MeanSeconds(100,100)));
test('replica loss and retry are checked jointly',()=>{
  const remaining=(3-1)*120;
  assert(200<=remaining);assert(200*retryFactor(0.2,3)>remaining);
  assert(200*(1+0.1)<=remaining);
});
