// WhatsApp via the owner's own account (WhatsApp Web multi-device session) using Baileys
// (WhiskeySockets/Baileys, stable 6.7.x line). Pure WebSocket client — no Chromium needed.
// * Session (creds + signal keys) is stored in Postgres, encrypted with AES-256-GCM (ENCRYPTION_KEY).
// * Messages go through a single queue with a minimum gap + jitter and a per-day cap to avoid bans.
// * Every message attempt is logged in wa_messages.
import QRCode from 'qrcode';
import pino from 'pino';
import { config } from '../config.js';
import { many, one, q } from '../db.js';
import { encrypt, decrypt } from '../lib/crypto.js';
import { today } from '../lib/dates.js';

const state = { status: config.whatsapp.enabled ? 'disconnected' : 'disabled', qr: null, qrDataUrl: null, me: null, lastError: null, since: null };
let sock = null;
let starting = false;
let reconnectTimer = null;
let transport = null; // test hook: async (jid, text) => void

export const waStatus = () => ({ ...state, daily_limit: config.whatsapp.dailyLimit });
export function setTransport(fn) { transport = fn; }

// ---------- encrypted DB auth state ----------
async function dbAuthState(B) {
  const { initAuthCreds, BufferJSON, proto } = B;
  const read = async (key) => {
    const r = await one('SELECT data FROM wa_auth WHERE key=$1', [key]);
    if (!r) return null;
    try { return JSON.parse(decrypt(r.data), BufferJSON.reviver); } catch { return null; }
  };
  const write = (key, val) => q(`INSERT INTO wa_auth (key, data, updated_at) VALUES ($1,$2,now()) ON CONFLICT (key) DO UPDATE SET data=EXCLUDED.data, updated_at=now()`, [key, encrypt(JSON.stringify(val, BufferJSON.replacer))]);
  const del = (key) => q('DELETE FROM wa_auth WHERE key=$1', [key]);
  const creds = (await read('creds')) || initAuthCreds();
  return {
    state: {
      creds,
      keys: {
        get: async (type, ids) => {
          const out = {};
          for (const id of ids) {
            let v = await read(`${type}-${id}`);
            if (type === 'app-state-sync-key' && v) v = proto.Message.AppStateSyncKeyData.fromObject(v);
            out[id] = v;
          }
          return out;
        },
        set: async (data) => {
          for (const type of Object.keys(data)) for (const id of Object.keys(data[type])) {
            const v = data[type][id];
            if (v) await write(`${type}-${id}`, v); else await del(`${type}-${id}`);
          }
        },
      },
    },
    saveCreds: () => write('creds', creds),
  };
}

export async function startWhatsApp() {
  if (!config.whatsapp.enabled || starting || sock) return waStatus();
  starting = true;
  try {
    const B = await import('baileys');
    const makeWASocket = B.default?.default || B.default || B.makeWASocket;
    const { state: auth, saveCreds } = await dbAuthState(B);
    const logger = pino({ level: 'silent' });
    let version;
    try { ({ version } = await B.fetchLatestBaileysVersion()); } catch { /* use bundled default */ }
    state.status = 'connecting';
    sock = makeWASocket({
      ...(version ? { version } : {}),
      auth: { creds: auth.creds, keys: B.makeCacheableSignalKeyStore(auth.keys, logger) },
      logger, printQRInTerminal: false, browser: B.Browsers.ubuntu('PBD ERP'), markOnlineOnConnect: false, syncFullHistory: false,
    });
    sock.ev.on('creds.update', saveCreds);
    sock.ev.on('connection.update', async (u) => {
      if (u.qr) {
        state.status = 'qr'; state.qr = u.qr;
        state.qrDataUrl = await QRCode.toDataURL(u.qr, { margin: 1, width: 280 });
      }
      if (u.connection === 'open') {
        state.status = 'connected'; state.qr = null; state.qrDataUrl = null; state.lastError = null; state.since = new Date().toISOString();
        state.me = sock.user?.id?.split(':')[0] || null;
      }
      if (u.connection === 'close') {
        const code = u.lastDisconnect?.error?.output?.statusCode;
        const loggedOut = code === B.DisconnectReason.loggedOut;
        state.lastError = u.lastDisconnect?.error?.message || null;
        sock = null;
        if (loggedOut) { await q('DELETE FROM wa_auth'); state.status = 'disconnected'; state.me = null; }
        else { state.status = 'reconnecting'; clearTimeout(reconnectTimer); reconnectTimer = setTimeout(() => startWhatsApp().catch(() => {}), 5000); }
      }
    });
    const saveContacts = async (list) => {
      for (const c of list || []) {
        if (!c.id || !c.id.endsWith('@s.whatsapp.net')) continue;
        const name = c.name || c.notify || c.verifiedName || null;
        await q(`INSERT INTO wa_contacts (jid, name, phone) VALUES ($1,$2,$3) ON CONFLICT (jid) DO UPDATE SET name=COALESCE(EXCLUDED.name, wa_contacts.name), updated_at=now()`, [c.id, name, c.id.split('@')[0]]).catch(() => {});
      }
    };
    sock.ev.on('contacts.upsert', saveContacts);
    sock.ev.on('contacts.update', saveContacts);
    sock.ev.on('messaging-history.set', ({ contacts }) => saveContacts(contacts));
  } catch (e) {
    state.status = 'error'; state.lastError = e.message; sock = null;
    console.error('[whatsapp]', e.message);
  } finally { starting = false; }
  return waStatus();
}

