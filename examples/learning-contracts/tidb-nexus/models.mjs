// Finite, offline teaching calculations. Not a TiDB or Nexus implementation.
import assert from 'node:assert/strict';

export function visibleCommittedVersion(versions, readTs) {
  assert(Number.isSafeInteger(readTs) && readTs >= 0);
  assert(Array.isArray(versions));
  for (const item of versions) {
    assert(Number.isSafeInteger(item.commitTs) && item.commitTs >= 0);
  }
  // Deliberately excludes locks, own writes, pending transactions, GC and distributed reads.
  return versions.filter(item => item.commitTs <= readTs)
    .sort((a, b) => b.commitTs - a.commitTs)[0] ?? null;
}

export function coversRecoveryInterval(base, target, ranges) {
  assert(Number.isSafeInteger(base) && Number.isSafeInteger(target) && base >= 0 && target >= base);
  assert(Array.isArray(ranges));
  for (const range of ranges) {
    assert(range.length === 2 && range.every(Number.isSafeInteger) && range[0] >= 0 && range[1] >= range[0]);
  }
  // Synthetic ordered interval units, not wall-clock/TSO conversion or BR log-file validation.
  let covered = base;
  for (const [start, end] of [...ranges].sort((a, b) => a[0] - b[0])) {
    if (covered >= target) return true;
    if (end <= covered) continue;
    if (start > covered) return false;
    covered = end;
  }
  return covered >= target;
}

export function mavenReleasePath(group, artifact, version, extension='jar', classifier='') {
  assert(/^[A-Za-z0-9_]+(?:\.[A-Za-z0-9_]+)*$/.test(group));
  for (const item of [artifact, version, extension]) assert(/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(item));
  assert(!version.endsWith('-SNAPSHOT'), 'Snapshot metadata resolution is outside this example');
  assert(!classifier || /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(classifier));
  return `${group.replaceAll('.', '/')}/${artifact}/${version}/${artifact}-${version}${classifier ? `-${classifier}` : ''}.${extension}`;
}

export function backupRecordIssues(record) {
  assert(record && typeof record === 'object');
  const issues = [];
  const id = record.backup_set_id;
  if (typeof id !== 'string' || !id) issues.push('missing set id');
  const pieces = [record.database, record.configuration, record.encryption_material,
    ...(Array.isArray(record.blob_stores) ? record.blob_stores : [])];
  if (!record.blob_stores?.length) issues.push('missing blob stores');
  for (const part of pieces) {
    if (!part || part.set_id !== id || typeof part.reference !== 'string' || !part.reference) {
      issues.push('missing or mismatched record');
    }
  }
  if (record.restore_verified !== true) issues.push('restore not verified');
  // An empty list only means that this metadata subset is internally consistent.
  return issues;
}
