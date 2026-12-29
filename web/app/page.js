'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useApp, Page } from '@/components/AppShell';
import { Panel, Kpi, DataTable, Loading, Bar, Msg } from '@/components/ui';
import { get } from '@/lib/api';
import { BusinessHome } from '@/components/home';
import { inr, todayIST, cls, alertLabel, WORK_LABEL } from '@/lib/format';

export default function Home() {
  const { role } = useApp();
  return role === 'owner' || role === 'accountant' ? <OwnerDashboard /> : <StaffHome />;
}

function StaffHome() {
  const { site, siteObj, me, role } = useApp();
  const [sum, setSum] = useState(null);
  useEffect(() => {
    if (!site) return;
    setSum(null);
    get(`/api/dpr/summary?site_id=${site}&date=${todayIST()}`).then(setSum).catch(() => setSum({}));
  }, [site]);
  const tiles = [
    ['/attendance/', 'हाज़िरी', 'आज की attendance', 'green'], ['/expense/', 'खर्चा', 'चाय, भाड़ा, मशीन…', 'orange'], ['/advance/', 'खर्ची / Advance', 'लेबर को पैसे', 'orange'],
    ['/material/?tab=in', 'माल आया', 'Challan / GRN', ''], ['/material/?tab=use', 'माल लगा', 'Consumption', ''], ['/measure/', 'नाप (Measurement)', 'Calculator + rate', 'green'],
    ['/pnl/', 'आज का नफ़ा-नुकसान', 'काम − दिहाड़ी', 'red'], ['/dpr/', 'DPR + Photo', 'रोज़ की रिपोर्ट', 'grey'],
  ];
  return (
    <div>
      <div className="pagehead"><div><h1>नमस्ते, {me.user.name.split(' ')[0]} जी</h1><p className="pagehelp">{siteObj ? `Site: ${siteObj.name}` : ''} — नीचे से काम चुनें।</p></div></div>
      {!site && <Msg kind="warn">आपको कोई site assign नहीं है — Owner से बोलें।</Msg>}
      <div className="tiles" style={{ marginBottom: 10 }}>
        {tiles.map(([href, t, s, c]) => <Link key={href} href={href} className={cls('tile', c)}>{t}<small>{s}</small></Link>)}
      </div>
      {site && (
        <Panel title={`आज (${todayIST().split('-').reverse().join('-')}) — ${siteObj?.name || ''}`}>
          {!sum ? <Loading /> : (
            <div className="grid g4">
              <Kpi k="आज हाज़िर" v={sum.manpower ?? 0} />
              <Kpi k="नाप entries" v={sum.measurements ?? 0} />
              <Kpi k="DPR" v={sum.dpr ? 'भरी ✔' : 'बाकी'} tone={sum.dpr ? 'pos' : 'neg'} />
              {sum.pnl ? <Kpi k={sum.pnl.profit >= 0 ? 'आज का फ़ायदा' : 'आज का नुकसान'} v={inr(Math.abs(sum.pnl.profit))} tone={sum.pnl.profit >= 0 ? 'pos' : 'neg'} /> : <Kpi k="P&L" v="-" />}
            </div>
          )}
        </Panel>
      )}
      {role === 'manager' && <Suggestions />}
    </div>
  );
}

function Suggestions() {
  const [rows, setRows] = useState(null);
  useEffect(() => { get('/api/alerts/labour-suggestions').then(setRows).catch(() => setRows([])); }, []);
  if (!rows?.length) return null;
  return (
    <Panel title="कल के लिए लेबर सुझाव (पिछले 14 दिन के output से)">
      <DataTable search={false} rows={rows} columns={[
        { key: 'site', label: 'Site' }, { key: 'work_type', label: 'काम' }, { key: 'remaining_qty', label: 'बाकी काम', n: true, render: (r) => `${r.remaining_qty} ${r.unit}` },
        { key: 'target_qty', label: 'रोज़ का target', n: true }, { key: 'mistri', label: 'मिस्त्री', n: true }, { key: 'helpers', label: 'हेल्पर/बेलदार', n: true },
      ]} />
    </Panel>
  );
}

