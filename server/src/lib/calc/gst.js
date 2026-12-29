import { add, sub, pct, mul, round, div } from '../money.js';

export const COMPANY_STATE_CODE = '05'; // Uttarakhand
export const GST_RATES = [0, 5, 12, 18, 28];

const GSTIN_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const GSTIN_RE = /^[0-3][0-9][A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/** Validates GSTIN format and its check digit (mod-36 algorithm). */
export function isValidGstin(gstin) {
  if (!gstin) return false;
  const g = String(gstin).toUpperCase().trim();
  if (!GSTIN_RE.test(g)) return false;
  return gstinCheckChar(g.slice(0, 14)) === g[14];
}

export function gstinCheckChar(first14) {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const v = GSTIN_CHARS.indexOf(first14[i]);
    const p = v * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return GSTIN_CHARS[(36 - (sum % 36)) % 36];
}

export const stateOfGstin = (gstin) => (gstin && /^\d{2}/.test(gstin) ? gstin.slice(0, 2) : null);

/**
 * Split GST on a taxable value.
 * Intra-state (same state code) → CGST + SGST (half rate each); inter-state → IGST.
 * CGST and SGST are each rounded separately (as printed on invoices).
 */
export function gstSplit(taxable, rate, { supplierState = COMPANY_STATE_CODE, placeOfSupply = COMPANY_STATE_CODE } = {}) {
  const intra = String(supplierState) === String(placeOfSupply);
  if (intra) {
    const half = pct(taxable, div(rate, 2, 4));
    return { taxable: round(taxable), rate: round(rate), intra, cgst: half, sgst: half, igst: 0, gst: add(half, half), total: add(taxable, half, half) };
  }
  const igst = pct(taxable, rate);
  return { taxable: round(taxable), rate: round(rate), intra, cgst: 0, sgst: 0, igst, gst: igst, total: add(taxable, igst) };
}

/** Line amounts for a purchase (GRN/PO) — qty × rate and GST per line. */
export function lineTotals(items, opts) {
  const lines = items.map((it) => {
    const amount = mul(it.qty, it.rate);
    const g = gstSplit(amount, it.gst_rate || 0, opts);
    return { ...it, amount, gst_amount: g.gst, cgst: g.cgst, sgst: g.sgst, igst: g.igst };
  });
  const subtotal = add(...lines.map((l) => l.amount));
  const cgst = add(...lines.map((l) => l.cgst));
  const sgst = add(...lines.map((l) => l.sgst));
  const igst = add(...lines.map((l) => l.igst));
  return { lines, subtotal, cgst, sgst, igst, gst: add(cgst, sgst, igst), total: add(subtotal, cgst, sgst, igst) };
}

/**
 * Running (RA) bill totals.
 * gross = Σ qty × rate; GST on gross; retention % and TDS % on gross (pre-GST).
 * net receivable = gross + GST − retention − TDS.
 */
export function raBillTotals({ items, gstRate, retentionPct = 0, tdsPct = 0, placeOfSupply = COMPANY_STATE_CODE }) {
  const lines = items.map((i) => ({ ...i, amount: mul(i.qty, i.rate) }));
  const gross = add(...lines.map((l) => l.amount));
  const g = gstSplit(gross, gstRate, { placeOfSupply });
  const retention = pct(gross, retentionPct);
  const tds = pct(gross, tdsPct);
  return {
    lines, gross, gst_rate: round(gstRate), cgst: g.cgst, sgst: g.sgst, igst: g.igst, total: g.total,
    retention_pct: round(retentionPct), retention, tds_pct: round(tdsPct), tds,
    net_receivable: sub(sub(g.total, retention), tds),
  };
}

/** GST summary (output tax on sales bills vs input credit on purchases). */
export function gstSummary({ sales = [], purchases = [] }) {
  const out = { cgst: add(...sales.map((s) => s.cgst)), sgst: add(...sales.map((s) => s.sgst)), igst: add(...sales.map((s) => s.igst)) };
  const inp = { cgst: add(...purchases.map((s) => s.cgst)), sgst: add(...purchases.map((s) => s.sgst)), igst: add(...purchases.map((s) => s.igst)) };
  const outT = add(out.cgst, out.sgst, out.igst), inT = add(inp.cgst, inp.sgst, inp.igst);
  return { output: { ...out, total: outT }, input: { ...inp, total: inT }, net_payable: sub(outT, inT) };
}