export async function logoutWhatsApp() {
  try { await sock?.logout(); } catch { /* ignore */ }
  sock = null;
  await q('DELETE FROM wa_auth');
  state.status = 'disconnected'; state.me = null; state.qr = null; state.qrDataUrl = null;
  return waStatus();
}

export async function hasSession() { return !!(await one(`SELECT 1 FROM wa_auth WHERE key='creds'`)); }

// ---------- contacts ----------
const normPhone = (p) => {
  const d = String(p || '').replace(/\D/g, '');
  if (d.length === 10) return `91${d}`;
  if (d.length === 12 && d.startsWith('91')) return d;
  return null;
};

/** Find a contact by 'owner', a phone number, or a name (WhatsApp contacts, then staff, workers, contractors, vendors). */
export async function findContact(to) {
  const t = String(to || '').trim();
  if (!t) return null;
  if (t.toLowerCase() === 'owner') {
    const s = await one(`SELECT value FROM settings WHERE key='owner_whatsapp'`);
    const ph = normPhone(s?.value) || normPhone((await one(`SELECT phone FROM users WHERE role='owner' AND active AND phone IS NOT NULL ORDER BY id LIMIT 1`))?.phone) || state.me;
    return ph ? { name: 'Owner', phone: ph } : null;
  }
  const ph = normPhone(t);
  if (ph) return { name: t, phone: ph };
  const like = `%${t}%`;
  const rows = await many(`SELECT * FROM (
    SELECT name, phone, 1 AS pr FROM wa_contacts WHERE name ILIKE $1
    UNION ALL SELECT name, phone, 2 FROM users WHERE name ILIKE $1 AND phone IS NOT NULL
    UNION ALL SELECT name, phone, 3 FROM employees WHERE name ILIKE $1 AND phone IS NOT NULL
    UNION ALL SELECT name, phone, 4 FROM contractors WHERE name ILIKE $1 AND phone IS NOT NULL
    UNION ALL SELECT name, phone, 5 FROM vendors WHERE name ILIKE $1 AND phone IS NOT NULL
    ) c ORDER BY pr, length(name) LIMIT 5`, [like]);
  const hit = rows.find((r) => normPhone(r.phone));
  return hit ? { name: hit.name, phone: normPhone(hit.phone), candidates: rows.map((r) => r.name) } : null;
}

export async function searchContacts(qs) {
  const like = `%${String(qs || '').slice(0, 40)}%`;
  return many(`SELECT name, phone, 'whatsapp' AS src FROM wa_contacts WHERE name ILIKE $1
    UNION ALL SELECT name, phone, 'staff' FROM users WHERE name ILIKE $1 AND phone IS NOT NULL
    UNION ALL SELECT name, phone, 'worker' FROM employees WHERE name ILIKE $1 AND phone IS NOT NULL
    UNION ALL SELECT name, phone, 'thekedar' FROM contractors WHERE name ILIKE $1 AND phone IS NOT NULL
    UNION ALL SELECT name, phone, 'vendor' FROM vendors WHERE name ILIKE $1 AND phone IS NOT NULL LIMIT 30`, [like]);
}

export async function sentToday() {
  const r = await one(`SELECT COUNT(*)::int n FROM wa_messages WHERE status='sent' AND (created_at AT TIME ZONE 'Asia/Kolkata')::date = $1::date`, [today()]);
  return r.n;
}

// ---------- sending (serial queue with spacing) ----------
let chain = Promise.resolve();
let lastSentAt = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function sendWhatsApp({ to, body, source = 'ui', rule_id = null, user_id = null }) {
  const job = chain.then(() => doSend({ to, body, source, rule_id, user_id }));
  chain = job.catch(() => {});
  return job;
}

async function doSend({ to, body, source, rule_id, user_id }) {
  const text = String(body || '').slice(0, 3000);
  const log = (status, contact, error) => one(`INSERT INTO wa_messages (to_jid, to_name, body, status, error, source, rule_id, created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, status, to_name, error`,
    [contact?.phone ? `${contact.phone}@s.whatsapp.net` : null, contact?.name || to, text, status, error || null, source, rule_id, user_id]);
  if (!text) return log('failed', null, 'Khali message');
  const contact = await findContact(to);
  if (!contact) return log('failed', null, `"${to}" naam ka contact nahi mila`);
  if ((await sentToday()) >= config.whatsapp.dailyLimit) return log('blocked_limit', contact, `Aaj ki limit (${config.whatsapp.dailyLimit}) poori`);
  const jid = `${contact.phone}@s.whatsapp.net`;
  if (transport) { await transport(jid, text); return log('sent', contact); }
  if (!sock || state.status !== 'connected') return log('not_connected', contact, 'WhatsApp connected nahi hai');
  const gap = config.whatsapp.minGapSeconds * 1000 + Math.floor(Math.random() * 3000);
  const wait = lastSentAt + gap - Date.now();
  if (wait > 0) await sleep(wait);
  try {
    const [exists] = await sock.onWhatsApp(jid);
    if (!exists?.exists) return log('failed', contact, 'Yeh number WhatsApp par nahi hai');
    await sock.sendMessage(exists.jid || jid, { text });
    lastSentAt = Date.now();
    return log('sent', contact);
  } catch (e) {
    return log('failed', contact, e.message);
  }
}
