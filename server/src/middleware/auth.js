import { one, many, q } from '../db.js';
import { sha256 } from '../lib/crypto.js';
import { HttpError, forbidden } from '../lib/errors.js';

export const COOKIE = 'pbd_sid';
export const ROLES = ['owner', 'manager', 'munshi', 'accountant'];
const ALL_SITE_ROLES = new Set(['owner', 'accountant']);
const CLIENT_SOURCES = new Set(['ui', 'ai', 'sync']);

/** Loads the session (if any) and builds req.ctx. Does not reject — use requireAuth for that. */
export async function loadSession(req, _res, next) {
  try {
    const src = String(req.get('x-source') || 'ui');
    req.ctx = {
      user: null, sites: [], ip: req.ip,
      source: CLIENT_SOURCES.has(src) ? src : 'ui',
      ownerPassword: req.get('x-owner-password') || null,
      clientCreatedAt: req.get('x-client-created-at') || null,
    };
    const tok = req.cookies?.[COOKIE];
    if (!tok) return next();
    const s = await one(
      `SELECT s.id AS sid, s.last_seen, u.id, u.username, u.name, u.role, u.employee_id
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = $1 AND s.expires_at > now() AND u.active`, [sha256(tok)]);
    if (!s) return next();
    if (Date.now() - new Date(s.last_seen).getTime() > 5 * 60000) {
      q('UPDATE sessions SET last_seen = now() WHERE id = $1', [s.sid]).catch(() => {});
    }
    req.ctx.user = { id: s.id, username: s.username, name: s.name, role: s.role, employee_id: s.employee_id };
    req.ctx.sessionId = s.sid;
    if (ALL_SITE_ROLES.has(s.role)) req.ctx.sites = null; // null = all sites
    else req.ctx.sites = (await many('SELECT site_id FROM user_sites WHERE user_id = $1', [s.id])).map((r) => r.site_id);
    next();
  } catch (e) { next(e); }
}

/** Mutating requests must carry a custom header (blocks cross-site form posts — CSRF defence in depth with SameSite=Strict). */
export function csrfGuard(req, _res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('x-requested-with') !== 'pbd') return next(new HttpError(403, 'Bad request origin'));
  next();
}

export const can = (ctx, ...roles) => !!ctx.user && roles.includes(ctx.user.role);

export function canSite(ctx, siteId) {
  if (ctx.system) return true;
  if (!ctx.user) return false;
  if (ctx.sites === null) return true;
  return ctx.sites.includes(Number(siteId));
}
export function assertSite(ctx, siteId) {
  if (siteId === undefined || siteId === null || siteId === '') throw new HttpError(400, 'Site chunein', { field: 'site_id' });
  if (!canSite(ctx, siteId)) throw forbidden('Yeh site aapko assign nahi hai');
}

/** SQL helper: appends a site restriction for scoped roles. Returns '' for all-site roles. */
export function siteSql(ctx, col, params) {
  if (ctx.sites === null || ctx.system) return '';
  params.push(ctx.sites);
  return ` AND ${col} = ANY($${params.length}::int[])`;
}
