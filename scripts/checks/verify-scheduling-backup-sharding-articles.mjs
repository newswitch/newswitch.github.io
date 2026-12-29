import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {compile} from '@mdx-js/mdx';
import yaml from 'js-yaml';
import {docIdFromSource} from '../../src/data/domains.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
let bash, built = false;
for (let i = 2; i < process.argv.length; i++) {
  const arg = process.argv[i];
  if (arg === '--built') built = true;
  else if (arg === '--bash') {
    assert(process.argv[i + 1], 'Missing Bash path');
    bash = process.argv[++i];
  } else throw new Error(`Unknown option: ${arg}`);
}
const bases = [
  'docs/operating-systems/linux/commands/11-scheduling-logrotation',
  'docs/data-systems/databases/shardingsphere',
];
const backupBase = 'docs/data-systems/databases/mysql/07-backup-security';
const list = base => fs.readdirSync(path.join(root, base)).filter(name => name.endsWith('.md'))
  .map(name => `${base}/${name}`);
const files = [...bases.flatMap(list), ...list(backupBase).filter(name => /\/(06|07|08)-XtraBackup/.test(name))].sort();
assert.equal(files.length, 14);
const sourceByFile = new Map();
const taggedSchema = yaml.DEFAULT_SCHEMA.extend(['SHARDING', 'READWRITE_SPLITTING'].map(tag =>
  new yaml.Type(`!${tag}`, {kind:'mapping', construct:data => ({ruleType:tag, ...data})})));
let questions = 0, bashBlocks = 0, yamlBlocks = 0, taggedBlocks = 0, builtPages = 0;
const parsedTagged = [];
const rendered = built ? JSON.parse(fs.readFileSync(path.join(root, '.docusaurus/globalData.json'), 'utf8'))
  ['docusaurus-plugin-content-docs'].default.versions.flatMap(version => version.docs) : [];
