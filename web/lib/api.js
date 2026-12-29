'use client';
// API client. Same-origin fetch, cookie session, CSRF header on every write.
// `save()` is used by all daily entry forms: works offline (queued in IndexedDB) and syncs later without duplicates.
import { outboxAdd, outboxAll, outboxRemove, outboxUpdate, uuid } from './outbox';

export class ApiError extends Error {
  constructor(status, body) { super(body?.error || `Error ${status}`); this.status = status; this.body = body || {}; this.code = body?.code; this.field = body?.field; }
}

let ownerPasswordPrompt = null; // set by <OwnerPasswordHost/>
export const setOwnerPasswordPrompt = (fn) => { ownerPasswordPrompt = fn; };
let syncListeners = new Set();
export const onSyncChange = (fn) => { syncListeners.add(fn); return () => syncListeners.delete(fn); };
const notify = async () => { const n = (await outboxAll().catch(() => [])).length; syncListeners.forEach((f) => f(n)); };

export async function api(path, { method = 'GET', body, headers = {}, form, raw } = {}) {
  const h = { 'X-Requested-With': 'pbd', ...headers };
  let payload;
  if (form) payload = form;
  else if (body !== undefined) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(path, { method, headers: h, body: payload, credentials: 'same-origin', cache: 'no-store' });
  if (raw) return res;
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json().catch(() => ({})) : await res.text();
  if (res.status === 401 && !path.startsWith('/api/auth/')) {
    if (typeof window !== 'undefined' && !/^\/(login|track)(\/|$)/.test(location.pathname)) location.href = '/login/';
  }
  if (!res.ok) throw new ApiError(res.status, typeof data === 'object' ? data : { error: String(data).slice(0, 200) });
  return data;
}
export const get = (p) => api(p);
export const post = (p, body, o = {}) => api(p, { ...o, method: 'POST', body });
export const put = (p, body, o = {}) => api(p, { ...o, method: 'PUT', body });
export const del = (p, o = {}) => api(p, { ...o, method: 'DELETE' });

/** Retry once with the owner's password if the server asks for it (back-dated correction). */
async function withOwnerPassword(fn) {
  try { return await fn({}); } catch (e) {
    if (e.code === 'OWNER_PASSWORD_REQUIRED' && ownerPasswordPrompt) {
      const pw = await ownerPasswordPrompt(e.message);
      if (!pw) throw e;
      return fn({ 'X-Owner-Password': pw });
    }
    throw e;
  }
}
export const putSafe = (p, body) => withOwnerPassword((h) => api(p, { method: 'PUT', body, headers: h }));
export const delSafe = (p) => withOwnerPassword((h) => api(p, { method: 'DELETE', headers: h }));
export const postSafe = (p, body, extra = {}) => withOwnerPassword((h) => api(p, { method: 'POST', body, headers: { ...extra, ...h } }));

/**
 * Save a daily entry. Online → normal POST with Idempotency-Key. Offline / network error → queued.
 * Returns { queued: true } or the server row.
 */
export async function save(path, body, { source = 'ui' } = {}) {
  const item = { key: uuid(), path, body, created: Date.now(), createdAt: new Date().toISOString(), source, tries: 0, error: null };
  const headers = { 'Idempotency-Key': item.key, 'X-Client-Created-At': item.createdAt, 'X-Source': source };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) { await outboxAdd(item); notify(); registerSync(); return { queued: true }; }
  try {
    return await withOwnerPassword((h) => api(path, { method: 'POST', body, headers: { ...headers, ...h } }));
  } catch (e) {
    if (e instanceof ApiError) throw e; // server answered → real error, show it
    await outboxAdd(item); notify(); registerSync();
    return { queued: true };
  }
}

function registerSync() {
  navigator.serviceWorker?.ready.then((r) => r.sync?.register('pbd-outbox')).catch(() => {});
}

let flushing = false;
/** Send queued entries in order. Stops on auth errors; keeps failed items with their error for the user to fix. */
export async function flushOutbox() {
  if (flushing || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
  flushing = true;
  try {
    for (const item of await outboxAll()) {
      if (item.error && item.blocked) continue;
      try {
        const res = await fetch(item.path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'pbd', 'Idempotency-Key': item.key, 'X-Client-Created-At': item.createdAt, 'X-Source': item.source === 'ai' ? 'ai' : 'sync' }, body: JSON.stringify(item.body) });
        if (res.ok) { await outboxRemove(item.key); continue; }
        const b = await res.json().catch(() => ({}));
        if (res.status === 401) break;
        if (res.status === 409 || res.status === 429 || res.status >= 500) { item.tries++; await outboxUpdate(item); continue; }
        item.error = b.error || `Error ${res.status}`; item.blocked = true; item.status = res.status;
        await outboxUpdate(item);
      } catch { break; } // network down again
    }
  } finally { flushing = false; notify(); }
}
export { outboxAll, outboxRemove, outboxUpdate };

export function download(path) {
  const a = document.createElement('a');
  a.href = path; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
}
