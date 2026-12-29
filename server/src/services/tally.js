// Tally export — XML "Import Data" envelope (Tally.ERP 9 and TallyPrime: Gateway → Import → Masters / Vouchers).
// Accounting-voucher mode (ledger entries only, no stock items): the simplest format that imports reliably.
// Sign convention in Tally XML: Debit = negative AMOUNT with ISDEEMEDPOSITIVE=Yes; Credit = positive with No.
import { add, sub, round } from '../lib/money.js';

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const tdate = (d) => String(d).replace(/-/g, '');
const amt = (n) => round(n, 2).toFixed(2);

export const LEDGERS = {
  purchase: { name: 'Purchase - Construction Material', parent: 'Purchase Accounts' },
  sales: { name: 'Sales - Construction Works', parent: 'Sales Accounts' },
  inCgst: { name: 'Input CGST', parent: 'Duties & Taxes' },
  inSgst: { name: 'Input SGST', parent: 'Duties & Taxes' },
  inIgst: { name: 'Input IGST', parent: 'Duties & Taxes' },
  outCgst: { name: 'Output CGST', parent: 'Duties & Taxes' },
  outSgst: { name: 'Output SGST', parent: 'Duties & Taxes' },
  outIgst: { name: 'Output IGST', parent: 'Duties & Taxes' },
  retention: { name: 'Retention Money Receivable', parent: 'Current Assets' },
  tds: { name: 'TDS Receivable', parent: 'Current Assets' },
  cash: { name: 'Cash', parent: 'Cash-in-Hand' },
  bank: { name: 'Bank Account', parent: 'Bank Accounts' },
  wages: { name: 'Labour Wages', parent: 'Direct Expenses' },
  roundOff: { name: 'Round Off', parent: 'Indirect Expenses' },
  contract: { name: 'Petty Contractor Charges', parent: 'Direct Expenses' },
};
export const EXPENSE_LEDGER = {
  material: { name: 'Site Material (Cash)', parent: 'Direct Expenses' },
  labour: { name: 'Labour Wages', parent: 'Direct Expenses' },
  machinery: { name: 'Machinery Hire Charges', parent: 'Direct Expenses' },
  chai_nashta: { name: 'Staff Welfare - Tea & Snacks', parent: 'Indirect Expenses' },
  bhada: { name: 'Freight & Cartage (Bhada)', parent: 'Direct Expenses' },
  misc: { name: 'Site Misc Expenses', parent: 'Indirect Expenses' },
};

const entry = (ledger, amount, debit) => `
     <ALLLEDGERENTRIES.LIST>
      <LEDGERNAME>${esc(ledger)}</LEDGERNAME>
      <ISDEEMEDPOSITIVE>${debit ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE>
      <AMOUNT>${debit ? '-' : ''}${amt(amount)}</AMOUNT>
     </ALLLEDGERENTRIES.LIST>`;

/** Each voucher: { type, date, number, party?, narration, lines: [{ledger, amount, debit}] }. Lines must balance. */
export function voucherXml(v) {
  const dr = add(...v.lines.filter((l) => l.debit).map((l) => l.amount));
  const cr = add(...v.lines.filter((l) => !l.debit).map((l) => l.amount));
  if (sub(dr, cr) !== 0) throw new Error(`Voucher ${v.number} not balanced: Dr ${dr} Cr ${cr}`);
  return `
   <TALLYMESSAGE xmlns:UDF="TallyUDF">
    <VOUCHER VCHTYPE="${esc(v.type)}" ACTION="Create" OBJVIEW="Accounting Voucher View">
     <DATE>${tdate(v.date)}</DATE>
     <EFFECTIVEDATE>${tdate(v.date)}</EFFECTIVEDATE>
     <VOUCHERTYPENAME>${esc(v.type)}</VOUCHERTYPENAME>
     <VOUCHERNUMBER>${esc(v.number)}</VOUCHERNUMBER>
     ${v.party ? `<PARTYLEDGERNAME>${esc(v.party)}</PARTYLEDGERNAME>` : ''}
     <PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>
     <NARRATION>${esc(v.narration)}</NARRATION>${v.lines.filter((l) => Number(l.amount) !== 0).map((l) => entry(l.ledger, l.amount, l.debit)).join('')}
    </VOUCHER>
   </TALLYMESSAGE>`;
}

