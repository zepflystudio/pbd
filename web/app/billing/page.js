'use client';
// Client RA (running account) bills from measured BOQ work. Totals/GST/retention/TDS computed by server.
import { useState } from 'react';
import { Page, useApp } from '@/components/AppShell';
import { Panel, DataTable, Loading, Msg, Modal, Input, NumInput, Select, Tabs, Kpi, useToast } from '@/components/ui';
import { useGet, SiteFilter } from '@/components/fin';
import { get, postSafe, save, download } from '@/lib/api';
import { inr, dmy, todayIST } from '@/lib/format';

const ST = { raised: ['बकाया', 'warn'], partly_paid: ['थोड़ा मिला', 'warn'], paid: ['पूरा मिला', 'ok'], cancelled: ['रद्द', 'bad'], draft: ['Draft', ''] };

export default function BillingPage() {
  const { role } = useApp();
  const toast = useToast();
  const [tab, setTab] = useState('bills');
  const [siteId, setSiteId] = useState('');
  const [bills, reload, err] = useGet(`/api/billing/ra${siteId ? `?site_id=${siteId}` : ''}`);
  const [receipts, reloadRec] = useGet(`/api/billing/receipts${siteId ? `?site_id=${siteId}` : ''}`, []);
  const [newBill, setNewBill] = useState(false);
  const [rec, setRec] = useState(null);
  async function cancel(b) {
    if (!confirm(`Bill ${b.bill_no} रद्द करें?`)) return;
    try { await postSafe(`/api/billing/ra/${b.id}/cancel`, {}); toast('Bill रद्द'); reload(); } catch (e) { toast(e.message, 'err'); }
  }
  return (
    <Page title="Client का Bill (RA Bill)" roles="oa" right={<button className="pri" onClick={() => setNewBill(true)}>+ नया RA Bill</button>}>
      <div className="row" style={{ marginBottom: 8 }}><SiteFilter value={siteId} onChange={setSiteId} /></div>
      <Msg kind="err">{err}</Msg>
      <Tabs value={tab} onChange={setTab} tabs={[['bills', 'RA Bills'], ['receipts', 'Payment मिली (Receipts)']]} />
      {tab === 'bills' && (
        <Panel title="RA Bills">
          {!bills ? <Loading /> : <DataTable rows={bills} exportBase="/api/reports/client_bills?period=monthly" columns={[
            { key: 'bill_no', label: 'Bill no' }, { key: 'date', label: 'Date', render: (r) => dmy(r.date) }, { key: 'site_name', label: 'Site' },
            { key: 'gross', label: 'काम (Gross)', money: true }, { key: 'gst', label: 'GST', n: true, render: (r) => inr(Number(r.cgst) + Number(r.sgst) + Number(r.igst), 2), text: (r) => Number(r.cgst) + Number(r.sgst) + Number(r.igst) },
            { key: 'total', label: 'Invoice total', money: true }, { key: 'retention', label: 'Retention', money: true }, { key: 'tds', label: 'TDS', money: true },
            { key: 'net_receivable', label: 'Net लेना', money: true }, { key: 'received', label: 'मिला', money: true },
            { key: 'status', label: 'Status', render: (r) => <span className={`tag ${ST[r.status]?.[1] || ''}`}>{ST[r.status]?.[0] || r.status}</span> },
            { key: 'x', label: '', sort: false, render: (r) => <span className="row" style={{ flexWrap: 'nowrap' }}>
              <button className="sm" onClick={() => download(`/api/billing/ra/${r.id}/pdf`)}>PDF</button>
              {r.status !== 'cancelled' && r.status !== 'paid' && <button className="sm pri" onClick={() => setRec(r)}>Payment आई</button>}
              {role === 'owner' && r.status === 'raised' && <button className="sm bad" onClick={() => cancel(r)}>रद्द</button>}
            </span> },
          ]} />}
        </Panel>
      )}
      {tab === 'receipts' && (
        <Panel title="Client से मिली payment" right={<button className="sm pri" onClick={() => setRec({})}>+ Receipt</button>}>
          <DataTable rows={receipts || []} columns={[
            { key: 'date', label: 'Date', render: (r) => dmy(r.date) }, { key: 'site_name', label: 'Site' }, { key: 'bill_no', label: 'Bill' },
            { key: 'mode', label: 'Mode' }, { key: 'ref', label: 'Ref' }, { key: 'amount', label: 'Amount', money: true, total: true },
          ]} />
        </Panel>
      )}
      {newBill && <NewBill onClose={() => setNewBill(false)} onSaved={(b) => { setNewBill(false); toast(`Bill ${b.bill_no} बना ✔`); reload(); }} />}
      {rec && <ReceiptModal bill={rec.id ? rec : null} bills={bills || []} onClose={() => setRec(null)} onSaved={() => { setRec(null); toast('Receipt save ✔'); reload(); reloadRec(); }} />}
    </Page>
  );
}

