import { add, sub, mul, pct, round } from '../money.js';
import { gstSplit, COMPANY_STATE_CODE } from './gst.js';

/** Totals of a sale / purchase document. Line: qty × rate − discount% = taxable, then GST per line. */
export function docTotals(items, { supplierState = COMPANY_STATE_CODE, placeOfSupply = COMPANY_STATE_CODE, roundOff = true } = {}) {
  const lines = items.map((i) => {
    const gross = mul(i.qty, i.rate);
    const disc = pct(gross, i.discount_pct || 0);
    const amount = sub(gross, disc);
    const g = gstSplit(amount, i.gst_rate || 0, { supplierState, placeOfSupply });
    return { ...i, disc, amount, gst_amount: g.gst, cgst: g.cgst, sgst: g.sgst, igst: g.igst, total: g.total };
  });
  const s = (k) => add(...lines.map((l) => l[k]));
  const exact = s('total');
  const total = roundOff ? round(exact, 0) : exact;
  return { lines, subtotal: s('amount'), discount: s('disc'), cgst: s('cgst'), sgst: s('sgst'), igst: s('igst'), round_off: sub(total, exact), total };
}

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
function words(n) {
  if (n < 20) return ONES[n];
  if (n < 100) return `${TENS[Math.floor(n / 10)]} ${ONES[n % 10]}`.trim();
  for (const [v, name] of [[10000000, 'Crore'], [100000, 'Lakh'], [1000, 'Thousand'], [100, 'Hundred']]) {
    if (n >= v) return `${words(Math.floor(n / v))} ${name} ${words(n % v)}`.trim();
  }
  return '';
}
/** Indian-system amount in words, as printed on invoices. */
export function amountInWords(amount) {
  const paise = Math.round(Number(amount) * 100);
  const r = Math.floor(paise / 100), p = paise % 100;
  return `${r ? words(r) : 'Zero'} Rupees${p ? ` and ${words(p)} Paise` : ''} only`;
}
