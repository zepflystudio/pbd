'use client';
// Accounts: dues, vendor payments, party ledger, GST summary, Tally export, vendor master.
import { useState } from 'react';
import { Page, useApp } from '@/components/AppShell';
import { Panel, DataTable, Loading, Msg, Modal, Input, NumInput, Select, Tabs, Kpi, useToast } from '@/components/ui';
import { useGet, DateRange, monthStart, nz } from '@/components/fin';
import { get, post, put, save, download } from '@/lib/api';
import { inr, dmy, todayIST } from '@/lib/format';

export default function AccountsPage() {
  const [tab, setTab] = useState('dues');
  return (
    <Page title="GST, बही-खाता, Tally (Accounts)" roles="oa">
      <Tabs value={tab} onChange={setTab} tabs={[['dues', 'बाकी (Dues)'], ['vpay', 'Vendor Payment'], ['ledger', 'Ledger'], ['gst', 'GST'], ['tally', 'Tally Export'], ['vendors', 'Vendors']]} />
      {tab === 'dues' && <Dues />}
      {tab === 'vpay' && <VendorPayments />}
      {tab === 'ledger' && <Ledger />}
      {tab === 'gst' && <Gst />}
      {tab === 'tally' && <Tally />}
      {tab === 'vendors' && <Vendors />}
    </Page>
  );
}

function Dues() {
  const [d, , err] = useGet('/api/billing/dues');
  if (err) return <Msg kind="err">{err}</Msg>;
  if (!d) return <Loading />;
  const sum = (a, k) => a.reduce((s, x) => s + Number(x[k] || 0), 0);
  return (
    <>
      <div className="grid g3" style={{ marginBottom: 10 }}>
        <Kpi k="Vendors को देना" v={inr(sum(d.vendors, 'due'))} tone="neg" />
        <Kpi k="ठेकेदार को देना" v={inr(sum(d.contractors, 'due'))} tone="neg" />
        <Kpi k="Client से लेना" v={inr(sum(d.clients, 'due'))} tone="pos" />
      </div>
      <Panel title="Vendors"><DataTable rows={d.vendors} exportBase="/api/reports/vendor_dues?period=monthly" columns={[
        { key: 'name', label: 'Vendor' }, { key: 'gstin', label: 'GSTIN' }, { key: 'phone', label: 'Mobile' }, { key: 'billed', label: 'Bill', money: true }, { key: 'paid', label: 'दिया', money: true },
        { key: 'due', label: 'बाकी', money: true }, { key: 'oldest', label: 'सबसे पुराना bill', render: (r) => dmy(r.oldest) },
      ]} /></Panel>
      <Panel title="ठेकेदार"><DataTable rows={d.contractors} columns={[
        { key: 'name', label: 'ठेकेदार' }, { key: 'trade', label: 'काम' }, { key: 'unbilled_work', label: 'बिना bill काम', money: true }, { key: 'billed', label: 'Bill', money: true }, { key: 'paid', label: 'दिया', money: true }, { key: 'due', label: 'बाकी', money: true },
      ]} /></Panel>
      <Panel title="Client (RA Bills)"><DataTable rows={d.clients} exportBase="/api/reports/client_bills?period=monthly" columns={[
        { key: 'bill_no', label: 'Bill' }, { key: 'date', label: 'Date', render: (r) => dmy(r.date) }, { key: 'site_name', label: 'Site' }, { key: 'net_receivable', label: 'Net', money: true },
        { key: 'received', label: 'मिला', money: true }, { key: 'due', label: 'बाकी', money: true }, { key: 'age_days', label: 'कितने दिन', n: true },
      ]} /></Panel>
    </>
  );
}

