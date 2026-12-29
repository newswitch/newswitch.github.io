import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import yaml from 'js-yaml';
import {compile} from '@mdx-js/mdx';
import {docIdFromSource} from '../../src/data/domains.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const training = 'docs/ai-systems/training/job-lifecycle';
const agent = 'docs/automation/platform/kagent';
let built = false, bash;
const args = process.argv.slice(2);
for (let i=0;i<args.length;i++) {
  if (args[i] === '--built') built=true;
  else if (args[i] === '--bash') {bash=args[++i];assert(bash && !bash.startsWith('--'),'Missing Bash');}
  else throw new Error(`Unknown option: ${args[i]}`);
}
const parsed=spawnSync(process.execPath,[
  'scripts/checks/verify-learning-modules.mjs',training,agent,
  ...(built?['--built']:[]),...(bash?['--bash',bash]:[]),
],{cwd:root,encoding:'utf8',timeout:120000,maxBuffer:1024*1024});
assert.equal(parsed.status,0,parsed.error??parsed.stdout+parsed.stderr);
const generic=JSON.parse(parsed.stdout);
assert.equal(generic.pages,12);assert.equal(generic.answeredQuestions,24);
assert.equal(generic.yamlBlocks,9);assert.equal(generic.jsonBlocks,1);

const read=file=>fs.readFileSync(path.join(root,file),'utf8').replaceAll('\r\n','\n');
const configs=file=>[...read(file).matchAll(/^```yaml\n([\s\S]*?)\n```/gm)].map(block=>yaml.load(block[1]));
const [harness,template,instance]=configs(`${agent}/03-Harness模板Agent与会话版本.md`);
assert.deepEqual([harness.kind,template.kind,instance.kind],['Harness','AgentTemplate','Agent']);
for (const value of [harness,template,instance]) {
  assert.equal(value.apiVersion,'api.kagent.dev/v1alpha3');
  assert.equal(value.metadata.namespace,'kagent');
}
assert.deepEqual(harness.spec.kagent,{});
assert(/^registry\.example\.invalid\/.*@sha256:0{64}$/.test(harness.spec.workload.image));
assert.equal(harness.spec.substrate.workerPoolRef.name,'kagent-default');
assert.equal(harness.spec.substrate.snapshotPolicy.location,'s3://reviewed-snapshots/kagent/');
assert.equal(template.spec.modelConfig.name,'reviewed-model');
assert.equal(instance.spec.template.ref.name,template.metadata.name);
assert.equal(instance.spec.harnessRef.name,harness.metadata.name);

const [remote,readerBinding]=configs(`${agent}/04-MCP工具发现传输与权限边界.md`);
assert.equal(remote.apiVersion,'api.kagent.dev/v1alpha3');
assert.equal(remote.kind,'RemoteMCPServer');
assert(remote.spec.description);
assert.equal(remote.spec.protocol,'STREAMABLE_HTTP');
assert.equal(remote.spec.timeout,'10s');
assert.equal(new URL(remote.spec.url).hostname,'infra-readonly.ops-read.svc.cluster.local');
const readTool=readerBinding.tools[0].mcp;
assert.deepEqual(readTool.server,{kind:'RemoteMCPServer',name:remote.metadata.name});
assert.deepEqual(readTool.tools,['list_training_pods','query_training_metrics']);
assert.equal(readTool.requireApproval,false);

const [identity,role,binding,approval]=configs(`${agent}/05-只读诊断审批与工具审计.md`);
assert.equal(identity.kind,'ServiceAccount');
assert.equal(identity.metadata.namespace,'ops-read');
assert.equal(role.kind,'Role');assert.equal(role.metadata.namespace,'training');
assert.deepEqual(role.rules,[{apiGroups:[''],resources:['pods','events'],verbs:['get','list','watch']}]);
assert.equal(binding.kind,'RoleBinding');assert.equal(binding.metadata.namespace,'training');
assert.deepEqual(binding.subjects,[{kind:'ServiceAccount',name:identity.metadata.name,namespace:identity.metadata.namespace}]);
assert.deepEqual(binding.roleRef,{apiGroup:'rbac.authorization.k8s.io',kind:'Role',name:role.metadata.name});
assert.equal(approval.tools[0].mcp.requireApproval,true);
assert.deepEqual(approval.tools[0].mcp.tools,['request_node_maintenance']);
assert.deepEqual(approval.tools[0].mcp.server,{kind:'RemoteMCPServer',name:'infra-actions'});

