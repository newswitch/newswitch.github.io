import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {visibleCommittedVersion, coversRecoveryInterval, mavenReleasePath, backupRecordIssues} from './models.mjs';

const versions = [{commitTs:80, value:100}, {commitTs:120, value:90}];
test('snapshot at 100 sees committed 80', () => assert.equal(visibleCommittedVersion(versions, 100).value, 100));
test('snapshot at 130 sees committed 120', () => assert.equal(visibleCommittedVersion(versions, 130).value, 90));
test('before first committed version returns no version', () => assert.equal(visibleCommittedVersion(versions, 70), null));
test('unsorted input is copied and equality is visible', () => {
  const reversed = versions.slice().reverse();
  assert.equal(visibleCommittedVersion(reversed, 120).value, 90);
  assert.equal(reversed[0].commitTs, 120);
});
test('continuous recovery coverage', () => assert(coversRecoveryInterval(0, 30, [[20,40],[0,10],[10,20]])));
test('recent log upper bound does not fill a gap', () => assert.equal(coversRecoveryInterval(0, 30, [[0,10],[20,40]]), false));
test('overlap is permitted in coverage calculation', () => assert(coversRecoveryInterval(0, 30, [[0,20],[10,30]])));
test('baseline itself needs no log interval', () => assert(coversRecoveryInterval(10, 10, [])));
test('invalid recovery target is rejected', () => assert.throws(() => coversRecoveryInterval(20, 10, [])));
test('release jar path', () => assert.equal(mavenReleasePath('com.example','order-client','1.2.3'),
  'com/example/order-client/1.2.3/order-client-1.2.3.jar'));
test('classifier and extension path', () => assert.equal(mavenReleasePath('com.example','order-client','1.2.3','jar','sources'),
  'com/example/order-client/1.2.3/order-client-1.2.3-sources.jar'));
test('snapshot is deliberately unsupported', () => assert.throws(() => mavenReleasePath('com.example','order-client','1.2.3-SNAPSHOT')));
const record = JSON.parse(fs.readFileSync(new URL('../../automation/nexus/recovery-manifest.example.json', import.meta.url), 'utf8'));
test('record does not pretend restore succeeded', () => assert.deepEqual(backupRecordIssues(record), ['restore not verified']));
test('mismatched blob record is visible', () => {
  const copy = structuredClone(record);
  copy.blob_stores[0].set_id = 'another-record';
  assert(backupRecordIssues(copy).includes('missing or mismatched record'));
});
test('consistent subset remains only a metadata check', () => {
  const copy = structuredClone(record);
  copy.restore_verified = true;
  assert.deepEqual(backupRecordIssues(copy), []);
});
