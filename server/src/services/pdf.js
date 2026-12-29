// PDF generation (PDFKit). Plain bordered ERP-style layout. Built-in Helvetica has no ₹ / Devanagari
// glyphs, so amounts are printed as "Rs." and text in Roman Hinglish.
import PDFDocument from 'pdfkit';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { add } from '../lib/money.js';
import { amountInWords } from '../lib/calc/trade.js';

export const inr = (n) => (n === null || n === undefined || n === '' ? '' : Number(n).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const clean = (s) => String(s ?? '').replace(/₹/g, 'Rs.').replace(/[^\x09\x0A\x0D\x20-\x7E -ÿ]/g, '');

function header(doc, title, subtitle) {
  const c = config.company;
  doc.font('Helvetica-Bold').fontSize(14).text(c.name.toUpperCase(), { align: 'left' });
  doc.font('Helvetica').fontSize(8).text(`${c.address}  |  GSTIN: ${c.gstin}`);
  doc.moveDown(0.3);
  doc.lineWidth(1).moveTo(doc.page.margins.left, doc.y).lineTo(doc.page.width - doc.page.margins.right, doc.y).stroke();
  doc.moveDown(0.4);
  doc.font('Helvetica-Bold').fontSize(12).text(clean(title));
  if (subtitle) doc.font('Helvetica').fontSize(9).text(clean(subtitle));
  doc.moveDown(0.5);
}

/**
 * Draw a bordered table. columns: [{ key, label, width (fraction), align, money }]
 */
export function table(doc, columns, rows, { totals } = {}) {
  const left = doc.page.margins.left;
  const full = doc.page.width - left - doc.page.margins.right;
  const widths = columns.map((c) => (c.width || 1 / columns.length) * full);
  const rowH = (cells, bold) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
    return Math.max(14, ...cells.map((t, i) => doc.heightOfString(t, { width: widths[i] - 6 }) + 6));
  };
  const drawRow = (cells, bold, fill) => {
    const h = rowH(cells, bold);
    if (doc.y + h > doc.page.height - doc.page.margins.bottom) { doc.addPage(); drawRow(columns.map((c) => c.label), true, '#e6e6e6'); }
    let x = left; const y = doc.y;
    cells.forEach((t, i) => {
      if (fill) doc.rect(x, y, widths[i], h).fillAndStroke(fill, '#000'); else doc.rect(x, y, widths[i], h).stroke('#000');
      doc.fillColor('#000').font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8).text(t, x + 3, y + 3, { width: widths[i] - 6, align: columns[i].align || (columns[i].money ? 'right' : 'left') });
      x += widths[i];
    });
    doc.x = left; doc.y = y + h;
  };
  doc.lineWidth(0.5);
  drawRow(columns.map((c) => c.label), true, '#e6e6e6');
  for (const r of rows) drawRow(columns.map((c) => clean(c.money ? inr(r[c.key]) : r[c.key] ?? '')), false);
  if (totals) drawRow(columns.map((c, i) => clean(i === 0 ? 'TOTAL' : totals[c.key] !== undefined ? (c.money ? inr(totals[c.key]) : totals[c.key]) : '')), true, '#f2f2f2');
  doc.moveDown(0.6);
}

export function newDoc(res, filename, { landscape = false } = {}) {
  const doc = new PDFDocument({ size: 'A4', layout: landscape ? 'landscape' : 'portrait', margin: 32, info: { Title: filename, Author: config.company.name } });
  res.locals.streaming = true;
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename.replace(/[^A-Za-z0-9._-]/g, '_')}"`);
  doc.pipe(res);
  return doc;
}

export function footer(doc) {
  doc.moveDown(1);
  doc.font('Helvetica').fontSize(7).fillColor('#444').text(`Generated ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} — ${config.company.name} ERP`, { align: 'right' });
  doc.fillColor('#000');
}

export function reportPdf(res, { title, subtitle, columns, rows, totals, filename, landscape }) {
  const doc = newDoc(res, filename || `${title}.pdf`, { landscape: landscape ?? columns.length > 7 });
  header(doc, title, subtitle);
  table(doc, columns, rows, { totals });
  footer(doc);
  doc.end();
}

