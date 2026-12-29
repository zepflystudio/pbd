'use client';
// Payroll by rate — every figure (kamaai, advance, kharchi, diya, baki) comes from the server.
import { useState } from 'react';
import { Page, useApp } from '@/components/AppShell';
import { Panel, DataTable, Loading, Msg, Modal, NumInput, Select, Input, Kpi, useToast } from '@/components/ui';
import { useGet, SiteFilter, DateRange, monthStart } from '@/components/fin';
import { save } from '@/lib/api';
import { inr, num, todayIST, EMP_TYPE } from '@/lib/format';

export default function PayrollPage() {
  const { role, site } = useApp();
  const toast = useToast();
  const allSites = role === 'owner' || role === 'accountant';
  const [range, setRange] = useState({ from: monthStart(), to: todayIST() });
  const [siteId, setSiteId] = useState(allSites ? '' : String(site ?? ''));
  const sid = allSites ? siteId : String(site ?? '');
  const [data, reload, err] = useGet(`/api/labour/payroll?from=${range.from}&to=${range.to}${sid ? `&site_id=${sid}` : ''}`);
  const [pay, setPay] = useState(null);
  const t = data?.totals;
  return (
    <Page title="दिहाड़ी का हिसाब (Payroll)">
      <div className="row" style={{ marginBottom: 8 }}>
        <DateRange from={range.from} to={range.to} onChange={setRange} />
        {allSites && <SiteFilter value={siteId} onChange={setSiteId} />}
      </div>
      <Msg kind="err">{err}</Msg>
      {!data ? <Loading /> : (
        <>
          <div className="grid g6" style={{ marginBottom: 10 }}>
            <Kpi k="Mandays" v={num(t.mandays)} /><Kpi k="कमाई" v={inr(t.earned)} /><Kpi k="Advance" v={inr(t.advance)} />
            <Kpi k="खर्ची" v={inr(t.kharchi)} /><Kpi k="दिया" v={inr(t.paid)} /><Kpi k="बाकी देना" v={inr(t.balance)} tone={t.balance >= 0 ? undefined : 'neg'} />
          </div>
          <Panel title={`${range.from} से ${range.to}`}>
            <div className="hint" style={{ marginBottom: 4 }}>बाकी = कमाई − advance − खर्ची − दिया। (minus = लेबर पर बकाया)</div>
            <DataTable rows={data.rows.map((r) => ({ ...r, id: r.employee_id }))} exportBase={`/api/reports/payroll?period=custom&from=${range.from}&to=${range.to}${sid ? `&site_id=${sid}` : ''}`}
              footer={{ mandays: num(t.mandays), earned: inr(t.earned, 2), advance: inr(t.advance, 2), kharchi: inr(t.kharchi, 2), paid: inr(t.paid, 2), balance: inr(t.balance, 2), name: 'कुल' }}
              columns={[
                { key: 'name', label: 'नाम' }, { key: 'type', label: 'Type', render: (r) => EMP_TYPE[r.type] || r.type }, { key: 'dihadi_rate', label: 'Rate', money: true },
                { key: 'days_full', label: 'पूरा', n: true }, { key: 'days_half', label: 'आधा', n: true }, { key: 'mandays', label: 'Mandays', n: true }, { key: 'ot_hours', label: 'OT घंटे', n: true },
                { key: 'earned', label: 'कमाई', money: true }, { key: 'advance', label: 'Advance', money: true }, { key: 'kharchi', label: 'खर्ची', money: true },
                { key: 'paid', label: 'दिया', money: true }, { key: 'balance', label: 'बाकी', n: true, render: (r) => <b className={r.balance < 0 ? 'neg' : undefined}>{inr(r.balance, 2)}</b> },
                ...(allSites ? [{ key: 'x', label: '', sort: false, render: (r) => <button className="sm pri" onClick={() => setPay(r)}>Payment दें</button> }] : []),
              ]} />
          </Panel>
        </>
      )}
      {pay && <PayModal row={pay} range={range} defaultSite={sid || site} onClose={() => setPay(null)} onSaved={(q) => { setPay(null); toast(q ? 'Offline save — sync बाकी' : 'Payment save ✔'); reload(); }} />}
    </Page>
  );
}

function PayModal({ row, range, defaultSite, onClose, onSaved }) {
  const { me } = useApp();
  const [f, setF] = useState({ site_id: defaultSite || me.sites[0]?.id || '', date: todayIST(), amount: row.balance > 0 ? row.balance : '', mode: 'cash', note: '' });
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function submit() {
    setErr('');
    try {
      const r = await save('/api/labour/labour-payments', { site_id: Number(f.site_id), employee_id: row.employee_id, date: f.date, amount: Number(f.amount), mode: f.mode, period_from: range.from, period_to: range.to, note: f.note || null });
      onSaved(r.queued);
    } catch (e) { setErr(e.message); }
  }
  return (
    <Modal title={`Payment — ${row.name}`} onClose={onClose} footer={<><button onClick={onClose}>रद्द</button><button className="pri" onClick={submit}>Save</button></>}>
      <div className="mobile-form">
        <Msg kind="err">{err}</Msg>
        <p>बाकी (server हिसाब): <b>{inr(row.balance, 2)}</b></p>
        <Select label="Site" req placeholder={null} value={f.site_id} onChange={set('site_id')} options={me.sites.map((s) => [s.id, s.name])} />
        <Input label="तारीख़" type="date" max={todayIST()} value={f.date} onChange={set('date')} />
        <NumInput label="रकम (₹)" req value={f.amount} onChange={set('amount')} />
        <Select label="कैसे दिया" placeholder={null} value={f.mode} onChange={set('mode')} options={[['cash', 'नकद'], ['upi', 'UPI'], ['bank', 'Bank'], ['cheque', 'Cheque']]} />
        <Input label="Note" value={f.note} onChange={set('note')} />
      </div>
    </Modal>
  );
}
