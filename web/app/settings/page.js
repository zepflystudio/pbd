'use client';
import { useEffect, useState } from 'react';
import { Page } from '@/components/AppShell';
import { Panel, DataTable, Tabs, Loading, Msg, Modal, Input, Select, NumInput, useToast } from '@/components/ui';
import { JsonDiff } from '@/components/control';
import { get, post, put, download } from '@/lib/api';
import { dt, dmy, todayIST, ROLE_LABEL } from '@/lib/format';

export default function SettingsPage() {
  const [tab, setTab] = useState('users');
  return (
    <Page title="सेटिंग / Users (Settings)" roles="o">
      <Tabs value={tab} onChange={setTab} tabs={[['users', 'Users (Login)'], ['settings', 'Settings / Limits'], ['locks', 'दिन Lock'], ['backup', 'Backup / Export'], ['audit', 'Audit log']]} />
      {tab === 'users' && <Users />}
      {tab === 'settings' && <Settings />}
      {tab === 'locks' && <Locks />}
      {tab === 'backup' && <Backups />}
      {tab === 'audit' && <Audit />}
    </Page>
  );
}

// ---------------- Users ----------------
function Users() {
  const [rows, setRows] = useState(null);
  const [sites, setSites] = useState([]);
  const [emps, setEmps] = useState([]);
  const [edit, setEdit] = useState(null);
  const load = () => get('/api/admin/users').then(setRows).catch(() => setRows([]));
  useEffect(() => {
    load();
    get('/api/sites').then(setSites).catch(() => {});
    get('/api/labour/employees?active=true').then((e) => setEmps(e.filter((x) => ['staff', 'supervisor', 'munshi'].includes(x.type)))).catch(() => {});
  }, []);
  const siteName = (id) => sites.find((s) => s.id === id)?.name || `#${id}`;
  if (!rows) return <Loading />;
  return (
    <Panel title={`Users (${rows.length})`} right={<button className="pri sm" onClick={() => setEdit({})}>+ नया User</button>}>
      <DataTable rows={rows} onRow={(r) => setEdit(r)} columns={[
        { key: 'name', label: 'नाम' }, { key: 'username', label: 'Username' }, { key: 'role', label: 'Role', render: (r) => ROLE_LABEL[r.role] },
        { key: 'phone', label: 'Mobile' },
        { key: 'site_ids', label: 'Sites', sort: false, render: (r) => (['owner', 'accountant'].includes(r.role) ? <span className="muted">सभी sites</span> : r.site_ids.map(siteName).join(', ') || <span className="neg">कोई नहीं</span>) },
        { key: 'active', label: 'चालू', render: (r) => (r.active ? <span className="tag ok">हाँ</span> : <span className="tag bad">बंद</span>) },
        { key: 'locked_until', label: 'Lock', render: (r) => (r.locked_until && new Date(r.locked_until) > new Date() ? <span className="tag warn">{dt(r.locked_until)} तक</span> : '') },
      ]} />
      <div className="hint">Owner और Accountant सभी sites देखते हैं। Manager / मुंशी सिर्फ़ चुनी हुई sites।</div>
      {edit && <UserForm user={edit} sites={sites} emps={emps} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />}
    </Panel>
  );
}