const plain = text => text.replace(/<[^>]*>/g, '')
  .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n,16)))
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_, n) => ({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '})[n])
  .replace(/\s+/g, '');
for (const file of files) {
  const source = fs.readFileSync(path.join(root, file), 'utf8').replaceAll('\r\n', '\n');
  sourceByFile.set(file, source);
  const header = source.match(/^---\n([\s\S]*?)\n---\n/);
  assert(header, file);
  const metadata = yaml.load(header[1]);
  const body = source.slice(header[0].length);
  const prose = body.replace(/^```[^\n]*\n[\s\S]*?\n```/gm, '');
  const number = Number(path.basename(file).slice(0,2));
  assert.equal(metadata.sidebar_position, number, file);
  assert(metadata.sidebar_label.startsWith(`${String(number).padStart(2,'0')}. `), file);
  assert.equal((prose.match(/^# /gm) ?? []).length, 1, file);
  assert.equal(prose.match(/^# (.*)$/m)?.[1], metadata.title, file);
  assert(metadata.description && metadata.tags.length && /https:\/\//.test(body), file);
  assert(!/为了面试|岗位职责|根据截图|一眼找到|网站与本地|\bTODO\b/u.test(prose), file);
  const answers = [...prose.matchAll(/^\*\*问：[^\n]+\*\*\n\n答：([^\n]+)/gm)];
  assert(answers.length >= 2, `Missing answers: ${file}`);
  questions += answers.length;
  await compile(body, {format:'mdx'});
  for (const block of body.matchAll(/^```([^\n]*)\n([\s\S]*?)\n```/gm)) {
    if (block[1] === 'yaml') { yaml.load(block[2]); yamlBlocks++; }
    if (block[1] === 'text' && /!SHARDING|!READWRITE_SPLITTING/.test(block[2])) {
      parsedTagged.push(yaml.load(block[2], {schema:taggedSchema}));
      taggedBlocks++;
    }
    if (block[1] === 'bash' && bash) {
      const env = {...process.env};
      delete env.BASH_ENV;
      delete env.ENV;
      const result = spawnSync(bash, ['--noprofile','--norc','-n'], {
        input:block[2], encoding:'utf8', env, timeout:10000, maxBuffer:1024 * 1024,
      });
      assert.equal(result.status, 0, `${file}: ${result.error ?? result.stderr}`);
      bashBlocks++;
    }
  }
  if (built) {
    const id = docIdFromSource(file.slice(5));
    const route = rendered.find(doc => doc.id === id);
    assert(route, `Missing route: ${id}`);
    const output = path.resolve(root, 'build', decodeURIComponent(route.path).replace(/^\//,''), 'index.html');
    assert(output.startsWith(path.join(root, 'build') + path.sep));
    const main = fs.readFileSync(output, 'utf8').match(/<main\b[\s\S]*?<\/main>/)?.[0];
    assert(main, `Missing article body: ${id}`);
    const actual = plain(main);
    for (const answer of answers) {
      const expected = answer[1].replace(/\[([^\]]+)\]\([^)]*\)/g,'$1').replace(/`/g,'').replace(/\s+/g,'');
      assert(actual.includes(expected), `Stale/missing answer: ${id}`);
    }
    builtPages++;
  }
}
assert.equal(taggedBlocks, 2);
const proxyConfig = parsedTagged.find(config => config.databaseName === 'sharding_db');
assert(proxyConfig);
assert.deepEqual(Object.keys(proxyConfig.dataSources).sort(), ['ds_0','ds_1']);
for (const data of Object.values(proxyConfig.dataSources)) {
  assert(data.url.includes('sslMode=VERIFY_IDENTITY'));
  assert(data.password.startsWith('REPLACE_WITH_SECRET_'));
  assert.notEqual(data.username, 'root');
}
const rule = proxyConfig.rules[0];
assert.equal(rule.ruleType, 'SHARDING');
assert.equal(rule.tables.t_order.actualDataNodes, 'ds_${0..1}.t_order_${0..1}');
assert.equal(rule.shardingAlgorithms.by_user.props['algorithm-expression'], 'ds_${user_id % 2}');
assert.equal(rule.shardingAlgorithms.by_order.props['algorithm-expression'], 't_order_${order_id % 2}');
const readwrite = parsedTagged.find(config => config.rules[0].ruleType === 'READWRITE_SPLITTING');
assert.equal(readwrite.rules[0].dataSourceGroups.order_group.transactionalReadQueryStrategy, 'PRIMARY');

// Finite arithmetic fixtures, not a ShardingSphere router or an InnoDB recovery engine.
let arithmeticChecks = 0;
const equal = (actual, expected) => { assert.equal(actual, expected); arithmeticChecks++; };
for (const [user, order, expected] of [[10,1002,'ds_0.t_order_0'],[10,1003,'ds_0.t_order_1'],
  [11,1002,'ds_1.t_order_0'],[11,1003,'ds_1.t_order_1']]) {
  equal(`ds_${user % 2}.t_order_${order % 2}`, expected);
}
equal(13 * 12 * 0.25 + 12 + 12, 63);
equal(10 * 4 * 20, 800);
equal(1000 * 4, 4000);
equal(1000 * 0.020, 20);
equal((40 + 100) / (2 + 1), 140 / 3);
equal(240 + 600 + 600, 1440);
equal(Math.round(600 * 2 ** 30 / (1e9 / 8 * 0.7)), 7363);
const chain = [{from:0,to:120000},{from:120000,to:150000},{from:150000,to:190000}];
const continuous = items => items.every((item,index) => index === 0 || item.from === items[index - 1].to);
equal(continuous(chain), true);
equal(continuous([chain[0],chain[2]]), false);
equal(continuous([chain[0],{from:120080,to:150000}]), false);
const backupSources = [...sourceByFile].filter(([file]) => file.startsWith(backupBase)).map(([,source]) => source).join('\n');
for (const option of ['--apply-redo-only','--backup-incremental-base','--prepare-incremental-from-dir']) {
  assert(backupSources.includes(option));
}
assert(backupSources.includes('8.4.0-8'));
console.log(JSON.stringify({pages:files.length, questions, yamlBlocks, taggedBlocks, bashBlocks, builtPages, arithmeticChecks,
  boundary:'MDX/metadata and YAML syntax plus bounded teaching arithmetic only. No article commands, SQL, cron, logrotate, XtraBackup, ShardingSphere, network APIs, backup/restore or benchmark are executed. No runtime or visual certification.'},null,2));
