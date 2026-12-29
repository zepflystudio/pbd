import { z } from 'zod';
import { bad } from './errors.js';
import { isIsoDate, today, addDays } from './dates.js';

export { z };

export const DEFAULT_LIMITS = {
  dihadi_min: 100, dihadi_max: 3000,      // ₹ per day
  ot_hours_max: 8,
  rate_max: 50000,                        // ₹ per unit (measurement / material)
  qty_max: 100000,
  expense_max: 500000,                    // ₹ single expense
  advance_max: 50000,
  backdate_days: 365,
};
let limits = { ...DEFAULT_LIMITS };
export const getLimits = () => limits;
export const setLimits = (l) => { limits = { ...DEFAULT_LIMITS, ...(l || {}) }; };

/** Business date: valid ISO, not in future, not older than backdate_days. */
export const zDate = z.string().refine(isIsoDate, 'Date galat hai (YYYY-MM-DD)').superRefine((d, ctx) => {
  if (d > today()) ctx.addIssue({ code: 'custom', message: 'Aage ki date nahi chalegi' });
  else if (d < addDays(today(), -limits.backdate_days)) ctx.addIssue({ code: 'custom', message: 'Date bahut purani hai' });
});
/** Planning date (may be future), sane window 2000–2100. */
export const zPlanDate = z.string().refine((s) => isIsoDate(s) && s >= '2000-01-01' && s <= '2100-12-31', 'Date galat hai');
export const zId = z.coerce.number().int().positive();
export const zOptId = z.union([zId, z.null()]).optional();
export const zMoney = (max = 1e10, min = 0) => z.coerce.number().refine(Number.isFinite, 'Number bharein').min(min, `Kam se kam ${min}`).max(max, `Bahut zyada (max ${max})`).refine((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6, 'Do decimal tak');
export const zPos = (max) => z.coerce.number().refine(Number.isFinite, 'Number bharein').gt(0, '0 se zyada bharein').max(max ?? limits.qty_max, 'Bahut zyada hai, check karein');
export const zText = (max = 500) => z.string().trim().max(max);
export const zOptText = (max = 500) => z.string().trim().max(max).optional().nullable().transform((v) => (v === '' ? null : v ?? null));
export const zPhone = z.string().trim().regex(/^(\+?91)?[6-9]\d{9}$/, 'Mobile number 10 digit').optional().nullable().or(z.literal('').transform(() => null));

export function parse(schema, data) {
  const r = schema.safeParse(data ?? {});
  if (!r.success) {
    const i = r.error.issues[0];
    const field = i.path.join('.');
    throw bad(`${field ? field + ': ' : ''}${i.message}`, { field, issues: r.error.issues.map((x) => ({ field: x.path.join('.'), message: x.message })) });
  }
  return r.data;
}

/** Dihadi (daily wage) must be within limits. */
export function checkDihadi(rate) {
  const n = Number(rate);
  if (!Number.isFinite(n) || n < limits.dihadi_min || n > limits.dihadi_max) {
    throw bad(`Dihadi ₹${limits.dihadi_min} se ₹${limits.dihadi_max} ke beech honi chahiye`, { field: 'rate' });
  }
}
export function checkRate(rate, field = 'rate') {
  const n = Number(rate);
  if (!Number.isFinite(n) || n <= 0 || n > limits.rate_max) throw bad(`Rate 0 se zyada aur ₹${limits.rate_max} tak`, { field });
}