function UserForm({ user, sites, emps, onClose, onSaved }) {
  const toast = useToast();
  const isNew = !user.id;
  const [f, setF] = useState({ username: user.username || '', name: user.name || '', phone: user.phone || '', role: user.role || 'munshi', password: '', employee_id: user.employee_id ?? '', active: user.active ?? true, site_ids: user.site_ids || [] });
  const [err, setErr] = useState('');
  const toggleSite = (id) => setF((s) => ({ ...s, site_ids: s.site_ids.includes(id) ? s.site_ids.filter((x) => x !== id) : [...s.site_ids, id] }));
  async function save() {
    setErr('');
    const body = { name: f.name, phone: f.phone || null, role: f.role, employee_id: f.employee_id ? Number(f.employee_id) : null, active: f.active, site_ids: f.site_ids };
    if (f.password) body.password = f.password;
    try {
      if (isNew) await post('/api/admin/users', { ...body, username: f.username });
      else await put(`/api/admin/users/${user.id}`, body);
      toast('User save ✔'); onSaved();
    } catch (e) { setErr(e.message); }
  }
  return (
    <Modal title={isNew ? 'नया User' : `User: ${user.name}`} onClose={onClose} footer={<><button onClick={onClose}>रद्द</button><button className="pri" onClick={save}>Save</button></>}>
      <Msg kind="err">{err}</Msg>
      <div className="grid g2 stack">
        <Input label="Username" req disabled={!isNew} value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} />
        <Input label="नाम" req value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <Input label="Mobile" inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
        <Select label="Role" req placeholder={null} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })} options={Object.entries(ROLE_LABEL)} />
        <Input label={isNew ? 'Password' : 'नया Password (reset के लिए)'} req={isNew} type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} hint="कम से कम 8 अक्षर, अक्षर + नंबर" />
        <Select label="Staff record (GPS tracking के लिए)" value={f.employee_id} onChange={(e) => setF({ ...f, employee_id: e.target.value })} options={emps.map((e) => [e.id, e.name])} placeholder="— कोई नहीं —" />
      </div>
      {!['owner', 'accountant'].includes(f.role) && (
        <div className="f"><span style={{ fontSize: 12, fontWeight: 600 }}>Sites (जो यह user देख सकता है)</span>
          <div className="grid g2">{sites.map((s) => <label key={s.id} className="row" style={{ gap: 4 }}><input type="checkbox" checked={f.site_ids.includes(s.id)} onChange={() => toggleSite(s.id)} />{s.name}</label>)}</div>
        </div>
      )}
      <label className="row" style={{ gap: 4, marginTop: 8 }}><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> User चालू है (बंद करने पर login नहीं होगा)</label>
    </Modal>
  );
}

// ---------------- Settings ----------------
const LIMITS = [['dihadi_min', 'दिहाड़ी कम से कम (₹)'], ['dihadi_max', 'दिहाड़ी ज़्यादा से ज़्यादा (₹)'], ['ot_hours_max', 'OT ज़्यादा से ज़्यादा (घंटे)'], ['rate_max', 'Rate ज़्यादा से ज़्यादा (₹/unit)'], ['qty_max', 'Qty ज़्यादा से ज़्यादा'], ['expense_max', 'एक खर्चा ज़्यादा से ज़्यादा (₹)'], ['advance_max', 'एक advance ज़्यादा से ज़्यादा (₹)'], ['backdate_days', 'कितने दिन पुरानी entry तक']];

function Settings() {
  const toast = useToast();
  const [s, setS] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => { get('/api/admin/settings').then(setS).catch((e) => setErr(e.message)); }, []);
  if (!s) return <><Msg kind="err">{err}</Msg><Loading /></>;
  const setLimit = (k, v) => setS({ ...s, limits: { ...s.limits, [k]: v } });
  const setCo = (k, v) => setS({ ...s, company: { ...s.company, [k]: v } });
  async function save() {
    setErr('');
    try {
      await put('/api/admin/settings', {
        limits: Object.fromEntries(LIMITS.map(([k]) => [k, Number(s.limits[k])])),
        company: { name: s.company.name || '', address: s.company.address || '', gstin: s.company.gstin || '', owner: s.company.owner || '' },
        owner_whatsapp: s.owner_whatsapp || '',
      });
      toast('Settings save ✔');
    } catch (e) { setErr(e.message); }
  }
  return (
    <>
      <Msg kind="err">{err}</Msg>
      <Panel title="Galat entry रोकने की सीमा (Validation limits)">
        <div className="grid g4">{LIMITS.map(([k, l]) => <NumInput key={k} label={l} value={s.limits[k] ?? ''} onChange={(e) => setLimit(k, e.target.value)} />)}</div>
        <div className="hint">इन सीमाओं से बाहर की entry save नहीं होगी (server पर रोक)।</div>
      </Panel>
      <Panel title="Company">
        <div className="grid g4">
          <Input label="नाम" value={s.company.name || ''} onChange={(e) => setCo('name', e.target.value)} />
          <Input label="पता" value={s.company.address || ''} onChange={(e) => setCo('address', e.target.value)} />
          <Input label="GSTIN" value={s.company.gstin || ''} onChange={(e) => setCo('gstin', e.target.value.toUpperCase())} />
          <Input label="मालिक" value={s.company.owner || ''} onChange={(e) => setCo('owner', e.target.value)} />
        </div>
        <Input label="Owner का WhatsApp नंबर (alerts यहाँ जाएँगे)" inputMode="tel" value={s.owner_whatsapp || ''} onChange={(e) => setS({ ...s, owner_whatsapp: e.target.value })} style={{ maxWidth: 260 }} />
      </Panel>
      <Panel title="System (सिर्फ़ देखने के लिए — .env से बदलें)">
        <div className="kv">
          <b>AI (OpenAI)</b><span>{s.ai_enabled ? <span className="tag ok">चालू — {s.ai_model}</span> : <span className="tag">बंद (OPENAI_API_KEY नहीं)</span>}</span>
          <b>WhatsApp रोज़ की limit</b><span>{s.whatsapp_daily_limit}</span>
        </div>
      </Panel>
      <button className="pri" onClick={save}>Settings Save करें</button>
    </>
  );
}

