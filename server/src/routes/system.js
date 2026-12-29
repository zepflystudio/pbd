// Owner admin (users, settings, day lock, audit, backups, full export), alerts, automation, WhatsApp, AI.
import express from 'express';
import multer from 'multer';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { r, ALL, OWNER } from '../lib/route.js';
import { tx, many, one, q, dbRoot } from '../db.js';
import { z, zId, zPhone, parse, setLimits, getLimits, DEFAULT_LIMITS } from '../lib/validate.js';
import { hashPassword, passwordProblem } from '../lib/crypto.js';
import { audit } from '../lib/audit.js';
import { bad, notFound, forbidden } from '../lib/errors.js';
import { isIsoDate, today } from '../lib/dates.js';
import { insertRow, updateRow } from '../lib/crud.js';
import { listAlerts, markRead } from '../services/alerts.js';
import { healthScores, labourSuggestions } from '../services/signals.js';
import { TRIGGERS, ACTION_TYPES, ruleSchema, runRule } from '../services/automation.js';
import { waStatus, startWhatsApp, logoutWhatsApp, sendWhatsApp, searchContacts, sentToday } from '../services/whatsapp.js';
import { handleCommand, readBill, transcribe, siteSummary, aiEnabled } from '../services/ai.js';
import { runBackup, listBackups, backupPath, TABLES } from '../services/backup.js';
import { toXlsx } from '../services/exporter.js';
import { storeUpload } from './files.js';
import { canSite, ROLES } from '../middleware/auth.js';
import { config } from '../config.js';

const userSchema = z.object({
  username: z.string().trim().min(3).max(40).regex(/^[a-z0-9._-]+$/i, 'Username mein sirf a-z 0-9 . _ -'),
  name: z.string().trim().min(2).max(80), phone: zPhone, role: z.enum(ROLES),
  password: z.string().max(128).optional(), employee_id: z.union([zId, z.null()]).optional(),
  active: z.boolean().optional(), site_ids: z.array(zId).optional(),
});

const SAFE_USER = 'id, username, name, phone, role, employee_id, active, created_at, locked_until';

