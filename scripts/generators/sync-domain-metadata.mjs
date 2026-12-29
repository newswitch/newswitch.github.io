import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {domains, docIdFromSource} from '../../src/data/domains.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const write = process.argv.includes('--write');
const changes = [];
function sync(relative, update) {
  const file = path.join(root, relative);
  const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const metadata = before ? JSON.parse(before) : {};
  const initial = JSON.stringify(metadata);
  update(metadata);
  if (JSON.stringify(metadata) === initial) return;
  const after = JSON.stringify(metadata, null, 2) + '\n';
  if (before.replaceAll('\r\n', '\n') === after) return;
  changes.push(relative);
  if (write) fs.writeFileSync(file, after);
}
for (const [index, domain] of domains.entries()) {
  sync(`docs/${domain.directory}/_category_.json`, metadata => Object.assign(metadata, {
    label:domain.title, position:index + 1, collapsed:true,
    link:{type:'doc', id:domain.docId},
  }));
}
function visit(relative) {
  const entries = fs.readdirSync(path.join(root, 'docs', relative), {withFileTypes:true});
  const children = entries.filter(entry => entry.isDirectory());
  const articles = entries.filter(entry => entry.isFile() && /\.mdx?$/.test(entry.name));
  const guide = articles.find(item => item.name.startsWith('00-'));
  sync(`docs/${relative}/_category_.json`, metadata => {
    // Preserve hand-picked entry points and existing generated-index URLs.
    if (metadata.link) return;
    const entry = guide ?? (!children.length && articles.length === 1 ? articles[0] : undefined);
    if (entry) {
      metadata.link = {type:'doc', id:docIdFromSource(`${relative}/${entry.name}`)};
    } else if (children.length || articles.length >= 6) {
      metadata.link = {type:'generated-index', title:metadata.label, slug:'/topics/' + relative};
    }
  });
  for (const child of children) visit(`${relative}/${child.name}`);
}
for (const {directory} of domains) visit(directory);
console.log(`${write ? 'Synchronized' : 'Metadata differences'}: ${changes.length}`);
if (changes.length) console.log(changes.join('\n'));
if (!write && changes.length) process.exitCode = 1;
