'use client';
import { useEffect, useState } from 'react';
import { Page, useApp, canSee } from '@/components/AppShell';
import { Panel, DataTable, Tabs, Loading, Msg, Input, useToast } from '@/components/ui';
import { SeverityTag } from '@/components/control';
import { get, post } from '@/lib/api';
import { dt, WORK_LABEL, alertLabel } from '@/lib/format';

export default function AlertsPage() {
  const { role } = useApp();
  const [tab, setTab] = useState('alerts');
  const tabs = [['alerts', 'Alerts'], ['health', 'Site health'], ['reminders', 'Reminders']];
  if (canSee(role, 'omu')) tabs.splice(2, 0, ['labour', 'कल के लिए लेबर']);
  return (
    <Page title="सूचनाएँ और याद (Alerts)">
      <Tabs tabs={tabs} value={tab} onChange={setTab} />
      {tab === 'alerts' && <Alerts />}
      {tab === 'health' && <Health />}
      {tab === 'labour' && <Labour />}
      {tab === 'reminders' && <Reminders />}
    </Page>
  );
}

function Alerts() {
  const { role } = useApp();
  const toast = useToast();
  const [rows, setRows] = useState(null);
  const load = () => get('/api/alerts').then(setRows).catch(() => setRows([]));
  useEffect(() => { load(); }, []);
  const unread = (rows || []).filter((a) => !a.read_at);
  const readAll = async () => { await post('/api/alerts/read', { ids: unread.map((a) => a.id) }); toast('सब पढ़ लिए'); load(); };
  const resolve = async (a) => { try { await post(`/api/alerts/${a.id}/resolve`, {}); load(); } catch (e) { toast(e.message, 'err'); } };
  if (!rows) return <Loading />;
  return (
    <Panel title={`Alerts (${rows.length}, नए ${unread.length})`} right={unread.length > 0 && <button className="sm pri" onClick={readAll}>सब पढ़ लिया</button>}>
      <DataTable rows={rows} empty="कोई alert नहीं ✔" rowClass={(r) => (!r.read_at ? 'unread' : undefined)} columns={[
        { key: 'created_at', label: 'कब', render: (r) => <span style={{ fontWeight: r.read_at ? 400 : 700 }}>{dt(r.created_at)}</span>, text: (r) => r.created_at },
        { key: 'severity', label: 'स्तर', render: (r) => <SeverityTag s={r.severity} /> },
        { key: 'type', label: 'किस बारे में', render: (r) => alertLabel(r.type) },
        { key: 'site_name', label: 'Site', render: (r) => r.site_name || '-' },
        { key: 'message', label: 'Message', render: (r) => <span style={{ fontWeight: r.read_at ? 400 : 700 }}>{r.message}</span>, text: (r) => r.message },
        ...(canSee(role, 'oma') ? [{ key: 'x', label: '', sort: false, render: (r) => <button className="sm" onClick={() => resolve(r)}>हल हुआ</button> }] : []),
      ]} />
    </Panel>
  );
}

function Health() {
  const [rows, setRows] = useState(null);
  useEffect(() => { get('/api/alerts/health').then(setRows).catch(() => setRows([])); }, []);
  if (!rows) return <Loading />;
  return (
    <Panel title="Site health score (100 में से)">
      <DataTable search={false} rows={rows} columns={[
        { key: 'site', label: 'Site' },
        { key: 'score', label: 'Score', n: true, render: (r) => <b className={r.score >= 80 ? 'pos' : r.score >= 60 ? '' : 'neg'}>{r.score}</b> },
        { key: 'grade', label: 'हाल', render: (r) => <span className={`tag ${r.grade === 'good' ? 'ok' : r.grade === 'bad' ? 'bad' : 'warn'}`}>{r.grade === 'good' ? 'ठीक' : r.grade === 'bad' ? 'ख़राब' : 'नज़र रखें'}</span> },
        { key: 'progress_pct', label: 'काम %', n: true }, { key: 'used_pct', label: 'Budget %', n: true },
        { key: 'reasons', label: 'कारण (penalty)', sort: false, render: (r) => (r.reasons.length ? r.reasons.map((x) => `${x.text} (−${x.penalty})`).join('; ') : '—') },
      ]} />
      <div className="hint">Score घटता है: budget से ज़्यादा खर्च, काम में देरी, entry न होना, पुराना बकाया, कम माल।</div>
    </Panel>
  );
}

