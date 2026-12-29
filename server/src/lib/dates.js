// All business dates are Indian Standard Time (Asia/Kolkata), stored as DATE 'YYYY-MM-DD'.
const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });
const fmtTime = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false });

export const istDate = (d = new Date()) => fmt.format(new Date(d));
export const istTime = (d = new Date()) => fmtTime.format(new Date(d));
export const today = () => (process.env.FAKE_TODAY ? process.env.FAKE_TODAY : istDate());

export function addDays(dateStr, n) {
  const d = new Date(dateStr + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function daysBetween(a, b) {
  return Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 86400000);
}
export function dateRange(from, to) {
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}
export const isIsoDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;

/** Period helpers: daily / weekly (Mon–Sun) / monthly. */
export function periodRange(kind, ref = today()) {
  if (kind === 'daily') return { from: ref, to: ref };
  if (kind === 'weekly') {
    const d = new Date(ref + 'T00:00:00Z');
    const dow = (d.getUTCDay() + 6) % 7;
    const from = addDays(ref, -dow);
    return { from, to: addDays(from, 6) };
  }
  if (kind === 'monthly') {
    const from = ref.slice(0, 8) + '01';
    const d = new Date(from + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0);
    return { from, to: d.toISOString().slice(0, 10) };
  }
  throw new Error('period must be daily/weekly/monthly');
}
