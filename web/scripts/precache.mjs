// After `next build` (static export): write out/precache.json listing every file, used by the service worker
// to cache the whole app on install so it opens and works offline.
import fs from 'node:fs';
import path from 'node:path';
const out = path.resolve('out');
const files = [];
(function walk(d) {
  for (const f of fs.readdirSync(d)) {
    const fp = path.join(d, f);
    if (fs.statSync(fp).isDirectory()) walk(fp);
    else files.push('/' + path.relative(out, fp).split(path.sep).join('/'));
  }
})(out);
const list = files.filter((f) => !f.endsWith('.txt') && !f.endsWith('.map') && f !== '/sw.js' && f !== '/precache.json')
  .map((f) => (f.endsWith('/index.html') ? f.slice(0, -'index.html'.length) : f));
const version = Date.now().toString(36);
fs.writeFileSync(path.join(out, 'precache.json'), JSON.stringify({ version, files: list }));
console.log(`[precache] ${list.length} files, version ${version}`);
