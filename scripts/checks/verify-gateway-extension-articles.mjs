import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import yaml from 'js-yaml';
import {compile} from '@mdx-js/mdx';
import {docIdFromSource} from '../../src/data/domains.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const base = 'docs/networking/load-balancing-proxy';
const sources = [
  ...fs.readdirSync(path.join(root,base,'gateway-extensions')).filter(f=>f.endsWith('.md')).map(f=>`${base}/gateway-extensions/${f}`),
  `${base}/apisix/05-GoPluginRunner进程模型与请求链.md`,
  `${base}/apisix/06-Runner配置令牌并发超时与故障恢复.md`,
  `${base}/envoy/16-ext_authz外部鉴权数据契约与故障策略.md`,
  `${base}/envoy/17-xDS版本确认配置所有权与回退.md`,
  `${base}/higress/13-Wasm回调流式Body与异步调用.md`,
  `${base}/higress/14-Wasm配置分发制品固定与回退.md`,
];
const changed = [
  [`${base}/apisix/00-APISIX定位与学习路线.md`,'Go Runner 进程模型与请求链'],
  [`${base}/envoy/00-Envoy从零到精通学习路线.md`,'V16～V17 固定 Envoy 1.40.2'],
  [`${base}/higress/00-Higress从零到精通学习路线.md`,'H13～H14 按 Higress 2.2.8'],
  [`${base}/higress/09-Wasm-Plugin与扩展开发.md`,'关闭未匹配请求的全局启用'],
  [`${base}/envoy/12-Native-Wasm-Dynamic-Module与Filter扩展.md`,'不应把单个 ACK 当作全部验收'],
  ['docs/networking/00-网络学习路线.md','区分外部鉴权、Go Runner 与 Wasm'],
];
let built = false, bash;
const args = process.argv.slice(2);
for (let i=0;i<args.length;i++) {
  if (args[i] === '--built') built=true;
  else if (args[i] === '--bash') {bash=args[++i]; assert(bash,'Missing Bash');}
  else throw new Error(`Unknown option: ${args[i]}`);
}
const read = file=>fs.readFileSync(path.join(root,file),'utf8').replaceAll('\r\n','\n');
const plain = value=>value.replace(/<[^>]*>/g,'').replace(/&#x([\da-f]+);/gi,(_,n)=>String.fromCodePoint(parseInt(n,16)))
  .replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n))).replace(/&amp;/g,'&').replace(/\s+/g,'');
