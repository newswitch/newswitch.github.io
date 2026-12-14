import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createHmac} from 'node:crypto';
import {compile} from '@mdx-js/mdx';
import yaml from 'js-yaml';

const root = fileURLToPath(new URL('../../', import.meta.url));
const args = process.argv.slice(2);
assert(args.length === 0 || (args.length === 2 && args[0] === '--python'),
  'Usage: node scripts/checks/verify-observability-products-articles.mjs [--python /path/to/python]');
const python = args[1] ?? 'python';
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8').replaceAll('\r\n', '\n');
const sections = {skywalking:6, victoriametrics:6, 'alert-notifications':4};
const parsed = [];
let pages = 0, answers = 0, diagrams = 0, yamlBlocks = 0, jsonBlocks = 0;
for (const [section, count] of Object.entries(sections)) {
  const base = `docs/sre/observability/${section}`;
  const category = JSON.parse(read(`${base}/_category_.json`));
  assert.equal(category.collapsed, true);
  assert.equal(category.link.type, 'doc');
  const files = fs.readdirSync(path.join(root, base)).filter(file => file.endsWith('.md')).sort();
  assert.equal(files.length, count, base);
  assert.equal(category.link.id, `sre/observability/${section}/${files[0].slice(3, -3)}`);
  for (const file of files) {
    const name = `${base}/${file}`;
    const source = read(name);
    const front = source.match(/^---\n([\s\S]*?)\n---\n/);
    assert(front, name);
    const metadata = yaml.load(front[1]);
    const body = source.slice(front[0].length);
    const prose = body.replace(/^```[^\n]*\n[\s\S]*?\n```/gm, '');
    const position = Number(file.slice(0, 2));
    assert.equal(metadata.sidebar_position, position, name);
    assert.equal(position, files.indexOf(file), name);
    assert(metadata.sidebar_label.startsWith(`${String(position).padStart(2, '0')}. `), name);
    assert.equal(prose.match(/^# (.+)$/m)?.[1], metadata.title, name);
    assert.equal((prose.match(/^# /gm) ?? []).length, 1, name);
    assert(metadata.description && metadata.tags.length, name);
    assert(!/面试|岗位职责|根据截图|一眼找到|网站与本地|\bTODO\b/u.test(prose), name);
    if (position > 0) {
      const questions = [...prose.matchAll(/^\*\*问题：[\s\S]*?\*\*\n\n(答案：[^\n]+)/gm)];
      assert(questions.length >= 3, `${name}: explicit answers`);
      answers += questions.length;
      assert.match(body, /https:\/\/(?:skywalking\.apache\.org|docs\.victoriametrics\.com|prometheus\.io|open\.dingtalk\.com)/, name);
    }
    for (const block of body.matchAll(/^```(yaml|json)\n([\s\S]*?)\n```/gm)) {
      const value = block[1] === 'json' ? JSON.parse(block[2]) : yaml.load(block[2]);
      parsed.push({name, value});
      if (block[1] === 'yaml') yamlBlocks++;
      else jsonBlocks++;
    }
    diagrams += (body.match(/^```mermaid/gm) ?? []).length;
    await compile(body, {format:'mdx'});
    pages++;
  }
}
assert.equal(pages, 16);
assert.equal(answers, 39);
assert.equal(diagrams, 3);
assert.equal(jsonBlocks, 2);
const sw = yaml.load(read('examples/observability/skywalking-lab/compose.yaml'));
const vm = yaml.load(read('examples/observability/victoriametrics-lab/compose.yaml'));
const horizon = yaml.load(read('examples/observability/skywalking-lab/horizon.yaml'));
const scrape = yaml.load(read('examples/observability/victoriametrics-lab/prometheus.yml'));
assert.deepEqual(parsed.find(b => b.value.services?.oap).value, sw);
assert.deepEqual(parsed.find(b => b.value.services?.victoriametrics).value, vm);
assert.deepEqual(parsed.find(b => b.value.scrape_configs).value, scrape);
assert.equal(sw.services.oap.image, 'apache/skywalking-oap-server:11.1.0');
assert.equal(sw.services.ui.image, 'ghcr.io/apache/skywalking-horizon-ui:1.1.0');
assert.equal(sw.services.ui.environment.HORIZON_ADMIN_HASH, '${HORIZON_ADMIN_HASH:?Set an Argon2id hash before startup}');
assert.deepEqual(sw.services.ui.volumes, ['./horizon.yaml:/app/horizon.yaml:ro']);
assert(!JSON.stringify(sw).includes('SW_OAP_ADDRESS'));
assert.equal(horizon.server.port, 8081);
assert.equal(horizon.oap.queryUrl, 'http://oap:12800');
assert.equal(horizon.oap.adminUrl, 'http://oap:17128');
assert.equal(horizon.oap.traceql.url, '');
assert.equal(horizon.auth.local.users[0].passwordHash, '${HORIZON_ADMIN_HASH}');
assert.equal(horizon.auth.local.users[0].username, 'learner');
assert.equal(horizon.rbac.enabled, true);
assert.equal(horizon.ai.enabled, false);
assert.equal(horizon.mcp.enabled, false);
assert.equal(vm.services.victoriametrics.image, 'victoriametrics/victoria-metrics:v1.158.0');
assert.equal(vm.services.vmagent.image, 'victoriametrics/vmagent:v1.158.0');
assert(vm.services.vmagent.command.includes('-remoteWrite.url=http://victoriametrics:8428/api/v1/write'));
assert(vm.services.vmagent.command.includes('-remoteWrite.tmpDataPath=/vmagent-queue'));
assert(vm.services.vmagent.command.includes('-remoteWrite.maxDiskUsagePerURL=1GB'));
assert(vm.services.vmagent.volumes.includes('vmagent-queue:/vmagent-queue'));
for (const compose of [sw, vm]) {
  for (const service of Object.values(compose.services)) {
    assert(!/:latest$|:main$|rc[0-9]/.test(service.image));
    for (const port of service.ports ?? []) assert(port.startsWith('127.0.0.1:'), port);
  }
}
const tests = spawnSync(python, ['-B', '-m', 'unittest', 'discover', '-s',
  'examples/observability/notification-contract', '-p', 'test_*.py', '-v'],
{cwd:root, encoding:'utf8', timeout:30000, windowsHide:true});
assert.equal(tests.status, 0, tests.error?.message ?? tests.stderr);
assert.match(tests.stderr, /Ran 13 tests/);
const probe = spawnSync(python, ['-B', '-c',
  'import sys,json; sys.path.insert(0,"examples/observability/notification-contract"); '
  + 'from contract import dingtalk_signature,robot_payload; '
  + 'p=json.load(open("examples/observability/notification-contract/alertmanager-payload.json",encoding="utf-8")); '
  + 'print(json.dumps({"version":list(sys.version_info[:2]),"signature":dingtalk_signature(1700000000000,"SEC_SYNTHETIC_NOT_A_SECRET"),'
  + '"dingtalk":robot_payload("dingtalk",p),"wecom":robot_payload("wecom",p)}))'],
{cwd:root, encoding:'utf8', timeout:30000, windowsHide:true});
assert.equal(probe.status, 0, probe.error?.message ?? probe.stderr);
const result = JSON.parse(probe.stdout);
assert(result.version[0] === 3 && result.version[1] >= 11, 'Python 3.11+ required');
const signature = createHmac('sha256', 'SEC_SYNTHETIC_NOT_A_SECRET')
  .update('1700000000000\nSEC_SYNTHETIC_NOT_A_SECRET').digest('base64');
assert.equal(result.signature, signature);
assert.equal(result.signature, 'PHcoLxCOuDMcYmFAB3krT2OjJN2pwm979EqnkE7WBKE=');
assert.deepEqual(result.dingtalk.at, {isAtAll:false});
assert(!('at' in result.wecom));
assert.equal(result.dingtalk.text.content, result.wecom.text.content);
assert.match(result.wecom.text.content, /group=firing firing=1 resolved=1 truncated=2/);
assert.equal((2000 * 12 * 0.1 * 600 * 86400 / 1024 ** 3).toFixed(2), '115.87');
assert.equal(2 * 1800, 3600);
assert.equal(3600 / (6 - 2), 900);
assert.equal(1_000_000 * 86400 / 15, 5_760_000_000);
assert.equal(1_000_000 * 86400 / 5, 17_280_000_000);
assert.equal((20 - 10) * 600, 6000);
console.log(JSON.stringify({pages, explicitAnswers:answers, diagrams, yamlBlocks, jsonBlocks,
  pythonTests:13, signatureCrossChecked:true,
  boundary:'Offline MDX/YAML/JSON/contracts/arithmetic only. No Docker/agents/backends, network sends, real credentials, HA/restore/performance or visual rendering.'}, null, 2));