export function adminRouter() {
  const router = express.Router();
  const R = r(router);

  // ---- users ----
  R.get('/users', OWNER, async () => {
    const users = await many(`SELECT ${SAFE_USER} FROM users ORDER BY role, name`);
    const us = await many('SELECT * FROM user_sites');
    return users.map((u) => ({ ...u, site_ids: us.filter((x) => x.user_id === u.id).map((x) => x.site_id) }));
  });
  R.post('/users', OWNER, (req, ctx) => tx(async (db) => {
    const d = parse(userSchema, req.body);
    const prob = passwordProblem(d.password || '', d.username);
    if (prob) throw bad(prob, { field: 'password' });
    if (await db.one('SELECT 1 FROM users WHERE lower(username)=lower($1)', [d.username])) throw bad('Yeh username pehle se hai');
    const u = await insertRow(db, 'users', { username: d.username, name: d.name, phone: d.phone, role: d.role, employee_id: d.employee_id ?? null, password_hash: await hashPassword(d.password) });
    for (const s of d.site_ids || []) await db.q('INSERT INTO user_sites VALUES ($1,$2) ON CONFLICT DO NOTHING', [u.id, s]);
    await audit(db, ctx, { action: 'create', entity: 'users', entity_id: u.id, value: { ...u, site_ids: d.site_ids } });
    return { id: u.id };
  }));
  R.put('/users/:id', OWNER, (req, ctx) => tx(async (db) => {
    const old = await db.one('SELECT * FROM users WHERE id=$1', [req.params.id]);
    if (!old) throw notFound();
    const d = parse(userSchema.partial(), req.body);
    const patch = { name: d.name, phone: d.phone, role: d.role, employee_id: d.employee_id, active: d.active };
    if (old.id === ctx.user.id && (d.active === false || (d.role && d.role !== 'owner'))) throw bad('Apna owner account band nahi kar sakte');
    if (d.password) { const prob = passwordProblem(d.password, old.username); if (prob) throw bad(prob); patch.password_hash = await hashPassword(d.password); patch.failed_logins = 0; patch.locked_until = null; }
    const u = await updateRow(db, 'users', old.id, patch);
    if (d.site_ids) {
      await db.q('DELETE FROM user_sites WHERE user_id=$1', [old.id]);
      for (const s of d.site_ids) await db.q('INSERT INTO user_sites VALUES ($1,$2) ON CONFLICT DO NOTHING', [old.id, s]);
    }
    if (d.password || d.active === false || d.role) await db.q('DELETE FROM sessions WHERE user_id=$1', [old.id]);
    await audit(db, ctx, { action: 'update', entity: 'users', entity_id: old.id, old, value: { ...u, site_ids: d.site_ids } });
    return { ok: true };
  }));

  // ---- settings ----
  R.get('/settings', OWNER, async () => {
    const rows = await many('SELECT key, value FROM settings');
    const s = Object.fromEntries(rows.map((x) => [x.key, x.value]));
    return { limits: { ...DEFAULT_LIMITS, ...(s.limits || {}) }, company: s.company || config.company, owner_whatsapp: s.owner_whatsapp || '', ai_enabled: aiEnabled(), ai_model: config.openai.model, whatsapp_daily_limit: config.whatsapp.dailyLimit };
  });
  R.put('/settings', OWNER, (req, ctx) => tx(async (db) => {
    const d = parse(z.object({
      limits: z.object(Object.fromEntries(Object.keys(DEFAULT_LIMITS).map((k) => [k, z.coerce.number().min(0).max(1e9)]))).partial().optional(),
      company: z.object({ name: z.string().max(100), address: z.string().max(300), gstin: z.string().max(15), owner: z.string().max(80) }).partial().optional(),
      owner_whatsapp: z.string().regex(/^(\+?91)?[6-9]\d{9}$/).or(z.literal('')).optional(),
    }), req.body);
    for (const [k, v] of Object.entries(d)) {
      if (v === undefined) continue;
      const old = await db.one('SELECT value FROM settings WHERE key=$1', [k]);
      const val = k === 'limits' ? { ...(old?.value || {}), ...v } : v;
      await db.q('INSERT INTO settings (key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value', [k, JSON.stringify(val)]);
      await audit(db, ctx, { action: 'update', entity: 'settings', entity_id: k, old: { value: old?.value ?? null }, value: { value: val } });
      if (k === 'limits') setLimits(val);
    }
    return { ok: true, limits: getLimits() };
  }));

  // ---- day lock ----
  R.get('/locks', ALL, async () => many('SELECT l.*, s.name AS site_name FROM day_locks l LEFT JOIN sites s ON s.id=l.site_id ORDER BY date DESC LIMIT 400'));
  R.post('/locks', OWNER, (req, ctx) => tx(async (db) => {
    const d = parse(z.object({ date: z.string().refine(isIsoDate), site_id: z.coerce.number().int().min(0).optional().default(0), lock: z.boolean() }), req.body);
    if (d.lock) await db.q('INSERT INTO day_locks (site_id, date, locked_by) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [d.site_id, d.date, ctx.user.id]);
    else await db.q('DELETE FROM day_locks WHERE site_id=$1 AND date=$2', [d.site_id, d.date]);
    await audit(db, ctx, { action: d.lock ? 'lock' : 'unlock', entity: 'day_locks', entity_id: `${d.site_id}:${d.date}`, value: d });
    return { ok: true };
  }), { status200: true });

  // ---- audit ----
  R.get('/audit', OWNER, async (req) => {
    const p = []; let w = 'WHERE 1=1';
    for (const [k, col] of [['entity', 'entity'], ['entity_id', 'entity_id'], ['user_id', 'user_id'], ['source', 'source'], ['action', 'action']]) if (req.query[k]) { p.push(String(req.query[k])); w += ` AND ${col}=$${p.length}`; }
    if (req.query.from) { p.push(req.query.from); w += ` AND at >= $${p.length}::date`; }
    if (req.query.to) { p.push(req.query.to); w += ` AND at < ($${p.length}::date + 1)`; }
    return many(`SELECT * FROM audit_log ${w} ORDER BY id DESC LIMIT 500`, p);
  });

  // ---- backups & data export ----
  R.get('/backups', OWNER, async () => listBackups());
  R.post('/backups', OWNER, async (req, ctx) => { const b = await runBackup({ reason: 'manual' }); await audit(dbRoot, ctx, { action: 'export', entity: 'backup', value: b }); return b; });
  R.get('/backups/:file', OWNER, async (req, ctx, res) => {
    const fp = backupPath(req.params.file);
    if (!fp) throw notFound();
    await audit(dbRoot, ctx, { action: 'export', entity: 'backup', entity_id: req.params.file });
    res.locals.streaming = true;
    res.download(fp);
  });
  /** Every table as one Excel workbook — the client fully owns their data. */
  R.get('/export-all', OWNER, async (req, ctx, res) => {
    const sheets = [];
    for (const t of TABLES) {
      if (['wa_auth', 'ai_cache'].includes(t)) continue;
      let rows = await many(`SELECT * FROM "${t}" ORDER BY 1 LIMIT 200000`);
      if (t === 'users') rows = rows.map(({ password_hash, ...x }) => x);
      if (t === 'employees') rows = rows.map(({ track_token, ...x }) => x);
      const cols = rows.length ? Object.keys(rows[0]).map((k) => ({ key: k, label: k })) : [{ key: 'empty', label: '(no rows)' }];
      sheets.push({ name: t, columns: cols, rows });
    }
    await audit(dbRoot, ctx, { action: 'export', entity: 'export-all' });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="pbd-erp-full-export-${today()}.xlsx"`);
    res.send(Buffer.from(await toXlsx(sheets)));
  });
  return router;
}

export function alertsRouter() {
  const router = express.Router();
  const R = r(router);
  R.get('/', ALL, (req, ctx) => listAlerts(ctx, { unread: req.query.unread === '1' }));
  R.post('/read', ALL, async (req, ctx) => {
    const ids = parse(z.object({ ids: z.array(zId).max(500) }), req.body).ids;
    const visible = new Set((await listAlerts(ctx, { limit: 1000 })).map((a) => a.id));
    await markRead(ids.filter((i) => visible.has(i)));
    return { ok: true };
  }, { status200: true });
  R.post('/:id/resolve', ['owner', 'accountant', 'manager'], async (req) => { await q('UPDATE alerts SET resolved_at=now() WHERE id=$1', [req.params.id]); return { ok: true }; }, { status200: true });
  R.get('/health', ALL, async (req, ctx) => healthScores(ctx.sites));
  R.get('/labour-suggestions', ['owner', 'manager', 'munshi'], async (req, ctx) => labourSuggestions(ctx.sites));
  R.get('/reminders', ALL, async (req, ctx) => many(`SELECT r.*, s.name AS site_name FROM reminders r LEFT JOIN sites s ON s.id=r.site_id WHERE NOT r.done AND (r.user_id IS NULL OR r.user_id=$1) ORDER BY r.due_at LIMIT 200`, [ctx.user.id]));
  R.post('/reminders', ALL, async (req, ctx) => {
    const d = parse(z.object({ title: z.string().trim().min(2).max(300), due_at: z.string().refine((s) => !Number.isNaN(Date.parse(s))), site_id: z.union([zId, z.null()]).optional() }), req.body);
    if (d.site_id && !canSite(ctx, d.site_id)) throw forbidden();
    const row = await insertRow(dbRoot, 'reminders', { ...d, due_at: new Date(d.due_at), user_id: ctx.user.id, source: ctx.source === 'ai' ? 'ai' : 'ui' });
    await audit(dbRoot, ctx, { action: 'create', entity: 'reminders', entity_id: row.id, value: row });
    return row;
  });
  R.post('/reminders/:id/done', ALL, async (req, ctx) => { await q('UPDATE reminders SET done=true WHERE id=$1 AND (user_id IS NULL OR user_id=$2)', [req.params.id, ctx.user.id]); return { ok: true }; }, { status200: true });
  return router;
}

export function automationRouter() {
  const router = express.Router();
  const R = r(router);
  R.get('/catalog', OWNER, async () => ({ triggers: Object.fromEntries(Object.entries(TRIGGERS).map(([k, v]) => [k, { label: v.label, module: v.module, params: v.params, vars: v.vars }])), actions: ACTION_TYPES }));
  R.get('/rules', OWNER, async () => many(`SELECT r.*, (SELECT COUNT(*) FROM automation_runs x WHERE x.rule_id=r.id)::int AS runs FROM automation_rules r ORDER BY r.id`));
  R.get('/runs', OWNER, async (req) => many(`SELECT x.*, r.name FROM automation_runs x JOIN automation_rules r ON r.id=x.rule_id ${req.query.rule_id ? 'WHERE x.rule_id=$1' : ''} ORDER BY x.id DESC LIMIT 200`, req.query.rule_id ? [req.query.rule_id] : []));
  R.post('/rules', OWNER, async (req, ctx) => {
    const d = parse(ruleSchema, req.body);
    const row = await insertRow(dbRoot, 'automation_rules', { ...d, params: d.params || {}, actions: JSON.stringify(d.actions), created_by: ctx.user.id });
    await audit(dbRoot, ctx, { action: 'create', entity: 'automation_rules', entity_id: row.id, value: row });
    return row;
  });
  R.put('/rules/:id', OWNER, async (req, ctx) => {
    const old = await one('SELECT * FROM automation_rules WHERE id=$1', [req.params.id]);
    if (!old) throw notFound();
    const d = parse(ruleSchema.partial(), req.body);
    const row = await updateRow(dbRoot, 'automation_rules', old.id, { ...d, actions: d.actions ? JSON.stringify(d.actions) : undefined });
    await audit(dbRoot, ctx, { action: 'update', entity: 'automation_rules', entity_id: old.id, old, value: row });
    return row;
  });
  R.delete('/rules/:id', OWNER, async (req, ctx) => {
    const old = await one('SELECT * FROM automation_rules WHERE id=$1', [req.params.id]);
    if (!old) throw notFound();
    await q('DELETE FROM automation_rules WHERE id=$1', [old.id]);
    await audit(dbRoot, ctx, { action: 'delete', entity: 'automation_rules', entity_id: old.id, old });
    return { ok: true };
  });
  /** Test a rule: shows what would match and the exact messages, without sending. */
  R.post('/rules/:id/test', OWNER, async (req) => {
    const rule = await one('SELECT * FROM automation_rules WHERE id=$1', [req.params.id]);
    if (!rule) throw notFound();
    return runRule(rule, { dryRun: true });
  }, { status200: true });
  R.post('/rules/:id/run', OWNER, async (req) => {
    const rule = await one('SELECT * FROM automation_rules WHERE id=$1', [req.params.id]);
    if (!rule) throw notFound();
    return runRule(rule);
  }, { status200: true });
  return router;
}

export function whatsappRouter() {
  const router = express.Router();
  const R = r(router);
  R.get('/status', OWNER, async () => ({ ...waStatus(), sent_today: await sentToday() }));
  R.post('/connect', OWNER, async (req, ctx) => { await audit(dbRoot, ctx, { action: 'update', entity: 'whatsapp', value: { connect: true } }); return startWhatsApp(); }, { status200: true });
  R.post('/logout', OWNER, async (req, ctx) => { await audit(dbRoot, ctx, { action: 'update', entity: 'whatsapp', value: { logout: true } }); return logoutWhatsApp(); }, { status200: true });
  R.get('/messages', OWNER, async () => many('SELECT * FROM wa_messages ORDER BY id DESC LIMIT 300'));
  R.get('/contacts', OWNER, async (req) => searchContacts(req.query.q || ''));
  R.post('/send', OWNER, async (req, ctx) => {
    const d = parse(z.object({ to: z.string().trim().min(1).max(80), body: z.string().trim().min(1).max(3000) }), req.body);
    const out = await sendWhatsApp({ to: d.to, body: d.body, source: ctx.source === 'ai' ? 'ai' : 'ui', user_id: ctx.user.id });
    await audit(dbRoot, ctx, { action: 'send', entity: 'wa_messages', entity_id: out.id, value: { to: d.to, status: out.status } });
    return out;
  });
  return router;
}

const aiLimiter = rateLimit({ windowMs: 60_000, limit: 30, keyGenerator: (req) => (req.ctx?.user?.id ? `u${req.ctx.user.id}` : ipKeyGenerator(req.ip)), standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Thoda ruk kar try karein' } });
const aiUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.uploadMaxMb * 1024 * 1024, files: 1 } });

export function aiRouter() {
  const router = express.Router();
  router.use(aiLimiter);
  const R = r(router);
  R.get('/status', ALL, async () => ({ enabled: aiEnabled(), model: aiEnabled() ? config.openai.model : null }));
  R.post('/command', ALL, async (req, ctx) => {
    const d = parse(z.object({ text: z.string().max(500), site_id: z.coerce.number().int().positive().optional().nullable(), date: z.string().optional().nullable() }), req.body);
    return handleCommand(ctx, d);
  }, { status200: true });
  R.get('/summary', ALL, async (req, ctx) => {
    const site = req.query.site_id ? await one('SELECT id, name FROM sites WHERE id=$1', [req.query.site_id]) : null;
    if (site && !canSite(ctx, site.id)) throw forbidden();
    return siteSummary(ctx, { site, period: req.query.period === 'weekly' ? 'weekly' : 'daily', polish: req.query.polish === '1' });
  });
  R.post('/read-bill', ['owner', 'manager', 'munshi', 'accountant'], async (req, ctx) => {
    if (!req.file) throw bad('Bill ki photo bhejein');
    if (!aiEnabled()) throw bad('Bill padhne ke liye AI chahiye (OPENAI_API_KEY). Abhi form se bharein.');
    const site_id = req.body.site_id ? Number(req.body.site_id) : null;
    if (site_id && !canSite(ctx, site_id)) throw forbidden();
    const { row, buffer } = await storeUpload(req.file.buffer, { ctx, site_id, entity: 'grn', caption: 'Bill/challan photo' });
    return { photo_id: row.id, ...(await readBill(ctx, buffer)) };
  }, { mw: [aiUpload.single('file')], status200: true });
  R.post('/transcribe', ALL, async (req, ctx) => {
    if (!req.file) throw bad('Audio nahi mila');
    if (!/^audio\/(webm|ogg|mp4|mpeg|wav|x-m4a|aac)/.test(req.file.mimetype)) throw bad('Audio format galat');
    if (req.file.size > 2 * 1024 * 1024) throw bad('Audio bahut lamba hai');
    return transcribe(ctx, req.file.buffer, req.file.mimetype);
  }, { mw: [aiUpload.single('file')], status200: true });
  return router;
}
