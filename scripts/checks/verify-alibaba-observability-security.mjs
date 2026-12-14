import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import yaml from 'js-yaml';

const root = fileURLToPath(new URL('../../', import.meta.url));
const groups = ['sls','arms','waf','anti-ddos','kms'];
const bases = groups.map(group => `docs/cloud-native/public-cloud/alibaba-cloud/${group}`);
const extra = process.argv.slice(2);
for (let i=0; i<extra.length; i++) {
  if (extra[i] === '--built') continue;
  if (extra[i] === '--bash') { assert(extra[i+1], 'Missing Bash path'); i++; continue; }
  throw new Error(`Unknown option: ${extra[i]}`);
}
const checked = spawnSync(process.execPath, ['scripts/checks/verify-learning-modules.mjs', ...bases, ...extra], {
  cwd:root, encoding:'utf8', timeout:120000, maxBuffer:8 * 1024 * 1024,
});
assert.equal(checked.status, 0, checked.error ?? checked.stdout + checked.stderr);
const generic = JSON.parse(checked.stdout);
assert.equal(generic.pages, 21);
assert.equal(generic.answeredQuestions, 57);
const sources = new Map();
for (const base of bases) {
  const category = JSON.parse(fs.readFileSync(path.join(root,base,'_category_.json'),'utf8'));
  assert.equal(category.collapsed,true);
  for (const file of fs.readdirSync(path.join(root,base)).filter(name => name.endsWith('.md'))) {
    sources.set(`${base}/${file}`,fs.readFileSync(path.join(root,base,file),'utf8').replaceAll('\r\n','\n'));
  }
}
const content = fragment => {
  const entries = [...sources].filter(([file])=>file.endsWith(fragment));
  assert.equal(entries.length,1,fragment);
  return entries[0][1];
};
const deployment = content('02-Java-Kubernetes与OpenTelemetry接入.md');
const configs = [...deployment.matchAll(/^```yaml\n([\s\S]*?)\n```/gm)].map(match=>yaml.load(match[1]));
assert.equal(configs.length,2);
const labels = configs[0].spec.template.metadata.labels;
assert.equal(labels.armsPilotAutoEnable,'on');
assert.equal(labels['aliyun.com/app-language'],'java');
const collector = configs[1];
assert.equal(collector.receivers.otlp.protocols.grpc.endpoint,'127.0.0.1:4317');
assert.equal(collector.exporters['otlp/arms'].tls.insecure,false);
assert.equal(collector.exporters['otlp/arms'].headers.Authentication,'${env:ARMS_TOKEN}');
assert.equal(collector.exporters['otlp/arms'].endpoint,'${env:ARMS_OTLP_GRPC_ENDPOINT}');
assert.deepEqual(collector.service.pipelines.traces.processors,['memory_limiter','batch']);
assert(deployment.includes('不是通用于所有 ARMS 历史端点'));
assert(deployment.includes('-Dotel.javaagent.configuration-file='));

let arithmeticChecks = 0;
const same = (actual,expected) => {assert.equal(actual,expected);arithmeticChecks++;};
const statuses = [200,200,200,200,200,200,200,200,503,503];
same(statuses.filter(status=>status>=500 && status<600).length,2);
same(100*2/statuses.length,20);
same(0.125*1000,125);
same(10*1024/(10-8),5120);
same(100*30,3000);
same(20*60*8,9600);
same(9600/(12-8),2400);
same(1000*10/100,100);
same(Math.round(100/(100+90)*10000)/100,52.63);
same((990*20+10*2000)/1000,39.8);
same(100*30,3000);
same(Math.round(1e9/8/1500),83333);
same(Math.round(1e9/8/64),1953125);
same(200*60,12000);
const fixture = JSON.parse(content('02-LoongCollector采集解析加工与可靠性.md').match(/```json\n([\s\S]*?)\n```/)[1]);
same(Number(fixture.input.status),fixture.expected.status);
same(Number(fixture.input.duration_s)*1000,fixture.expected.duration_ms);
const sqlPage = content('03-索引查询SQL告警与CLI.md');
assert(sqlPage.includes('nullif(count(*), 0)'));
assert(sqlPage.includes('approx_percentile(duration_ms, 0.99)'));
assert(sqlPage.includes('--logstore=') && sqlPage.includes('--from_time=') && sqlPage.includes('--to_time='));
const tlsPage = content('03-日志容量变更恢复与故障排查.md');
assert(tlsPage.includes('-verify_hostname') && tlsPage.includes('-verify_return_error'));
const backup = content('03-状态备份恢复审计与故障排查.md');
assert(backup.includes('密钥材料由关联 HSM 集群的备份负责'));
assert(backup.includes('元数据') && backup.includes('历史备份'));
const intro = fs.readFileSync(path.join(root,'docs/cloud-native/public-cloud/alibaba-cloud/00-阿里云运维学习路线.md'),'utf8');
for (const group of groups) assert(intro.includes(`./${group}/00-`),`Missing product entry: ${group}`);
console.log(JSON.stringify({...generic, arithmeticChecks,
  boundary:'Generic metadata/MDX/answer/JSON/YAML and optional Bash syntax checks plus finite teaching arithmetic and local configuration contracts. No cloud API, credential read, collector/agent startup, network request, protection rule change, key/secret operation, restore, benchmark or attack traffic is executed. Not product-schema or runtime certification.'},null,2));