function Labour() {
  const [rows, setRows] = useState(null);
  useEffect(() => { get('/api/alerts/labour-suggestions').then(setRows).catch(() => setRows([])); }, []);
  if (!rows) return <Loading />;
  return (
    <Panel title="कल के लिए लेबर सुझाव">
      <DataTable search={false} rows={rows} empty="सुझाव के लिए पिछले 14 दिन का नाप चाहिए" columns={[
        { key: 'site', label: 'Site' }, { key: 'work_type', label: 'काम', render: (r) => WORK_LABEL[r.work_type] || r.work_type },
        { key: 'avg_output_per_head', label: 'Avg output / आदमी / दिन', n: true, render: (r) => `${r.avg_output_per_head} ${r.unit}` },
        { key: 'remaining_qty', label: 'बाकी काम', n: true, render: (r) => `${r.remaining_qty} ${r.unit}` }, { key: 'days_left', label: 'बाकी दिन', n: true },
        { key: 'target_qty', label: 'रोज़ target', n: true }, { key: 'mandays', label: 'कुल आदमी', n: true }, { key: 'mistri', label: 'मिस्त्री', n: true }, { key: 'helpers', label: 'हेल्पर', n: true },
      ]} />
    </Panel>
  );
}

function Reminders() {
  const { site } = useApp();
  const toast = useToast();
  const [rows, setRows] = useState(null);
  const [f, setF] = useState({ title: '', due_at: '' });
  const [err, setErr] = useState('');
  const load = () => get('/api/alerts/reminders').then(setRows).catch(() => setRows([]));
  useEffect(() => { load(); }, []);
  const add = async (e) => {
    e.preventDefault(); setErr('');
    try { await post('/api/alerts/reminders', { title: f.title, due_at: new Date(f.due_at).toISOString(), site_id: site || null }); setF({ title: '', due_at: '' }); toast('Reminder जुड़ गया'); load(); }
    catch (x) { setErr(x.message); }
  };
  const done = async (r) => { await post(`/api/alerts/reminders/${r.id}/done`, {}); load(); };
  return (
    <>
      <Panel title="नया Reminder">
        <form onSubmit={add} className="grid g3">
          <Input label="क्या याद दिलाना है" req value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
          <Input label="कब" req type="datetime-local" value={f.due_at} onChange={(e) => setF({ ...f, due_at: e.target.value })} />
          <div style={{ alignSelf: 'end', marginBottom: 6 }}><button className="pri">जोड़ें</button></div>
        </form>
        <Msg kind="err">{err}</Msg>
      </Panel>
      <Panel title="बाकी Reminders">
        {!rows ? <Loading /> : <DataTable rows={rows} empty="कोई reminder नहीं" rowClass={(r) => (new Date(r.due_at) < new Date() ? 'neg' : undefined)} columns={[
          { key: 'due_at', label: 'कब', render: (r) => <span className={new Date(r.due_at) < new Date() ? 'neg' : ''}>{dt(r.due_at)}</span>, text: (r) => r.due_at },
          { key: 'title', label: 'काम' }, { key: 'site_name', label: 'Site', render: (r) => r.site_name || '-' },
          { key: 'source', label: 'किसने', render: (r) => <span className={`tag ${r.source === 'ai' ? 'ai' : ''}`}>{r.source}</span> },
          { key: 'x', label: '', sort: false, render: (r) => <button className="sm ok" onClick={() => done(r)}>हो गया</button> },
        ]} />}
      </Panel>
    </>
  );
}