const checkpoint=JSON.parse(read(`${training}/02-计划维护Checkpoint预算与安全退出.md`).match(/^```json\n([\s\S]*?)\n```/m)[1]);
assert.equal(checkpoint.manifest_state,'committed');
assert.equal(checkpoint.expected_shards,8);assert.equal(checkpoint.verified_shards,8);
assert.equal(checkpoint.world_size,8);assert.equal(checkpoint.run_id,'run-a');
assert.equal(checkpoint.data_cursor,'dataset-v3:cursor-1000');
assert(read(`${training}/02-计划维护Checkpoint预算与安全退出.md`).includes('不能把 world size 当作固定文件数'));
assert(read(`${agent}/04-MCP工具发现传输与权限边界.md`).includes('空列表或省略列表会暴露服务器提供的全部工具'));
assert(read(`${agent}/06-观测快照恢复升级与故障定位.md`).includes('不是训练框架 Checkpoint'));
let arithmeticChecks=0;
const eq=(a,b)=>{assert.equal(a,b);arithmeticChecks++;};
eq(512/8,64);eq(15+10+512/8+8+30,127);assert(127>120);
eq(16*512,8192);eq(16*512/16,512);eq(20*2,40);
const offline=spawnSync(process.execPath,['--test','--test-reporter=tap',
  'examples/ai-systems/training-lifecycle-contracts/restore.test.mjs'],{
  cwd:root,encoding:'utf8',timeout:30000,maxBuffer:1024*1024,
});
assert.equal(offline.status,0,offline.error??offline.stdout+offline.stderr);
assert(/# tests 17\b/.test(offline.stdout),offline.stdout);

const changed=[
  ['docs/ai-systems/training/00-分布式训练学习路线.md','串联计划维护、Checkpoint预算'],
  ['docs/gpu/bare-metal-fleet/07-GPU节点自动隔离修复重新入池与RMA判定.md','设备重新入池与应用正确续训是不同门禁'],
  ['docs/automation/00-自动化工程学习路线.md','人工审批和会话恢复'],
  ['docs/automation/platform/ops-agents/00-运维Agent技术学习路线.md','不将 kagent 的 Actor 快照当训练 Checkpoint'],
  ['docs/cloud-native/kubernetes/ai-native/03-Kubernetes-AI基础设施架构.md','Session 与 Substrate 运行状态有明确分工'],
];
const routes=built?JSON.parse(read('.docusaurus/globalData.json'))['docusaurus-plugin-content-docs']
  .default.versions.flatMap(version=>version.docs):[];
const plain=html=>html.replace(/<[^>]*>/g,'').replace(/&#x([\da-f]+);/gi,(_,n)=>String.fromCodePoint(parseInt(n,16)))
  .replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n))).replace(/&amp;/g,'&').replace(/\s+/g,'');
for (const [file,phrase] of changed) {
  const source=read(file);assert(source.includes(phrase),file);
  await compile(source.slice(source.indexOf('\n---\n')+5),{format:'mdx'});
  if (built) {
    const route=routes.find(item=>item.id===docIdFromSource(file.slice(5)));assert(route,file);
    const output=path.resolve(root,'build',decodeURIComponent(route.path).replace(/^\//,''),'index.html');
    assert(output.startsWith(path.join(root,'build')+path.sep));
    const main=fs.readFileSync(output,'utf8').match(/<main\b[\s\S]*?<\/main>/)?.[0];assert(main,file);
    assert(plain(main).includes(phrase.replace(/\s+/g,'')),`Stale parent page: ${file}`);
  }
}
if (built) {
  const index=fs.readdirSync(path.join(root,'build')).filter(file=>/^search-index.*\.json$/.test(file))
    .map(file=>JSON.stringify(JSON.parse(read(`build/${file}`)))).join('\n');
  for (const base of [training,agent]) for (const file of fs.readdirSync(path.join(root,base)).filter(file=>file.endsWith('.md'))) {
    const meta=yaml.load(read(`${base}/${file}`).match(/^---\n([\s\S]*?)\n---\n/)[1]);
    assert(index.includes(meta.title),`Missing search title: ${meta.title}`);
  }
}
console.log(JSON.stringify({...generic,relatedPages:changed.length,arithmeticChecks,offlineTests:17,
  boundary:'Static article/MDX/answer/config/text checks and 17 Node-standard-library in-memory teaching tests. Optional Bash parses only. Does not run article commands, access clusters/models/MCP, validate product schemas, verify real checkpoint hashes/resharding, authorize actual users, deploy, restore, fault-inject, benchmark or certify visual layout.'},null,2));
