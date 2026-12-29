import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const map = resolve(root, 'contributing/audits/kubernetes-ack/README.md');
const docs = resolve(root, 'docs') + sep;
const ids = new Set();
const sources = new Set();
const sourceIds = new Map();
const pageKey = url => url.replace(/\/$/, '');
const articles = new Set();
const counts = new Map();
const sites = [
  { name: 'Kubernetes', prefixes: 'K', base: 'https://kubernetes.io/docs/', minimum: 27 },
  { name: 'ACK', prefixes: 'AP', base: 'https://help.aliyun.com/zh/ack/', minimum: 11 },
  { name: 'Agones', prefixes: 'G', base: 'https://agones.dev/site/docs/', minimum: 91 },
];

for (const [index, line] of readFileSync(map, 'utf8').split(/\r?\n/).entries()) {
  if (!line.startsWith('|') || line.startsWith('| 编号 ') || line.startsWith('|---')) continue;
  const label = 'kubernetes-ack/README.md:' + (index + 1);
  const fields = line.split('|').slice(1, -1).map(value => value.trim());
  assert.equal(fields.length, 5, label + ' 需要五列');
  const [id, source, status, local, goal] = fields;
  assert(/^[KPAG]\d{2,}$/.test(id) && !ids.has(id), label + ' 编号无效或重复：' + id);
  ids.add(id);
  const url = source.match(/^\[[^\]]+\]\((https:\/\/[^)]+)\)$/)?.[1];
  const { base } = sites.find(site => site.prefixes.includes(id[0]));
  assert(url?.startsWith(base), label + ' 需要官方入口');
  sources.add(url);
  const page = pageKey(url);
  if (!sourceIds.has(page)) sourceIds.set(page, new Set());
  sourceIds.get(page).add(id);
  assert(['案例', '索引', '待深化', '限定'].includes(status) && goal, label + ' 检查状态和验收问题');
  counts.set(status, (counts.get(status) ?? 0) + 1);
  for (const [position, entry] of local.split('、').entries()) {
    const link = entry.match(/^\[[^\]]+\]\(<([^>]+\.md)>\)$/)?.[1];
    assert(link, label + ' 需要相对 Markdown 链接：' + entry);
    const article = resolve(dirname(map), link);
    assert(article.startsWith(docs) && statSync(article, { throwIfNoEntry: false })?.isFile(),
      label + ' 找不到正文：' + link);
    if (position === 0 && status === '案例') {
      const section = goal.match(/^§ (.+?)<br>.+/)?.[1];
      const lines = readFileSync(article, 'utf8').split(/\r?\n/);
      assert(section && lines.some(line => /^#{2,6} /.test(line)
        && line.replace(/^#+ /, '').split(' {/*')[0] === section),
        label + ' 主文章中找不到案例小节：' + section);
    }
    articles.add(article);
  }
}

// 只保护已登记的稳定编号。增加新主题时可以继续追加，不能从计数推断官网覆盖率。
for (const [prefix, last] of Object.entries({ K: 403, P: 17, A: 311, G: 114 })) {
  for (let i = 1; i <= last; i++) {
    const id = prefix + String(i).padStart(2, '0');
    assert(ids.has(id), '缺少已登记的条目：' + id);
  }
}
// 这里核对的是已清点的官网入口。允许同一页有多个问题，不能用命中数推算整站覆盖率。
const scope = readFileSync(resolve(dirname(map), 'scope.md'), 'utf8');
const inventory = new Set();
const pending = new Set();
let inInventory = false;
for (const [index, line] of scope.split(/\r?\n/).entries()) {
  if (!line.startsWith('|')) inInventory = false;
  if (line === '| 官网入口与还要回答的问题 | 对照编号 |') {
    inInventory = true;
    continue;
  }
  if (!inInventory || line.startsWith('|---')) continue;
  const label = 'kubernetes-ack/scope.md:' + (index + 1);
  const row = line.match(/^\| \[[^\]]+\]\((https:\/\/[^)]+)\) \| (待核正文|[KPAG]\d+(?:、[KPAG]\d+)*) \|$/);
  assert(row, label + ' 需要官网链接和编号或待核正文');
  const page = pageKey(row[1]);
  assert(sites.some(site => row[1].startsWith(site.base)), label + ' 非官网入口');
  assert(!inventory.has(page), label + ' 重复入口：' + page);
  inventory.add(page);
  const expected = sourceIds.get(page);
  if (!expected) pending.add(page);
  assert.deepEqual(new Set(row[2].split('、')), expected ?? new Set(['待核正文']),
    label + ' 请同步该页面的验收编号：' + page);
}
for (const { name, prefixes, base, minimum } of sites) {
  const entries = [...inventory].filter(page => page.startsWith(base));
  assert(entries.length >= minimum, name + ' 目录缺少已清点的入口');
  const questions = [...ids].filter(id => prefixes.includes(id[0]));
  console.log(name, '已登记问题', questions.length, '已清点目录入口', entries.length,
    '其中待核正文', entries.filter(page => pending.has(page)).length);
}
console.log('主题', ids.size, '官方入口', sources.size, '站内文档', articles.size, Object.fromEntries(counts));