/** Daily Progress Report PDF for one site & date. */
export function dprPdf(res, { site, date, dpr, attendance, measurements, materials, expenses, photos, pnl }) {
  const doc = newDoc(res, `DPR_${site.code}_${date}.pdf`);
  header(doc, `Daily Progress Report (DPR) — ${site.name}`, `Date: ${date}   |   Site code: ${site.code}   |   Client: ${site.client_name || '-'}`);
  const kv = [['Weather', dpr?.weather || '-'], ['Stage', dpr?.stage || '-'], ['Progress %', dpr?.progress_pct ?? '-'], ['Work done', dpr?.work_done || '-'], ['Issues / Hindrance', dpr?.issues || '-'], ['Plan for tomorrow', dpr?.next_plan || '-']];
  table(doc, [{ key: 'k', label: 'Item', width: 0.25 }, { key: 'v', label: 'Details', width: 0.75 }], kv.map(([k, v]) => ({ k, v: String(v) })));

  const present = attendance.filter((a) => a.status !== 'A');
  const byType = {};
  for (const a of present) byType[a.type] = (byType[a.type] || 0) + (a.status === 'H' ? 0.5 : 1);
  doc.font('Helvetica-Bold').fontSize(10).text('Manpower');
  table(doc, [{ key: 'type', label: 'Type', width: 0.5 }, { key: 'n', label: 'Mandays', width: 0.5, align: 'right' }], Object.entries(byType).map(([type, n]) => ({ type, n: String(n) })), { totals: { n: String(Object.values(byType).reduce((s, x) => s + x, 0)) } });

  if (measurements.length) {
    doc.font('Helvetica-Bold').fontSize(10).text('Work measured');
    table(doc, [{ key: 'work_type', label: 'Work', width: 0.2 }, { key: 'mistri_name', label: 'Mistri / Thekedar', width: 0.25 }, { key: 'qty', label: 'Qty', width: 0.15, align: 'right' }, { key: 'unit', label: 'Unit', width: 0.1 }, { key: 'note', label: 'Note', width: 0.3 }],
      measurements.map((m) => ({ ...m, mistri_name: m.mistri_name || m.contractor_name || '', qty: String(m.qty) })));
  }
  if (materials.length) {
    doc.font('Helvetica-Bold').fontSize(10).text('Material in / used');
    table(doc, [{ key: 'material_name', label: 'Material', width: 0.4 }, { key: 'kind', label: 'Type', width: 0.2 }, { key: 'qty', label: 'Qty', width: 0.2, align: 'right' }, { key: 'unit', label: 'Unit', width: 0.2 }], materials.map((m) => ({ ...m, qty: String(m.qty) })));
  }
  if (expenses?.length) {
    doc.font('Helvetica-Bold').fontSize(10).text('Expenses');
    table(doc, [{ key: 'category', label: 'Head', width: 0.25 }, { key: 'description', label: 'Detail', width: 0.5 }, { key: 'amount', label: 'Amount', width: 0.25, money: true }], expenses, { totals: { amount: add(...expenses.map((e) => e.amount)) } });
  }
  if (pnl) {
    doc.font('Helvetica-Bold').fontSize(10).text('Labour P&L (day)');
    table(doc, [{ key: 'k', label: 'Item', width: 0.6 }, { key: 'v', label: 'Rs.', width: 0.4, money: true }], [{ k: 'Labour cost (dihadi + OT)', v: pnl.labour_cost }, { k: 'Work value (qty x rate)', v: pnl.work_value }, { k: pnl.profit >= 0 ? 'PROFIT' : 'LOSS', v: pnl.profit }]);
  }
  const imgs = (photos || []).filter((p) => /image\/(jpeg|png)/.test(p.mime)).slice(0, 6);
  if (imgs.length) {
    doc.addPage();
    doc.font('Helvetica-Bold').fontSize(10).text('Site photos');
    let x = doc.page.margins.left, y = doc.y + 6;
    for (const p of imgs) {
      const fp = path.join(config.dataDir, 'uploads', p.stored_name);
      if (!fs.existsSync(fp)) continue;
      if (y + 190 > doc.page.height - 40) { doc.addPage(); y = doc.page.margins.top; }
      try { doc.image(fp, x, y, { fit: [255, 180] }); doc.rect(x, y, 255, 180).stroke(); } catch { /* skip unreadable */ }
      doc.fontSize(7).text(clean(p.caption || ''), x, y + 182, { width: 255 });
      if (x > doc.page.margins.left) { x = doc.page.margins.left; y += 200; } else x += 270;
    }
  }
  doc.moveDown(2);
  doc.font('Helvetica').fontSize(8).text('Prepared by: ____________________        Checked by: ____________________', doc.page.margins.left);
  footer(doc);
  doc.end();
}

