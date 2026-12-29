'use client';
// Petty contractors: measurement book → rate-based bill → payments → balance (all from server).
import { useState } from 'react';
import { Page, useApp } from '@/components/AppShell';
import { Panel, DataTable, Loading, Msg, Modal, Input, NumInput, Select, Tabs, useToast } from '@/components/ui';
import { useGet, nz } from '@/components/fin';
import { post, postSafe, delSafe, save } from '@/lib/api';
import { inr, num, dmy, todayIST, WORK_LABEL } from '@/lib/format';

export default function ContractorsPage() {
  const { role } = useApp();
  const toast = useToast();
  const fin = role === 'owner' || role === 'accountant';
  const [tab, setTab] = useState('dues');
  const [dues, reloadDues, err] = useGet('/api/contractors/dues');
  const [bills, reloadBills] = useGet('/api/contractors/bills', []);
  const [add, setAdd] = useState(false);
  const [stmt, setStmt] = useState(null);
  const [pay, setPay] = useState(null);
  const reload = () => { reloadDues(); reloadBills(); };
  async function delBill(b) {
    if (!confirm(`Bill ${b.bill_no} हटाएँ? नाप फिर से "बिना bill" हो जाएँगे।`)) return;
    try { await delSafe(`/api/contractors/bills/${b.id}`); toast('Bill हटाया'); reload(); } catch (e) { toast(e.message, 'err'); }
  }
  return (
    <Page title="ठेकेदार (Contractors)" roles="oma" right={<button className="pri" onClick={() => setAdd(true)}>+ नया ठेकेदार</button>}>
      <Msg kind="err">{err}</Msg>
      <Tabs value={tab} onChange={setTab} tabs={[['dues', 'हिसाब / बाकी'], ['bills', 'Bills']]} />
      {tab === 'dues' && (
        <Panel title="ठेकेदार — काम, bill, payment">
          {!dues ? <Loading /> : <DataTable rows={dues} exportBase="/api/reports/contractor_dues?period=monthly" columns={[
            { key: 'name', label: 'नाम' }, { key: 'trade', label: 'काम' }, { key: 'phone', label: 'Mobile' },
            { key: 'unbilled_work', label: 'बिना bill काम', money: true }, { key: 'billed', label: 'Bill', money: true }, { key: 'paid', label: 'दिया', money: true },
            { key: 'due', label: 'बाकी', n: true, render: (r) => <b className={r.due > 0 ? 'neg' : undefined}>{inr(r.due, 2)}</b> },
            { key: 'x', label: '', sort: false, render: (r) => <span className="row" style={{ flexWrap: 'nowrap' }}>
              <button className="sm" onClick={() => setStmt(r)}>नाप / Ledger</button>
              {fin && <button className="sm pri" onClick={() => setPay(r)}>Payment</button>}
            </span> },
          ]} />}
        </Panel>
      )}
      {tab === 'bills' && (
        <Panel title="ठेकेदार Bills">
          <DataTable rows={bills || []} columns={[
            { key: 'bill_no', label: 'Bill no' }, { key: 'date', label: 'Date', render: (r) => dmy(r.date) }, { key: 'contractor_name', label: 'ठेकेदार' }, { key: 'site_name', label: 'Site' },
            { key: 'gross', label: 'Gross', money: true }, { key: 'deduction', label: 'कटौती', money: true }, { key: 'net', label: 'Net', money: true },
            ...(fin ? [{ key: 'x', label: '', sort: false, render: (r) => <button className="sm bad" onClick={() => delBill(r)}>हटाएँ</button> }] : []),
          ]} />
        </Panel>
      )}
      {add && <AddContractor onClose={() => setAdd(false)} onSaved={() => { setAdd(false); toast('Save ✔'); reload(); }} />}
      {stmt && <Statement c={stmt} fin={fin} onClose={() => setStmt(null)} onChanged={reload} />}
      {pay && <PayModal c={pay} onClose={() => setPay(null)} onSaved={(q) => { setPay(null); toast(q ? 'Offline save' : 'Payment save ✔'); reload(); }} />}
    </Page>
  );
}

function AddContractor({ onClose, onSaved }) {
  const [f, setF] = useState({ name: '', phone: '', trade: '', gstin: '' });
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function submit() {
    setErr('');
    try { await post('/api/contractors', { name: f.name, phone: nz(f.phone), trade: nz(f.trade), gstin: nz(f.gstin.toUpperCase()) }); onSaved(); } catch (e) { setErr(e.message); }
  }
  return (
    <Modal title="नया ठेकेदार" onClose={onClose} footer={<><button onClick={onClose}>रद्द</button><button className="pri" onClick={submit}>Save</button></>}>
      <Msg kind="err">{err}</Msg>
      <Input label="नाम" req value={f.name} onChange={set('name')} />
      <div className="grid g3">
        <Input label="Mobile" value={f.phone} onChange={set('phone')} />
        <Input label="काम (tiles, plumbing…)" value={f.trade} onChange={set('trade')} />
        <Input label="GSTIN (optional)" value={f.gstin} onChange={set('gstin')} />
      </div>
    </Modal>
  );
}

