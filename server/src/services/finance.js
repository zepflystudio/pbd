// Deterministic SQL aggregates for site money. All figures come straight from stored rows.
import { siteFinancials } from '../lib/calc/pnl.js';

/** Cost & income totals per site for an optional date window. Returns map site_id → numbers. */
export async function siteTotals(db, { siteIds = null, from = '1900-01-01', to = '2999-12-31' } = {}) {
  const p = [from, to];
  const sw = (col) => (siteIds ? ` AND ${col} = ANY($3::int[])` : '');
  if (siteIds) p.push(siteIds);
  const q = (sql) => db.many(sql, p);
  const [lab, mat, trf, exp, con, bill, rec] = await Promise.all([
    q(`SELECT site_id, SUM(amount) v FROM attendance WHERE date BETWEEN $1 AND $2 ${sw('site_id')} GROUP BY site_id`),
    q(`SELECT site_id, SUM(subtotal) v FROM grns WHERE date BETWEEN $1 AND $2 ${sw('site_id')} GROUP BY site_id`),
    // Material moved between sites at its stock rate: sender cost goes down, receiver cost goes up.
    q(`SELECT site_id, SUM(qty * rate) v FROM stock_moves WHERE kind IN ('transfer_in','transfer_out') AND date BETWEEN $1 AND $2 ${sw('site_id')} GROUP BY site_id`),
    q(`SELECT site_id, SUM(amount) v FROM expenses WHERE date BETWEEN $1 AND $2 ${sw('site_id')} GROUP BY site_id`),
    q(`SELECT site_id, SUM(net) v FROM contractor_bills WHERE date BETWEEN $1 AND $2 ${sw('site_id')} GROUP BY site_id`),
    q(`SELECT site_id, SUM(v) v FROM (SELECT site_id, date, gross AS v FROM ra_bills WHERE status <> 'cancelled' UNION ALL SELECT site_id, date, CASE kind WHEN 'invoice' THEN subtotal ELSE -subtotal END FROM trade_docs WHERE site_id IS NOT NULL AND kind IN ('invoice','credit_note') AND status <> 'cancelled') b WHERE date BETWEEN $1 AND $2 ${sw('site_id')} GROUP BY site_id`),
    q(`SELECT site_id, SUM(amount) v FROM (SELECT site_id, date, amount FROM client_receipts UNION ALL SELECT d.site_id, x.date, x.amount FROM customer_receipts x JOIN trade_docs d ON d.id=x.doc_id WHERE d.site_id IS NOT NULL) r WHERE date BETWEEN $1 AND $2 ${sw('site_id')} GROUP BY site_id`),
  ]);
  const m = (rows) => Object.fromEntries(rows.map((r) => [r.site_id, Number(r.v) || 0]));
  const L = m(lab), M = m(mat), T = m(trf), E = m(exp), C = m(con), B = m(bill), R = m(rec);
  const sites = await db.many(`SELECT id, name, budget, contract_value FROM sites WHERE NOT is_warehouse ${siteIds ? 'AND id = ANY($1::int[])' : ''} ORDER BY name`, siteIds ? [siteIds] : []);
  const out = {};
  for (const s of sites) {
    out[s.id] = {
      site_id: s.id, site_name: s.name,
      ...siteFinancials({ billed: B[s.id] || 0, received: R[s.id] || 0, labour: L[s.id] || 0, material: (M[s.id] || 0) + (T[s.id] || 0), expenses: E[s.id] || 0, contractor: C[s.id] || 0, budget: s.budget }),
      contract_value: s.contract_value,
    };
  }
  return out;
}

/** Party balances. Vendor due = opening + GRN totals − debit notes − payments. Contractor due = bills − payments. Client due = RA net − receipts. */
export async function vendorDues(db) {
  return db.many(`
    SELECT v.id, v.name, v.phone, v.gstin,
           v.opening_balance, COALESCE(g.t,0) - COALESCE(n.t,0) AS billed, COALESCE(p.t,0) AS paid,
           v.opening_balance + COALESCE(g.t,0) - COALESCE(n.t,0) - COALESCE(p.t,0) AS due, g.oldest
      FROM vendors v
      LEFT JOIN (SELECT vendor_id, SUM(total) t FROM trade_docs WHERE kind='debit_note' AND status<>'cancelled' GROUP BY vendor_id) n ON n.vendor_id = v.id
      LEFT JOIN (SELECT vendor_id, SUM(total) t, MIN(date) oldest FROM grns GROUP BY vendor_id) g ON g.vendor_id = v.id
      LEFT JOIN (SELECT vendor_id, SUM(amount) t FROM vendor_payments GROUP BY vendor_id) p ON p.vendor_id = v.id
     ORDER BY due DESC, v.name`);
}
export async function contractorDues(db, siteIds) {
  const p = siteIds ? [siteIds] : [];
  const w = siteIds ? 'WHERE site_id = ANY($1::int[])' : '';
  return db.many(`
    SELECT c.id, c.name, c.phone, c.trade,
           COALESCE(b.t,0) AS billed, COALESCE(p.t,0) AS paid, COALESCE(b.t,0) - COALESCE(p.t,0) AS due,
           COALESCE(u.t,0) AS unbilled_work
      FROM contractors c
      LEFT JOIN (SELECT contractor_id, SUM(net) t FROM contractor_bills ${w} GROUP BY contractor_id) b ON b.contractor_id=c.id
      LEFT JOIN (SELECT contractor_id, SUM(amount) t FROM contractor_payments ${w} GROUP BY contractor_id) p ON p.contractor_id=c.id
      LEFT JOIN (SELECT contractor_id, SUM(amount) t FROM measurements ${w ? w + ' AND' : 'WHERE'} contractor_bill_id IS NULL AND contractor_id IS NOT NULL GROUP BY contractor_id) u ON u.contractor_id=c.id
     ORDER BY due DESC, c.name`, p);
}
export async function clientDues(db, siteIds) {
  const p = siteIds ? [siteIds] : [];
  return db.many(`
    SELECT b.id, b.bill_no, b.date, b.site_id, s.name AS site_name, b.net_receivable,
           COALESCE(r.t,0) AS received, b.net_receivable - COALESCE(r.t,0) AS due, CURRENT_DATE - b.date AS age_days
      FROM ra_bills b JOIN sites s ON s.id=b.site_id
      LEFT JOIN (SELECT ra_bill_id, SUM(amount) t FROM client_receipts GROUP BY ra_bill_id) r ON r.ra_bill_id=b.id
     WHERE b.status <> 'cancelled' ${siteIds ? 'AND b.site_id = ANY($1::int[])' : ''}
     ORDER BY b.date`, p);
}

/** Outstanding labour advances (advance + kharchi − already netted in payments is shown in payroll). */
export async function labourBalances(db, siteIds) {
  const p = siteIds ? [siteIds] : [];
  const w = siteIds ? 'AND site_id = ANY($1::int[])' : '';
  return db.many(`
    SELECT e.id, e.name, e.type, e.phone,
      COALESCE((SELECT SUM(amount) FROM attendance WHERE employee_id=e.id ${w}),0) AS earned,
      COALESCE((SELECT SUM(amount) FROM advances WHERE employee_id=e.id ${w}),0) AS advances,
      COALESCE((SELECT SUM(amount) FROM labour_payments WHERE employee_id=e.id ${w}),0) AS paid
    FROM employees e WHERE e.active ORDER BY e.name`, p);
}
