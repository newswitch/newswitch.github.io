// Teaching predicates over synthetic evidence. No I/O, hashes or framework code.
export function usable(point, runID) {
  if (point.runID !== runID || point.state !== 'committed') return false;
  if (!point.manifestID || !Number.isSafeInteger(point.step) || point.step < 0) return false;
  if (!Number.isSafeInteger(point.worldSize) || point.worldSize < 1) return false;
  const expected=point.expectedShardIDs, actual=point.shards;
  if (!Array.isArray(expected) || !expected.length || !Array.isArray(actual)) return false;
  if (new Set(expected).size !== expected.length || actual.length !== expected.length) return false;
  const ids=actual.map(shard=>shard.id);
  if (new Set(ids).size !== ids.length || !expected.every(id=>ids.includes(id))) return false;
  return actual.every(shard=>shard.runID===runID && shard.step===point.step && shard.verified===true);
}

export function choose(points, runID) {
  const candidates=points.filter(point=>usable(point,runID)).sort((a,b)=>b.step-a.step);
  if (!candidates.length) return undefined;
  const highest=candidates.filter(point=>point.step===candidates[0].step);
  if (new Set(highest.map(point=>point.manifestID)).size !== 1) return undefined;
  return candidates[0];
}

export function canRestore(point,runID,targetWorldSize,plan) {
  if (!usable(point,runID) || !Number.isSafeInteger(targetWorldSize) || targetWorldSize<1) return false;
  if (point.worldSize===targetWorldSize) return true;
  return plan?.validated===true && plan.runID===runID && plan.manifestID===point.manifestID &&
    plan.from===point.worldSize && plan.to===targetWorldSize;
}

export function maintenanceSeconds(input) {
  const values=['preStop','coordinate','stateGiB','gibPerSecond','commit','margin'].map(key=>input[key]);
  if (!values.every(Number.isFinite) || values.some(value=>value<0) || input.gibPerSecond<=0) {
    throw new TypeError('Invalid teaching budget');
  }
  return input.preStop+input.coordinate+input.stateGiB/input.gibPerSecond+input.commit+input.margin;
}
