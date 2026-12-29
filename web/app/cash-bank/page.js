'use client';
// Cash in hand and bank book. Every payment in the app lands here by its mode; adjustments and transfers are added here.
import { useState } from 'react';
import { Page, useApp } from '@/components/AppShell';
import { Panel, DataTable, Loading, Msg, Tabs, Modal, Input, NumInput, Select, useToast } from '@/components/ui';
import { useGet, DateRange, monthStart, nz } from '@/components/fin';
import { postSafe, delSafe } from '@/lib/api';
import { inr, dmy, todayIST, cls } from '@/lib/format';

export default function CashBank() {
  const { role } = useApp();
  const toast = useToast();
  const [account, setAccount] = useState('cash');
  const [range, setRange] = useState({ from: monthStart(), to: todayIST() });
  const [d, reload, err] = useGet(['owner', 'accountant'].includes(role) ? `/api/trade/cash?account=${account}&from=${range.from}&to=${range.to}` : null);
  const [add, setAdd] = useState(false);
  async function del(r) { if (!confirm('यह entry हटाएँ?')) return; try { await delSafe(`/api/trade/cash/${r.entry_id}`); toast('हट गया'); reload(); } catch (e) { toast(e.message, 'err', 4000); } }
  return (
    <Page title="Cash और Bank (Cash & Bank)" roles="oa" right={<button className="pri add" onClick={() => setAdd(true)}>+ Entry / Transfer</button>}>
      <Msg kind="err">{err}</Msg>
      {!d ? <Loading /> : <>
        <div className="grid g2" style={{ marginBottom: 12 }}>
          {[['cash', 'हाथ में नकद'], ['bank', 'Bank में']].map(([k, l]) => <button key={k} type="button" className={cls('kpi pick', account === k && 'on')} onClick={() => setAccount(k)}><div className="k">{l}</div><div className={cls('v', d.balances[k] < 0 && 'neg')}>{inr(d.balances[k], 2)}</div></button>)}
        </div>
        <div className="row" style={{ marginBottom: 10 }}><DateRange from={range.from} to={range.to} onChange={setRange} /></div>
        <Tabs value={account} onChange={setAccount} tabs={[['cash', 'Cash Book'], ['bank', 'Bank Book']]} />
        <Panel title={`शुरुआती balance: ${inr(d.opening, 2)}`} right={<b>आख़िरी balance: {inr(d.closing, 2)}</b>}>
          <DataTable rows={d.rows.map((r, i) => ({ ...r, id: i }))} exportBase={`/api/reports/${account}_book?period=custom&from=${range.from}&to=${range.to}`} columns={[
            { key: 'date', label: 'Date', render: (r) => dmy(r.date) }, { key: 'type', label: 'Type' }, { key: 'party', label: 'Party' }, { key: 'note', label: 'Note' }, { key: 'mode', label: 'Mode' },
            { key: 'money_in', label: 'आया', money: true, total: true, render: (r) => (r.money_in ? <span className="pos">{inr(r.money_in, 2)}</span> : '') }, { key: 'money_out', label: 'गया', money: true, total: true, render: (r) => (r.money_out ? <span className="neg">{inr(r.money_out, 2)}</span> : '') }, { key: 'balance', label: 'Balance', money: true },
            { key: 'x', label: '', sort: false, render: (r) => r.entry_id && role === 'owner' && <button className="sm" onClick={() => del(r)}>हटाएँ</button> }]} />
        </Panel>
        <p className="hint">Bank / UPI / Cheque वाली सारी payment "Bank" में गिनी जाती है। पहली बार "नकद जोड़ें" और "Bank में जोड़ें" से शुरुआती balance डालें।</p>
      </>}
      {add && <EntryForm onClose={() => setAdd(false)} onSaved={() => { setAdd(false); toast('Save ✔'); reload(); }} />}
    </Page>
  );
}
function EntryForm({ onClose, onSaved }) {
  const [f, setF] = useState({ what: 'add-cash', date: todayIST(), amount: '', note: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function submit() {
    setErr(''); setBusy(true); const [kind, account] = f.what.split('-');
    try { await postSafe('/api/trade/cash', { kind, account: account || 'cash', date: f.date, amount: Number(f.amount), note: nz(f.note) }); onSaved(); } catch (e) { setErr(e.message); } finally { setBusy(false); }
  }
  return (
    <Modal title="Cash / Bank entry" onClose={onClose} footer={<><button onClick={onClose}>रद्द करें</button><button className="pri" disabled={busy} onClick={submit}>Save</button></>}>
      <Msg kind="err">{err}</Msg>
      <Select label="क्या करना है" placeholder={null} value={f.what} onChange={set('what')} options={[['add-cash', 'नकद जोड़ें'], ['reduce-cash', 'नकद घटाएँ'], ['add-bank', 'Bank में जोड़ें'], ['reduce-bank', 'Bank से घटाएँ'], ['deposit', 'नकद Bank में जमा किया'], ['withdraw', 'Bank से नकद निकाला']]} />
      <div className="grid g2"><Input label="तारीख़" type="date" max={todayIST()} value={f.date} onChange={set('date')} /><NumInput label="रकम (₹)" req value={f.amount} onChange={set('amount')} /></div>
      <Input label="Note" value={f.note} onChange={set('note')} />
    </Modal>
  );
}