// ---------------- Day locks ----------------
function Locks() {
  const toast = useToast();
  const [rows, setRows] = useState(null);
  const [sites, setSites] = useState([]);
  const [f, setF] = useState({ date: todayIST(), site_id: '0' });
  const [err, setErr] = useState('');
  const load = () => get('/api/admin/locks').then(setRows).catch(() => setRows([]));
  useEffect(() => { load(); get('/api/sites').then(setSites).catch(() => {}); }, []);
  const act = async (lock, d = f) => {
    setErr('');
    try { await post('/api/admin/locks', { date: d.date, site_id: Number(d.site_id), lock }); toast(lock ? 'दिन lock ✔' : 'Unlock ✔'); load(); }
    catch (e) { setErr(e.message); }
  };
  return (
    <>
      <Panel title="दिन Lock करें">
        <p className="hint">Lock किए दिन की कोई entry कोई नहीं बदल सकता (owner भी नहीं) जब तक unlock न करें। बिना lock के, पुरानी तारीख़ के सुधार के लिए owner का password लगता है।</p>
        <div className="row">
          <input type="date" max={todayIST()} style={{ maxWidth: 170 }} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
          <select style={{ maxWidth: 260 }} value={f.site_id} onChange={(e) => setF({ ...f, site_id: e.target.value })}>
            <option value="0">सभी sites</option>
            {sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <button className="pri" onClick={() => act(true)}>Lock करें</button>
        </div>
        <Msg kind="err">{err}</Msg>
      </Panel>
      <Panel title="Locked दिन">
        {!rows ? <Loading /> : <DataTable rows={rows.map((r) => ({ ...r, id: `${r.site_id}:${r.date}` }))} empty="कोई दिन lock नहीं" columns={[
          { key: 'date', label: 'तारीख़', render: (r) => dmy(r.date), text: (r) => r.date }, { key: 'site_name', label: 'Site', render: (r) => (r.site_id === 0 ? 'सभी sites' : r.site_name) },
          { key: 'locked_at', label: 'कब lock किया', render: (r) => dt(r.locked_at) },
          { key: 'x', label: '', sort: false, render: (r) => <button className="sm" onClick={() => act(false, { date: r.date, site_id: r.site_id })}>Unlock</button> },
        ]} />}
      </Panel>
    </>
  );
}

// ---------------- Backups ----------------
function Backups() {
  const toast = useToast();
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = () => get('/api/admin/backups').then(setRows).catch(() => setRows([]));
  useEffect(() => { load(); }, []);
  const now = async () => { setBusy(true); try { const r = await post('/api/admin/backups', {}); toast(`Backup बना: ${r.file}`); load(); } catch (e) { toast(e.message, 'err'); } finally { setBusy(false); } };
  return (
    <>
      <Panel title="Database Backup" right={<button className="pri sm" disabled={busy} onClick={now}>{busy ? 'बन रहा है…' : 'अभी Backup लें'}</button>}>
        <p className="hint">हर रात 2:30 बजे अपने आप backup बनता है (data/backups folder में, 30 दिन रखे जाते हैं)। Backup file किसी दूसरी जगह (pen drive / Google Drive) भी copy रखें।</p>
        {!rows ? <Loading /> : <DataTable rows={rows.map((r) => ({ ...r, id: r.file }))} empty="अभी कोई backup नहीं" columns={[
          { key: 'file', label: 'File' }, { key: 'created_at', label: 'कब', render: (r) => dt(r.created_at), text: (r) => r.created_at },
          { key: 'size', label: 'Size (KB)', n: true, render: (r) => Math.round(r.size / 1024) },
          { key: 'x', label: '', sort: false, render: (r) => <button className="sm" onClick={() => download(`/api/admin/backups/${encodeURIComponent(r.file)}`)}>Download</button> },
        ]} />}
      </Panel>
      <Panel title="Restore (backup वापस लाना)">
        <ol style={{ margin: 0, paddingLeft: 18 }}>
          <li>Server बंद करें (Ctrl+C)।</li>
          <li>Project folder में चलाएँ: <code>npm run restore -- data/backups/&lt;file&gt;</code></li>
          <li>"YES" लिखकर पक्का करें। पहले मौजूदा data का safety backup अपने आप बनता है।</li>
          <li>फिर <code>npm start</code> चलाएँ।</li>
        </ol>
      </Panel>
      <Panel title="पूरा Data Export">
        <p className="hint">सारा data (हर table अलग sheet) एक Excel file में। Data पूरी तरह आपका है।</p>
        <button onClick={() => download('/api/admin/export-all')}>पूरा Data Excel में Download</button>
      </Panel>
    </>
  );
}

// ---------------- Audit ----------------
function Audit() {
  const [f, setF] = useState({ entity: '', source: '', action: '', from: '', to: '' });
  const [rows, setRows] = useState(null);
  const load = () => {
    setRows(null);
    const q = Object.entries(f).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
    get(`/api/admin/audit${q ? '?' + q : ''}`).then(setRows).catch(() => setRows([]));
  };
  useEffect(load, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Panel title="Audit log (हर बदलाव: किसने, कब, पुराना → नया)" right={<button className="sm" onClick={() => download(`/api/reports/audit?period=custom&from=${f.from || '2000-01-01'}&to=${f.to || todayIST()}&format=xlsx`)}>Excel</button>}>
      <div className="row" style={{ marginBottom: 6 }}>
        <input style={{ maxWidth: 160 }} placeholder="Table (जैसे expenses)" value={f.entity} onChange={(e) => setF({ ...f, entity: e.target.value })} />
        <select style={{ maxWidth: 140 }} value={f.source} onChange={(e) => setF({ ...f, source: e.target.value })}>
          <option value="">सब source</option>{['ui', 'ai', 'sync', 'automation', 'gps', 'system'].map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <select style={{ maxWidth: 140 }} value={f.action} onChange={(e) => setF({ ...f, action: e.target.value })}>
          <option value="">सब action</option>{['create', 'update', 'delete', 'login', 'lock', 'unlock', 'export', 'send', 'restore'].map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <input type="date" style={{ maxWidth: 150 }} value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />
        <input type="date" style={{ maxWidth: 150 }} value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} />
        <button className="pri" onClick={load}>खोजें</button>
      </div>
      {!rows ? <Loading /> : <DataTable rows={rows} search={false} empty="कुछ नहीं मिला" columns={[
        { key: 'at', label: 'कब', render: (r) => dt(r.at), text: (r) => r.at },
        { key: 'user_name', label: 'किसने', render: (r) => r.user_name || '-' },
        { key: 'source', label: 'Source', render: (r) => <span className={`tag ${r.source === 'ai' ? 'ai' : r.source === 'automation' ? 'warn' : ''}`}>{r.source}</span> },
        { key: 'action', label: 'क्या', render: (r) => <span className={`tag ${r.action === 'delete' ? 'bad' : r.action === 'create' ? 'ok' : ''}`}>{r.action}</span> },
        { key: 'entity', label: 'Table / ID', render: (r) => `${r.entity}${r.entity_id ? ' #' + r.entity_id : ''}` },
        { key: 'diff', label: 'पुराना → नया', sort: false, render: (r) => <JsonDiff oldV={r.old_value} newV={r.new_value} /> },
      ]} />}
      <div className="hint">आख़िरी 500 entries। पूरा log Excel / Reports → Audit Log से।</div>
    </Panel>
  );
}
