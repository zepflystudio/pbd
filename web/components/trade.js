'use client';
// Billing screens: sale invoice / estimate / proforma / order / challan / returns, payment-in, payment-out, purchases.
// All totals come from the server (/api/trade/docs/preview); nothing is calculated in the browser.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Page, useApp } from './AppShell';
import { Panel, DataTable, Loading, Msg, Modal, Input, NumInput, Select, Text, Kpi, useToast } from './ui';
import { useGet, DateRange, monthStart, nz } from './fin';
import { get, post, put, postSafe, delSafe, save, download } from '@/lib/api';
import { inr, dmy, todayIST, cls } from '@/lib/format';

export const UNITS = ['', 'bag', 'bora', 'ton', 'kg', 'cft', 'cum', 'nag', 'sqft', 'sqm', 'rft', 'ltr', 'trolley', 'brass', 'piece', 'box', 'meter', 'job', 'day', 'hour'];
export const MODES = [['cash', 'नकद'], ['bank', 'Bank / NEFT'], ['upi', 'UPI'], ['cheque', 'Cheque']];
const GST = [0, 5, 12, 18, 28].map((g) => [String(g), g ? `GST ${g}%` : 'बिना GST']);
export const KIND = {
  invoice: { title: 'Sale Invoice (Sale Invoices)', add: '+ Sale Invoice', one: 'Sale Invoice', print: 'TAX INVOICE', due: 'पैसे कब तक' },
  estimate: { title: 'Estimate / Quotation (Estimates)', add: '+ Estimate', one: 'Estimate', print: 'ESTIMATE / QUOTATION', due: 'कब तक मान्य', convert: true },
  proforma: { title: 'Proforma Invoice (Proforma Invoices)', add: '+ Proforma', one: 'Proforma', print: 'PROFORMA INVOICE', due: 'कब तक मान्य', convert: true },
  order: { title: 'Sale Order (Sale Orders)', add: '+ Sale Order', one: 'Sale Order', print: 'SALE ORDER', due: 'कब तक देना है', convert: true },
  challan: { title: 'Delivery Challan (Delivery Challans)', add: '+ Challan', one: 'Delivery Challan', print: 'DELIVERY CHALLAN', due: 'कब तक', convert: true },
  credit_note: { title: 'बिक्री वापसी — Credit Note (Sale Return / Credit Note)', add: '+ Credit Note', one: 'Credit Note', print: 'CREDIT NOTE' },
  debit_note: { title: 'खरीद वापसी — Debit Note (Purchase Return / Debit Note)', add: '+ Debit Note', one: 'Debit Note', print: 'DEBIT NOTE', vendor: true },
};
export function PayTag({ d }) {
  if (d.status === 'cancelled') return <span className="tag bad">रद्द</span>;
  if (d.kind !== 'invoice') return d.status === 'converted' ? <span className="tag ok">Invoice बना</span> : <span className="tag warn">चालू</span>;
  const m = { paid: ['ok', 'पूरा मिला'], partial: ['warn', 'थोड़ा मिला'], unpaid: ['bad', 'बाकी'] }[d.pay_status];
  return <span className={cls('tag', m[0])}>{m[1]}</span>;
}
const HINDI = /[\u0900-\u097F]/;
const sum = (rows, k) => rows.reduce((s, r) => s + Number(r[k] || 0), 0);

