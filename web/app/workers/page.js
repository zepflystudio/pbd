'use client';
import { useState } from 'react';
import { Page, useApp } from '@/components/AppShell';
import { Panel, DataTable, Loading, Msg, Modal, Input, NumInput, Select, useToast } from '@/components/ui';
import { useGet, SiteFilter, LedgerModal, nz } from '@/components/fin';
import { get, post, put } from '@/lib/api';
import { EMP_TYPE } from '@/lib/format';

export default function WorkersPage() {
  const { role, me } = useApp();
  const toast = useToast();
  const [type, setType] = useState('');
  const [siteId, setSiteId] = useState('');
  const [active, setActive] = useState('true');
  const qs = new URLSearchParams({ ...(type && { type }), ...(siteId && { site_id: siteId }), ...(active && { active }) }).toString();
  const [rows, reload, err] = useGet(`/api/labour/employees?${qs}`);
  const [edit, setEdit] = useState(null);
  const [link, setLink] = useState(null);
  const [ledger, setLedger] = useState(null);
  const siteName = Object.fromEntries(me.sites.map((s) => [s.id, s.name]));
  const fin = role === 'owner' || role === 'accountant';

  async function showLink(r) {
    try { const l = await get(`/api/labour/employees/${r.id}/track-link`); setLink({ ...l, url: location.origin + l.path }); } catch (e) { toast(e.message, 'err'); }
  }
  async function resetLink() {
    if (!confirm('पुराना link बंद हो जाएगा। नया link बनाएँ?')) return;
    try { const l = await post(`/api/labour/employees/${link.id}/track-link/reset`, {}); setLink({ ...link, path: l.path, url: location.origin + l.path }); toast('नया link बना'); } catch (e) { toast(e.message, 'err'); }
  }
  const share = link ? `https://wa.me/?text=${encodeURIComponent(`PBD Construction — अपनी हाज़िरी के लिए यह link खोलें और location की permission दें: ${link.url}`)}` : '';

  return (
    <Page title="लेबर और स्टाफ़ (Workers)" right={<button className="pri" onClick={() => setEdit('new')}>+ नया</button>}>
      <div className="row" style={{ marginBottom: 8 }}>
        <select style={{ width: 160 }} value={type} onChange={(e) => setType(e.target.value)} aria-label="Type"><option value="">सभी type</option>{Object.entries(EMP_TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
        <SiteFilter value={siteId} onChange={setSiteId} />
        <select style={{ width: 130 }} value={active} onChange={(e) => setActive(e.target.value)} aria-label="Active"><option value="true">चालू</option><option value="false">बंद</option><option value="">सभी</option></select>
      </div>
      <Msg kind="err">{err}</Msg>
      <Panel title="List">
        {!rows ? <Loading /> : (
          <DataTable rows={rows} columns={[
            { key: 'name', label: 'नाम' }, { key: 'type', label: 'Type', render: (r) => EMP_TYPE[r.type] || r.type }, { key: 'phone', label: 'Mobile' },
            { key: 'dihadi_rate', label: 'दिहाड़ी', money: true }, { key: 'ot_rate', label: 'OT /घंटा', money: true },
            { key: 'default_site_id', label: 'Site', render: (r) => siteName[r.default_site_id] || '-' },
            { key: 'shift_start', label: 'Shift', render: (r) => String(r.shift_start || '').slice(0, 5) },
            { key: 'tracking_enabled', label: 'GPS', render: (r) => (r.tracking_enabled ? <span className="tag ok">चालू</span> : '-') },
            { key: 'active', label: 'Status', render: (r) => (r.active ? 'चालू' : <span className="neg">बंद</span>) },
            { key: 'x', label: '', sort: false, render: (r) => (
              <span className="row" style={{ flexWrap: 'nowrap' }}>
                <button className="sm" onClick={() => setEdit(r)}>बदलें</button>
                {role === 'owner' && <button className="sm" onClick={() => showLink(r)}>Tracking link</button>}
                {fin && <button className="sm" onClick={() => setLedger(r)}>Ledger</button>}
              </span>
            ) },
          ]} />
        )}
      </Panel>
      {edit && <EmployeeForm emp={edit === 'new' ? null : edit} role={role} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); toast('Save ✔'); reload(); }} />}
      {link && (
        <Modal title={`Tracking link — ${link.name}`} onClose={() => setLink(null)} footer={<><button className="bad" onClick={resetLink}>नया link (पुराना बंद)</button><button onClick={() => setLink(null)}>बंद करें</button></>}>
          <p>यह link कर्मचारी के phone पर खोलें। Location की permission देने पर site में आने-जाने की हाज़िरी अपने आप लगेगी।</p>
          <input readOnly value={link.url} onFocus={(e) => e.target.select()} />
          <div className="row" style={{ marginTop: 8 }}>
            <button className="pri" onClick={() => navigator.clipboard?.writeText(link.url).then(() => toast('Copy हो गया'))}>Copy</button>
            <a className="btn ok" href={share} target="_blank" rel="noopener noreferrer">WhatsApp पर भेजें</a>
          </div>
          <p className="hint">Tracking चालू होनी चाहिए (बदलें → GPS tracking)।</p>
        </Modal>
      )}
      {ledger && <LedgerModal party="employee" id={ledger.id} name={ledger.name} onClose={() => setLedger(null)} />}
    </Page>
  );
}