export function ledgerXml({ name, parent, gstin, state }) {
  return `
   <TALLYMESSAGE xmlns:UDF="TallyUDF">
    <LEDGER NAME="${esc(name)}" ACTION="Create">
     <NAME.LIST><NAME>${esc(name)}</NAME></NAME.LIST>
     <PARENT>${esc(parent)}</PARENT>
     ${['Sundry Creditors', 'Sundry Debtors'].includes(parent) ? '<ISBILLWISEON>Yes</ISBILLWISEON>' : ''}
     ${gstin ? `<PARTYGSTIN>${esc(gstin)}</PARTYGSTIN><GSTREGISTRATIONTYPE>Regular</GSTREGISTRATIONTYPE>` : ''}
     ${state ? `<LEDSTATENAME>${esc(state)}</LEDSTATENAME>` : ''}
    </LEDGER>
   </TALLYMESSAGE>`;
}

export function envelope(company, reportName, body) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
 <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>
 <BODY>
  <IMPORTDATA>
   <REQUESTDESC>
    <REPORTNAME>${reportName}</REPORTNAME>
    <STATICVARIABLES><SVCURRENTCOMPANY>${esc(company)}</SVCURRENTCOMPANY></STATICVARIABLES>
   </REQUESTDESC>
   <REQUESTDATA>${body}
   </REQUESTDATA>
  </IMPORTDATA>
 </BODY>
