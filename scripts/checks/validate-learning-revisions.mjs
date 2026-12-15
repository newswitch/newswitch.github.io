import fs from 'node:fs';
import crypto from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {compile} from '@mdx-js/mdx';
import yaml from 'js-yaml';

// Static validation only: no command or application example is executed.
const changed = execFileSync('git', ['diff', '--name-only', '-z', '--', 'docs'], {encoding: 'utf8'})
  .split('\0').filter(file => /\.mdx?$/.test(file));
const results = [];
let yamlBlocks = 0;
// One batch avoids launching Git once per article on large Windows checkouts.
const originals = new Map();
if (changed.length) {
  const batch = execFileSync('git', ['cat-file', '--batch'], {
    input: changed.map(file => `HEAD:${file}\n`).join(''),
    maxBuffer: 64 * 1024 * 1024,
  });
  let cursor = 0;
  for (const file of changed) {
    const end = batch.indexOf(10, cursor);
    if (end < 0) throw Error(`Incomplete Git batch header: ${file}`);
    const header = batch.subarray(cursor, end).toString('utf8');
    const match = header.match(/^[0-9a-f]+ blob (\d+)$/);
    if (!match) throw Error(`Expected an existing tracked article: ${file}: ${header}`);
    const size = Number(match[1]);
    cursor = end + 1;
    if (cursor + size >= batch.length || batch[cursor + size] !== 10) {
      throw Error(`Incomplete Git batch content: ${file}`);
    }
    originals.set(file, batch.subarray(cursor, cursor + size).toString('utf8'));
    cursor += size + 1;
  }
  if (cursor !== batch.length) throw Error('Unexpected trailing Git batch data');
}
for (const file of changed) {
  const bytes = fs.readFileSync(file);
  const source = bytes.toString('utf8').replaceAll('\r\n', '\n');
  const body = source.replace(/^---\n[\s\S]*?\n---\n/, '');
  await compile(body);
  for (const match of body.matchAll(/^```ya?ml[^\n]*\n([\s\S]*?)^```/gm)) {
    yaml.loadAll(match[1]);
    yamlBlocks++;
  }
  const original = originals.get(file);
  for (const match of original.matchAll(/!\[[^\]]*\]\(([^\s)]+)(?:[^)]*)\)/g)) {
    if (!source.includes(match[1])) throw Error(`Removed image in ${file}: ${match[1]}`);
  }
  for (const match of original.matchAll(/\{\/\*\s*#([^*]+)\*\/\}/g)) {
    if (!source.includes(match[0])) throw Error(`Removed explicit anchor in ${file}: ${match[0]}`);
  }
  results.push({file, sha256: crypto.createHash('sha256').update(bytes).digest('hex')});
}
console.log(JSON.stringify({pages: results.length, yamlBlocks,
  imagesAndExplicitAnchorsPreserved: true, results}, null, 2));