const routes = built ? JSON.parse(read('.docusaurus/globalData.json'))['docusaurus-plugin-content-docs'].default.versions.flatMap(v=>v.docs) : [];
function main(file) {
  const route = routes.find(item=>item.id===docIdFromSource(file.slice(5)));
  assert(route,`Missing route: ${file}`);
  const output = path.resolve(root,'build',decodeURIComponent(route.path).replace(/^\//,''),'index.html');
  assert(output.startsWith(path.join(root,'build')+path.sep));
  const body = fs.readFileSync(output,'utf8').match(/<main\b[\s\S]*?<\/main>/)?.[0];
  assert(body,`Missing article main: ${file}`);
  return plain(body);
}
let answers=0,yamlBlocks=0,jsonBlocks=0,bashBlocks=0;
const bodies = new Map(), titles=[];
for (const file of sources) {
  const source=read(file);
  const fm=source.match(/^---\n([\s\S]*?)\n---\n/);
  assert(fm,file);
  const meta=yaml.load(fm[1]), body=source.slice(fm[0].length);
  bodies.set(path.basename(file),body);
  const number=Number(path.basename(file).slice(0,2));
  assert.equal(meta.sidebar_position,number,file);
  assert(meta.sidebar_label.startsWith(`${String(number).padStart(2,'0')}. `),file);
  assert(meta.description && meta.tags?.length,file);
  const prose=body.replace(/^```[^\n]*\n[\s\S]*?\n```/gm,'');
  assert.equal((prose.match(/^# /gm)??[]).length,1,file);
  assert.equal(prose.match(/^# (.*)$/m)?.[1],meta.title,file);
  assert(!/为了面试|岗位职责|根据截图|一眼找到|网站与本地|\bTODO\b/.test(prose),file);
  assert(body.includes('https://'),file);
  const questions=[...prose.matchAll(/^\*\*问：[\s\S]*?\*\*\n\n答：([^\n]+)/gm)];
  assert(questions.length>=2,file); answers+=questions.length; titles.push(meta.title);
  await compile(body,{format:'mdx'});
  for (const block of body.matchAll(/^```(yaml|json)\n([\s\S]*?)\n```/gm)) {
    if (block[1]==='yaml') {yaml.load(block[2]);yamlBlocks++;}
    else {JSON.parse(block[2]);jsonBlocks++;}
  }
  if (bash) for (const block of body.matchAll(/^```bash\n([\s\S]*?)\n```/gm)) {
    const env={...process.env}; delete env.BASH_ENV;delete env.ENV;
    const parsed=spawnSync(bash,['--noprofile','--norc','-n'],{input:block[1],encoding:'utf8',env,timeout:10000});
    assert.equal(parsed.status,0,`${file}: ${parsed.error??parsed.stderr}`);bashBlocks++;
  }
  if (built) for (const answer of questions) {
    const expected=answer[1].replace(/\[([^\]]+)\]\([^)]*\)/g,'$1').replace(/`/g,'').replace(/\s+/g,'');
    assert(main(file).includes(expected),`Built answer mismatch: ${file}`);
  }
}
assert.equal(sources.length,10);assert.equal(answers,20);
const config = name=>yaml.load(bodies.get(name).match(/^```yaml\n([\s\S]*?)\n```/m)[1]);
const envoy=config('16-ext_authz外部鉴权数据契约与故障策略.md');
const auth=envoy.http_filters[0].typed_config;
assert.equal(auth.failure_mode_allow,false);
assert.equal(auth.status_on_error.code,'ServiceUnavailable');
assert.equal(auth.clear_route_cache,false);
assert.equal(auth.grpc_service.timeout,'0.040s');
assert.equal(auth.with_request_body.max_request_bytes,8192);
assert.equal(auth.with_request_body.allow_partial_message,false);
assert.equal(envoy.http_filters.at(-1).name,'envoy.filters.http.router');
const wasm=config('14-Wasm配置分发制品固定与回退.md');
assert.equal(wasm.spec.defaultConfigDisable,true);
assert.equal(wasm.spec.matchRules[0].configDisable,false);
assert.equal(wasm.spec.phase,'AUTHZ');
assert(/@sha256:[a-f0-9]{64}$/.test(wasm.spec.url));
const oldWasm=yaml.load(read(`${base}/higress/09-Wasm-Plugin与扩展开发.md`).match(/^```yaml\n([\s\S]*?)\n```/m)[1]);
assert.equal(oldWasm.spec.defaultConfigDisable,true);
assert.equal(oldWasm.spec.matchRules[0].configDisable,false);
let arithmeticChecks=0;
const eq=(a,b)=>{assert.equal(a,b);arithmeticChecks++;};
eq(10000*0.1,1000);eq(1000*0.02,20);eq(1000*0.2,200);
eq(Math.round(2000/1024*1000)/1000,1.953);eq(1000*3,3000);
eq((99*5+500)/100,9.95);eq(1000*64/1024,62.5);eq(9/10*100,90);
eq(new TextEncoder().encode('你好').length,6);
const runnerRoute=JSON.parse(bodies.get('05-GoPluginRunner进程模型与请求链.md').match(/^```json\n([\s\S]*?)\n```/m)[1]);
const plugin=runnerRoute.plugins['ext-plugin-pre-req'];
assert.equal(plugin.allow_degradation,false);eq(JSON.parse(plugin.conf[0].value).policyVersion,'p7');
for (const [file,phrase] of changed) {
  const source=read(file);assert(source.includes(phrase),file);
  await compile(source.slice(source.indexOf('\n---\n')+5),{format:'mdx'});
  if (built) assert(main(file).includes(phrase.replace(/\s+/g,'')),file);
}
const metadata=JSON.parse(read(`${base}/gateway-extensions/_category_.json`));
assert.equal(metadata.collapsed,true);
assert.equal(metadata.link.id,docIdFromSource(`${base}/gateway-extensions/00-网关扩展学习路线.md`.slice(5)));
const offline=spawnSync(process.execPath,['--test','--test-reporter=tap','examples/networking/gateway-extensions/contracts.test.mjs'],{
  cwd:root,encoding:'utf8',timeout:30000,maxBuffer:1024*1024,
});
assert.equal(offline.status,0,offline.error??offline.stdout+offline.stderr);
assert(/# tests 17\b/.test(offline.stdout),offline.stdout);
if (built) {
  const index=fs.readdirSync(path.join(root,'build')).filter(f=>/^search-index.*\.json$/.test(f))
    .map(file=>JSON.stringify(JSON.parse(read(`build/${file}`)))).join('\n');
  for (const title of titles) assert(index.includes(title),`Search title absent: ${title}`);
}
console.log(JSON.stringify({pages:sources.length,answers,yamlBlocks,jsonBlocks,bashBlocks,arithmeticChecks,offlineTests:17,
  relatedPages:changed.length,builtChecked:built,
  boundary:'MDX/metadata/answers/config parsing, local text contracts, finite arithmetic and Node-only in-memory teaching tests. Optional Bash parses only. No gateway/Runner/Wasm startup, product-schema validation, auth/TLS verification, HTTP traffic, vulnerability reproduction, deployment, rollback, load test or runtime certification.'},null,2));
