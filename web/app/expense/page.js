'use client';
// Site expense (खर्चा): category, amount, bill photo, paid/pending. Works offline (photo needs network).
import { useState } from 'react';
import { Page, NeedSite, useApp } from '@/components/AppShell';
import { Panel, Loading, NumInput, Input, Select, DataTable, Msg, useToast, Kpi } from '@/components/ui';
import { save, putSafe, delSafe } from '@/lib/api';
import { useList, PhotoButton, fileUrl } from '@/components/ops';
import { todayIST, addDays, inr, dmy, EXP_CAT, cls } from '@/lib/format';

export default function ExpensePage() {
  return <Page title="खर्चा (Expense)" roles="omua"><NeedSite><Expense /></NeedSite></Page>;
}

function Expense() {
  const { site, role, online } = useApp();
  const toast = useToast();
  const blank = { category: 'chai_nashta', amount: '', description: '', paid_to: '', mode: 'cash', status: 'paid', date: todayIST(), photo_id: null };
  const [f, setF] = useState(blank);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [range, setRange] = useState({ from: addDays(todayIST(), -6), to: todayIST(), category: '', status: '' });
  const q = `site_id=${site}&from=${range.from}&to=${range.to}${range.category ? `&category=${range.category}` : ''}${range.status ? `&status=${range.status}` : ''}`;
  const [list, reload] = useList(`/api/expenses?${q}`);
  const [summary, reloadSum] = useList(`/api/expenses/summary?site_id=${site}&from=${range.from}&to=${range.to}`);
  const canStatus = role === 'owner' || role === 'accountant';

  async function submit(e) {
    e.preventDefault();
    setErr('');
    if (!(Number(f.amount) > 0)) return setErr('Amount सही भरें');
    setBusy(true);
    try {
      const body = { site_id: site, date: f.date, category: f.category, amount: Number(f.amount), description: f.description || null, paid_to: f.paid_to || null, mode: f.mode, status: f.status, photo_id: f.photo_id || null };
      const r = await save('/api/expenses', body);
      toast(r.queued ? 'Offline — phone में save, बाद में sync होगा' : 'खर्चा Save ✔', 'ok', 3500);
      setF({ ...blank, date: f.date });
      if (!r.queued) { reload(); reloadSum(); }
    } catch (x) { setErr(x.message); }
    finally { setBusy(false); }
  }

  async function toggle(r) {
    try { await putSafe(`/api/expenses/${r.id}`, { status: r.status === 'paid' ? 'pending' : 'paid' }); reload(); reloadSum(); }
    catch (x) { toast(x.message, 'err', 4000); }
  }
  async function remove(r) {
    if (!confirm(`${inr(r.amount)} का खर्चा हटाएँ?`)) return;
    try { await delSafe(`/api/expenses/${r.id}`); toast('हटा दिया'); reload(); reloadSum(); } catch (x) { toast(x.message, 'err', 4000); }
  }

  const byCat = {};
  for (const s of summary || []) byCat[s.category] = (byCat[s.category] || 0) + Number(s.total);
  const pending = (summary || []).filter((s) => s.status === 'pending').reduce((a, s) => a + Number(s.total), 0);

  return (
    <div>
      <Panel title="नया खर्चा" className="mobile-form">
        <form onSubmit={submit}>
          <Msg kind="err">{err}</Msg>
          <div className="tiles" style={{ marginBottom: 8 }}>
            {Object.entries(EXP_CAT).map(([k, l]) => (
              <button type="button" key={k} className={cls('tile', f.category === k ? 'green' : 'grey')} style={f.category === k ? { background: '#e9f5ea' } : undefined} onClick={() => setF({ ...f, category: k })} aria-pressed={f.category === k}>{l}</button>
            ))}
          </div>
          <div className="grid g2">
            <NumInput label="Amount (₹)" req value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />
            <Input label="तारीख़" type="date" max={todayIST()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
          </div>
          <Input label="क्या खर्चा (Detail)" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
          <Input label="किसको दिया" value={f.paid_to} onChange={(e) => setF({ ...f, paid_to: e.target.value })} />
          <div className="grid g2">
            <Select label="कैसे दिया" placeholder={null} value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })} options={[['cash', 'Cash'], ['upi', 'UPI'], ['bank', 'Bank'], ['cheque', 'Cheque']]} />
            <Select label="Status" placeholder={null} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })} options={[['paid', 'दे दिया (Paid)'], ['pending', 'बाकी (Pending)']]} />
          </div>
          <div className="row" style={{ marginBottom: 8 }}>
            {online ? <PhotoButton site_id={site} entity="expense" onUploaded={(r) => setF((x) => ({ ...x, photo_id: r.id }))} /> : <span className="tag warn">Offline — Bill photo बाद में (network पर) लगाएँ</span>}
            {f.photo_id && <a href={fileUrl(f.photo_id)} target="_blank" rel="noreferrer">Photo लगी ✔</a>}
          </div>
          {f.date !== todayIST() && <div className="msg warn">पुरानी तारीख़ — Owner password लगेगा</div>}
          <button className="pri big" disabled={busy}>{busy ? 'Save हो रहा है…' : 'Save करें'}</button>
        </form>
      </Panel>

      <Panel title="खर्चे की list">
        <div className="row" style={{ marginBottom: 6 }}>
          <input type="date" style={{ width: 150 }} value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} />
          <span>से</span>
          <input type="date" style={{ width: 150 }} value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} />
          <select style={{ width: 150 }} value={range.category} onChange={(e) => setRange({ ...range, category: e.target.value })}>
            <option value="">सब head</option>{Object.entries(EXP_CAT).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <select style={{ width: 130 }} value={range.status} onChange={(e) => setRange({ ...range, status: e.target.value })}>
            <option value="">Paid + Pending</option><option value="paid">Paid</option><option value="pending">Pending</option>
          </select>
        </div>
        {summary && (
          <div className="grid g6" style={{ marginBottom: 8 }}>
            {Object.entries(byCat).map(([k, v]) => <Kpi key={k} k={EXP_CAT[k] || k} v={inr(v)} />)}
            <Kpi k="बाकी (Pending)" v={inr(pending)} tone={pending > 0 ? 'neg' : undefined} />
          </div>
        )}
        {!list ? <Loading /> : (
          <DataTable rows={list} csvName="expenses" exportBase={`/api/reports/expenses?period=custom&from=${range.from}&to=${range.to}&site_id=${site}`} columns={[
            { key: 'date', label: 'तारीख़', render: (r) => dmy(r.date) },
            { key: 'category', label: 'Head', render: (r) => EXP_CAT[r.category] || r.category, text: (r) => EXP_CAT[r.category] || r.category },
            { key: 'description', label: 'Detail' },
            { key: 'paid_to', label: 'किसको' },
            { key: 'amount', label: 'Amount', money: true, total: true },
            { key: 'status', label: 'Status', render: (r) => canStatus
              ? <button className={cls('sm', r.status === 'pending' && 'bad')} onClick={() => toggle(r)}>{r.status === 'paid' ? 'Paid' : 'Pending'}</button>
              : <span className={cls('tag', r.status === 'pending' ? 'bad' : 'ok')}>{r.status === 'paid' ? 'Paid' : 'Pending'}</span> },
            { key: 'photo_id', label: 'Bill', sort: false, render: (r) => (r.photo_id ? <a href={fileUrl(r.photo_id)} target="_blank" rel="noreferrer">देखें</a> : '') },
            { key: 'created_by_name', label: 'किसने' },
            { key: 'x', label: '', sort: false, render: (r) => <button className="sm bad" onClick={() => remove(r)}>हटाएँ</button> },
          ]} />
        )}
      </Panel>
    </div>
  );
}
