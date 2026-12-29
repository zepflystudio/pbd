'use client';
// खर्ची / Advance entry for labour. Works offline (queued, synced later without duplicates).
import { useState } from 'react';
import { Page, NeedSite, useApp } from '@/components/AppShell';
import { Panel, Loading, Select, NumInput, Input, DataTable, Msg, useToast } from '@/components/ui';
import { save, delSafe } from '@/lib/api';
import { useList, useWorkers } from '@/components/ops';
import { todayIST, inr, dmy, EMP_TYPE, cls } from '@/lib/format';

export default function AdvancePage() {
  return <Page title="खर्ची / एडवांस (Advance)" roles="omua"><NeedSite><Advance /></NeedSite></Page>;
}

function Advance() {
  const { site } = useApp();
  const toast = useToast();
  const [workers] = useWorkers(site);
  const [list, reload] = useList(`/api/labour/advances?site_id=${site}`);
  const blank = { employee_id: '', kind: 'kharchi', amount: '', note: '', date: todayIST() };
  const [f, setF] = useState(blank);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setErr('');
    if (!f.employee_id) return setErr('लेबर चुनें');
    if (!(Number(f.amount) > 0)) return setErr('Amount सही भरें');
    setBusy(true);
    try {
      const r = await save('/api/labour/advances', { site_id: site, employee_id: Number(f.employee_id), kind: f.kind, amount: Number(f.amount), note: f.note || null, date: f.date });
      toast(r.queued ? 'Offline — phone में save, बाद में sync होगा' : 'Save ✔', 'ok', 3500);
      setF({ ...blank, date: f.date, kind: f.kind });
      if (!r.queued) reload();
    } catch (x) { setErr(x.message); }
    finally { setBusy(false); }
  }

  async function remove(r) {
    if (!confirm(`${r.employee_name} का ${inr(r.amount)} हटाएँ?`)) return;
    try { await delSafe(`/api/labour/advances/${r.id}`); toast('हटा दिया'); reload(); } catch (x) { toast(x.message, 'err', 4000); }
  }

  return (
    <div>
      <Panel title="नई entry" className="mobile-form">
        <form onSubmit={submit}>
          <Msg kind="err">{err}</Msg>
          {!workers ? <Loading /> : (
            <Select label="लेबर" req value={f.employee_id} onChange={(e) => setF({ ...f, employee_id: e.target.value })}
              options={workers.map((w) => [w.employee_id, `${w.name} (${EMP_TYPE[w.type] || w.type})`])} />
          )}
          <div className="row" style={{ marginBottom: 6 }}>
            <div className="seg">
              {[['kharchi', 'खर्ची'], ['advance', 'Advance']].map(([k, l]) => <button type="button" key={k} className={cls(f.kind === k && 'on')} onClick={() => setF({ ...f, kind: k })}>{l}</button>)}
            </div>
          </div>
          <div className="grid g2">
            <NumInput label="Amount (₹)" req value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />
            <Input label="तारीख़" type="date" max={todayIST()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
          </div>
          <Input label="Note (optional)" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
          {f.date !== todayIST() && <div className="msg warn">पुरानी तारीख़ — Owner password लगेगा</div>}
          <button className="pri big" disabled={busy}>{busy ? 'Save हो रहा है…' : 'Save करें'}</button>
        </form>
      </Panel>
      <Panel title="इस site की खर्ची / Advance">
        {!list ? <Loading /> : (
          <DataTable rows={list} csvName="advances" columns={[
            { key: 'date', label: 'तारीख़', render: (r) => dmy(r.date) },
            { key: 'employee_name', label: 'नाम' },
            { key: 'kind', label: 'Type', render: (r) => (r.kind === 'kharchi' ? 'खर्ची' : 'Advance') },
            { key: 'amount', label: 'Amount', money: true, total: true },
            { key: 'note', label: 'Note' },
            { key: 'x', label: '', sort: false, render: (r) => <button className="sm bad" onClick={() => remove(r)}>हटाएँ</button> },
          ]} />
        )}
      </Panel>
    </div>
  );
}
