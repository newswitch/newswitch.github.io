import test from 'node:test';
import assert from 'node:assert/strict';
import {decisionKey, keyFields, expiry, cachedDecision, settle} from './contracts.mjs';

const input = {
  tenant:'tenant-a', subject:'subject-a', credentialGeneration:'session-1',
  action:'read', resource:'order:42', contextHash:'context-1',
  policyVersion:'policy-7', routeSemanticsVersion:'route-3',
};

test('same trusted dimensions yield the same key', () => {
  assert.equal(decisionKey(input), decisionKey({...input}));
});
for (const field of keyFields) {
  test(`cache isolated by ${field}`, () => {
    assert.notEqual(decisionKey(input), decisionKey({...input,[field]:`${input[field]}-new`}));
  });
}
test('missing trusted field is rejected', () => {
  assert.throws(()=>decisionKey({...input,tenant:''}), TypeError);
});
test('structured tuple preserves field boundaries', () => {
  const first = {...input,tenant:'ab',subject:'c'};
  const second = {...input,tenant:'a',subject:'bc'};
  assert.notEqual(decisionKey(first),decisionKey(second));
});
test('expiry takes earliest supported boundary', () => {
  assert.equal(expiry(1000,2500,4000,1000),2000);
  assert.equal(expiry(1000,1500,4000,1000),1500);
  assert.equal(expiry(1000,2500,1200,1000),1200);
});
test('decision is unavailable exactly at expiry', () => {
  const entry = {key:decisionKey(input),expiresAt:2000,result:'allow'};
  assert.equal(cachedDecision(entry,input,1999),'allow');
  assert.equal(cachedDecision(entry,input,2000),undefined);
});
test('system error is not an authorization cache result', () => {
  const entry = {key:decisionKey(input),expiresAt:2000,result:'error'};
  assert.equal(cachedDecision(entry,input,1000),undefined);
});
test('cancelled stream cannot be continued by late callback', () => {
  assert.equal(settle(settle('waiting','cancelled'),'continued'),'cancelled');
});
test('timed out stream cannot be continued by late callback', () => {
  assert.equal(settle(settle('waiting','timed_out'),'continued'),'timed_out');
});
test('incremental UTF-8 decoder preserves split characters', () => {
  const bytes = new TextEncoder().encode('你好');
  assert.equal(bytes.length,6);
  const decoder = new TextDecoder('utf-8',{fatal:true});
  const first = decoder.decode(bytes.slice(0,2),{stream:true});
  const second = decoder.decode(bytes.slice(2),{stream:true});
  assert.equal(first+second+decoder.decode(),'你好');
});
