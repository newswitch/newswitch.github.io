// Pure teaching contracts. No gateway/SDK, authentication or network code.
export const keyFields = Object.freeze([
  'tenant', 'subject', 'credentialGeneration', 'action', 'resource',
  'contextHash', 'policyVersion', 'routeSemanticsVersion',
]);

export function decisionKey(input) {
  const values = keyFields.map(field => {
    if (typeof input[field] !== 'string' || input[field].length === 0) {
      throw new TypeError(`Missing trusted field: ${field}`);
    }
    return input[field];
  });
  // Input is already normalized by a trusted caller. This is not authentication.
  return JSON.stringify([1, ...values]);
}

export function expiry(now, credentialExpiry, decisionExpiry, maxTTL) {
  if (![now, credentialExpiry, decisionExpiry, maxTTL].every(Number.isFinite) || maxTTL < 0) {
    throw new TypeError('Invalid teaching time budget');
  }
  return Math.min(credentialExpiry, decisionExpiry, now + maxTTL);
}

export function cachedDecision(entry, input, now) {
  if (!Number.isFinite(now) || !Number.isFinite(entry.expiresAt)) return undefined;
  if (entry.key !== decisionKey(input) || now >= entry.expiresAt) return undefined;
  return ['allow', 'deny'].includes(entry.result) ? entry.result : undefined;
}

const terminals = new Set(['continued', 'denied', 'timed_out', 'cancelled']);
export function settle(current, requested) {
  if (terminals.has(current)) return current;
  if (current !== 'waiting' || !terminals.has(requested)) throw new TypeError('Invalid transition');
  return requested;
}