function NewBill({ onClose, onSaved }) {
  const { me } = useApp();
  const [f, setF] = useState({ site_id: me.sites[0]?.id || '', date: todayIST(), period_from: '', period_to: todayIST(), retention_pct: 5, tds_pct: 0, note: '' });
  const [pv, setPv] = useState(null);
  const [qty, setQty] = useState({});
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => { setF({ ...f, [k]: e.target.value }); setPv(null); };
  async function preview() {
    setErr('');
    try {
      const p = await get(`/api/billing/ra/preview?site_id=${f.site_id}&to=${f.period_to || f.date}&retention_pct=${Number(f.retention_pct) || 0}&tds_pct=${Number(f.tds_pct) || 0}`);
      setPv(p); setQty(Object.fromEntries(p.items.map((i) => [i.boq_item_id, i.qty])));
    } catch (e) { setErr(e.message); }
  }
  async function submit() {
    setErr(''); setBusy(true);
    try {
      const b = await postSafe('/api/billing/ra', {
        site_id: Number(f.site_id), date: f.date, period_from: f.period_from || null, period_to: f.period_to || null,
        retention_pct: Number(f.retention_pct) || 0, tds_pct: Number(f.tds_pct) || 0, note: f.note || null,
        items: pv.items.map((i) => ({ boq_item_id: i.boq_item_id, qty: Number(qty[i.boq_item_id]) || 0 })),
      });
      onSaved(b);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  }
  const changed = pv && pv.items.some((i) => Number(qty[i.boq_item_id]) !== Number(i.qty));
  return (
    <Modal wide title="नया RA Bill" onClose={onClose} footer={<><button onClick={onClose}>रद्द</button><button className="pri" disabled={!pv?.items.length || busy} onClick={submit}>Bill बनाएँ</button></>}>
      <Msg kind="err">{err}</Msg>
      <div className="grid g6">
        <Select label="Site" req placeholder={null} value={f.site_id} onChange={set('site_id')} options={me.sites.map((s) => [s.id, s.name])} />
        <Input label="Bill date" type="date" max={todayIST()} value={f.date} onChange={set('date')} />
        <Input label="Period से" type="date" value={f.period_from} onChange={set('period_from')} />
        <Input label="Period तक" type="date" max={todayIST()} value={f.period_to} onChange={set('period_to')} />
        <NumInput label="Retention %" value={f.retention_pct} onChange={set('retention_pct')} />
        <NumInput label="TDS %" value={f.tds_pct} onChange={set('tds_pct')} />
      </div>
      <button onClick={preview}>नापा हुआ काम लाएँ (Preview)</button>
      {pv && (
        <div style={{ marginTop: 8 }}>
          {!pv.items.length ? <div className="empty">बिल के लिए कोई नया नापा हुआ काम नहीं (BOQ से जुड़ा नाप चाहिए)</div> : (
            <>
              <DataTable search={false} rows={pv.items.map((i) => ({ ...i, id: i.boq_item_id }))} columns={[
                { key: 'code', label: 'Code' }, { key: 'description', label: 'काम' }, { key: 'unit', label: 'Unit' },
                { key: 'boq_qty', label: 'BOQ qty', n: true }, { key: 'measured_qty', label: 'कुल नापा', n: true }, { key: 'prev_qty', label: 'पहले bill', n: true },
                { key: 'qty', label: 'इस bill में', sort: false, render: (i) => <input type="number" min="0" max={i.qty} step="any" style={{ width: 100 }} value={qty[i.boq_item_id] ?? ''} onChange={(e) => setQty({ ...qty, [i.boq_item_id]: e.target.value })} /> },
                { key: 'rate', label: 'Rate', money: true },
              ]} />
              <div className="hint">मात्रा "कुल नापा − पहले bill" से ज़्यादा नहीं हो सकती।</div>
              {changed ? <div className="msg warn">मात्रा बदली गई — final रकम bill बनने पर server दिखाएगा।</div> : (
                <div className="grid g6" style={{ marginTop: 8 }}>
                  <Kpi k="काम (Gross)" v={inr(pv.totals.gross, 2)} />
                  <Kpi k="GST" v={inr(Number(pv.totals.cgst) + Number(pv.totals.sgst) + Number(pv.totals.igst), 2)} />
                  <Kpi k="Invoice total" v={inr(pv.totals.total, 2)} />
                  <Kpi k="Retention" v={inr(pv.totals.retention, 2)} />
                  <Kpi k="TDS" v={inr(pv.totals.tds, 2)} />
                  <Kpi k="Net लेना" v={inr(pv.totals.net_receivable, 2)} tone="pos" />
                </div>
              )}
            </>
          )}
        </div>
      )}
    </Modal>
  );
}

function ReceiptModal({ bill, bills, onClose, onSaved }) {
  const { me } = useApp();
  const open = bills.filter((b) => ['raised', 'partly_paid'].includes(b.status));
  const [f, setF] = useState({ ra_bill_id: bill?.id || '', site_id: bill?.site_id || me.sites[0]?.id || '', date: todayIST(), amount: bill ? Number(bill.net_receivable) - Number(bill.received) : '', mode: 'bank', ref: '' });
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const pickBill = (e) => { const b = open.find((x) => String(x.id) === e.target.value); setF({ ...f, ra_bill_id: e.target.value, site_id: b?.site_id ?? f.site_id }); };
  async function submit() {
    setErr('');
    try { await save('/api/billing/receipts', { site_id: Number(f.site_id), ra_bill_id: f.ra_bill_id ? Number(f.ra_bill_id) : null, date: f.date, amount: Number(f.amount), mode: f.mode, ref: f.ref || null }); onSaved(); }
    catch (e) { setErr(e.message); }
  }
  return (
    <Modal title="Client से payment आई" onClose={onClose} footer={<><button onClick={onClose}>रद्द</button><button className="pri" onClick={submit}>Save</button></>}>
      <Msg kind="err">{err}</Msg>
      <div className="grid g2">
        <Select label="Bill" value={f.ra_bill_id} onChange={pickBill} placeholder="— बिना bill (advance) —" options={open.map((b) => [b.id, `${b.bill_no} · बाकी ${inr(Number(b.net_receivable) - Number(b.received))}`])} />
        <Select label="Site" req placeholder={null} disabled={!!f.ra_bill_id} value={f.site_id} onChange={set('site_id')} options={me.sites.map((s) => [s.id, s.name])} />
        <Input label="तारीख़" type="date" max={todayIST()} value={f.date} onChange={set('date')} />
        <NumInput label="रकम (₹)" req value={f.amount} onChange={set('amount')} />
        <Select label="Mode" placeholder={null} value={f.mode} onChange={set('mode')} options={[['bank', 'Bank / NEFT'], ['cheque', 'Cheque'], ['upi', 'UPI'], ['cash', 'नकद']]} />
        <Input label="Ref (UTR / cheque no)" value={f.ref} onChange={set('ref')} />
      </div>
      <p className="hint">Bill की बाकी रकम से ज़्यादा payment server नहीं लेगा।</p>
    </Modal>
  );
}