function Statement({ c, fin, onClose, onChanged }) {
  const toast = useToast();
  const [data, reload, err] = useGet(`/api/contractors/${c.id}/statement`);
  const [sel, setSel] = useState([]);
  const [ded, setDed] = useState('');
  const [busy, setBusy] = useState(false);
  const unbilled = (data?.measurement_book || []).filter((m) => !m.contractor_bill_id);
  const siteIds = [...new Set(unbilled.filter((m) => sel.includes(m.id)).map((m) => m.site_id))];
  async function makeBill() {
    if (siteIds.length !== 1) return toast('एक bill में एक ही site के नाप चुनें', 'err');
    setBusy(true);
    try {
      const b = await postSafe('/api/contractors/bills', { contractor_id: c.id, site_id: siteIds[0], date: todayIST(), measurement_ids: sel, deduction: Number(ded) || 0 });
      toast(`Bill ${b.bill_no} बना — Net ${inr(b.net, 2)}`);
      setSel([]); setDed(''); reload(); onChanged();
    } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); }
  }
  return (
    <Modal wide title={`${c.name} — Measurement book / Ledger`} onClose={onClose}>
      <Msg kind="err">{err}</Msg>
      {!data ? <Loading /> : (
        <>
          <p>बाकी (bill − payment): <b>{inr(data.balance, 2)}</b> · बिना bill काम: <b>{inr(data.unbilled, 2)}</b></p>
          <h3>Measurement book</h3>
          <DataTable search={false} rows={data.measurement_book} columns={[
            ...(fin ? [{ key: 'sel', label: '✓', sort: false, render: (m) => (m.contractor_bill_id ? '' : <input type="checkbox" checked={sel.includes(m.id)} onChange={(e) => setSel(e.target.checked ? [...sel, m.id] : sel.filter((x) => x !== m.id))} />) }] : []),
            { key: 'date', label: 'Date', render: (m) => dmy(m.date) }, { key: 'work_type', label: 'काम', render: (m) => WORK_LABEL[m.work_type] || m.work_type },
            { key: 'qty', label: 'मात्रा', n: true, render: (m) => `${num(m.qty, 3)} ${m.unit}` }, { key: 'rate', label: 'Rate', money: true }, { key: 'amount', label: 'Amount', money: true },
            { key: 'contractor_bill_id', label: 'Bill', render: (m) => (m.contractor_bill_id ? <span className="tag ok">बना</span> : <span className="tag warn">बाकी</span>) },
          ]} />
          {fin && unbilled.length > 0 && (
            <div className="row" style={{ marginTop: 6 }}>
              <span>{sel.length} नाप चुने</span>
              <input type="number" min="0" style={{ width: 140 }} placeholder="कटौती ₹" value={ded} onChange={(e) => setDed(e.target.value)} />
              <button className="pri" disabled={!sel.length || busy} onClick={makeBill}>Bill बनाएँ</button>
              <button className="sm" onClick={() => setSel(unbilled.map((m) => m.id))}>सब चुनें</button>
            </div>
          )}
          <h3>Ledger</h3>
          <DataTable search={false} rows={data.ledger.map((r, i) => ({ ...r, id: i }))} columns={[
            { key: 'date', label: 'Date', render: (r) => dmy(r.date) }, { key: 'type', label: 'क्या', render: (r) => (r.type === 'bill' ? 'Bill' : 'Payment') }, { key: 'ref', label: 'Ref' },
            { key: 'credit', label: 'Bill (जमा)', money: true }, { key: 'debit', label: 'Payment', money: true }, { key: 'balance', label: 'Balance', money: true },
          ]} />
        </>
      )}
    </Modal>
  );
}

function PayModal({ c, onClose, onSaved }) {
  const { me, site } = useApp();
  const [f, setF] = useState({ site_id: site || me.sites[0]?.id || '', date: todayIST(), amount: c.due > 0 ? c.due : '', mode: 'cash', note: '' });
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function submit() {
    setErr('');
    try { const r = await save('/api/contractors/payments', { contractor_id: c.id, site_id: Number(f.site_id), date: f.date, amount: Number(f.amount), mode: f.mode, note: f.note || null }); onSaved(r.queued); }
    catch (e) { setErr(e.message); }
  }
  return (
    <Modal title={`Payment — ${c.name}`} onClose={onClose} footer={<><button onClick={onClose}>रद्द</button><button className="pri" onClick={submit}>Save</button></>}>
      <Msg kind="err">{err}</Msg>
      <p>बाकी: <b>{inr(c.due, 2)}</b></p>
      <div className="grid g2">
        <Select label="Site" req placeholder={null} value={f.site_id} onChange={set('site_id')} options={me.sites.map((s) => [s.id, s.name])} />
        <Input label="तारीख़" type="date" max={todayIST()} value={f.date} onChange={set('date')} />
        <NumInput label="रकम (₹)" req value={f.amount} onChange={set('amount')} />
        <Select label="Mode" placeholder={null} value={f.mode} onChange={set('mode')} options={[['cash', 'नकद'], ['upi', 'UPI'], ['bank', 'Bank'], ['cheque', 'Cheque']]} />
      </div>
      <Input label="Note" value={f.note} onChange={set('note')} />
    </Modal>
  );
}

