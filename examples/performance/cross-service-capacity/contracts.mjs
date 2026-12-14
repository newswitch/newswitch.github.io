// Pure finite teaching calculations. No load generation or product SDKs.
import assert from 'node:assert/strict';

function nonnegative(...values) {
  assert(values.every(value=>typeof value==='number' && Number.isFinite(value) && value>=0));
}
function integer(value,min=0) {assert(Number.isSafeInteger(value) && value>=min);}
export function downstreamRates(offered,mix,calls) {
  nonnegative(offered,...Object.values(mix));
  assert(Math.abs(Object.values(mix).reduce((a,b)=>a+b,0)-1)<1e-9,'Mix must sum to one');
  const result={};
  for(const [flow,fraction] of Object.entries(mix)) {
    assert(calls[flow] && typeof calls[flow]==='object','Missing call row');
    for(const [service,count] of Object.entries(calls[flow])) {
      nonnegative(count);result[service]=(result[service]??0)+offered*fraction*count;
    }
  }
  return result;
}
export function sqlRate(catalogCalls,missRatio,orderTransactions,sqlPerOrder) {
  nonnegative(catalogCalls,missRatio,orderTransactions,sqlPerOrder);assert(missRatio<=1);
  return catalogCalls*missRatio+orderTransactions*sqlPerOrder;
}
export function cpuBudget(calls,cpuSeconds,utilization) {
  nonnegative(calls,cpuSeconds,utilization);assert(utilization>0 && utilization<=1);
  return calls*cpuSeconds/utilization;
}
export function meanInFlight(rate,meanSeconds) {nonnegative(rate,meanSeconds);return rate*meanSeconds;}
export function poolBudget(total,reserve,others,maxSimultaneousReplicas) {
  for(const value of [total,reserve,others]) integer(value);
  integer(maxSimultaneousReplicas,1);assert(total>=reserve+others,'Oversubscribed connection budget');
  return Math.floor((total-reserve-others)/maxSimultaneousReplicas);
}
export function retryFactor(failureProbability,maxAttempts) {
  nonnegative(failureProbability);assert(failureProbability<=1);integer(maxAttempts,1);
  assert(maxAttempts<=1000,'Teaching bound');
  let total=0,probability=1;
  for(let attempt=0;attempt<maxAttempts;attempt++) {total+=probability;probability*=failureProbability;}
  return total;
}
export function requiredReplicas(demand,safeCapacity,failedReplicas=0) {
  nonnegative(demand,safeCapacity);assert(safeCapacity>0);integer(failedReplicas);
  return demand===0?0:Math.ceil(demand/safeCapacity)+failedReplicas;
}
export function survivingCapacity(byZone,lostZones,safeCapacity) {
  nonnegative(safeCapacity);assert(safeCapacity>0);
  const lost=new Set(lostZones);assert.equal(lost.size,lostZones.length);
  for(const zone of lost) assert(Object.hasOwn(byZone,zone),'Unknown failure domain');
  let replicas=0;
  for(const [zone,count] of Object.entries(byZone)) {integer(count);if(!lost.has(zone)) replicas+=count;}
  return replicas*safeCapacity;
}
export function fluidStep(queue,arrivalRate,serviceRate,seconds) {
  nonnegative(queue,arrivalRate,serviceRate,seconds);assert(seconds>0);
  const next=Math.max(0,queue+(arrivalRate-serviceRate)*seconds);
  return {queue:next,processed:queue+arrivalRate*seconds-next};
}
export function drainSeconds(queue,arrivalRate,serviceRate) {
  nonnegative(queue,arrivalRate,serviceRate);
  if(queue===0) return 0;
  return serviceRate>arrivalRate?queue/(serviceRate-arrivalRate):null;
}
export function queueBytes(items,bytesPerItem) {integer(items);nonnegative(bytesPerItem);return items*bytesPerItem;}
export function readLowerBound(gib,spareGiBPerSecond) {
  nonnegative(gib,spareGiBPerSecond);assert(spareGiBPerSecond>0);
  return gib/spareGiBPerSecond;
}
export function mm1MeanSeconds(arrivalRate,serviceRate) {
  nonnegative(arrivalRate,serviceRate);assert(serviceRate>arrivalRate,'No stable M/M/1 assumption');
  return 1/(serviceRate-arrivalRate);
}
