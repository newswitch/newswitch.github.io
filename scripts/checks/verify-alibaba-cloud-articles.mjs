import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {compile} from '@mdx-js/mdx';
import yaml from 'js-yaml';

const root = fileURLToPath(new URL('../../', import.meta.url));
const base = 'docs/cloud-native/public-cloud';
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8').replaceAll('\r\n', '\n');
const pages = [];
const initialProducts = new Set(['ack', 'ecs', 'load-balancing', 'oss', 'rds', 'redis']);
function visit(directory) {
  const category = JSON.parse(read(`${directory}/_category_.json`));
  assert.equal(category.collapsed, true, directory);
  assert.equal(category.link.type, 'doc', directory);
  for (const item of fs.readdirSync(path.join(root, directory), {withFileTypes:true})) {
    const relative = `${directory}/${item.name}`;
    // This contract owns the original 17 pages, not subsequently added products.
    // SLS/ARMS/WAF/Anti-DDoS/KMS have verify-alibaba-observability-security.
    // Other vendors have independent learning-module checks.
    if (item.isDirectory()) {
      if ((directory === base && item.name === 'alibaba-cloud') ||
          (directory === `${base}/alibaba-cloud` && initialProducts.has(item.name))) visit(relative);
    }
    else if (item.name.endsWith('.md')) pages.push(relative);
  }
}
visit(base);
let answers = 0, diagrams = 0, jsonBlocks = 0;
const parsedBlocks = [];
for (const file of pages) {
  const source = read(file);
  const front = source.match(/^---\n([\s\S]*?)\n---\n/);
  assert(front, file);
  const metadata = yaml.load(front[1]);
  const body = source.slice(front[0].length);
  const prose = body.replace(/^```[^\n]*\n[\s\S]*?\n```/gm, '');
  const position = Number(path.basename(file).slice(0, 2));
  assert.equal(metadata.sidebar_position, position, file);
  assert(metadata.sidebar_label.startsWith(`${String(position).padStart(2, '0')}. `), file);
  assert.equal(prose.match(/^# (.+)$/m)?.[1], metadata.title, file);
  assert.equal((prose.match(/^# /gm) ?? []).length, 1, file);
  assert(metadata.description && metadata.tags.length, file);
  assert(!/面试|岗位职责|根据截图|一眼找到|网站与本地|\bTODO\b/u.test(prose), file);
  if (position !== 0) {
    const questions = [...prose.matchAll(/^\*\*问题：[\s\S]*?\*\*\n\n([^\n]+)/gm)];
    assert(questions.length >= 3, `${file}: missing explicit answers`);
    assert(questions.every(question => question[1].trim()), file);
    answers += questions.length;
    assert.match(body, /https:\/\/www\.alibabacloud\.com\/help\//, `${file}: official reference`);
  }
  for (const block of body.matchAll(/^```json\n([\s\S]*?)\n```/gm)) {
    parsedBlocks.push({file, value:JSON.parse(block[1])});
    jsonBlocks++;
  }
  diagrams += (body.match(/^```mermaid/gm) ?? []).length;
  await compile(body, {format:'mdx'});
}
assert.equal(pages.length, 17);
assert.equal(answers, 45);
assert.equal(diagrams, 3);
assert.equal(jsonBlocks, 2);
const policy = JSON.parse(read('examples/public-cloud/alibaba-cloud/read-models-policy.json'));
assert.deepEqual(parsedBlocks.find(block => block.value.Statement).value, policy);
assert.deepEqual(policy.Statement[0].Action, ['oss:GetObject']);
assert.deepEqual(policy.Statement[0].Resource, ['acs:oss:*:*:learning-models-example/releases/*']);
assert(!JSON.stringify(policy).includes('"oss:*"'));
const cases = JSON.parse(read('examples/public-cloud/alibaba-cloud/learning-cases.json'));
assert.equal(cases.reviewed_on, '2026-12-10');
assert.deepEqual(parsedBlocks.find(block => block.value.Instances).value, cases.ecs_inventory_excerpt);
const costBefore = ['compute','storage','network','backup','observability']
  .reduce((sum, key) => sum + cases.cost[key], 0);
const costAfter = costBefore - cases.cost.compute * cases.cost.compute_reduction;
assert.equal(costBefore, 1000);
assert.equal(costAfter, 880);
assert.equal((costBefore - costAfter) / costBefore, 0.12);
assert.equal((cases.small_io.iops * cases.small_io.bytes_per_io / 1024 ** 2).toFixed(2), '11.72');
assert.equal(cases.connections.pods * cases.connections.pool_max, 3600);
assert.equal((cases.connections.pods + cases.connections.rollout_extra_pods) * cases.connections.pool_max, 4800);
assert.equal(cases.shards_gib.used.reduce((a, b) => a + b), 32);
assert.equal(cases.shards_gib.used[0] / cases.shards_gib.capacity_each, 0.96875);
assert.equal(cases.versions_tib.current * (1 + cases.versions_tib.previous_versions_of_same_size), 30);
assert.equal(cases.inflight.requests_per_second * cases.inflight.mean_seconds, 450);
const neededIps = cases.address_budget.new_nodes * (cases.address_budget.node_ips_each + cases.address_budget.pod_ips_each);
assert.equal(neededIps, 210);
assert(neededIps > cases.address_budget.available);
console.log(JSON.stringify({pages:pages.length, explicitAnswers:answers, diagrams, jsonBlocks,
  boundary:'Offline MDX/JSON/article contracts and arithmetic only; no cloud credentials, SDK/API calls, resource changes, billing or live restore tests.'}, null, 2));
