/* PBD ERP service worker.
 * - Precaches the whole static app (list from /precache.json) → app opens with no network.
 * - Pages: network-first, fallback to cache. Static assets: cache-first.
 * - API GET: network-first, fallback to last cached response (worker list etc. available offline).
 * - Background Sync ("pbd-outbox"): sends queued offline entries even if the app was closed (Chrome/Android).
 *   Each entry carries an Idempotency-Key, so a retry never creates a duplicate.
 */
const STATIC = 'pbd-static-';
const API = 'pbd-api-v1';

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    try {
      const res = await fetch('/precache.json', { cache: 'no-store' });
      const { version, files } = await res.json();
      const c = await caches.open(STATIC + version);
      for (let i = 0; i < files.length; i += 20) await c.addAll(files.slice(i, i + 20)).catch(() => {});
    } catch { /* dev mode: no precache list */ }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    let current = null;
    try { current = STATIC + (await (await fetch('/precache.json', { cache: 'no-store' })).json()).version; } catch { /* offline */ }
    for (const k of await caches.keys()) if (k.startsWith(STATIC) && current && k !== current) await caches.delete(k);
    await self.clients.claim();
  })());
});

async function fromCache(req, opts) {
  for (const k of await caches.keys()) { const c = await caches.open(k); const m = await c.match(req, opts); if (m) return m; }
  return null;
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/')) {
    if (url.pathname.startsWith('/api/files/') || url.pathname.includes('format=') || url.search.includes('format=') || url.pathname.startsWith('/api/track/')) return;
    e.respondWith((async () => {
      try {
        const res = await fetch(req);
        if (res.ok && (res.headers.get('content-type') || '').includes('application/json')) (await caches.open(API)).put(req, res.clone());
        return res;
      } catch {
        const c = await (await caches.open(API)).match(req);
        return c || new Response(JSON.stringify({ error: 'Offline — data network aane par dikhega', offline: true }), { status: 503, headers: { 'Content-Type': 'application/json' } });
      }
    })());
    return;
  }
  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      try { return await fetch(req); } catch {
        return (await fromCache(url.pathname, { ignoreSearch: true })) || (await fromCache(url.pathname + '/', { ignoreSearch: true })) || (await fromCache('/', { ignoreSearch: true })) || new Response('Offline', { status: 503 });
      }
    })());
    return;
  }
  e.respondWith((async () => (await fromCache(req)) || fetch(req))());
});

// ---------- offline outbox (same IndexedDB schema as lib/outbox.js) ----------
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('pbd-offline', 2);
    r.onupgradeneeded = () => { const d = r.result; for (const s of ['outbox', 'gps']) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, { keyPath: s === 'gps' ? 'id' : 'key' }); if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv'); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
const all = (db, s) => new Promise((res, rej) => { const r = db.transaction(s).objectStore(s).getAll(); r.onsuccess = () => res(r.result || []); r.onerror = () => rej(r.error); });
const put = (db, s, v) => new Promise((res, rej) => { const t = db.transaction(s, 'readwrite'); t.objectStore(s).put(v); t.oncomplete = res; t.onerror = () => rej(t.error); });
const delk = (db, s, k) => new Promise((res, rej) => { const t = db.transaction(s, 'readwrite'); t.objectStore(s).delete(k); t.oncomplete = res; t.onerror = () => rej(t.error); });

async function flush() {
  const db = await idb();
  const items = (await all(db, 'outbox')).sort((a, b) => a.created - b.created);
  for (const it of items) {
    if (it.blocked) continue;
    let res;
    try {
      res = await fetch(it.path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'pbd', 'Idempotency-Key': it.key, 'X-Client-Created-At': it.createdAt, 'X-Source': it.source === 'ai' ? 'ai' : 'sync' }, body: JSON.stringify(it.body) });
    } catch { throw new Error('network'); } // let the browser retry the sync later
    if (res.ok) { await delk(db, 'outbox', it.key); continue; }
    if (res.status === 401) break;
    if (res.status === 409 || res.status === 429 || res.status >= 500) continue;
    const b = await res.json().catch(() => ({}));
    await put(db, 'outbox', { ...it, error: b.error || `Error ${res.status}`, blocked: true, status: res.status });
  }
  db.close();
  for (const c of await self.clients.matchAll()) c.postMessage({ type: 'outbox-flushed' });
}

self.addEventListener('sync', (e) => { if (e.tag === 'pbd-outbox') e.waitUntil(flush()); });
self.addEventListener('message', (e) => {
  if (e.data?.type === 'logout') caches.delete(API);
  if (e.data?.type === 'flush') flush().catch(() => {});
});
