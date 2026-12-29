// The manifest is a snapshot of *moved* pages only. Newly added articles
// must not inherit an old address just because they share a destination.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

const source = new URL('../../contributing/migrations/legacy-doc-routes.json', import.meta.url);
const groups = JSON.parse(fs.readFileSync(source, 'utf8'));

export function legacyRoutes() {
  const redirects = new Map();
  for (const [oldDir, destinations] of Object.entries(groups)) {
    for (const [newDir, names] of Object.entries(destinations)) {
      for (const name of names) {
        const from = 'docs/' + oldDir + '/' + name;
        const to = 'docs/' + newDir + '/' + name;
        for (const p of [from, to]) {
          assert(!/[\\?#%<>"]/.test(p) && path.posix.normalize(p) === p && p.startsWith('docs/'), p);
        }
        assert(!redirects.has(from), 'Duplicate legacy URL: ' + from);
        redirects.set(from, to);
      }
    }
  }
  return redirects;
}

export default function legacyDocRoutes() {
  return {
    name: 'legacy-doc-routes',
    async postBuild({outDir, siteConfig, routesPaths}) {
      const paths = new Set(routesPaths.map(p => decodeURI(p).replace(/^\/|\/$/g, '')));
      const base = siteConfig.baseUrl;
      const routes = legacyRoutes();
      for (const [from, to] of routes) {
        assert(!paths.has(from), 'Legacy URL collides with an active page: ' + from);
        assert(paths.has(to), 'Missing redirect target: ' + to);
        const dir = path.join(outDir, from);
        const file = path.join(dir, 'index.html');
        const url = encodeURI(base + to + '/');
        const marker = '<!-- legacy-doc-route -->';
        const html = marker + '<!doctype html><html lang="zh-CN"><meta charset="utf-8">' +
          '<title>文档已迁移</title><meta name="robots" content="noindex">' +
          '<link rel="canonical" href="' + siteConfig.url + url + '">' +
          '<script>location.replace(' + JSON.stringify(url) + '+location.search+location.hash)</script>' +
          '<meta http-equiv="refresh" content="0;url=' + url + '">' +
          '<a href="' + url + '">前往文章新位置</a></html>';
        fs.mkdirSync(dir, {recursive:true});
        if (fs.existsSync(file)) assert(fs.readFileSync(file, 'utf8').startsWith(marker), file);
        fs.writeFileSync(file, html);
      }
      console.log('Legacy article redirects: ' + routes.size);
    },
  };
}
