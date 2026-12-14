import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import yaml from 'js-yaml';
import {compile} from '@mdx-js/mdx';
import {docIdFromSource} from '../../src/data/domains.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const base='docs/sre/reliability/business-sli';
const examples='examples/observability/business-sli';
let built=false,bash;
const args=process.argv.slice(2);
for(let i=0;i<args.length;i++) {
  if(args[i]==='--built') built=true;
  else if(args[i]==='--bash') {bash=args[++i];assert(bash && !bash.startsWith('--'),'Missing Bash');}
  else throw new Error(`Unknown option: ${args[i]}`);
}
const parsed=spawnSync(process.execPath,['scripts/checks/verify-learning-modules.mjs',base,
  ...(built?['--built']:[]),...(bash?['--bash',bash]:[])],{
  cwd:root,encoding:'utf8',timeout:120000,maxBuffer:1024*1024,
});
assert.equal(parsed.status,0,parsed.error??parsed.stdout+parsed.stderr);
const generic=JSON.parse(parsed.stdout);
assert.equal(generic.pages,8);assert.equal(generic.answeredQuestions,23);
assert.equal(generic.yamlBlocks,1);assert.equal(generic.jsonBlocks,2);
const read=file=>fs.readFileSync(path.join(root,file),'utf8').replaceAll('\r\n','\n');
const block=(file,lang)=>read(file).match(new RegExp('^```'+lang+'\\n([\\s\\S]*?)\\n```','m'))[1];
assert.equal(block(`${base}/04-判定账本物化统计与SQL计算.md`,'sql').trim(),read(`${examples}/cohort-example.sql`).trim());
const sql=read(`${examples}/cohort-example.sql`);
for(const text of ['LEFT JOIN decisions','COALESCE(d.outcome, \'unknown\')',
  'p.deadline_at < x.window_end',"interval '30 seconds'",'NULLIF(valid, 0)']) assert(sql.includes(text),text);
