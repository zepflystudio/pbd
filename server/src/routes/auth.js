import express from 'express';
import rateLimit from 'express-rate-limit';
import { one, many, q, dbRoot } from '../db.js';
import { z, parse } from '../lib/validate.js';
import { hashPassword, verifyPassword, randomToken, sha256, passwordProblem } from '../lib/crypto.js';
import { COOKIE } from '../middleware/auth.js';
import { config } from '../config.js';
import { audit } from '../lib/audit.js';
import { bad } from '../lib/errors.js';

// OWASP Authentication cheat sheet: generic error messages, rate limiting, account lockout with back-off,
// session id regenerated on login, HttpOnly + SameSite=Strict (+Secure in production) cookie.
const loginLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Bahut baar koshish — 15 minute baad try karein' }, skip: () => config.isTest });
let dummyHash = null; // equalises timing for unknown usernames
const getDummy = async () => (dummyHash ||= await hashPassword(randomToken(12)));

export function cookieOpts() {
  return { httpOnly: true, sameSite: 'strict', secure: config.cookieSecure, path: '/', maxAge: config.sessionHours * 3600_000 };
}

export function authRouter() {
  const router = express.Router();

  router.post('/login', loginLimiter, async (req, res, next) => {
    try {
      const { username, password } = parse(z.object({ username: z.string().trim().min(1).max(50), password: z.string().min(1).max(128) }), req.body);
      const u = await one('SELECT * FROM users WHERE lower(username)=lower($1)', [username]);
      const generic = { error: 'Username ya password galat hai' };
      if (!u || !u.active) { await verifyPassword(await getDummy(), password); return res.status(401).json(generic); }
      if (u.locked_until && new Date(u.locked_until) > new Date()) return res.status(423).json({ error: 'Account kuch der ke liye band hai. Baad mein try karein ya owner se reset karwayein.' });
      if (!(await verifyPassword(u.password_hash, password))) {
        const fails = u.failed_logins + 1;
        const lockMin = fails >= 5 ? Math.min(60, 2 ** (fails - 5) * 5) : 0;
        await q(`UPDATE users SET failed_logins=$2, locked_until = CASE WHEN $3 > 0 THEN now() + ($3 || ' minutes')::interval ELSE NULL END WHERE id=$1`, [u.id, fails, lockMin]);
        return res.status(401).json(generic);
      }
      await q('UPDATE users SET failed_logins=0, locked_until=NULL WHERE id=$1', [u.id]);
      const token = randomToken(32);
      await q(`INSERT INTO sessions (token_hash, user_id, expires_at, ip, user_agent) VALUES ($1,$2, now() + ($3 || ' hours')::interval, $4, $5)`, [sha256(token), u.id, String(config.sessionHours), req.ip, String(req.get('user-agent') || '').slice(0, 200)]);
      await q(`DELETE FROM sessions WHERE user_id=$1 AND expires_at < now()`, [u.id]);
      res.cookie(COOKIE, token, cookieOpts());
      await audit(dbRoot, { user: u, source: 'ui', ip: req.ip }, { action: 'login', entity: 'users', entity_id: u.id });
      res.json({ user: { id: u.id, name: u.name, username: u.username, role: u.role } });
    } catch (e) { next(e); }
  });

  router.post('/logout', async (req, res, next) => {
    try {
      const tok = req.cookies?.[COOKIE];
      if (tok) await q('DELETE FROM sessions WHERE token_hash=$1', [sha256(tok)]);
      res.clearCookie(COOKIE, { ...cookieOpts(), maxAge: undefined });
      res.json({ ok: true });
    } catch (e) { next(e); }
  });

  /** Demo / client-testing deployments only (DEMO_MODE=true): the seed logins shown on the login screen. */
  router.get('/demo', async (req, res, next) => {
    try {
      if (process.env.DEMO_MODE !== 'true') return res.json({ demo: false, logins: [] });
      const { DEFAULT_LOGINS } = await import('../scripts/seed.js');
      res.json({ demo: true, logins: DEFAULT_LOGINS.map(({ username, password, name, role }) => ({ username, password, name, role })) });
    } catch (e) { next(e); }
  });

  router.get('/me', async (req, res, next) => {
    try {
      if (!req.ctx.user) return res.status(401).json({ error: 'Login karein' });
      const sites = await many(`SELECT id, name, code, lat, lng, radius_m FROM sites WHERE status IN ('running','planning','on_hold') AND NOT is_warehouse ${req.ctx.sites !== null ? 'AND id = ANY($1::int[])' : ''} ORDER BY name`, req.ctx.sites !== null ? [req.ctx.sites] : []);
      const company = (await one(`SELECT value FROM settings WHERE key='company'`))?.value || config.company;
      res.json({ user: req.ctx.user, sites, company, ai: !!config.openai.apiKey });
    } catch (e) { next(e); }
  });

  router.post('/change-password', async (req, res, next) => {
    try {
      if (!req.ctx.user) return res.status(401).json({ error: 'Login karein' });
      const d = parse(z.object({ old_password: z.string().min(1).max(128), new_password: z.string().max(128) }), req.body);
      const u = await one('SELECT * FROM users WHERE id=$1', [req.ctx.user.id]);
      if (!(await verifyPassword(u.password_hash, d.old_password))) throw bad('Purana password galat hai');
      const prob = passwordProblem(d.new_password, u.username);
      if (prob) throw bad(prob);
      await q('UPDATE users SET password_hash=$2 WHERE id=$1', [u.id, await hashPassword(d.new_password)]);
      await q('DELETE FROM sessions WHERE user_id=$1 AND id <> $2', [u.id, req.ctx.sessionId]);
      await audit(dbRoot, req.ctx, { action: 'update', entity: 'users', entity_id: u.id, old: { password: '***' }, value: { password: 'changed' } });
      res.json({ ok: true });
    } catch (e) { next(e); }
  });
  return router;
}
