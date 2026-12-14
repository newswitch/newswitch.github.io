import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import yaml from 'js-yaml';
import {compile} from '@mdx-js/mdx';
import {docIdFromSource} from '../../src/data/domains.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const base='docs/sre/performance/capacity',examples='examples/performance/cross-service-capacity';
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
assert.equal(generic.yamlBlocks,1);assert.equal(generic.jsonBlocks,1);
const read=file=>fs.readFileSync(path.join(root,file),'utf8').replaceAll('\r\n','\n');
const block=(file,lang)=>read(file).match(new RegExp('^```'+lang+'\\n([\\s\\S]*?)\\n```','m'))[1];
assert.equal(block(`${base}/07-容量台账观测命令与综合推演.md`,'json').trim(),read(`${examples}/scenario.json`).trim());
const scenario=JSON.parse(read(`${examples}/scenario.json`));
assert.equal(scenario.evidence_kind,'synthetic');assert.equal(scenario.offered_operations_per_second,1000);
assert.deepEqual(scenario.mix,{browse:0.8,order:0.2});
assert.equal(scenario.database_sql_admission_budget_per_second,900);
assert.deepEqual(scenario.catalog_replicas_by_zone,{'zone-a':2,'zone-b':2});
const hpa=yaml.load(block(`${base}/05-突发流量扩容滞后预热与积压恢复.md`,'yaml'));
assert.equal(hpa.apiVersion,'autoscaling/v2');assert.equal(hpa.kind,'HorizontalPodAutoscaler');
assert.equal(hpa.metadata.namespace,'commerce');
assert.deepEqual(hpa.spec.scaleTargetRef,{apiVersion:'apps/v1',kind:'Deployment',name:hpa.metadata.name});
assert.equal(hpa.spec.minReplicas,4);assert.equal(hpa.spec.maxReplicas,12);
assert.equal(hpa.spec.metrics[0].resource.target.averageUtilization,60);
assert.equal(hpa.spec.behavior.scaleDown.stabilizationWindowSeconds,300);
const resources=read(`${base}/02-资源需求连接池与共享依赖预算.md`);
assert(resources.includes('这个预算是一个计数门禁'));
assert(resources.includes('下面的池上限算例则是其中一个服务获得的独立预算'));
assert(read(`${base}/07-容量台账观测命令与综合推演.md`).includes('限制重试仍可能导致业务失败'));
let arithmeticChecks=0;
const eq=(a,b)=>{assert(Math.abs(a-b)<1e-9,`${a} != ${b}`);arithmeticChecks++;};
eq(800+200*2,1200);eq(200*2,400);eq(200,200);
eq(1200*0.1+200*3,720);eq(1200*0.4+200*3,1080);
eq(1200*0.002/0.6,4);eq(320*0.04,12.8);eq((300-60-120)/12,10);
eq(2400*24*1024/1024**2,56.25);eq(1200*256/1024,300);
eq((1500-1200)*30,9000);eq(9000/(1200-800),22.5);
eq(200*(1+0.2+0.2**2),248);eq(3**3,27);eq(200*1.1,220);
eq(20+15+30+45+30,140);eq((2000-1200)*90,72000);
eq(72000/(2400-2000),180);eq(90+180,270);
eq(8*20/2,80);eq(8*20/1,160);eq(Math.round(0.99**20*10000)/100,81.79);
eq(Math.ceil(1200/500)+1,4);eq(2*500,1000);eq(3*500,1500);
const offline=spawnSync(process.execPath,['--test','--test-reporter=tap',`${examples}/contracts.test.mjs`],{
  cwd:root,encoding:'utf8',timeout:30000,maxBuffer:1024*1024,
});
assert.equal(offline.status,0,offline.error??offline.stdout+offline.stderr);
assert(/# tests 31\b/.test(offline.stdout),offline.stdout);
const parents=[
  ['docs/sre/performance/00-性能工程学习路线.md','联立共享依赖、排队、重试、扩容和故障域'],
  ['docs/sre/performance/06-LLM压测容量曲线与成本模型.md','不能只计算模型服务自己的副本数'],
  ['docs/cloud-native/kubernetes/controllers/09-HPA.md','HPA决策成功与业务恢复到目标SLO是两个检查点'],
  ['docs/sre/00-SRE与生产工程学习路线.md','联立调用放大、共享依赖、队列、重试、扩容滞后和故障域'],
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
console.log(JSON.stringify({...generic,relatedPages:parents.length,arithmeticChecks,offlineTests:31,builtChecked:built,
  boundary:'Static article/MDX/answer/config/text checks and 31 Node-standard-library finite teaching tests. Optional Bash parses only. No real load generation, cluster/database/device/metrics calls, product-schema certification, deployment, autoscaling, side effects, fault injection, failover, recovery, performance or visual certification.'},null,2));