</ENVELOPE>
`;
}

const STATE_NAMES = { '05': 'Uttarakhand', '09': 'Uttar Pradesh', '07': 'Delhi', '06': 'Haryana', '02': 'Himachal Pradesh', '03': 'Punjab', '08': 'Rajasthan' };

/** Build vouchers from the ERP's own records. All amounts are the stored deterministic figures. */
export async function buildTallyExport(db, { from, to, company }) {
  const p = [from, to];
  const grns = await db.many(`SELECT g.*, v.name AS vendor, v.gstin, v.state_code, s.name AS site FROM grns g LEFT JOIN vendors v ON v.id=g.vendor_id JOIN sites s ON s.id=g.site_id WHERE g.date BETWEEN $1 AND $2 ORDER BY g.date, g.id`, p);
  const ras = await db.many(`SELECT b.*, s.name AS site, s.client_name, s.client_gstin, s.client_state_code FROM ra_bills b JOIN sites s ON s.id=b.site_id WHERE b.status <> 'cancelled' AND b.date BETWEEN $1 AND $2 ORDER BY b.date, b.id`, p);
  const vpay = await db.many(`SELECT x.*, v.name AS vendor FROM vendor_payments x JOIN vendors v ON v.id=x.vendor_id WHERE x.date BETWEEN $1 AND $2 ORDER BY x.date, x.id`, p);
  const rec = await db.many(`SELECT x.*, s.client_name, s.name AS site FROM client_receipts x JOIN sites s ON s.id=x.site_id WHERE x.date BETWEEN $1 AND $2 ORDER BY x.date, x.id`, p);
  const exp = await db.many(`SELECT x.*, s.name AS site FROM expenses x JOIN sites s ON s.id=x.site_id WHERE x.status='paid' AND x.date BETWEEN $1 AND $2 ORDER BY x.date, x.id`, p);
  const lpay = await db.many(`SELECT x.*, e.name AS employee, s.name AS site FROM labour_payments x JOIN employees e ON e.id=x.employee_id JOIN sites s ON s.id=x.site_id WHERE x.date BETWEEN $1 AND $2 ORDER BY x.date, x.id`, p);
  const cpay = await db.many(`SELECT x.*, c.name AS contractor, s.name AS site FROM contractor_payments x JOIN contractors c ON c.id=x.contractor_id JOIN sites s ON s.id=x.site_id WHERE x.date BETWEEN $1 AND $2 ORDER BY x.date, x.id`, p);

  const docs = await db.many(`SELECT d.*, COALESCE(c.name, v.name) AS party, COALESCE(c.gstin, v.gstin) AS gstin, COALESCE(c.state_code, v.state_code) AS state_code, s.name AS site FROM trade_docs d LEFT JOIN customers c ON c.id=d.customer_id LEFT JOIN vendors v ON v.id=d.vendor_id LEFT JOIN sites s ON s.id=d.site_id WHERE d.kind IN ('invoice','credit_note','debit_note') AND d.status<>'cancelled' AND d.date BETWEEN $1 AND $2 ORDER BY d.date, d.id`, p);
  const crec = await db.many(`SELECT x.*, c.name AS party FROM customer_receipts x LEFT JOIN customers c ON c.id=x.customer_id WHERE x.date BETWEEN $1 AND $2 ORDER BY x.date, x.id`, p);

  const ledgers = new Map(Object.values(LEDGERS).concat(Object.values(EXPENSE_LEDGER)).map((l) => [l.name, l]));
  const party = (name, parent, gstin, sc) => { const n = name || 'Cash Purchase Party'; if (!ledgers.has(n)) ledgers.set(n, { name: n, parent, gstin, state: STATE_NAMES[sc] || null }); return n; };
  const payLedger = (mode) => (mode === 'cash' ? LEDGERS.cash.name : LEDGERS.bank.name);
  const vouchers = [];

  for (const g of grns) {
    const pty = party(g.vendor, 'Sundry Creditors', g.gstin, g.state_code);
    vouchers.push({ type: 'Purchase', date: g.date, number: g.bill_no || g.grn_no, party: pty, narration: `${g.grn_no} | ${g.site} | Challan ${g.challan_no || '-'}`,
      lines: [{ ledger: LEDGERS.purchase.name, amount: g.subtotal, debit: true }, { ledger: LEDGERS.inCgst.name, amount: g.cgst, debit: true }, { ledger: LEDGERS.inSgst.name, amount: g.sgst, debit: true }, { ledger: LEDGERS.inIgst.name, amount: g.igst, debit: true }, { ledger: pty, amount: g.total, debit: false }] });
  }
  for (const b of ras) {
    const pty = party(b.client_name || `Client - ${b.site}`, 'Sundry Debtors', b.client_gstin, b.client_state_code);
    vouchers.push({ type: 'Sales', date: b.date, number: b.bill_no, party: pty, narration: `RA Bill ${b.bill_no} | ${b.site}`,
      lines: [{ ledger: pty, amount: b.total, debit: true }, { ledger: LEDGERS.sales.name, amount: b.gross, debit: false }, { ledger: LEDGERS.outCgst.name, amount: b.cgst, debit: false }, { ledger: LEDGERS.outSgst.name, amount: b.sgst, debit: false }, { ledger: LEDGERS.outIgst.name, amount: b.igst, debit: false }] });
    if (Number(b.retention) > 0 || Number(b.tds) > 0) {
      vouchers.push({ type: 'Journal', date: b.date, number: `${b.bill_no}-DED`, narration: `Retention/TDS on ${b.bill_no}`,
        lines: [{ ledger: LEDGERS.retention.name, amount: b.retention, debit: true }, { ledger: LEDGERS.tds.name, amount: b.tds, debit: true }, { ledger: pty, amount: add(b.retention, b.tds), debit: false }] });
    }
  }
  for (const d of docs) {
    // Invoice: party Dr, sales + GST Cr. Credit note is the reverse. Debit note: vendor Dr, purchase + input GST Cr.
    const dn = d.kind === 'debit_note', partyDr = d.kind !== 'credit_note', ro = Number(d.round_off);
    const pty = dn ? party(d.party, 'Sundry Creditors', d.gstin, d.state_code) : party(d.party || 'Cash Sale', 'Sundry Debtors', d.gstin, d.state_code);
    const L = dn ? [LEDGERS.purchase, LEDGERS.inCgst, LEDGERS.inSgst, LEDGERS.inIgst] : [LEDGERS.sales, LEDGERS.outCgst, LEDGERS.outSgst, LEDGERS.outIgst];
    vouchers.push({ type: { invoice: 'Sales', credit_note: 'Credit Note', debit_note: 'Debit Note' }[d.kind], date: d.date, number: d.doc_no, party: pty, narration: [d.doc_no, d.site, d.note].filter(Boolean).join(' | '),
      lines: [{ ledger: pty, amount: d.total, debit: partyDr }, ...[d.subtotal, d.cgst, d.sgst, d.igst].map((a, i) => ({ ledger: L[i].name, amount: a, debit: !partyDr })), { ledger: LEDGERS.roundOff.name, amount: Math.abs(ro), debit: ro > 0 ? !partyDr : partyDr }] });
  }
  for (const x of crec) {
    const pty = party(x.party || 'Cash Sale', 'Sundry Debtors');
    vouchers.push({ type: 'Receipt', date: x.date, number: `PI-${x.id}`, party: pty, narration: `Payment-In ${x.ref || ''}`.trim(), lines: [{ ledger: payLedger(x.mode), amount: x.amount, debit: true }, { ledger: pty, amount: x.amount, debit: false }] });
  }
  for (const x of vpay) {
    const pty = party(x.vendor, 'Sundry Creditors');
    vouchers.push({ type: 'Payment', date: x.date, number: `VP-${x.id}`, party: pty, narration: `Vendor payment ${x.ref || ''}`.trim(), lines: [{ ledger: pty, amount: x.amount, debit: true }, { ledger: payLedger(x.mode), amount: x.amount, debit: false }] });
  }
  for (const x of rec) {
    const pty = party(x.client_name || `Client - ${x.site}`, 'Sundry Debtors');
    vouchers.push({ type: 'Receipt', date: x.date, number: `RC-${x.id}`, party: pty, narration: `Receipt ${x.ref || ''} | ${x.site}`, lines: [{ ledger: payLedger(x.mode), amount: x.amount, debit: true }, { ledger: pty, amount: x.amount, debit: false }] });
  }
  for (const x of exp) {
    const l = EXPENSE_LEDGER[x.category];
    vouchers.push({ type: 'Payment', date: x.date, number: `EX-${x.id}`, narration: `${x.site} | ${x.description || x.category} ${x.paid_to ? '| ' + x.paid_to : ''}`, lines: [{ ledger: l.name, amount: x.amount, debit: true }, { ledger: payLedger(x.mode), amount: x.amount, debit: false }] });
  }
  for (const x of lpay) {
    vouchers.push({ type: 'Payment', date: x.date, number: `LP-${x.id}`, narration: `Labour payment ${x.employee} | ${x.site}`, lines: [{ ledger: LEDGERS.wages.name, amount: x.amount, debit: true }, { ledger: payLedger(x.mode), amount: x.amount, debit: false }] });
  }
  for (const x of cpay) {
    vouchers.push({ type: 'Payment', date: x.date, number: `CP-${x.id}`, narration: `Thekedar ${x.contractor} | ${x.site}`, lines: [{ ledger: LEDGERS.contract.name, amount: x.amount, debit: true }, { ledger: payLedger(x.mode), amount: x.amount, debit: false }] });
  }

  const mastersXml = envelope(company, 'All Masters', [...ledgers.values()].map(ledgerXml).join(''));
  const vouchersXml = envelope(company, 'Vouchers', vouchers.map(voucherXml).join(''));
  return { mastersXml, vouchersXml, count: vouchers.length, ledgers: ledgers.size, vouchers };
}