/** RA bill tax invoice. */
export function raBillPdf(res, { bill, items, site }) {
  const doc = newDoc(res, `${bill.bill_no}.pdf`);
  header(doc, `TAX INVOICE — Running Account Bill ${bill.bill_no}`, `Date: ${bill.date}   Period: ${bill.period_from || '-'} to ${bill.period_to || '-'}`);
  table(doc, [{ key: 'k', label: 'Billed to', width: 0.3 }, { key: 'v', label: '', width: 0.7 }], [
    { k: 'Client', v: site.client_name || '-' }, { k: 'Client GSTIN', v: site.client_gstin || '-' }, { k: 'Site', v: `${site.name} (${site.code})` }, { k: 'Place of supply', v: `State code ${site.client_state_code || '05'}` },
  ]);
  table(doc, [
    { key: 'sn', label: 'S.No', width: 0.06 }, { key: 'description', label: 'Description of work', width: 0.34 }, { key: 'unit', label: 'Unit', width: 0.07 },
    { key: 'prev_qty', label: 'Prev qty', width: 0.11, align: 'right' }, { key: 'qty', label: 'This bill qty', width: 0.12, align: 'right' }, { key: 'rate', label: 'Rate', width: 0.12, money: true }, { key: 'amount', label: 'Amount', width: 0.18, money: true },
  ], items.map((i, n) => ({ ...i, sn: String(n + 1), prev_qty: String(i.prev_qty), qty: String(i.qty) })), { totals: { amount: bill.gross } });
  const rows = [{ k: 'Gross value of work', v: bill.gross }];
  if (Number(bill.igst) > 0) rows.push({ k: `IGST @ ${bill.gst_rate}%`, v: bill.igst });
  else { rows.push({ k: `CGST @ ${bill.gst_rate / 2}%`, v: bill.cgst }); rows.push({ k: `SGST @ ${bill.gst_rate / 2}%`, v: bill.sgst }); }
  rows.push({ k: 'Invoice total', v: bill.total });
  if (Number(bill.retention) > 0) rows.push({ k: `Less: Retention @ ${bill.retention_pct}%`, v: -bill.retention });
  if (Number(bill.tds) > 0) rows.push({ k: `Less: TDS @ ${bill.tds_pct}%`, v: -bill.tds });
  rows.push({ k: 'NET RECEIVABLE', v: bill.net_receivable });
  table(doc, [{ key: 'k', label: 'Summary', width: 0.7 }, { key: 'v', label: 'Rs.', width: 0.3, money: true }], rows);
  doc.moveDown(2).font('Helvetica').fontSize(9).text(`For ${config.company.name}`, { align: 'right' }).moveDown(2).text('Authorised Signatory', { align: 'right' });
  footer(doc);
  doc.end();
}

/** Sale invoice / estimate / proforma / order / challan / credit note / debit note. */
export function tradeDocPdf(res, { doc: d, party, title }) {
  const doc = newDoc(res, `${d.doc_no}.pdf`);
  const dmy = (x) => (x ? x.split('-').reverse().join('-') : '');
  header(doc, title, [`No: ${d.doc_no}`, `Date: ${dmy(d.date)}`, d.due_date && `${d.kind === 'invoice' ? 'Due' : 'Valid till'}: ${dmy(d.due_date)}`, d.against_no && `Against: ${d.against_no}`, d.ref_no && `Ref: ${d.ref_no}`, d.status === 'cancelled' && 'CANCELLED'].filter(Boolean).join('   |   '));
  table(doc, [{ key: 'k', label: d.vendor_id ? 'Supplier' : 'Bill to', width: 0.25 }, { key: 'v', label: '', width: 0.75 }], [
    { k: 'Name', v: party?.name || 'Cash Sale' }, party?.phone && { k: 'Phone', v: party.phone }, party?.gstin && { k: 'GSTIN', v: party.gstin }, party?.address && { k: 'Address', v: party.address },
    { k: 'State code', v: party?.state_code || '05' }, d.site_name && { k: 'Site', v: d.site_name },
  ].filter(Boolean));
  table(doc, [
    { key: 'sn', label: '#', width: 0.05 }, { key: 'description', label: 'Item', width: 0.29 }, { key: 'hsn', label: 'HSN/SAC', width: 0.09 }, { key: 'q', label: 'Qty', width: 0.12, align: 'right' }, { key: 'rate', label: 'Rate', width: 0.11, money: true },
    { key: 'dp', label: 'Disc %', width: 0.07, align: 'right' }, { key: 'g', label: 'GST %', width: 0.07, align: 'right' }, { key: 'amount', label: 'Taxable', width: 0.2, money: true },
  ], d.items.map((i, n) => ({ ...i, sn: String(n + 1), q: `${Number(i.qty)} ${i.unit || ''}`.trim(), dp: String(Number(i.discount_pct)), g: String(Number(i.gst_rate)) })), { totals: { amount: d.subtotal } });
  const rows = [Number(d.discount) > 0 && { k: 'Discount given (already deducted)', v: d.discount }, { k: 'Taxable value', v: d.subtotal },
    ...(Number(d.igst) > 0 ? [{ k: 'IGST', v: d.igst }] : [{ k: 'CGST', v: d.cgst }, { k: 'SGST', v: d.sgst }]), Number(d.round_off) !== 0 && { k: 'Round off', v: d.round_off }, { k: 'TOTAL', v: d.total },
    d.kind === 'invoice' && { k: 'Received', v: d.received }, d.kind === 'invoice' && Number(d.returned) > 0 && { k: 'Credit notes', v: d.returned }, d.kind === 'invoice' && { k: 'BALANCE DUE', v: d.due }].filter(Boolean);
  table(doc, [{ key: 'k', label: 'Summary', width: 0.7 }, { key: 'v', label: 'Rs.', width: 0.3, money: true }], rows);
  doc.font('Helvetica-Bold').fontSize(9).text(`Amount in words: ${amountInWords(d.total)}`);
  if (d.note) doc.moveDown(0.5).font('Helvetica').fontSize(8).text(clean(`Note / Terms: ${d.note}`));
  doc.moveDown(2).font('Helvetica').fontSize(9).text(`For ${config.company.name}`, { align: 'right' }).moveDown(2).text('Authorised Signatory', { align: 'right' });
  footer(doc);
  doc.end();
}
