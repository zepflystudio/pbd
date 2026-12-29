// Edit-window rules:
//  * Locked day (site or all sites)            → nobody can create/edit/delete until owner unlocks.
//  * Same-day (IST) entries                     → editable without password.
//  * Back-dated create/edit/delete              → needs the owner's password (header X-Owner-Password).
//    Exception: an entry created offline on its own date and synced later (X-Client-Created-At).
import { HttpError, bad } from './errors.js';
import { today, istDate, addDays } from './dates.js';
import { verifyPassword } from './crypto.js';

export async function isLocked(db, site_id, date) {
  const r = await db.one('SELECT 1 FROM day_locks WHERE date=$1 AND site_id = ANY($2::int[])', [date, [0, site_id || 0]]);
  return !!r;
}

export async function verifyOwnerPassword(db, ctx) {
  if (ctx._ownerOk !== undefined) return ctx._ownerOk;
  const pw = ctx.ownerPassword;
  if (!pw) return (ctx._ownerOk = false);
  const owners = await db.many(`SELECT password_hash FROM users WHERE role='owner' AND active`);
  for (const o of owners) if (await verifyPassword(o.password_hash, pw)) return (ctx._ownerOk = true);
  return (ctx._ownerOk = false);
}

function offlineSameDay(ctx, date) {
  const c = ctx.clientCreatedAt;
  if (!c) return false;
  const t = Date.parse(c);
  if (!Number.isFinite(t) || t > Date.now() + 5 * 60000) return false;
  if (istDate(new Date(t)) !== date) return false;
  return istDate(new Date(t)) >= addDays(today(), -7);
}

/** dates: every business date the operation touches (old record date and new date). */
export async function assertEditable(db, ctx, { site_id, dates }) {
  for (const date of [...new Set(dates.filter(Boolean))]) {
    if (date > today()) throw bad('Aage ki date nahi chalegi', { field: 'date' });
    if (await isLocked(db, site_id, date)) {
      throw new HttpError(423, `${date} lock hai. Badlaav ke liye owner pehle unlock karein.`, { code: 'DAY_LOCKED' });
    }
    if (date < today() && !(ctx.mode === 'create' && offlineSameDay(ctx, date))) {
      if (ctx.source === 'automation' || ctx.source === 'gps' || ctx.system) continue;
      if (!(await verifyOwnerPassword(db, ctx))) {
        throw new HttpError(403, 'Purani date ki entry/sudhaar ke liye owner ka password chahiye', { code: 'OWNER_PASSWORD_REQUIRED' });
      }
    }
  }
}
