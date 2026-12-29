import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {compile} from '@mdx-js/mdx';
import yaml from 'js-yaml';

const root = fileURLToPath(new URL('../../', import.meta.url));
const args = process.argv.slice(2);
let python = 'python', checkBuilt = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--built') checkBuilt = true;
  else if (args[i] === '--python') {
    assert(args[i+1] && !args[i+1].startsWith('--'), 'Missing Python path');
    python = args[++i];
  } else throw new Error('Usage: node scripts/checks/verify-tidb-nexus-articles.mjs [--python /path/to/python] [--built]');
}
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8').replaceAll('\r\n', '\n');
const sections = {'docs/data-systems/databases/tidb':9, 'docs/automation/repositories/nexus':8};
const xml = [], blocks = [];
let pages = 0, answers = 0, diagrams = 0;
for (const [base, count] of Object.entries(sections)) {
  const category = JSON.parse(read(`${base}/_category_.json`));
  assert.equal(category.collapsed, true, base);
  assert.equal(category.link.type, 'doc', base);
  const files = fs.readdirSync(path.join(root, base)).filter(file => file.endsWith('.md')).sort();
  assert.equal(files.length, count, base);
  assert.equal(category.link.id, `${base.slice(5)}/${files[0].slice(3,-3)}`);
  for (const file of files) {
    const name = `${base}/${file}`;
    const source = read(name);
    const front = source.match(/^---\n([\s\S]*?)\n---\n/);
    assert(front, name);
    const metadata = yaml.load(front[1]);
    const body = source.slice(front[0].length);
    const prose = body.replace(/^```[^\n]*\n[\s\S]*?\n```/gm, '');
    const position = Number(file.slice(0, 2));
    assert.equal(position, files.indexOf(file), name);
    assert.equal(metadata.sidebar_position, position, name);
    assert(metadata.sidebar_label.startsWith(`${String(position).padStart(2,'0')}. `), name);
    assert(metadata.description && metadata.tags.length, name);
    assert.equal(prose.match(/^# (.+)$/m)?.[1], metadata.title, name);
    assert.equal((prose.match(/^# /gm) ?? []).length, 1, name);
    assert(!/面试|岗位职责|根据截图|一眼找到|网站与本地|\bTODO\b/u.test(prose), name);
    if (position) {
      const questions = [...prose.matchAll(/^\*\*问题：[\s\S]*?\*\*\n\n(答案：[^\n]+)/gm)];
      assert(questions.length >= 3, name);
      answers += questions.length;
      assert.match(body, /https:\/\/(?:docs\.pingcap\.com|help\.sonatype\.com)/, name);
    }
    for (const block of body.matchAll(/^```(yaml|json|xml|sql)\n([\s\S]*?)\n```/gm)) {
      blocks.push({name, language:block[1], source:block[2]});
      if (block[1] === 'yaml') yaml.load(block[2]);
      if (block[1] === 'json') JSON.parse(block[2]);
      if (block[1] === 'xml') xml.push(block[2]);
    }
    diagrams += (body.match(/^```mermaid/gm) ?? []).length;
    await compile(body, {format:'mdx'});
    pages++;
  }
}
assert.equal(pages,17);
assert.equal(answers,45);
assert.equal(diagrams,4);
const topology = yaml.load(read('examples/data-systems/tidb/topology.example.yaml'));
assert.equal(topology.pd_servers.length,3);
assert.equal(topology.tikv_servers.length,3);
assert.equal(topology.tidb_servers.length,2);
const hosts = [...topology.pd_servers,...topology.tikv_servers,...topology.tidb_servers].map(item => item.host);
assert.equal(new Set(hosts).size,8);
assert(hosts.every(host => /^10\.20\.0\.\d+$/.test(host)));
const compose = yaml.load(read('examples/automation/nexus/compose.yaml'));
assert.deepEqual(yaml.load(blocks.find(block => block.language === 'yaml').source),compose);
assert.equal(compose.services.nexus.image,'sonatype/nexus3:3.99.2');
assert.deepEqual(compose.services.nexus.ports,['127.0.0.1:8081:8081']);
assert.equal(compose.services.nexus.mem_limit,'8g');
assert(compose.services.nexus.volumes.includes('nexus-data:/nexus-data'));
assert.match(compose.services.nexus.environment.INSTALL4J_ADD_VM_PARAMS,/-Xmx2048m/);
assert.match(compose.services.nexus.environment.INSTALL4J_ADD_VM_PARAMS,/-XX:MaxDirectMemorySize=2048m/);
const settings = read('examples/automation/nexus/maven-settings.xml').trim();
assert.equal(xml[0].trim(),settings);
xml.push(settings);
const parsedXml = spawnSync(python, ['-B','-c',
  'import sys,json,xml.etree.ElementTree as E; s=json.load(sys.stdin); '
  + 'roots=[E.fromstring(x) for x in s]; '
  + 'ns={"s":"http://maven.apache.org/SETTINGS/1.2.0"}; r=roots[-1]; '
  + 'assert r.find("s:mirrors/s:mirror/s:id",ns).text==r.find("s:servers/s:server/s:id",ns).text; '
  + 'assert r.find("s:servers/s:server/s:password",ns).text=="${env.NEXUS_READ_PASSWORD}"; '
  + 'print(json.dumps({"xmlDocuments":len(roots),"version":list(sys.version_info[:2])}))'],
{cwd:root,encoding:'utf8',input:JSON.stringify(xml),timeout:30000,windowsHide:true});
assert.equal(parsedXml.status,0,parsedXml.error?.message ?? parsedXml.stderr);
const xmlResult = JSON.parse(parsedXml.stdout);
assert(xmlResult.version[0] === 3 && xmlResult.version[1] >= 11);
assert.equal(xmlResult.xmlDocuments,3);
const sql = read('examples/data-systems/tidb/learning.sql');
for (const block of blocks.filter(block => block.language === 'sql' && /CREATE TABLE|^EXPLAIN\nSELECT id, updated_at/m.test(block.source))) {
  assert(sql.includes(block.source), `${block.name}: SQL source consistency`);
}
assert(!/\b(?:DROP|TRUNCATE|DELETE|UPDATE)\s/i.test(sql));
const balances = [...sql.matchAll(/\(\d+, (\d+), ([\d.]+), '2026-/g)];
assert.equal(balances.length,3);
assert.equal(balances.reduce((sum,row) => sum + Number(row[2]),0),600);
assert.equal(balances.filter(row => row[1] === '7').reduce((sum,row) => sum + Number(row[2]),0),300);
const tests = spawnSync(process.execPath, ['--test','examples/learning-contracts/tidb-nexus/models.test.mjs'],
{cwd:root,encoding:'utf8',timeout:30000,windowsHide:true});
assert.equal(tests.status,0,tests.error?.message ?? tests.stdout + tests.stderr);
assert.match(tests.stdout, /tests 15/);
assert.match(tests.stdout, /fail 0/);
assert.equal((1.8*3/0.6).toFixed(2),'9.00');
assert.equal(1000*0.05,50);
assert.equal(((300+100+20+40)/0.7).toFixed(2),'657.14');
const manifest = JSON.parse(read('examples/automation/nexus/recovery-manifest.example.json'));
assert.equal(manifest.synthetic,true);
assert.equal(manifest.restore_verified,false);
assert.equal(manifest.application_version,'3.99.2');
if (checkBuilt) {
  const globalData = JSON.parse(read('.docusaurus/globalData.json'));
  const docs = globalData['docusaurus-plugin-content-docs'].default.versions.flatMap(v => v.docs);
  for (const [id, fragment] of [
    ['data-systems/databases/tidb/TiUP部署拓扑安全与集群维护', 'https://docs.pingcap.com/tidb/stable/tidb-in-kubernetes/'],
    ['data-systems/databases/tidb/MySQL迁移DM-Lightning与TiCDC', 'https://docs.pingcap.com/tidb/stable/sql-statement-import-into/'],
  ]) {
    const doc = docs.find(item => item.id === id);
    assert(doc, id);
    const html = read(`build/${decodeURIComponent(doc.path).replace(/^\//, '')}/index.html`);
    assert(html.includes(fragment), `${id}: generated HTML contains stale content`);
  }
}
console.log(JSON.stringify({pages,explicitAnswers:answers,diagrams,
  yamlBlocks:blocks.filter(b=>b.language==='yaml').length,xmlDocuments:xmlResult.xmlDocuments,
  sqlBlocks:blocks.filter(b=>b.language==='sql').length,offlineTests:15,builtContentChecked:checkBuilt,
  boundary:'Offline MDX/config/XML/SQL-text/finite-model checks only. No product schema certification, Docker/TiUP/database/registry/network/backup/restore/migration or visual tests.'}, null, 2));
