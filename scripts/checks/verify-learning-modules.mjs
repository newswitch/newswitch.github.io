import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {compile} from '@mdx-js/mdx';
import yaml from 'js-yaml';
import {docIdFromSource} from '../../src/data/domains.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const bases = [];
let bash, python, checkBuilt = false;
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--built') {
    checkBuilt = true;
  } else if (args[i] === '--bash' || args[i] === '--python') {
    assert(args[i + 1] && !args[i + 1].startsWith('--'), `Missing interpreter: ${args[i]}`);
    if (args[i] === '--bash') bash = args[++i];
    else python = args[++i];
  } else {
    assert(!args[i].startsWith('--'), `Unknown option: ${args[i]}`);
    bases.push(args[i]);
  }
}
assert(bases.length, 'Pass one or more docs/ module directories. No product or external service is executed.');
let pages = 0, answeredQuestions = 0, diagrams = 0, yamlBlocks = 0, jsonBlocks = 0;
let bashBlocks = 0;
const pythonSyntax = [];
const files = new Set();
const rendered = checkBuilt ? JSON.parse(fs.readFileSync(path.join(root, '.docusaurus/globalData.json'), 'utf8'))
  ['docusaurus-plugin-content-docs'].default.versions.flatMap(version => version.docs) : [];
function plainHtml(value) {
  return value.replace(/<[^>]*>/g, '')
    .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (_, n) => ({amp:'&', lt:'<', gt:'>', quot:'"', apos:"'", nbsp:' '})[n])
    .replace(/\s+/g, '');
}
function visit(relative) {
  assert(relative.startsWith('docs/'), `Only documentation roots: ${relative}`);
  const absolute = path.resolve(root, relative);
  assert(absolute.startsWith(path.join(root, 'docs') + path.sep), `Outside docs: ${relative}`);
  for (const entry of fs.readdirSync(absolute, {withFileTypes:true})) {
    const name = `${relative}/${entry.name}`;
    if (entry.isDirectory()) visit(name);
    else if (/\.mdx?$/.test(entry.name)) files.add(name);
    else if (entry.name === '_category_.json') {
      const metadata = JSON.parse(fs.readFileSync(path.join(root, name), 'utf8'));
      assert.equal(metadata.collapsed, true, name);
      assert(metadata.label && metadata.link, name);
    }
  }
}
for (const base of bases) visit(base.replaceAll('\\', '/').replace(/\/$/, ''));
for (const name of [...files].sort()) {
  const source = fs.readFileSync(path.join(root, name), 'utf8').replaceAll('\r\n', '\n');
  const match = source.match(/^---\n([\s\S]*?)\n---\n/);
  assert(match, `Missing metadata: ${name}`);
  const metadata = yaml.load(match[1]);
  const body = source.slice(match[0].length);
  const prose = body.replace(/^```[^\n]*\n[\s\S]*?\n```/gm, '');
  const number = Number(path.basename(name).slice(0,2));
  assert.equal(metadata.sidebar_position, number, name);
  assert(metadata.sidebar_label.startsWith(`${String(number).padStart(2,'0')}. `), name);
  assert(metadata.description && Array.isArray(metadata.tags) && metadata.tags.length, name);
  assert.equal((prose.match(/^# /gm) ?? []).length, 1, name);
  assert.equal(prose.match(/^# (.*)$/m)?.[1], metadata.title, name);
  assert(!/为了面试|岗位职责|根据截图|一眼找到|网站与本地|\bTODO\b/u.test(prose), name);
  const questions = [...prose.matchAll(/^\*\*问：[\s\S]*?\*\*\n\n答：([^\n]+)/gm)];
  assert(questions.length >= 2, `Missing explicit answers: ${name}`);
  answeredQuestions += questions.length;
  if (checkBuilt) {
    const id = docIdFromSource(name.slice(5));
    const doc = rendered.find(item => item.id === id);
    assert(doc, `Missing generated route: ${id}`);
    const htmlPath = path.resolve(root, 'build', decodeURIComponent(doc.path).replace(/^\//, ''), 'index.html');
    assert(htmlPath.startsWith(path.join(root, 'build') + path.sep), `Invalid output path: ${id}`);
    const html = fs.readFileSync(htmlPath, 'utf8');
    const main = html.match(/<main\b[\s\S]*?<\/main>/)?.[0];
    assert(main, `Missing article main: ${id}`);
    const actual = plainHtml(main);
    for (const question of questions) {
      // Inline-code markers disappear in HTML; identifier underscores and
      // operators do not. Removing them would miscompare e.g. MongoDB _id.
      const answer = question[1].replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/`/g, '').replace(/\s+/g, '');
      assert(actual.includes(answer), `Built answer differs from source: ${id}`);
    }
    if (id === 'cloud-native/public-cloud/aws/s3/S3对象权限版本生命周期与费用') {
      assert(html.includes('max-items') && html.includes('CLI NextToken') && !html.includes('max-keys'), 'Built S3 article has stale pagination example');
    }
  }
  assert(/https:\/\//.test(body), `Missing references: ${name}`);
  for (const block of body.matchAll(/^```(yaml|json)\n([\s\S]*?)\n```/gm)) {
    if (block[1] === 'yaml') { yaml.load(block[2]); yamlBlocks++; }
    else { JSON.parse(block[2]); jsonBlocks++; }
  }
  for (const block of body.matchAll(/^```(bash|python|xml)\n([\s\S]*?)\n```/gm)) {
    if (block[1] === 'bash' && bash) {
      const env = {...process.env};
      delete env.BASH_ENV;
      delete env.ENV;
      const checked = spawnSync(bash, ['--noprofile', '--norc', '-n'], {
        input: block[2], encoding:'utf8', env, timeout:10000, maxBuffer:1024 * 1024,
      });
      assert.equal(checked.status, 0, `${name}: ${checked.error ?? checked.stderr}`);
      bashBlocks++;
    } else if (python && (block[1] === 'python' || block[1] === 'xml')) {
      pythonSyntax.push({name, language:block[1], code:block[2]});
    }
  }
  diagrams += (body.match(/^```mermaid/gm) ?? []).length;
  await compile(body, {format:'mdx'});
  const categoryPath = path.join(root, path.dirname(name), '_category_.json');
  if (number === 0 && fs.existsSync(categoryPath)) {
    const category = JSON.parse(fs.readFileSync(categoryPath, 'utf8'));
    if (category.link.type === 'doc') assert.equal(category.link.id, docIdFromSource(name.slice(5)), name);
  }
  pages++;
}
if (python) {
  const parser = 'import ast,json,sys,xml.etree.ElementTree as ET\nfor item in json.load(sys.stdin):\n if item["language"] == "python": ast.parse(item["code"],filename=item["name"])\n else: ET.fromstring(item["code"])\n';
  const checked = spawnSync(python, ['-I', '-c', parser], {
    input:JSON.stringify(pythonSyntax), encoding:'utf8', timeout:30000, maxBuffer:1024 * 1024,
  });
  assert.equal(checked.status, 0, String(checked.error ?? checked.stderr));
}
console.log(JSON.stringify({pages, answeredQuestions, diagrams, yamlBlocks, jsonBlocks, builtAnswersChecked:checkBuilt,
  syntaxOnly:{bashBlocks, pythonBlocks:pythonSyntax.filter(x=>x.language === 'python').length,
    xmlBlocks:pythonSyntax.filter(x=>x.language === 'xml').length},
  boundary:'Static metadata, MDX, explicit-answer, YAML/JSON and optional Bash/Python/XML syntax checks. Article code is never executed. No product schema, deployment, command runtime, API, restore, benchmark, or visual certification.'}, null, 2));