export function TradePage({ kind, startNew }) {
  const K = KIND[kind];
  const { role } = useApp();
  const toast = useToast();
  const router = useRouter();
  const [range, setRange] = useState({ from: monthStart(), to: todayIST() });
  const allowed = ['owner', 'accountant'].includes(role);
  const [rows, reload, err] = useGet(allowed ? `/api/trade/docs?kind=${kind}&from=${range.from}&to=${range.to}` : null);
  const [form, setForm] = useState(!!startNew);
  const [view, setView] = useState(null);
  const [pay, setPay] = useState(null);
  const live = (rows || []).filter((r) => r.status !== 'cancelled');
  const close = () => { setForm(false); if (startNew) router.push('/sale/'); };
  async function act(d, what) {
    if (!confirm(what === 'cancel' ? `${d.doc_no} रद्द करें?` : `${d.doc_no} से Sale Invoice बनाएँ?`)) return;
    try {
      const r = await postSafe(`/api/trade/docs/${d.id}/${what}`, {});
      toast(what === 'cancel' ? 'रद्द हो गया' : `${r.doc_no} बना ✔`);
      setView(what === 'cancel' ? null : r.id); reload();
    } catch (e) { toast(e.message, 'err', 4000); }
  }
  if (form && allowed) return <DocForm kind={kind} onClose={close} onSaved={(d) => { toast(`${d.doc_no} Save ✔`); setForm(false); setView(d.id); reload(); }} />;
  return (
    <Page title={K.title} roles="oa" right={<button className="pri add" onClick={() => setForm(true)}>{K.add}</button>}>
      <div className="row" style={{ marginBottom: 10 }}><DateRange from={range.from} to={range.to} onChange={setRange} /></div>
      <Msg kind="err">{err}</Msg>
      {kind === 'invoice' && rows && (
        <div className="grid g3 eq" style={{ marginBottom: 12 }}>
          <Kpi k="मिल गया" v={inr(sum(live, 'total') - sum(live, 'due') - sum(live, 'returned'), 2)} tone="pos" />
          <Kpi k="बाकी है" v={inr(sum(live, 'due'), 2)} tone="neg" />
          <Kpi k="कुल Sale" v={inr(sum(live, 'total'), 2)} />
        </div>
      )}
      <Panel title="Transactions">
        {!rows ? <Loading /> : <DataTable rows={rows} csvName={kind} onRow={(r) => setView(r.id)} rowClass={(r) => (r.status === 'cancelled' ? 'dim' : '')} empty="इस तारीख़ में कोई entry नहीं" columns={[
          { key: 'date', label: 'Date', render: (r) => dmy(r.date) }, { key: 'doc_no', label: 'No.' }, { key: 'party', label: 'Party का नाम' },
          { key: 'total', label: 'Amount', money: true, total: () => sum(live, 'total') },
          ...(kind === 'invoice' ? [{ key: 'due', label: 'बाकी', money: true, total: true }] : []),
          { key: 'status', label: 'Status', text: (r) => r.pay_status || r.status, render: (r) => <PayTag d={r} /> },
          { key: 'x', label: '', sort: false, render: (r) => r.status === 'open' && <span className="row nowrap" onClick={(e) => e.stopPropagation()}>
            {kind === 'invoice' && r.due > 0 && <button className="sm" onClick={() => setPay(r)}>Payment आई</button>}
            {K.convert && <button className="sm" onClick={() => act(r, 'convert')}>Invoice बनाएँ</button>}
          </span> },
        ]} />}
      </Panel>
      {view && <DocView id={view} onClose={() => setView(null)} onPay={(d) => { setView(null); setPay(d); }} onAct={act} />}
      {pay && <PaymentInForm doc={pay} onClose={() => setPay(null)} onSaved={() => { setPay(null); toast('Payment save ✔'); reload(); }} />}
    </Page>
  );
}