function VendorPayments() {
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

function Ledger() {
  const { me } = useApp();
  const [party, setParty] = useState('vendor');
  const [id, setId] = useState('');
  const src = { vendor: '/api/material/vendors', contractor: '/api/contractors', employee: '/api/labour/employees', client: null }[party];
  const [list] = useGet(src, []);
  const opts = party === 'client' ? me.sites.map((s) => [s.id, s.name]) : (list || []).map((x) => [x.id, x.name]);
  const [data, , err] = useGet(id ? `/api/billing/ledger?party=${party}&id=${id}` : null);
  return (
    <Panel title="Party Ledger">
      <div className="row" style={{ marginBottom: 8 }}>
        <select style={{ width: 160 }} value={party} onChange={(e) => { setParty(e.target.value); setId(''); }} aria-label="Party type">
          <option value="vendor">Vendor</option><option value="contractor">ठेकेदार</option><option value="client">Client (Site)</option><option value="employee">लेबर</option>
        </select>
        <select style={{ maxWidth: 280 }} value={id} onChange={(e) => setId(e.target.value)} aria-label="Party"><option value="">— चुनें —</option>{opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      </div>
      <Msg kind="err">{err}</Msg>
      {id && !data && <Loading />}
      {id && data && (
        <>
          <DataTable rows={data.rows.map((r, i) => ({ ...r, id: i }))} columns={[
            { key: 'date', label: 'Date', render: (r) => dmy(r.date) }, { key: 'particulars', label: 'विवरण' },
            { key: 'debit', label: 'Debit', money: true }, { key: 'credit', label: 'Credit', money: true }, { key: 'balance', label: 'Balance', money: true },
          ]} />
          <p><b>Balance: {inr(data.balance, 2)}</b> <span className="muted">({data.note})</span></p>
        </>
      )}
    </Panel>
  );
}

function Gst() {
  const [range, setRange] = useState({ from: monthStart(), to: todayIST() });
  const [d, , err] = useGet(`/api/billing/gst?from=${range.from}&to=${range.to}`);
  const cols = [
    { key: 'date', label: 'Date', render: (r) => dmy(r.date) }, { key: 'ref', label: 'Ref', text: (r) => r.bill_no || r.grn_no, render: (r) => r.bill_no || r.grn_no },
    { key: 'party', label: 'Party', text: (r) => r.client_name || r.vendor_name || r.site_name, render: (r) => r.client_name || r.vendor_name || r.site_name },
    { key: 'gstin', label: 'GSTIN', text: (r) => r.client_gstin || r.gstin || '', render: (r) => r.client_gstin || r.gstin || '-' },
    { key: 'taxable', label: 'Taxable', money: true, total: true }, { key: 'cgst', label: 'CGST', money: true, total: true }, { key: 'sgst', label: 'SGST', money: true, total: true }, { key: 'igst', label: 'IGST', money: true, total: true }, { key: 'total', label: 'Total', money: true, total: true },
  ];
  return (
    <>
      <div className="row" style={{ marginBottom: 8 }}><DateRange from={range.from} to={range.to} onChange={setRange} /></div>
      <Msg kind="err">{err}</Msg>
      {!d ? <Loading /> : (
        <>
          <div className="grid g3" style={{ marginBottom: 10 }}>
            <Kpi k="Output GST (sale)" v={inr(d.summary.output.total, 2)} />
            <Kpi k="Input GST (purchase)" v={inr(d.summary.input.total, 2)} />
            <Kpi k="Net GST देना" v={inr(d.summary.net_payable, 2)} tone={d.summary.net_payable > 0 ? 'neg' : 'pos'} />
          </div>
          <Panel title="Sale (RA Bills)"><DataTable rows={d.sales} columns={cols} exportBase={`/api/reports/gst?period=custom&from=${range.from}&to=${range.to}`} /></Panel>
          <Panel title="Purchase (GRN)"><DataTable rows={d.purchases} columns={cols} /></Panel>
        </>
      )}
    </>
  );
}

function Tally() {
  const [range, setRange] = useState({ from: monthStart(), to: todayIST() });
  const q = `from=${range.from}&to=${range.to}`;
  return (
    <Panel title="Tally में भेजें (XML Import)">
      <div className="row" style={{ marginBottom: 8 }}><DateRange from={range.from} to={range.to} onChange={setRange} /></div>
      <div className="row" style={{ marginBottom: 10 }}>
        <button className="pri" onClick={() => download(`/api/billing/tally?part=masters&${q}`)}>1. Masters (Ledgers) download</button>
        <button className="pri" onClick={() => download(`/api/billing/tally?part=vouchers&${q}`)}>2. Vouchers download</button>
      </div>
      <h3>Tally में कैसे डालें</h3>
      <ol style={{ lineHeight: 1.8 }}>
        <li>Tally में सही Company खोलें (नाम ERP वाली company जैसा हो)।</li>
        <li><b>पहले Masters:</b> Tally.ERP 9 → Gateway of Tally → <b>Import of Data → Masters</b> → file का पूरा path डालें → Enter।<br /><span className="hint">TallyPrime: <b>Alt+O (Import) → Masters</b> → file चुनें।</span></li>
        <li><b>फिर Vouchers:</b> Gateway of Tally → <b>Import of Data → Vouchers</b> → vouchers file।<br /><span className="hint">TallyPrime: <b>Alt+O → Transactions (Vouchers)</b>।</span></li>
        <li>Import के बाद Day Book में Purchase, Sales, Payment, Receipt, Journal vouchers देखें।</li>
        <li>एक ही period दो बार import न करें — Tally में duplicate vouchers बनेंगे।</li>
      </ol>
      <p className="hint">Vouchers accounting mode में हैं (stock items नहीं)। हर voucher का Debit = Credit system पहले जाँचता है।</p>
    </Panel>
  );
}

function Vendors() {
  const toast = useToast();
  const [rows, reload, err] = useGet('/api/material/vendors', []);
  const [edit, setEdit] = useState(null);
  return (
    <Panel title="Vendors (माल वाले)" right={<button className="sm pri" onClick={() => setEdit('new')}>+ Vendor</button>}>
      <Msg kind="err">{err}</Msg>
      <DataTable rows={rows || []} columns={[
        { key: 'name', label: 'नाम' }, { key: 'phone', label: 'Mobile' }, { key: 'gstin', label: 'GSTIN' }, { key: 'state_code', label: 'State' }, { key: 'address', label: 'पता' },
        { key: 'active', label: 'Status', render: (r) => (r.active ? 'चालू' : 'बंद') },
        { key: 'x', label: '', sort: false, render: (r) => <button className="sm" onClick={() => setEdit(r)}>बदलें</button> },
      ]} />
      {edit && <VendorForm v={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); toast('Save ✔'); reload(); }} />}
    </Panel>
  );
}

