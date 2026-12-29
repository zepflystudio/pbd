// Route helper: role check on EVERY route (server-side, not only UI), async errors, ctx injection.
import { forbidden } from './errors.js';

/**
 * r(router).post('/path', ['owner','munshi'], async (req, ctx, res) => result)
 * Returned value is sent as JSON (201 for POST unless opts.status200).
 */
export function r(router) {
  const make = (method) => (path, roles, handler, opts = {}) => {
    router[method](path, ...(opts.mw || []), async (req, res, next) => {
      try {
        const ctx = req.ctx;
        if (!ctx?.user) return res.status(401).json({ error: 'Login karein' });
        if (roles !== '*' && !roles.includes(ctx.user.role)) throw forbidden();
        ctx.mode = method === 'post' ? 'create' : method === 'delete' ? 'delete' : 'update';
        const out = await handler(req, ctx, res);
        if (out === res || res.headersSent || res.locals.streaming) return; // PDF / file streams finish on their own
        res.status(method === 'post' && !opts.status200 ? 201 : 200).json(out ?? { ok: true });
      } catch (e) { next(e); }
    });
  };
  return { get: make('get'), post: make('post'), put: make('put'), patch: make('patch'), delete: make('delete') };
}

export const OWNER = ['owner'];
export const ALL = ['owner', 'manager', 'munshi', 'accountant'];
export const FIN = ['owner', 'accountant'];
export const SITE_STAFF = ['owner', 'manager', 'munshi'];
