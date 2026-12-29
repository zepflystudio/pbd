import { add, mul, sub, div, round, toScaled, fromScaled } from '../money.js';

export const STATUS_FACTOR = { P: 1, H: 0.5, A: 0 };

/** Default OT rate per hour when none set: dihadi / 8 hours. */
export function defaultOtRate(dihadi) {
  return div(dihadi, 8, 2);
}

/**
 * One day's wage. P = full dihadi, H = half, A = 0. Plus overtime hours × OT rate.
 * @returns {number} amount in rupees, 2dp
 */
export function attendanceAmount({ status, rate, ot_hours = 0, ot_rate }) {
  if (!(status in STATUS_FACTOR)) throw new Error('status must be P, H or A');
  const otr = ot_rate && Number(ot_rate) > 0 ? ot_rate : defaultOtRate(rate);
  const base = mul(rate, STATUS_FACTOR[status]);
  const ot = status === 'A' ? 0 : mul(ot_hours || 0, otr);
  return add(base, ot);
}

/** Late minutes vs shift start (both "HH:MM" local). */
export function lateMinutes(inTimeHHMM, shiftStartHHMM, graceMin = 10) {
  if (!inTimeHHMM || !shiftStartHHMM) return 0;
  const toMin = (s) => { const [h, m] = String(s).split(':').map(Number); return h * 60 + m; };
  const late = toMin(inTimeHHMM) - toMin(shiftStartHHMM);
  return late > graceMin ? late : 0;
}

/**
 * Payroll for one worker over a period.
 * earned = Σ attendance amounts; deductions = advances + kharchi; paid = payments.
 * balance = earned − advances − kharchi − paid  (positive = company owes worker).
 */
export function computePayroll({ attendance = [], advances = [], payments = [] }) {
  let full = 0, half = 0, absent = 0;
  let otHours = 0n;
  for (const a of attendance) {
    if (a.status === 'P') full++; else if (a.status === 'H') half++; else absent++;
    otHours += toScaled(a.ot_hours || 0);
  }
  const earned = add(...attendance.map((a) => a.amount));
  const advance = add(...advances.filter((a) => a.kind === 'advance').map((a) => a.amount));
  const kharchi = add(...advances.filter((a) => a.kind === 'kharchi').map((a) => a.amount));
  const paid = add(...payments.map((p) => p.amount));
  const balance = sub(sub(sub(earned, advance), kharchi), paid);
  return {
    days_full: full,
    days_half: half,
    days_absent: absent,
    mandays: round(full + half * 0.5, 2),
    ot_hours: fromScaled(otHours, 2),
    earned,
    advance,
    kharchi,
    paid,
    balance,
  };
}