function VendorForm({ v, onClose, onSaved }) {
  const [f, setF] = useState({ name: v?.name || '', phone: v?.phone || '', gstin: v?.gstin || '', state_code: v?.state_code || '05', address: v?.address || '', active: v ? v.active : true });
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  async function submit() {
    setErr('');
    const body = { name: f.name, phone: nz(f.phone), gstin: nz(f.gstin.toUpperCase()), state_code: f.state_code || '05', address: nz(f.address), active: f.active };
    try { if (v) await put(`/api/material/vendors/${v.id}`, body); else await post('/api/material/vendors', body); onSaved(); } catch (e) { setErr(e.message); }
  }
  return (
    <Modal title={v ? 'Vendor बदलें' : 'नया Vendor'} onClose={onClose} footer={<><button onClick={onClose}>रद्द</button><button className="pri" onClick={submit}>Save</button></>}>
      <Msg kind="err">{err}</Msg>
      <Input label="नाम" req value={f.name} onChange={set('name')} />
      <div className="grid g3">
        <Input label="Mobile" value={f.phone} onChange={set('phone')} />
        <Input label="GSTIN" value={f.gstin} onChange={set('gstin')} />
        <Input label="State code" value={f.state_code} onChange={set('state_code')} hint="05 Uttarakhand, 09 UP" />
      </div>
      <Input label="पता" value={f.address} onChange={set('address')} />
      <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={!!f.active} onChange={set('active')} /> चालू</label>
    </Modal>
  );
}
