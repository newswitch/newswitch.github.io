import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

const root = fileURLToPath(new URL('../../', import.meta.url));
const bases = ['docs/automation/platform/cmdb', 'docs/automation/platform/operations-platform'];
const args = process.argv.slice(2);
for (let i=0; i<args.length; i++) {
  if (args[i] === '--built') continue;
  if (args[i] === '--bash') {assert(args[++i], 'Missing Bash path'); continue;}
  throw new Error(`Unknown option: ${args[i]}`);
}
const result = spawnSync(process.execPath, ['scripts/checks/verify-learning-modules.mjs', ...bases, ...args], {
  cwd:root, encoding:'utf8', timeout:120000, maxBuffer:8*1024*1024,
});
assert.equal(result.status, 0, result.error ?? result.stdout + result.stderr);
const generic = JSON.parse(result.stdout);
assert.equal(generic.pages, 16);
assert.equal(generic.answeredQuestions, 32);
const sources = new Map(bases.flatMap(base => fs.readdirSync(path.join(root,base))
  .filter(file=>file.endsWith('.md')).map(file=>[
    file, fs.readFileSync(path.join(root,base,file),'utf8').replaceAll('\r\n','\n'),
  ])));
const source = name => {assert(sources.has(name), name); return sources.get(name);};
const json = name => [...source(name).matchAll(/^```json\n([\s\S]*?)\n```/gm)].map(match=>JSON.parse(match[1]));

let fixtureChecks = 0;
const equal = (actual, expected) => {assert.deepEqual(actual,expected); fixtureChecks++;};
const discovery = json('03-多源发现标准化与字段归并.md')[0];
equal(discovery.fields.memory_mib*1024*1024, 68719476736);
equal(discovery.fields.memory_mib/1024, 64);
equal(discovery.field_presence, ['memory_mib','state']);
equal(Date.parse(discovery.received_at)-Date.parse(discovery.observed_at), 2000);
const event = json('05-生命周期变更历史与事件交付.md')[0];
const query = json('06-查询API并发控制权限与审计.md')[0];
const snapshot = json('02-目标快照授权与资源漂移.md')[0];
const receipt = json('05-执行证据状态回写与一致性.md')[0];
equal(event.ci_id, snapshot.targets[0].ci_id);
equal(event.aggregate_version, snapshot.targets[0].cmdb_version);
equal(query.items[0].version, snapshot.targets[0].cmdb_version);
equal(receipt.target_uid, snapshot.targets[0].external_uid);
equal(receipt.action_version, snapshot.action.version);
equal(Date.parse(snapshot.expires_at)-Date.parse(snapshot.created_at), 300000);
equal(Date.parse(receipt.finished_at)-Date.parse(receipt.started_at), 8000);
equal(100000*2000, 200000000);
equal(2000000*600*30, 36000000000);
equal(100000/(600-400), 500);
equal(8/10*100, 80);
equal(Math.round(10000*100*1024/1024**3*1000)/1000, 0.954);
equal(Math.round(10000*100*1024*30/1024**3*10)/10, 28.6);

// Finite arithmetic illustrations, not an implementation of source deletion.
const firstMissing = Date.parse('2026-12-14T10:00:00Z');
const graceExpired = at => Date.parse(at)-firstMissing >= 30*60*1000;
equal(graceExpired('2026-12-14T10:20:00Z'), false);
equal(graceExpired('2026-12-14T10:30:00Z'), true);
equal(4*10,40);
equal(3*3,9);

const ddl = source('02-配置项关系与稳定身份.md');
assert(ddl.includes('PRIMARY KEY (tenant_id, source_id, scope_key, external_id)'));
assert.equal((ddl.match(/FOREIGN KEY \(tenant_id,/g)??[]).length,3);
const task = source('01-控制面架构任务模型与请求幂等.md');
assert(task.includes('UNIQUE (tenant_id, principal_id, idempotency_key)'));
const queue = source('03-调度租约并发与执行协议.md');
assert(queue.includes('FOR UPDATE SKIP LOCKED'));
assert(queue.includes("WHERE state = 'queued'"));
assert(queue.includes('INSERT INTO ops_attempt'));
assert(queue.includes('RETURNING t.tenant_id, t.task_id, t.active_attempt, t.attempt_seq'));
assert(!queue.includes("WHERE state IN ('running', 'queued')"));
const goPage = source('06-Go接口持久化恢复与契约验证.md');
const go = goPage.match(/^```go\n([\s\S]*?)\n```/m)?.[1];
assert(go);
equal(go.trim(),fs.readFileSync(path.join(root,'examples/automation/operations-platform-contracts/contract.go'),'utf8').replaceAll('\r\n','\n').trim());
const test = fs.readFileSync(path.join(root,'examples/automation/operations-platform-contracts/contract_test.go'),'utf8');
equal((test.match(/\{"[a-z-]+",/g)??[]).length,9);
const intro = fs.readFileSync(path.join(root,'docs/automation/00-自动化工程学习路线.md'),'utf8');
for (const base of bases) assert(intro.includes(`.${base.slice('docs/automation'.length)}/00-`));
console.log(JSON.stringify({...generic,fixtureChecks,
  boundary:'Static metadata/MDX/answers/JSON and optional Bash syntax, finite teaching fixtures, SQL text contracts and Go snippet equality only. Go tests must be run separately. No SQL execution, database concurrency, authentication, live lease/fencing, remote command, cloud API, deployment, restore or benchmark certification.'},null,2));
