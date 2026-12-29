'use client';
// Reports: daily / weekly / monthly / custom. JSON preview + server exports (CSV / Excel / PDF).
import { useState } from 'react';
import { Page } from '@/components/AppShell';
import { Panel, DataTable, Loading, Msg, PeriodPicker, periodQuery } from '@/components/ui';
import { useGet, SiteFilter } from '@/components/fin';
import { download } from '@/lib/api';
import { inr, num, todayIST } from '@/lib/format';

const NO_SITE = new Set(['site_finance', 'vendor_dues', 'contractor_dues', 'client_bills', 'gst', 'tools', 'audit']);

export default function ReportsPage() {
  const [list, , listErr] = useGet('/api/reports', []);
  const [name, setName] = useState('');
  const [period, setPeriod] = useState({ period: 'daily', date: todayIST(), from: todayIST().slice(0, 8) + '01', to: todayIST() });
  const [siteId, setSiteId] = useState('');
  const [group, setGroup] = useState('work_type');
  const cur = name || list?.[0]?.name || '';
  const query = [periodQuery(period), siteId && !NO_SITE.has(cur) ? `site_id=${siteId}` : '', cur === 'pnl' ? `group=${group}` : ''].filter(Boolean).join('&');
  const [rep, , err] = useGet(cur ? `/api/reports/${cur}?${query}` : null);
  const fmt = (c) => (c.money ? { ...c, money: true } : { ...c, render: (r) => { const v = r[c.key]; return v !== null && typeof v === 'object' ? JSON.stringify(v).slice(0, 160) : v ?? ''; } });
  const footer = rep?.totals ? Object.fromEntries(Object.entries(rep.totals).map(([k, v]) => [k, rep.columns.find((c) => c.key === k)?.money ? inr(v, 2) : num(v)])) : undefined;
  return (
    <Page title="Report निकालें (Reports)">
      <Msg kind="err">{listErr}</Msg>
      <Panel title="Report चुनें">
        <div className="row">
          <select style={{ maxWidth: 280 }} value={cur} onChange={(e) => setName(e.target.value)} aria-label="Report">
            {(list || []).map((r) => <option key={r.name} value={r.name}>{r.title}</option>)}
          </select>
          <PeriodPicker value={period} onChange={setPeriod} />
          {!NO_SITE.has(cur) && <SiteFilter value={siteId} onChange={setSiteId} />}
          {cur === 'pnl' && (
            <select style={{ width: 150 }} value={group} onChange={(e) => setGroup(e.target.value)} aria-label="Group">
              <option value="work_type">काम के हिसाब से</option><option value="mistri">मिस्त्री</option><option value="worker">हर लेबर</option><option value="date">तारीख़</option>
            </select>
          )}
          <span className="sp" />
          {['csv', 'xlsx', 'pdf'].map((f) => <button key={f} className="sm" disabled={!cur} onClick={() => download(`/api/reports/${cur}?${query}&format=${f}`)}>{f === 'xlsx' ? 'Excel' : f.toUpperCase()}</button>)}
        </div>
      </Panel>
      <Msg kind="err">{err}</Msg>
      {cur && (
        <Panel title={rep ? `${rep.title} — ${rep.from} से ${rep.to}` : 'Report'}>
          {!rep ? <Loading /> : (
            <>
              {rep.summary?.net_payable !== undefined && <div className="msg info">Net GST देना: <b>{inr(rep.summary.net_payable, 2)}</b> (Output {inr(rep.summary.output.total, 2)} − Input {inr(rep.summary.input.total, 2)})</div>}
              <DataTable rows={rep.rows.map((r, i) => ({ ...r, id: r.id ?? i }))} columns={rep.columns.map(fmt)} footer={footer} maxRows={2000} search />
            </>
          )}
        </Panel>
      )}
    </Page>
  );
}