function EmployeeForm({ emp, role, onClose, onSaved }) {
  const { me } = useApp();
  const canRate = !emp || role === 'owner' || role === 'accountant';
  const [f, setF] = useState(emp ? { name: emp.name, phone: emp.phone || '', type: emp.type, dihadi_rate: emp.dihadi_rate, ot_rate: emp.ot_rate, default_site_id: emp.default_site_id ?? '', shift_start: String(emp.shift_start || '09:00').slice(0, 5), active: emp.active, tracking_enabled: emp.tracking_enabled }
    : { name: '', phone: '', type: 'beldar', dihadi_rate: '', ot_rate: '', default_site_id: me.sites[0]?.id ?? '', shift_start: '09:00', active: true, tracking_enabled: false });
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  async function submit() {
    setErr('');
    const body = { name: f.name, phone: nz(f.phone), type: f.type, default_site_id: f.default_site_id ? Number(f.default_site_id) : null, shift_start: f.shift_start, active: f.active };
    if (canRate) { body.dihadi_rate = Number(f.dihadi_rate) || 0; if (f.ot_rate !== '') body.ot_rate = Number(f.ot_rate); }
    else if (!emp) body.dihadi_rate = Number(f.dihadi_rate) || 0;
    if (role === 'owner') body.tracking_enabled = f.tracking_enabled;
    try { if (emp) await put(`/api/labour/employees/${emp.id}`, body); else await post('/api/labour/employees', body); onSaved(); } catch (e) { setErr(e.message); }
  }
  return (
    <Modal title={emp ? `बदलें — ${emp.name}` : 'नया लेबर / स्टाफ़'} onClose={onClose} footer={<><button onClick={onClose}>रद्द</button><button className="pri" onClick={submit}>Save</button></>}>
      <div className="mobile-form">
        <Msg kind="err">{err}</Msg>
        <Input label="नाम" req value={f.name} onChange={set('name')} />
        <div className="grid g2">
          <Select label="Type" req placeholder={null} value={f.type} onChange={set('type')} options={Object.entries(EMP_TYPE)} />
          <Input label="Mobile" inputMode="tel" value={f.phone} onChange={set('phone')} />
          <NumInput label="दिहाड़ी (₹/दिन)" req disabled={!canRate} value={f.dihadi_rate} onChange={set('dihadi_rate')} hint={!canRate ? 'Rate सिर्फ़ Owner/Accountant बदलें' : undefined} />
          <NumInput label="OT rate (₹/घंटा)" disabled={!canRate} value={f.ot_rate} onChange={set('ot_rate')} hint="ख़ाली = दिहाड़ी ÷ 8" />
          <Select label="Site" value={f.default_site_id} onChange={set('default_site_id')} options={me.sites.map((s) => [s.id, s.name])} placeholder="— कोई नहीं —" />
          <Input label="Shift शुरू (late गिनती)" type="time" value={f.shift_start} onChange={set('shift_start')} />
        </div>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={!!f.active} onChange={set('active')} /> चालू (Active)</label>
        {role === 'owner' && <label style={{ display: 'flex', gap: 6, alignItems: 'center', marginTop: 6 }}><input type="checkbox" checked={!!f.tracking_enabled} onChange={set('tracking_enabled')} /> GPS tracking चालू</label>}
      </div>
    </Modal>
  );
}
