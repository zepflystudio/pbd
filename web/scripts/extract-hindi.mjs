// Lists every piece of UI text containing Devanagari in web/app, web/components, web/lib.
// Output: scripts/hindi-strings.json { exact: [..], templates: [..] } — used to build lib/i18n-en.js.
import fs from 'node:fs';
import path from 'node:path';

const DEV = /[ऀ-ॿ]/;
const files = [];
for (const d of ['app', 'components', 'lib']) (function walk(p) {
  for (const f of fs.readdirSync(p)) { const fp = path.join(p, f); if (fs.statSync(fp).isDirectory()) walk(fp); else if (/\.js$/.test(f) && !f.startsWith('i18n')) files.push(fp); }
})(d);

const exact = new Set(), templates = new Set();
for (const f of files) {
  const src = fs.readFileSync(f, 'utf8');
  // string literals
  for (const m of src.matchAll(/'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"/g)) { const s = (m[1] ?? m[2]); if (DEV.test(s)) exact.add(s.trim()); }
  // template literals
  for (const m of src.matchAll(/`((?:[^`\\]|\\.)*)`/g)) { const s = m[1]; if (!DEV.test(s)) continue; if (s.includes('${')) templates.add(s.trim()); else exact.add(s.trim()); }
  // JSX text between tags / expressions
  for (const m of src.matchAll(/>([^<>{}`]*[ऀ-ॿ][^<>{}`]*)(?=[<{])/g)) { const s = m[1].replace(/\s+/g, ' ').trim(); if (s) exact.add(s); }
  for (const m of src.matchAll(/\}([^<>{}`]*[ऀ-ॿ][^<>{}`]*)(?=[<{])/g)) { const s = m[1].replace(/\s+/g, ' ').trim(); if (s) exact.add(s); }
}
const out = { exact: [...exact].sort(), templates: [...templates].sort() };
fs.writeFileSync('scripts/hindi-strings.json', JSON.stringify(out, null, 1));
console.log('exact', out.exact.length, 'templates', out.templates.length);
