import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {compile} from '@mdx-js/mdx';
import yaml from 'js-yaml';

// Offline article/configuration contracts, not product integration tests.
const root = fileURLToPath(new URL('../../', import.meta.url));
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8').replaceAll('\r\n', '\n');
const groups = [
  'docs/sre/observability/vector',
  'docs/sre/security/falco',
  'docs/automation/repositories/gitlab-self-managed',
  'docs/sre/reliability/chaos-engineering',
];
const files = groups.flatMap(directory => fs.readdirSync(path.join(root, directory))
  .filter(name => name.endsWith('.md')).map(name => `${directory}/${name}`));
files.push('docs/cloud-native/kubernetes/controllers/09-HPA.md',
  'docs/cloud-native/kubernetes/controllers/11-VPA推荐更新模式与HPA协作.md');
let pages = 0, answers = 0, diagrams = 0, yamlBlocks = 0, jsonBlocks = 0;
const configurations = [];
const diagramSources = [];
for (const file of files) {
  const source = read(file);
  const front = source.match(/^---\n([\s\S]*?)\n---\n/);
  assert(front, `${file}: frontmatter`);
  const metadata = yaml.load(front[1]);
  const body = source.slice(front[0].length);
  const prose = body.replace(/^```[^\n]*\n[\s\S]*?\n```/gm, '');
  assert.equal(metadata.sidebar_position, Number(path.basename(file).slice(0, 2)), file);
  assert.equal(prose.match(/^# (.+)$/m)?.[1], metadata.title, file);
  assert.equal((prose.match(/^# /gm) ?? []).length, 1, file);
  assert(metadata.description && metadata.tags.length, file);
  assert(!/面试|岗位职责|根据截图|一眼找到|网站与本地|\bTODO\b/u.test(prose), file);
  if (!path.basename(file).startsWith('00-')) {
    const questions = [...prose.matchAll(/^\*\*问题：[\s\S]*?\*\*\n\n([^\n]+)/gm)];
    assert(questions.length >= 2, `${file}: explicit exercise answers`);
    for (const question of questions) assert(question[1].trim(), `${file}: empty answer`);
    answers += questions.length;
  }
  for (const block of body.matchAll(/^```yaml\n([\s\S]*?)\n```/gm)) {
    configurations.push({file, value: yaml.load(block[1])});
    yamlBlocks++;
  }
  for (const block of body.matchAll(/^```json\n([\s\S]*?)\n```/gm)) {
    JSON.parse(block[1]);
    jsonBlocks++;
  }
  for (const block of body.matchAll(/^```mermaid\n([\s\S]*?)\n```/gm)) {
    diagramSources.push({file, code: block[1]});
    diagrams++;
  }
  await compile(body, {format: 'mdx'});
  pages++;
}
assert.equal(pages, 18);
for (const directory of groups) {
  const category = JSON.parse(read(`${directory}/_category_.json`));
  assert.equal(category.collapsed, true, directory);
  assert.equal(category.link.type, 'doc', directory);
}

const fixture = yaml.load(read('examples/observability/vector-lab/vector.yaml'));
assert.equal(fixture.sources.input.type, 'stdin');
assert.equal(fixture.transforms.normalize.reroute_dropped, true);
assert.equal(fixture.transforms.normalize.drop_on_error, true);
assert.deepEqual(fixture.sinks.normal.inputs, ['normalize']);
assert.deepEqual(fixture.sinks.quarantine.inputs, ['normalize.dropped']);
assert.equal(fixture.sinks.quarantine.target, 'stderr');
assert.equal(fixture.tests.length, 2);
const remapBlock = configurations.find(item => item.value?.transforms?.normalize);
assert.deepEqual(remapBlock.value.transforms.normalize, fixture.transforms.normalize);
const ruleTest = configurations.find(item => item.value?.tests);
assert.deepEqual(ruleTest.value.tests[0], fixture.tests[0]);

const vpa = configurations.find(item => item.value?.kind === 'VerticalPodAutoscaler').value;
assert.equal(vpa.apiVersion, 'autoscaling.k8s.io/v1');
assert.equal(vpa.spec.updatePolicy.updateMode, 'Off');
assert.equal(vpa.spec.resourcePolicy.containerPolicies[0].controlledValues, 'RequestsOnly');
const chaos = configurations.find(item => item.value?.kind === 'PodChaos').value;
assert.equal(chaos.spec.action, 'pod-failure');
assert.equal(chaos.spec.mode, 'one');
assert.equal(chaos.spec.duration, '30s');
assert.deepEqual(chaos.spec.selector.namespaces, ['chaos-lab']);
assert.equal(chaos.spec.selector.labelSelectors['chaos-opt-in'], 'true');
const compose = configurations.find(item => item.value?.services?.gitlab).value;
assert.match(compose.services.gitlab.image, /^\$\{GITLAB_IMAGE:\?/);
assert.deepEqual(compose.services.gitlab.ports, ['443:443', '2222:22']);
assert.equal(compose.services.gitlab.volumes.length, 3);

const hpaText = read('docs/cloud-native/kubernetes/controllers/09-HPA.md');
assert(!hpaText.includes('custom-metrics.metrics.k8s.io'));
assert(!hpaText.includes('insecureSkipTLSVerify: true'));
assert(!hpaText.includes('--master=http://'));
assert(hpaText.includes('默认值是 15 秒'));
assert.equal(Math.ceil(4 * 80 / 50), 7);
assert.equal(200 / 250 * 100, 80);
assert.equal(200 / 500 * 100, 40);
assert.equal((20000 * 1000 * 600 / 1024 ** 3).toFixed(2), '11.18');
assert.equal((20000 * 1000 * 600 * 1.5 / 1024 ** 3).toFixed(2), '16.76');
assert.equal(12000000000 / (25000000 - 20000000), 2400);
assert.equal(1200 * 2 / 60, 40);
assert.equal(2 * 100, 200);
const option = name => {
  const index = process.argv.indexOf(name);
  return index < 0 ? undefined : process.argv[index + 1];
};
let renderedDiagrams = 0;
if (option('--browser')) {
  assert(option('--node-modules'), '--browser requires --node-modules');
  const resolver = createRequire(path.join(path.resolve(option('--node-modules')), '__article_resolver.cjs'));
  const {chromium} = resolver('playwright');
  const server = createServer(async (request, response) => {
    try {
      const requestPath = decodeURIComponent((request.url ?? '/').split('?')[0]);
      if (requestPath === '/') {
        response.setHeader('Content-Type', 'text/html; charset=utf-8');
        response.end('<!doctype html><meta charset="utf-8"><style>body{font:18px Arial,sans-serif;margin:24px;color:#123}section{padding:18px;border:1px solid #ddd;margin-bottom:24px}svg{max-width:100%;height:auto;display:block;margin:auto}h2{font-size:20px}</style><main></main><script type="module">import mermaid from "/node_modules/mermaid/dist/mermaid.esm.min.mjs";mermaid.initialize({startOnLoad:false,securityLevel:"strict",theme:"default"});window.articleMermaid=mermaid;</script>');
        return;
      }
      const asset = path.resolve(root, '.' + requestPath);
      const allowed = path.join(root, 'node_modules', 'mermaid') + path.sep;
      if (!asset.startsWith(allowed)) {response.statusCode = 404; response.end(); return;}
      response.setHeader('Content-Type', 'text/javascript; charset=utf-8');
      response.end(fs.readFileSync(asset));
    } catch {response.statusCode = 404; response.end();}
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({headless:true, executablePath:path.resolve(option('--browser'))});
    const page = await browser.newPage({viewport:{width:1400, height:1000}});
    const base = `http://127.0.0.1:${server.address().port}`;
    await page.route('**/*', route => route.request().url().startsWith(base + '/') ? route.continue() : route.abort());
    await page.goto(base);
    await page.waitForFunction(() => Boolean(window.articleMermaid), null, {timeout:20000});
    renderedDiagrams = await page.evaluate(async items => {
      for (const [index, item] of items.entries()) {
        await window.articleMermaid.parse(item.code);
        const result = await window.articleMermaid.render(`article-figure-${index}`, item.code);
        const section = document.createElement('section');
        const title = document.createElement('h2');
        title.textContent = item.file.split('/').at(-1);
        const figure = document.createElement('div');
        figure.innerHTML = result.svg;
        section.append(title, figure);
        document.querySelector('main').append(section);
        if (!figure.querySelector('svg')) throw new Error(item.file);
      }
      return items.length;
    }, diagramSources);
    if (option('--screenshot')) await page.screenshot({path:path.resolve(option('--screenshot')), fullPage:true});
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}
console.log(JSON.stringify({pages, explicitAnswers: answers, diagrams, yamlBlocks, jsonBlocks,
  renderedDiagrams,
  boundary: 'Offline MDX/YAML/configuration/arithmetic checks only; no Vector/Falco/Kubernetes/GitLab or fault injection executed.'}, null, 2));