function OwnerDashboard() {
  const { role } = useApp();
  const [health, setHealth] = useState(null);
  const [alerts, setAlerts] = useState([]);
  const [pnl, setPnl] = useState(null);
  const [fin, setFin] = useState(null);
  const [sug, setSug] = useState([]);
  const [exp, setExp] = useState([]);
  useEffect(() => {
    get('/api/alerts/health').then(setHealth).catch(() => setHealth([]));
    get('/api/alerts').then((a) => {
      const seen = new Set();
      setAlerts(a.filter((x) => (seen.has(x.message) ? false : seen.add(x.message))).slice(0, 8));
    }).catch(() => {});
    get(`/api/measurements/pnl?date=${todayIST()}`).then(setPnl).catch(() => {});
    get(`/api/reports/site_finance?period=custom&from=2000-01-01&to=${todayIST()}`).then(setFin).catch(() => {});
    get(`/api/expenses/summary?from=${todayIST()}&to=${todayIST()}`).then(setExp).catch(() => {});
    if (role === 'owner') get('/api/alerts/labour-suggestions').then(setSug).catch(() => {});
  }, [role]);
  const totals = fin?.totals || {};
  const todayExp = exp.reduce((s, x) => s + Number(x.total), 0);
  const todayProfit = pnl?.total?.profit || 0;
  return (
    <Page title="होम (Home)">
      <BusinessHome />
      <h2 className="sec">आज का हाल — सभी Sites</h2>
      <div className="grid g4" style={{ marginBottom: 22 }}>
        <Kpi k="आज की दिहाड़ी" v={inr(pnl?.total?.labour_cost)} />
        <Kpi k="आज हुए काम की कीमत" v={inr(pnl?.total?.work_value)} />
        <Kpi k={todayProfit >= 0 ? 'आज का फ़ायदा' : 'आज का नुकसान'} v={inr(Math.abs(todayProfit))} tone={todayProfit >= 0 ? 'pos' : 'neg'} />
        <Kpi k="आज के बाकी खर्चे" v={inr(todayExp)} />
      </div>

      <h2 className="sec">पैसों की स्थिति — शुरू से अब तक</h2>
      <div className="grid g4" style={{ marginBottom: 22 }}>
        <Kpi k="कुल लागत (सब Sites)" v={inr(totals.total_cost)} />
        <Kpi k="Client को Bill किया" v={inr(totals.billed)} />
        <Kpi k="Client से लेना बाकी" v={inr(totals.receivable)} />
        {totals.profit >= 0
          ? <Kpi k="Bill के हिसाब से फ़ायदा" v={inr(totals.profit)} tone="pos" />
          : <Kpi k="लागत जिसका Bill अभी नहीं बना" v={inr(Math.abs(totals.profit || 0))} />}
      </div>

      <h2 className="sec">हर Site की सेहत</h2>
      <p className="section-note">100 में नंबर। 80 से ऊपर ठीक, 60 से नीचे ध्यान दें। Site के नाम पर दबाकर पूरा हाल देखें।</p>
      {!health ? <Loading /> : (
        <DataTable search={false} rows={health.map((h) => ({ ...h, ...(fin?.rows?.find((f) => f.site_id === h.site_id) || {}) }))} onRow={(r) => (location.href = `/site/?id=${r.site_id}`)} columns={[
          { key: 'site', label: 'Site' },
          { key: 'score', label: 'नंबर', n: true, render: (r) => <b className={r.score >= 80 ? 'pos' : r.score >= 60 ? '' : 'neg'}>{r.score}</b> },
          { key: 'progress_pct', label: 'काम कितना हुआ', render: (r) => <div style={{ minWidth: 110 }}><Bar pct={r.progress_pct} /> {r.progress_pct}%</div> },
          { key: 'used_pct', label: 'बजट कितना लगा', render: (r) => <div style={{ minWidth: 110 }}><Bar pct={r.used_pct} tone={r.used_pct > r.progress_pct + 10 ? 'bad' : 'ok'} /> {r.used_pct}%</div> },
          { key: 'total_cost', label: 'अब तक लागत', money: true },
          { key: 'reasons', label: 'ध्यान देने की बात', sort: false, render: (r) => r.reasons.length ? r.reasons.map((x) => <div key={x.key}>• {x.text}</div>) : <span className="pos">सब ठीक</span> },
        ]} />
      )}

      <div className="grid g2 stack" style={{ marginTop: 22 }}>
        <Panel title="ज़रूरी सूचनाएँ" right={<Link href="/alerts/">सब देखें →</Link>}>
          {!alerts.length ? <div className="muted">कोई सूचना नहीं</div> : (
            <table className="t"><tbody>{alerts.map((a) => (
              <tr key={a.id}>
                <td style={{ width: 130 }}><span className={cls('tag', a.severity === 'critical' ? 'bad' : a.severity === 'warning' ? 'warn' : '')}>{alertLabel(a.type)}</span></td>
                <td>{a.message}</td>
              </tr>
            ))}</tbody></table>
          )}
        </Panel>
        <Panel title="आज का नफ़ा-नुकसान — हर Site" right={<Link href="/pnl/">पूरा देखें →</Link>}>
          {!pnl ? <Loading /> : !pnl.by_site.length ? <div className="muted">आज अभी हाज़िरी / नाप नहीं भरा गया।</div> : (
            <DataTable search={false} rows={pnl.by_site} columns={[{ key: 'name', label: 'Site' }, { key: 'labour_cost', label: 'दिहाड़ी', money: true, total: true }, { key: 'work_value', label: 'काम की कीमत', money: true, total: true }, { key: 'profit', label: 'फ़ायदा / नुकसान', total: true, money: true }]} />
          )}
        </Panel>
      </div>

      {sug.length > 0 && (
        <>
          <h2 className="sec">कल कितने लोग लगाएँ? (सुझाव)</h2>
          <p className="section-note">पिछले 14 दिन में एक आदमी ने रोज़ कितना काम किया, उसके हिसाब से।</p>
          <DataTable search={false} rows={sug} columns={[{ key: 'site', label: 'Site' }, { key: 'work_type', label: 'काम', render: (r) => WORK_LABEL[r.work_type] || r.work_type }, { key: 'target_qty', label: 'रोज़ का लक्ष्य', n: true, render: (r) => `${Math.round(r.target_qty)} ${r.unit}` }, { key: 'mistri', label: 'मिस्त्री', n: true }, { key: 'helpers', label: 'हेल्पर / बेलदार', n: true }]} />
        </>
      )}
    </Page>
  );
}