assert.equal(block(`${base}/05-Prometheus指标窗口与业务告警.md`,'yaml').trim(),read(`${examples}/business-sli.rules.yaml`).trim());
const rules=yaml.load(read(`${examples}/business-sli.rules.yaml`)).groups[0].rules;
assert.equal(rules.filter(item=>item.record).length,4);
assert.equal(rules.filter(item=>item.alert).length,4);
assert(!rules.some(item=>/\brate\(/.test(item.expr)),'Window Gauges must not use rate');
const burn=rules.find(item=>item.alert==='AsyncBusinessKnownBadFastBurn');
for(const text of ['window="1h"','window="5m"','14.4 * 0.001','>= 1000',
  'time() - biz_slo_snapshot_generated_timestamp_seconds <= 120']) assert(burn.expr.includes(text),text);
assert.equal(burn.for,'2m');
assert(rules.find(item=>item.alert==='AsyncBusinessSnapshotMissing').expr.startsWith('absent('));
const ruleTest=yaml.load(read(`${examples}/business-sli.test.yaml`));
assert.deepEqual(ruleTest.rule_files,['business-sli.rules.yaml']);
assert.equal(ruleTest.tests[0].promql_expr_test.length,3);
assert.deepEqual(ruleTest.tests[0].promql_expr_test.map(item=>item.exp_samples[0].value),[1000,0.97,0.01]);

const event=JSON.parse(block(`${base}/02-逻辑操作事件身份与幂等归并.md`,'json'));
assert.equal(event.business_revision,7);assert.equal(event.definition_version,'v1');
assert.equal(Date.parse(event.received_at)-Date.parse(event.occurred_at),6000);
const revision=JSON.parse(block(`${base}/06-业务对账补偿与历史修订.md`,'json'));
assert.equal(revision.report_revision,2);assert.equal(revision.supersedes_revision,1);
assert.equal(revision.previous.bad,revision.current.bad);
assert.equal(Object.values(revision.previous).reduce((a,b)=>a+b),1000);
assert.equal(Object.values(revision.current).reduce((a,b)=>a+b),1000);
let arithmeticChecks=0;
const eq=(actual,expected)=>{assert.equal(actual,expected);arithmeticChecks++;};
eq(120+30,150);eq(970/1000,0.97);eq((970+10)/1000,0.98);
eq((970+20)/1000,0.99);eq(2/4,0.5);eq(3/4,0.75);
eq(Math.round(999/1010*10000)/100,98.91);eq((90+99)/2,94.5);
eq(Math.round(14.4*0.001*1e6)/1e6,0.0144);eq((978+2)/1000,0.98);
eq(978/1000,0.978);eq(120000+30000,150000);
const offline=spawnSync(process.execPath,['--test','--test-reporter=tap',`${examples}/contracts.test.mjs`],{
  cwd:root,encoding:'utf8',timeout:30000,maxBuffer:1024*1024,
});
assert.equal(offline.status,0,offline.error??offline.stdout+offline.stderr);
assert(/# tests 27\b/.test(offline.stdout),offline.stdout);
const parents=[
  ['docs/sre/00-SRE与生产工程学习路线.md','从逻辑操作、成熟窗口、迟到证据与对账'],
  ['docs/sre/observability/00-可观测性学习路线.md','逻辑业务分母、成熟窗口、未知结果和历史修订'],
  ['docs/sre/reliability/01-LLM服务SLI-SLO-SLA工程化.md','本篇的请求/流式模型不能直接替代最终业务完成口径'],
  ['docs/sre/reliability/02-Error-Budget与多窗口燃烧率告警.md','受理速率、完成速率和已成熟人口不是同一批对象'],
];
const routes=built?JSON.parse(read('.docusaurus/globalData.json'))['docusaurus-plugin-content-docs']
  .default.versions.flatMap(version=>version.docs):[];
const plain=html=>html.replace(/<[^>]*>/g,'').replace(/&#x([\da-f]+);/gi,(_,n)=>String.fromCodePoint(parseInt(n,16)))
  .replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n))).replace(/&amp;/g,'&').replace(/\s+/g,'');
for(const [file,phrase] of parents) {
  const source=read(file);assert(source.includes(phrase),file);
  await compile(source.slice(source.indexOf('\n---\n')+5),{format:'mdx'});
  if(built) {
    const route=routes.find(item=>item.id===docIdFromSource(file.slice(5)));assert(route,file);
    const output=path.resolve(root,'build',decodeURIComponent(route.path).replace(/^\//,''),'index.html');
    assert(output.startsWith(path.join(root,'build')+path.sep));
    const main=fs.readFileSync(output,'utf8').match(/<main\b[\s\S]*?<\/main>/)?.[0];assert(main,file);
    assert(plain(main).includes(phrase.replace(/\s+/g,'')),`Stale parent: ${file}`);
  }
}
if(built) {
  const index=fs.readdirSync(path.join(root,'build')).filter(file=>/^search-index.*\.json$/.test(file))
    .map(file=>JSON.stringify(JSON.parse(read(`build/${file}`)))).join('\n');
  for(const file of fs.readdirSync(path.join(root,base)).filter(file=>file.endsWith('.md'))) {
    const meta=yaml.load(read(`${base}/${file}`).match(/^---\n([\s\S]*?)\n---\n/)[1]);
    assert(index.includes(meta.title),`Missing search title: ${meta.title}`);
  }
}
console.log(JSON.stringify({...generic,relatedPages:parents.length,arithmeticChecks,offlineTests:27,
  ruleFixtureCases:3,builtChecked:built,
  boundary:'Static MDX/answers/YAML/JSON/SQL-text/fixture checks and 27 Node-only in-memory teaching tests. Optional Bash parses only. No PostgreSQL or PromQL engine, promtool, real signature/hash validation, telemetry, business/API action, deployment, payment, compensation, restore, fault injection, performance or visual certification.'},null,2));