// ---------------------------------------------------------------- entry form
const blankLine = () => ({ k: Math.random(), material_id: null, description: '', hsn: '', qty: '1', unit: '', rate: '', discount_pct: '', gst_rate: '18' });
export function DocForm({ kind, onClose, onSaved }) {
  const K = KIND[kind];
  const { me } = useApp();
  const [parties, reloadParties] = useGet(K.vendor ? '/api/material/vendors' : '/api/trade/customers', []);
  const [items] = useGet('/api/trade/items', []);
  const [allSites] = useGet('/api/sites', []);
  const [invoices, setInvoices] = useState([]);
  const [f, setF] = useState({ party: '', date: todayIST(), due_date: '', site_id: '', stock_site_id: '', against_id: '', ref_no: '', note: '', round_off: true, received: '', mode: 'cash', ref: '', lines: [blankLine()] });
  const [t, setT] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [addParty, setAddParty] = useState(false);
  const seq = useRef(0);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const setLine = (i, patch) => setF((x) => ({ ...x, lines: x.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }));
  const pickItem = (i, name) => {
    const m = items.find((x) => x.name === name);
    setLine(i, m ? { description: name, material_id: m.id, hsn: m.hsn || '', unit: m.unit, rate: String((K.vendor ? 0 : Number(m.sale_price)) || Number(m.last_rate) || ''), gst_rate: String(Number(m.gst_rate)) } : { description: name, material_id: null });
  };
  useEffect(() => {
    if (kind !== 'credit_note' || !f.party) { setInvoices([]); return; }
    get(`/api/trade/docs?kind=invoice&customer_id=${f.party}`).then((r) => setInvoices(r.filter((x) => x.status === 'open'))).catch(() => {});
  }, [kind, f.party]);

  const body = useMemo(() => ({
    kind, [K.vendor ? 'vendor_id' : 'customer_id']: f.party ? Number(f.party) : null, date: f.date, due_date: nz(f.due_date), site_id: f.site_id ? Number(f.site_id) : null, stock_site_id: f.stock_site_id ? Number(f.stock_site_id) : null,
    against_id: f.against_id ? Number(f.against_id) : null, ref_no: nz(f.ref_no), note: nz(f.note), round_off: f.round_off, received: kind === 'invoice' ? Number(f.received) || 0 : 0, mode: f.mode, ref: nz(f.ref),
    items: f.lines.filter((l) => l.description || l.rate).map((l) => ({ material_id: l.material_id, description: l.description, hsn: nz(l.hsn), qty: Number(l.qty), unit: nz(l.unit), rate: Number(l.rate), discount_pct: Number(l.discount_pct) || 0, gst_rate: Number(l.gst_rate) })),
  }), [f, kind, K.vendor]);
  const priced = body.items.length > 0 && body.items.every((l) => l.description && l.qty > 0) && (!K.vendor || !!f.party);
  const calcKey = JSON.stringify([body.items, body.customer_id, body.vendor_id, body.round_off]);
  useEffect(() => {
    const n = ++seq.current;
    if (!priced) { setT(null); return; }
    const h = setTimeout(() => post('/api/trade/docs/preview', { ...body, received: 0 }).then((r) => { if (n === seq.current) { setT(r); setErr(''); } }).catch((e) => { if (n === seq.current) { setT(null); setErr(e.message); } }), 250);
    return () => clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [calcKey, priced]);

  async function submit() {
    setErr('');
    if (!body.items.length) return setErr('कम से कम एक item भरें');
    if (body.items.some((l) => !l.description || !(l.qty > 0))) return setErr('हर item में नाम और मात्रा भरें');
    setBusy(true);
    try {
      const r = await save('/api/trade/docs', body);
      if (r.queued) { setErr('नेट नहीं है — bill phone में save है, नेट आते ही चला जाएगा।'); setF((x) => ({ ...x, lines: [blankLine()] })); } else onSaved(r);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  }
  const balance = t && kind === 'invoice' ? Number(t.total) - (Number(f.received) || 0) : null;
  return (
    <div className="docform">
      <div className="pagehead"><h1>{K.one}</h1><span className="sp" /><button onClick={onClose}>बंद करें</button></div>
      <Msg kind="err">{err}</Msg>
      <Panel>
        <div className="grid g4">
          <Select label={K.vendor ? 'Supplier' : 'Party'} req={kind !== 'invoice'} value={f.party} onChange={set('party')} placeholder={kind === 'invoice' ? '— Cash Sale (बिना party) —' : '— चुनें —'} options={(parties || []).filter((p) => p.active !== false).map((p) => [p.id, p.name])} />
          <Input label="तारीख़" type="date" max={todayIST()} value={f.date} onChange={set('date')} />
          {K.due && <Input label={K.due} type="date" value={f.due_date} onChange={set('due_date')} />}
          {kind === 'credit_note' && <Select label="किस Invoice के सामने" value={f.against_id} onChange={set('against_id')} placeholder="— बिना invoice —" options={invoices.map((d) => [d.id, `${d.doc_no} · ${inr(d.total)}`])} />}
          <Input label="Ref / PO नं." value={f.ref_no} onChange={set('ref_no')} />
          <Select label="किस Site का काम" value={f.site_id} onChange={set('site_id')} placeholder="— कोई नहीं —" options={me.sites.map((s) => [s.id, s.name])} />
          <Select label="माल किस Stock से" value={f.stock_site_id} onChange={set('stock_site_id')} placeholder="— Stock न बदलें —" options={(allSites || []).map((s) => [s.id, s.name])} />
        </div>
        {!K.vendor && <button className="sm" onClick={() => setAddParty(true)}>+ नई Party</button>}
      </Panel>
      <div className="tw lines">
        <table className="t">
          <thead><tr><th>#</th><th style={{ minWidth: 220 }}>Item / काम</th><th>HSN/SAC</th><th className="n">मात्रा</th><th>Unit</th><th className="n">Rate (₹)</th><th className="n">छूट %</th><th>GST</th><th className="n">Amount</th><th /></tr></thead>
          <tbody>{f.lines.map((l, i) => {
            const at = f.lines.slice(0, i).filter((x) => x.description || x.rate).length;
            const calc = (l.description || l.rate) && t?.lines[at];
            return (
              <tr key={l.k}>
                <td>{i + 1}</td>
                <td><input aria-label={`Item ${i + 1}`} list="trade-items" value={l.description} onChange={(e) => pickItem(i, e.target.value)} placeholder="Item चुनें या लिखें" /></td>
                <td><input aria-label="HSN" style={{ width: 84 }} value={l.hsn} onChange={(e) => setLine(i, { hsn: e.target.value })} /></td>
                <td><input aria-label={`Qty ${i + 1}`} style={{ width: 84 }} type="number" min="0" step="any" value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} /></td>
                <td><select aria-label="Unit" style={{ width: 84 }} value={l.unit} onChange={(e) => setLine(i, { unit: e.target.value })}>{UNITS.map((u) => <option key={u} value={u}>{u || '-'}</option>)}</select></td>
                <td><input aria-label={`Rate ${i + 1}`} style={{ width: 104 }} type="number" min="0" step="any" value={l.rate} onChange={(e) => setLine(i, { rate: e.target.value })} /></td>
                <td><input aria-label="छूट" style={{ width: 66 }} type="number" min="0" max="100" step="any" value={l.discount_pct} onChange={(e) => setLine(i, { discount_pct: e.target.value })} /></td>
                <td><select aria-label="GST" style={{ width: 96 }} value={l.gst_rate} onChange={(e) => setLine(i, { gst_rate: e.target.value })}>{GST.map(([v, x]) => <option key={v} value={v}>{x}</option>)}</select></td>
                <td className="n"><b>{calc ? inr(calc.total, 2) : '-'}</b></td>
                <td><button className="sm" aria-label="Line हटाएँ" disabled={f.lines.length === 1} onClick={() => setF((x) => ({ ...x, lines: x.lines.filter((_, j) => j !== i) }))}>✕</button></td>
              </tr>
            );
          })}</tbody>
        </table>
        <datalist id="trade-items">{(items || []).filter((m) => m.active !== false).map((m) => <option key={m.id} value={m.name} />)}</datalist>
      </div>
      <button className="sm" style={{ margin: '8px 0 12px' }} onClick={() => setF((x) => ({ ...x, lines: [...x.lines, blankLine()] }))}>+ Line जोड़ें</button>
      <div className="grid g2 stack">
        <Panel>
          <Text label="Note / शर्तें" value={f.note} onChange={set('note')} maxLength={500} />
          {kind === 'invoice' && <div className="grid g3">
            <NumInput label="अभी मिला (₹)" value={f.received} onChange={set('received')} />
            <Select label="कैसे मिला" placeholder={null} value={f.mode} onChange={set('mode')} options={MODES} />
            <Input label="Ref (UTR / cheque no)" value={f.ref} onChange={set('ref')} />
          </div>}
          {kind === 'invoice' && t && <button className="sm" onClick={() => setF({ ...f, received: String(t.total) })}>पूरा मिला</button>}
        </Panel>
        <Panel>
          <table className="totals"><tbody>
            {t && Number(t.discount) > 0 && <tr><td>छूट</td><td>{inr(t.discount, 2)}</td></tr>}
            <tr><td>Taxable</td><td>{inr(t?.subtotal, 2)}</td></tr>
            {t && Number(t.igst) > 0 ? <tr><td>IGST</td><td>{inr(t.igst, 2)}</td></tr> : <><tr><td>CGST</td><td>{inr(t?.cgst, 2)}</td></tr><tr><td>SGST</td><td>{inr(t?.sgst, 2)}</td></tr></>}
            <tr><td><label className="chk"><input type="checkbox" checked={f.round_off} onChange={set('round_off')} /> Round off</label></td><td>{inr(t?.round_off, 2)}</td></tr>
            <tr className="big"><td>Total</td><td>{inr(t?.total, 2)}</td></tr>
            {balance !== null && <tr><td>बाकी</td><td className={balance > 0 ? 'neg' : 'pos'}>{inr(balance, 2)}</td></tr>}
          </tbody></table>
        </Panel>
      </div>
      <div className="formbar"><button onClick={onClose}>रद्द करें</button><button className="pri" disabled={busy} onClick={submit}>{busy ? 'Save हो रहा है…' : 'Save'}</button></div>
      {addParty && <PartyForm onClose={() => setAddParty(false)} onSaved={(p) => { setAddParty(false); reloadParties(); setF((x) => ({ ...x, party: String(p.id) })); }} />}
    </div>
  );
}

// ---------------------------------------------------------------- invoice view / print
function DocView({ id, onClose, onPay, onAct }) {
  const { me, role } = useApp();
  const [d, , err] = useGet(`/api/trade/docs/${id}`);
  const [pt, setPt] = useState(null);
  useEffect(() => { if (d?.customer_id) get(`/api/trade/customers/${d.customer_id}`).then(setPt).catch(() => {}); else if (d?.vendor_id) get(`/api/material/vendors/${d.vendor_id}`).then(setPt).catch(() => {}); }, [d]);
  if (!d) return <Modal title="Bill" onClose={onClose}>{err ? <Msg kind="err">{err}</Msg> : <Loading />}</Modal>;
  const K = KIND[d.kind];
  const hindi = HINDI.test(JSON.stringify([d.party, d.note, d.site_name, pt?.address, d.items.map((i) => i.description)]));
  const wa = d.phone && `https://wa.me/91${d.phone.replace(/\D/g, '').slice(-10)}?text=${encodeURIComponent(`${me.company?.name || ''}\n${K.one} ${d.doc_no} (${dmy(d.date)})\nTotal: ${inr(d.total, 2)}${d.kind === 'invoice' ? `\nBalance: ${inr(d.due, 2)}` : ''}`)}`;
  return (
    <Modal wide title={`${K.one} ${d.doc_no}`} onClose={onClose} footer={<>
      {role === 'owner' && d.status === 'open' && <button className="bad" onClick={() => onAct(d, 'cancel')}>रद्द करें</button>}
      <span className="sp" />
      {K.convert && d.status === 'open' && <button onClick={() => onAct(d, 'convert')}>Invoice बनाएँ</button>}
      {d.due > 0 && <button onClick={() => onPay(d)}>Payment आई</button>}
      {wa && <a className="btn" href={wa} target="_blank" rel="noreferrer">WhatsApp</a>}
      {!hindi && <button onClick={() => download(`/api/trade/docs/${d.id}/pdf`)}>PDF</button>}
      <button className="pri" onClick={() => window.print()}>Print</button>
    </>}>
      <div className="invoice" data-no-translate>
        <div className="inv-head"><div><b className="co">{me.company?.name}</b><br />{me.company?.address}<br />GSTIN: {me.company?.gstin}</div><div className="r"><b>{K.print}</b><br />No: {d.doc_no}<br />Date: {dmy(d.date)}{d.due_date && <><br />{d.kind === 'invoice' ? 'Due' : 'Valid till'}: {dmy(d.due_date)}</>}{d.against_no && <><br />Against: {d.against_no}</>}{d.ref_no && <><br />Ref: {d.ref_no}</>}</div></div>
        {d.status === 'cancelled' && <Msg kind="err">CANCELLED</Msg>}
        <div className="inv-party"><small>{K.vendor ? 'Supplier' : 'Bill to'}</small><br /><b>{d.party}</b>{pt?.address && <><br />{pt.address}</>}{pt?.phone && <><br />Phone: {pt.phone}</>}{pt?.gstin && <><br />GSTIN: {pt.gstin}</>}{pt?.state_code && <><br />State code: {pt.state_code}</>}{d.site_name && <><br />Site: {d.site_name}</>}</div>
        <div className="tw"><table className="t"><thead><tr><th>#</th><th>Item</th><th>HSN/SAC</th><th className="n">Qty</th><th className="n">Rate</th><th className="n">Disc %</th><th className="n">Taxable</th><th className="n">GST</th><th className="n">Amount</th></tr></thead>
          <tbody>{d.items.map((i, n) => <tr key={i.id}><td>{n + 1}</td><td>{i.description}</td><td>{i.hsn}</td><td className="n">{Number(i.qty)} {i.unit}</td><td className="n">{inr(i.rate, 2)}</td><td className="n">{Number(i.discount_pct) || ''}</td><td className="n">{inr(i.amount, 2)}</td><td className="n">{inr(i.gst_amount, 2)} ({Number(i.gst_rate)}%)</td><td className="n">{inr(Number(i.amount) + Number(i.gst_amount), 2)}</td></tr>)}</tbody></table></div>
        <div className="inv-foot"><div>{d.note && <><small>Note / Terms</small><br />{d.note}</>}</div>
          <table className="totals"><tbody><tr><td>Taxable</td><td>{inr(d.subtotal, 2)}</td></tr>{Number(d.igst) > 0 ? <tr><td>IGST</td><td>{inr(d.igst, 2)}</td></tr> : <><tr><td>CGST</td><td>{inr(d.cgst, 2)}</td></tr><tr><td>SGST</td><td>{inr(d.sgst, 2)}</td></tr></>}
            {Number(d.round_off) !== 0 && <tr><td>Round off</td><td>{inr(d.round_off, 2)}</td></tr>}<tr className="big"><td>Total</td><td>{inr(d.total, 2)}</td></tr>
            {d.kind === 'invoice' && <><tr><td>Received</td><td>{inr(d.received, 2)}</td></tr>{Number(d.returned) > 0 && <tr><td>Credit notes</td><td>{inr(d.returned, 2)}</td></tr>}<tr><td>Balance</td><td>{inr(d.due, 2)}</td></tr></>}</tbody></table></div>
        <div className="inv-sign">For {me.company?.name}<br /><br /><br />Authorised Signatory</div>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- party form
export function PartyForm({ party, type: t0 = 'customer', allowType, onClose, onSaved }) {
  const [type, setType] = useState(party?.type || t0);
  const [f, setF] = useState({ name: party?.name || '', phone: party?.phone || '', gstin: party?.gstin || '', state_code: party?.state_code || '05', address: party?.address || '', opening_balance: party ? Math.abs(Number(party.opening_balance || 0)) || '' : '', dir: Number(party?.opening_balance) < 0 ? 'other' : 'usual' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const vendor = type === 'vendor';
  async function submit() {
    setErr(''); setBusy(true);
    const g = f.gstin.trim().toUpperCase();
    const b = { name: f.name, phone: nz(f.phone), gstin: nz(g), state_code: g ? g.slice(0, 2) : f.state_code || '05', address: nz(f.address), opening_balance: (Number(f.opening_balance) || 0) * (f.dir === 'other' ? -1 : 1) };
    const url = vendor ? '/api/material/vendors' : '/api/trade/customers';
    try { const r = party ? await put(`${url}/${party.id}`, b) : await post(url, b); onSaved({ ...r, type }); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  }
  return (
    <Modal title={party ? 'Party बदलें' : 'नई Party'} onClose={onClose} footer={<><button onClick={onClose}>रद्द करें</button><button className="pri" disabled={busy} onClick={submit}>Save</button></>}>
      <Msg kind="err">{err}</Msg>
      {allowType && !party && <Select label="किस तरह की Party" placeholder={null} value={type} onChange={(e) => setType(e.target.value)} options={[['customer', 'Customer (जिसे बेचते हैं)'], ['vendor', 'Supplier (जिससे खरीदते हैं)']]} />}
      <div className="grid g2">
        <Input label="Party का नाम" req value={f.name} onChange={set('name')} />
        <Input label="Mobile" inputMode="tel" value={f.phone} onChange={set('phone')} />
        <Input label="GSTIN" value={f.gstin} onChange={set('gstin')} />
        <Input label="State code" value={f.state_code} disabled={!!f.gstin} onChange={set('state_code')} hint="05 = Uttarakhand, 09 = UP" />
        <NumInput label="पुराना बाकी (Opening balance ₹)" value={f.opening_balance} onChange={set('opening_balance')} />
        <Select label="पुराना बाकी किसका" placeholder={null} value={f.dir} onChange={set('dir')} options={vendor ? [['usual', 'हमें देना है'], ['other', 'हमें लेना है']] : [['usual', 'हमें लेना है'], ['other', 'हमें देना है']]} />
      </div>
      <Input label="पता" value={f.address} onChange={set('address')} />
    </Modal>
  );
}

// ---------------------------------------------------------------- payment-in
export function PaymentInForm({ doc, customerId, onClose, onSaved }) {
  const [parties] = useGet('/api/trade/customers', []);
  const [docs, setDocs] = useState([]);
  const [f, setF] = useState({ customer_id: String(doc?.customer_id || customerId || ''), doc_id: doc ? String(doc.id) : '', date: todayIST(), amount: doc ? String(doc.due) : '', mode: 'cash', ref: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  useEffect(() => { if (f.customer_id) get(`/api/trade/docs?kind=invoice&customer_id=${f.customer_id}`).then((r) => setDocs(r.filter((x) => x.due > 0))).catch(() => {}); else setDocs([]); }, [f.customer_id]);
  async function submit() {
    setErr(''); setBusy(true);
    try { const r = await save('/api/trade/receipts', { customer_id: f.customer_id ? Number(f.customer_id) : null, doc_id: f.doc_id ? Number(f.doc_id) : null, date: f.date, amount: Number(f.amount), mode: f.mode, ref: nz(f.ref) }); onSaved(r); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  }
  return (
    <Modal title="Payment-In" onClose={onClose} footer={<><button onClick={onClose}>रद्द करें</button><button className="pri" disabled={busy} onClick={submit}>Save</button></>}>
      <Msg kind="err">{err}</Msg>
      <div className="grid g2">
        <Select label="Party" req disabled={!!doc} value={f.customer_id} onChange={(e) => setF({ ...f, customer_id: e.target.value, doc_id: '' })} options={(parties || []).map((p) => [p.id, p.name])} />
        <Select label="Invoice" value={f.doc_id} placeholder="— खाते में (On account) —" onChange={(e) => { const d = docs.find((x) => String(x.id) === e.target.value); setF({ ...f, doc_id: e.target.value, amount: d ? String(d.due) : f.amount }); }} options={docs.map((d) => [d.id, `${d.doc_no} · बाकी ${inr(d.due, 2)}`])} />
        <Input label="तारीख़" type="date" max={todayIST()} value={f.date} onChange={set('date')} />
        <NumInput label="रकम (₹)" req value={f.amount} onChange={set('amount')} />
        <Select label="Mode" placeholder={null} value={f.mode} onChange={set('mode')} options={MODES} />
        <Input label="Ref (UTR / cheque no)" value={f.ref} onChange={set('ref')} />
      </div>
    </Modal>
  );
}
export function PaymentIn() {
  const { role } = useApp();
  const toast = useToast();
  const [range, setRange] = useState({ from: monthStart(), to: todayIST() });
  const [rows, reload, err] = useGet(['owner', 'accountant'].includes(role) ? `/api/trade/receipts?from=${range.from}&to=${range.to}` : null);
  const [add, setAdd] = useState(false);
  async function del(r) { if (!confirm('यह payment हटाएँ?')) return; try { await delSafe(`/api/trade/receipts/${r.id}`); toast('हट गया'); reload(); } catch (e) { toast(e.message, 'err', 4000); } }
  return (
    <Page title="Payment-In (Payment-In)" roles="oa" right={<button className="pri add" onClick={() => setAdd(true)}>+ Payment-In</button>}>
      <div className="row" style={{ marginBottom: 10 }}><DateRange from={range.from} to={range.to} onChange={setRange} /></div>
      <Msg kind="err">{err}</Msg>
      <Panel title="Transactions" right={<Link href="/billing/">Site client की payment →</Link>}>{!rows ? <Loading /> : <DataTable rows={rows} csvName="payment-in" columns={[
        { key: 'date', label: 'Date', render: (r) => dmy(r.date) }, { key: 'party', label: 'Party का नाम' }, { key: 'doc_no', label: 'Invoice' }, { key: 'mode', label: 'Mode' }, { key: 'ref', label: 'Ref' }, { key: 'amount', label: 'Amount', money: true, total: true },
        { key: 'x', label: '', sort: false, render: (r) => role === 'owner' && r.customer_id && <button className="sm" onClick={() => del(r)}>हटाएँ</button> },
      ]} />}</Panel>
      {add && <PaymentInForm onClose={() => setAdd(false)} onSaved={() => { setAdd(false); toast('Payment save ✔'); reload(); }} />}
    </Page>
  );
}

// ---------------------------------------------------------------- purchase side
export function PaymentOut() {
  return <Page title="Payment-Out (Payment-Out)" roles="oa"><VendorPayments /></Page>;
}
export function Purchases() {
  const { role } = useApp();
  const [range, setRange] = useState({ from: monthStart(), to: todayIST() });
  const [all, , err] = useGet(['owner', 'accountant'].includes(role) ? `/api/material/grn?from=${range.from}&to=${range.to}` : null);
  const [show, setShow] = useState(null);
  const rows = all || [];
  const ST = { paid: ['ok', 'दे दिया'], partly_paid: ['warn', 'थोड़ा दिया'], pending: ['bad', 'बाकी'] };
  return (
    <Page title="Purchase Bill (Purchase Bills)" roles="oa" right={<a className="btn buy" href="/material/?tab=in">+ Purchase</a>}>
      <div className="row" style={{ marginBottom: 10 }}><DateRange from={range.from} to={range.to} onChange={setRange} /></div>
      <Msg kind="err">{err}</Msg>
      <Panel title="Transactions">{!all ? <Loading /> : <DataTable rows={rows} csvName="purchase" onRow={setShow} empty="इस तारीख़ में कोई entry नहीं" columns={[
        { key: 'date', label: 'Date', render: (r) => dmy(r.date) }, { key: 'bill_no', label: 'Bill no', render: (r) => r.bill_no || r.grn_no, text: (r) => r.bill_no || r.grn_no }, { key: 'vendor_name', label: 'Party का नाम', render: (r) => r.vendor_name || 'Cash' }, { key: 'site_name', label: 'Site' },
        { key: 'total', label: 'Amount', money: true, total: true }, { key: 'payment_status', label: 'Status', render: (r) => <span className={cls('tag', ST[r.payment_status]?.[0])}>{ST[r.payment_status]?.[1]}</span> },
      ]} />}</Panel>
      {show && <Modal wide title={`Purchase ${show.bill_no || show.grn_no}`} onClose={() => setShow(null)}>
        <DataTable search={false} rows={show.items || []} columns={[{ key: 'name', label: 'Item' }, { key: 'qty', label: 'मात्रा', n: true }, { key: 'unit', label: 'Unit' }, { key: 'rate', label: 'Rate', money: true }, { key: 'gst_rate', label: 'GST %', n: true }, { key: 'amount', label: 'Taxable', money: true, total: true }, { key: 'gst_amount', label: 'GST', money: true, total: true }]} />
        <p style={{ textAlign: 'right' }}><b>Total: {inr(show.total, 2)}</b></p>
      </Modal>}
    </Page>
  );
}

export function VendorPayments() {
  const toast = useToast();
  const [rows, reload, err] = useGet('/api/billing/vendor-payments', []);
  const [add, setAdd] = useState(false);
  return (
    <Panel title="Vendor को payment" right={<button className="sm pri" onClick={() => setAdd(true)}>+ Payment</button>}>
      <Msg kind="err">{err}</Msg>
      <DataTable rows={rows || []} columns={[
        { key: 'date', label: 'Date', render: (r) => dmy(r.date) }, { key: 'vendor_name', label: 'Vendor' }, { key: 'grn_no', label: 'GRN' }, { key: 'mode', label: 'Mode' }, { key: 'ref', label: 'Ref' }, { key: 'amount', label: 'Amount', money: true, total: true },
      ]} />
      {add && <VendorPayModal onClose={() => setAdd(false)} onSaved={() => { setAdd(false); toast('Payment save ✔'); reload(); }} />}
    </Panel>
  );
}

function VendorPayModal({ onClose, onSaved }) {
  const [vendors] = useGet('/api/material/vendors', []);
  const [f, setF] = useState({ vendor_id: '', grn_id: '', date: todayIST(), amount: '', mode: 'bank', ref: '' });
  const [grns, setGrns] = useState([]);
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const pickVendor = async (e) => {
    const v = e.target.value;
    setF({ ...f, vendor_id: v, grn_id: '' });
    setGrns(v ? (await get(`/api/material/grn?vendor_id=${v}`).catch(() => [])).filter((g) => g.payment_status !== 'paid') : []);
  };
  const pickGrn = (e) => { const g = grns.find((x) => String(x.id) === e.target.value); setF({ ...f, grn_id: e.target.value, amount: g ? g.total : f.amount }); };
  async function submit() {
    setErr('');
    const g = grns.find((x) => String(x.id) === String(f.grn_id));
    try { await save('/api/billing/vendor-payments', { vendor_id: Number(f.vendor_id), grn_id: f.grn_id ? Number(f.grn_id) : null, site_id: g?.site_id ?? null, date: f.date, amount: Number(f.amount), mode: f.mode, ref: f.ref || null }); onSaved(); }
    catch (e) { setErr(e.message); }
  }
  return (
    <Modal title="Vendor payment" onClose={onClose} footer={<><button onClick={onClose}>रद्द</button><button className="pri" onClick={submit}>Save</button></>}>
      <Msg kind="err">{err}</Msg>
      <div className="grid g2">
        <Select label="Vendor" req value={f.vendor_id} onChange={pickVendor} options={(vendors || []).map((v) => [v.id, v.name])} />
        <Select label="GRN / Bill (optional)" value={f.grn_id} onChange={pickGrn} options={grns.map((g) => [g.id, `${g.grn_no} · ${dmy(g.date)} · ${inr(g.total)}`])} />
        <Input label="तारीख़" type="date" max={todayIST()} value={f.date} onChange={set('date')} />
        <NumInput label="रकम (₹)" req value={f.amount} onChange={set('amount')} />
        <Select label="Mode" placeholder={null} value={f.mode} onChange={set('mode')} options={[['bank', 'Bank / NEFT'], ['cheque', 'Cheque'], ['upi', 'UPI'], ['cash', 'नकद']]} />
        <Input label="Ref" value={f.ref} onChange={set('ref')} />
      </div>
    </Modal>
  );
}
