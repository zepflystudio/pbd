// Export any report (columns + rows) to CSV, Excel (.xlsx) or PDF.
import ExcelJS from 'exceljs';
import { reportPdf } from './pdf.js';

const csvCell = (v) => {
  if (v === null || v === undefined) return '';
  let s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // CSV/formula injection guard (OWASP)
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function toCsv(columns, rows, totals) {
  const lines = [columns.map((c) => csvCell(c.label)).join(',')];
  for (const r of rows) lines.push(columns.map((c) => csvCell(r[c.key])).join(','));
  if (totals) lines.push(columns.map((c, i) => csvCell(i === 0 ? 'TOTAL' : totals[c.key] ?? '')).join(','));
  return '﻿' + lines.join('\r\n');
}

export async function toXlsx(sheets) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'PBD Construction ERP';
  for (const s of sheets) {
    const ws = wb.addWorksheet(String(s.name || 'Sheet').replace(/[\\/?*[\]:]/g, ' ').slice(0, 31));
    if (s.title) { ws.addRow([s.title]).font = { bold: true, size: 12 }; if (s.subtitle) ws.addRow([s.subtitle]); ws.addRow([]); }
    const head = ws.addRow(s.columns.map((c) => c.label));
    head.font = { bold: true };
    head.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6E6E6' } }; c.border = { top: { style: 'thin' }, bottom: { style: 'thin' }, left: { style: 'thin' }, right: { style: 'thin' } }; });
    for (const r of s.rows) {
      const row = ws.addRow(s.columns.map((c) => { const v = r[c.key]; if (v === null || v === undefined) return ''; if (typeof v === 'object' && !(v instanceof Date)) return JSON.stringify(v); if (typeof v === 'string' && /^[=+\-@]/.test(v)) return `'${v}`; return v; }));
      s.columns.forEach((c, i) => { if (c.money) row.getCell(i + 1).numFmt = '#,##0.00'; });
    }
    if (s.totals) { const t = ws.addRow(s.columns.map((c, i) => (i === 0 ? 'TOTAL' : s.totals[c.key] ?? ''))); t.font = { bold: true }; }
    s.columns.forEach((c, i) => { ws.getColumn(i + 1).width = Math.min(45, Math.max(10, String(c.label).length + 4, ...s.rows.slice(0, 200).map((r) => String(r[c.key] ?? '').length + 2))); });
  }
  return wb.xlsx.writeBuffer();
}

/** Send a report in the requested format. */
export async function sendReport(res, fmt, rep) {
  const base = `${rep.name || 'report'}_${rep.from || ''}_${rep.to || ''}`.replace(/[^A-Za-z0-9_-]/g, '_');
  if (fmt === 'csv') {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${base}.csv"`);
    return res.send(toCsv(rep.columns, rep.rows, rep.totals));
  }
  if (fmt === 'xlsx') {
    const buf = await toXlsx([{ name: rep.title, title: rep.title, subtitle: rep.subtitle, columns: rep.columns, rows: rep.rows, totals: rep.totals }]);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${base}.xlsx"`);
    return res.send(Buffer.from(buf));
  }
  if (fmt === 'pdf') return reportPdf(res, { ...rep, filename: `${base}.pdf` });
  return res.json(rep);
}
