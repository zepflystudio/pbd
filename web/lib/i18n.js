'use client';
// Language switch (हिंदी ⇄ English).
// The UI is written in Hindi. In English mode every Hindi text on screen is replaced from the
// dictionary in lib/i18n-en.js (generated from the source by scripts/build-i18n.mjs), and new
// text is translated as React renders it. Data (names, amounts) is never touched.
import { useEffect, useState } from 'react';
import DICT from './i18n-en';

const DEV = /[ऀ-ॿ]/;
const KEY = 'pbd_lang';

export const getLang = () => (typeof window !== 'undefined' && localStorage.getItem(KEY) === 'en' ? 'en' : 'hi');
export function setLang(l) { localStorage.setItem(KEY, l); location.reload(); }
export function useLang() {
  const [l, setL] = useState('hi');
  useEffect(() => setL(getLang()), []);
  return l;
}

const exact = new Map(Object.entries(DICT.exact || {}).map(([k, v]) => [norm(k), v]));
const patterns = (DICT.templates || []).map(([re, en]) => [new RegExp(re), en]);
function norm(s) { return s.replace(/\s+/g, ' ').trim(); }

/** Translate one string (exact match, then template patterns, then each Hindi piece of a "a · b" list). */
export function tr(s) {
  if (!s || !DEV.test(s)) return s;
  const k = norm(s);
  if (exact.has(k)) return exact.get(k);
  for (const [re, en] of patterns) {
    const m = k.match(re);
    if (m) return en.replace(/\$(\d+)/g, (_, i) => tr(m[Number(i)] ?? ''));
  }
  for (const sep of [' · ', ' — ', ' / ', ', ']) {
    if (k.includes(sep)) { const parts = k.split(sep); const t = parts.map((p) => tr(p)); if (t.some((x, i) => x !== parts[i])) return t.join(sep); }
  }
  return s;
}

function trText(node) {
  const v = node.nodeValue;
  if (!v || !DEV.test(v)) return;
  const t = tr(v);
  if (t !== v) {
    const lead = v.match(/^\s*/)[0], tail = v.match(/\s*$/)[0];
    node.nodeValue = lead + t.trim() + tail;
  }
}
const ATTRS = ['placeholder', 'title', 'aria-label'];
function trEl(el) {
  for (const a of ATTRS) { const v = el.getAttribute?.(a); if (v && DEV.test(v)) el.setAttribute(a, tr(v)); }
}
function walk(root) {
  if (root.nodeType === 3) return trText(root);
  if (root.nodeType !== 1) return;
  trEl(root);
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  let n;
  while ((n = w.nextNode())) { if (n.nodeType === 3) trText(n); else trEl(n); }
}

let started = false;
export function startTranslator() {
  if (started || getLang() !== 'en') return;
  started = true;
  document.documentElement.lang = 'en';
  walk(document.body);
  document.title = tr(document.title);
  for (const fn of ['alert', 'confirm', 'prompt']) { const orig = window[fn].bind(window); window[fn] = (msg, ...rest) => orig(tr(String(msg ?? '')), ...rest); }
  const pending = new Set();
  let raf = 0;
  const obs = new MutationObserver((muts) => {
    for (const m of muts) {
      if (m.type === 'characterData') pending.add(m.target);
      else if (m.type === 'attributes') pending.add(m.target);
      else m.addedNodes.forEach((n) => pending.add(n));
    }
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; const list = [...pending]; pending.clear(); list.forEach((n) => n.isConnected && walk(n)); });
  });
  obs.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}
