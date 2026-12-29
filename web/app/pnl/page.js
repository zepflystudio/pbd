'use client';
// Labour Profit / Loss — all figures computed by the server (GET /api/measurements/pnl).
import { useState } from 'react';
import { Page, useApp } from '@/components/AppShell';
import { Panel, Kpi, Tabs, DataTable, Loading, Msg } from '@/components/ui';
import { useGet, SiteFilter, DateRange } from '@/components/fin';
import { inr, num, todayIST, WORK_LABEL, EMP_TYPE } from '@/lib/format';

const GROUP_OF = { work_type: 'work_type', mistri: 'mistri', worker: 'worker', date: 'date', site: 'work_type', items: 'work_type' };

export default function PnlPage() {
  const { site, role } = useApp();
  const allSites = role === 'owner' || role === 'accountant';
  const [range, setRange] = useState({ from: todayIST(), to: todayIST() });
  const [siteId, setSiteId] = useState(allSites ? '' : String(site ?? ''));
  const [tab, setTab] = useState('work_type');
  const sid = allSites ? siteId : String(site ?? '');
  const [data, , err] = useGet(`/api/measurements/pnl?from=${range.from}&to=${range.to}${sid ? `&site_id=${sid}` : ''}`);
  const exportBase = `/api/reports/pnl?period=custom&from=${range.from}&to=${range.to}&group=${GROUP_OF[tab]}${sid ? `&site_id=${sid}` : ''}`;
  const pl = (r) => <span className={r.profit >= 0 ? 'pos' : 'neg'}>{inr(r.profit, 2)}</span>;
  const groupCols = (label, keyRender) => [
    { key: 'key', label, render: keyRender }, { key: 'entries', label: 'Entries', n: true },
    { key: 'qty', label: 'मात्रा', n: true, render: (r) => (r.unit === 'mixed' ? 'अलग-अलग unit' : `${num(r.qty, 3)} ${r.unit}`) },
    { key: 'mandays', label: 'Mandays', n: true }, { key: 'value', label: 'काम की कीमत', money: true }, { key: 'cost', label: 'दिहाड़ी', money: true },
    { key: 'profit', label: 'नफ़ा / नुकसान', n: true, render: pl },
    { key: 'avg_output_per_manday', label: 'औसत काम / manday', n: true, render: (r) => (r.avg_output_per_manday === null ? '-' : `${num(r.avg_output_per_manday)} ${r.unit}`) },
  ];
  return (
    <Page title="आज का नफ़ा-नुकसान (Profit / Loss)">
      <div className="row" style={{ marginBottom: 8 }}>
        <DateRange from={range.from} to={range.to} onChange={setRange} />
        <button className="sm" onClick={() => setRange({ from: todayIST(), to: todayIST() })}>आज</button>
        {allSites && <SiteFilter value={siteId} onChange={setSiteId} />}
      </div>
      <div className="msg info">हिसाब: <b>काम (नाप × rate) − दिहाड़ी = नफ़ा/नुकसान</b>। जो लेबर किसी नाप में नहीं जुड़ा, उसकी दिहाड़ी &quot;बिना नाप&quot; में गिनी जाती है।</div>
      <Msg kind="err">{err}</Msg>
      {!data ? <Loading /> : (
        <>
          <div className="grid g4" style={{ marginBottom: 10 }}>
            <Kpi k="दिहाड़ी (लेबर ख़र्च)" v={inr(data.total.labour_cost, 2)} />
            <Kpi k="काम की कीमत" v={inr(data.total.work_value, 2)} />
            <Kpi k={data.total.profit >= 0 ? 'फ़ायदा' : 'नुकसान'} v={inr(Math.abs(data.total.profit), 2)} tone={data.total.profit >= 0 ? 'pos' : 'neg'} />
            <Kpi k="बिना नाप की दिहाड़ी" v={inr(data.by_site.reduce((s, x) => s + Number(x.unallocated_cost || 0), 0), 2)} />
          </div>
          <Tabs value={tab} onChange={setTab} tabs={[['work_type', 'काम के हिसाब से'], ['mistri', 'मिस्त्री'], ['worker', 'हर लेबर'], ['date', 'तारीख़'], ['site', 'Site'], ['items', 'सभी entries']]} />
          <Panel title="Detail">
            {tab === 'work_type' && <DataTable rows={data.by_work_type} exportBase={exportBase} columns={groupCols('काम', (r) => WORK_LABEL[r.key] || r.key)} />}
            {tab === 'mistri' && <DataTable rows={data.by_mistri} exportBase={exportBase} columns={groupCols('मिस्त्री', (r) => r.name || '-')} />}
            {tab === 'date' && <DataTable rows={data.by_date} exportBase={exportBase} columns={groupCols('तारीख़')} />}
            {tab === 'site' && <DataTable rows={data.by_site} columns={[
              { key: 'name', label: 'Site' }, { key: 'labour_cost', label: 'दिहाड़ी', money: true }, { key: 'work_value', label: 'काम की कीमत', money: true },
              { key: 'unallocated_cost', label: 'बिना नाप दिहाड़ी', money: true }, { key: 'profit', label: 'नफ़ा / नुकसान', n: true, render: pl },
            ]} />}
            {tab === 'worker' && <DataTable rows={data.by_worker.map((w) => ({ ...w, id: `${w.site_id}-${w.employee_id}` }))} exportBase={exportBase} columns={[
              { key: 'name', label: 'नाम' }, { key: 'type', label: 'Type', render: (r) => EMP_TYPE[r.type] || r.type }, { key: 'days', label: 'दिन', n: true },
              { key: 'qty_by_unit', label: 'काम', text: (r) => Object.entries(r.qty_by_unit).map(([u, q]) => `${q} ${u}`).join(', '), render: (r) => Object.entries(r.qty_by_unit).map(([u, q]) => `${num(q)} ${u}`).join(', ') || '-' },
              { key: 'avg_output_per_day', label: 'औसत / दिन', sort: false, render: (r) => Object.entries(r.avg_output_per_day).map(([u, q]) => `${num(q)} ${u}`).join(', ') || '-' },
              { key: 'cost', label: 'दिहाड़ी', money: true }, { key: 'value', label: 'काम का हिस्सा', money: true }, { key: 'profit', label: 'नफ़ा / नुकसान', n: true, render: pl },
            ]} />}
            {tab === 'items' && <DataTable rows={data.items} columns={[
              { key: 'date', label: 'Date' }, { key: 'site_name', label: 'Site' }, { key: 'work_type', label: 'काम', render: (r) => WORK_LABEL[r.work_type] || r.work_type },
              { key: 'mistri_name', label: 'मिस्त्री' }, { key: 'qty', label: 'मात्रा', n: true, render: (r) => `${num(r.qty, 3)} ${r.unit}` }, { key: 'rate', label: 'Rate', money: true },
              { key: 'value', label: 'कीमत', money: true }, { key: 'cost', label: 'दिहाड़ी', money: true }, { key: 'profit', label: 'P/L', n: true, render: pl },
              { key: 'output_per_manday', label: 'काम / manday', n: true, render: (r) => (r.output_per_manday === null ? '-' : num(r.output_per_manday)) },
            ]} />}
          </Panel>
        </>
      )}
    </Page>
  );
}
