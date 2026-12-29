// Gap-free document numbers per prefix and financial year, e.g. PO/25-26/0007.
export function financialYear(date) {
  const [y, m] = date.split('-').map(Number);
  const start = m >= 4 ? y : y - 1;
  return `${String(start).slice(2)}-${String(start + 1).slice(2)}`;
}
export async function nextNumber(db, prefix, date) {
  const fy = financialYear(date);
  const key = `${prefix}/${fy}`;
  const r = await db.one(
    `INSERT INTO doc_counters(key, n) VALUES ($1, 1) ON CONFLICT (key) DO UPDATE SET n = doc_counters.n + 1 RETURNING n`, [key]);
  return `${key}/${String(r.n).padStart(4, '0')}`;
}
