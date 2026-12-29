// Offline outbox in IndexedDB. Every entry form write goes here first if the network is down.
// Each item carries an Idempotency-Key (uuid) so retries can never create duplicates on the server.
const DB = 'pbd-offline';
const STORE = 'outbox';

function open() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 2);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'key' });
      if (!db.objectStoreNames.contains('gps')) db.createObjectStore('gps', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function tx(store, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let out;
    Promise.resolve(fn(s)).then((v) => { out = v; });
    t.oncomplete = () => { db.close(); resolve(out); };
    t.onerror = () => { db.close(); reject(t.error); };
  });
}
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export const outboxAdd = (item) => tx(STORE, 'readwrite', (s) => req(s.put(item)));
export const outboxAll = () => tx(STORE, 'readonly', (s) => req(s.getAll())).then((a) => (a || []).sort((x, y) => x.created - y.created));
export const outboxRemove = (key) => tx(STORE, 'readwrite', (s) => req(s.delete(key)));
export const outboxUpdate = (item) => tx(STORE, 'readwrite', (s) => req(s.put(item)));

export const gpsAdd = (p) => tx('gps', 'readwrite', (s) => req(s.put(p)));
export const gpsAll = () => tx('gps', 'readonly', (s) => req(s.getAll())).then((a) => (a || []).sort((x, y) => x.t - y.t));
export const gpsRemove = (ids) => tx('gps', 'readwrite', (s) => Promise.all(ids.map((id) => req(s.delete(id)))));

export const kvGet = (k) => tx('kv', 'readonly', (s) => req(s.get(k)));
export const kvSet = (k, v) => tx('kv', 'readwrite', (s) => req(s.put(v, k)));

export function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
