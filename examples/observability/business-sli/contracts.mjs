// Synthetic, already-normalized evidence only. No I/O or product SDKs.
import assert from 'node:assert/strict';

const identity = op=>JSON.stringify([op.definitionVersion,op.scope,op.id]);
const immutable = op=>JSON.stringify([op.definitionVersion,op.scope,op.id,op.acceptedAt,
  op.deadlineAt,op.graceMs,op.eligible,op.authoritySource]);
function validate(op) {
  assert(op.id && op.scope && op.definitionVersion && op.authoritySource,'Missing scoped identity');
  assert.equal(typeof op.eligible,'boolean');
  assert([op.acceptedAt,op.deadlineAt,op.graceMs].every(Number.isSafeInteger));
  assert(op.acceptedAt>=0 && op.deadlineAt>op.acceptedAt && op.graceMs>=0);
}

export function classify(op,events,asOf) {
  validate(op);assert(Number.isSafeInteger(asOf) && asOf>=0);
  if (!op.eligible) return 'excluded';
  const cutoff=op.deadlineAt+op.graceMs;
  if (asOf<cutoff) return 'pending';
  const matching=events.filter(event=>event.scope===op.scope && event.operationID===op.id &&
    event.definitionVersion===op.definitionVersion && event.source===op.authoritySource &&
    event.trusted===true && event.kind==='terminal' && Number.isSafeInteger(event.receivedAt) &&
    event.receivedAt>=0 && event.receivedAt<=cutoff);
  const deliveries=new Map(),revisions=new Map();
  for (const event of matching) {
    if (!event.eventID || !event.payloadHash || !Number.isSafeInteger(event.revision) || event.revision<1) return 'unknown';
    const content=JSON.stringify([event.payloadHash,event.revision,event.state,event.completedAt]);
    if (deliveries.has(event.eventID) && deliveries.get(event.eventID)!==content) return 'unknown';
    deliveries.set(event.eventID,content);
    const fact=JSON.stringify([event.state,event.completedAt]);
    if (revisions.has(event.revision) && revisions.get(event.revision).fact!==fact) return 'unknown';
    revisions.set(event.revision,{fact,event});
  }
  if (!revisions.size) return 'unknown';
  const latest=revisions.get(Math.max(...revisions.keys())).event;
  if (latest.state==='rejected') return 'bad';
  if (latest.state!=='completed' || !Number.isSafeInteger(latest.completedAt) ||
      latest.completedAt<op.acceptedAt || latest.completedAt>latest.receivedAt) return 'unknown';
  return latest.completedAt<=op.deadlineAt?'good':'bad';
}

export function report(operations,events,{definitionVersion,start,end,asOf}) {
  assert(definitionVersion && [start,end,asOf].every(Number.isSafeInteger));
  assert(start>=0 && end>start && asOf>=0);
  const unique=new Map();
  for (const op of operations) {
    validate(op);
    if (op.definitionVersion!==definitionVersion) continue;
    const key=identity(op);
    if (unique.has(key)) assert.equal(immutable(unique.get(key)),immutable(op),'Conflicting population');
    else unique.set(key,op);
  }
  const counts={good:0,bad:0,unknown:0,pending:0,excluded:0};
  for (const op of unique.values()) {
    if (op.deadlineAt>=start && op.deadlineAt<end) counts[classify(op,events,asOf)]++;
  }
  const valid=counts.good+counts.bad+counts.unknown;
  return {...counts,valid,lower:valid?counts.good/valid:null,
    upper:valid?(counts.good+counts.unknown)/valid:null,
    coverage:valid?(counts.good+counts.bad)/valid:null};
}
