'use client';
// Shared helpers for measurement / finance / masters pages.
import { useCallback, useEffect, useState } from 'react';
import { get, post, put } from '@/lib/api';
import { useApp } from './AppShell';
import { Modal, DataTable, Loading, Msg, Input, NumInput, Select, Field } from './ui';
import { inr, todayIST, addDays } from '@/lib/format';

/** Load a GET url; returns [data, reload, error]. url=null skips. */
export function useGet(url, initial = null) {
  const [data, setData] = useState(initial);
  const [err, setErr] = useState('');
  const load = useCallback(() => {
    if (!url) return;
    setErr('');
    get(url).then(setData).catch((e) => { setErr(e.message); setData((d) => d ?? initial); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);
  useEffect(() => { load(); }, [load]);
  return [data, load, err];
}

/** Read ?id= (or other key) from the URL on the client (static export has no server params). */
export function useQueryParam(key) {
  const [v, setV] = useState(null);
  useEffect(() => { setV(new URLSearchParams(window.location.search).get(key)); }, [key]);
  return v;
}

/** Site filter: my sites, plus "सभी" when allowAll. value '' = all. */
export function SiteFilter({ value, onChange, allowAll = true, label }) {
  const { me } = useApp();
  return (
    <select style={{ maxWidth: 240 }} aria-label={label || 'Site'} value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
      {allowAll && <option value="">सभी Sites</option>}
      {me.sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
    </select>
  );
}

export function DateRange({ from, to, onChange }) {
  return (
    <span className="row">
      <input type="date" style={{ width: 150 }} value={from} max={todayIST()} onChange={(e) => onChange({ from: e.target.value, to })} aria-label="से" />
      <span>से</span>
      <input type="date" style={{ width: 150 }} value={to} max={todayIST()} onChange={(e) => onChange({ from, to: e.target.value })} aria-label="तक" />
    </span>
  );
}

export const monthStart = () => todayIST().slice(0, 8) + '01';
export const weekAgo = () => addDays(todayIST(), -6);

/** Party ledger (server-computed running balance). */
export function LedgerModal({ party, id, name, onClose }) {
  const [data, , err] = useGet(`/api/billing/ledger?party=${party}&id=${id}`);
  return (
    <Modal wide title={`Ledger — ${name}`} onClose={onClose}>
      <Msg kind="err">{err}</Msg>
      {!data ? <Loading /> : (
        <>
          <DataTable search={false} rows={data.rows.map((r, i) => ({ ...r, id: i }))} columns={[
            { key: 'date', label: 'Date' }, { key: 'particulars', label: 'विवरण' },
            { key: 'debit', label: 'Debit', money: true }, { key: 'credit', label: 'Credit', money: true }, { key: 'balance', label: 'Balance', money: true },
          ]} />
          <p><b>Balance: {inr(data.balance, 2)}</b> <span className="muted">({data.note})</span></p>
        </>
      )}
    </Modal>
  );
}

/** Turn '' into null for optional API fields. */
export const nz = (v) => (v === '' || v === undefined ? null : v);
export const numOrNull = (v) => (v === '' || v === null || v === undefined ? null : Number(v));

// ---------------- Site form (owner) ----------------
const SITE_FIELDS = ['code', 'name', 'client_name', 'client_gstin', 'client_state_code', 'address', 'lat', 'lng', 'radius_m', 'budget', 'contract_value', 'gst_rate', 'start_date', 'end_date', 'status', 'is_warehouse'];
export function SiteForm({ site, onClose, onSaved }) {
  const blank = { code: '', name: '', client_name: '', client_gstin: '', client_state_code: '05', address: '', lat: '', lng: '', radius_m: 150, budget: '', contract_value: '', gst_rate: 18, start_date: '', end_date: '', status: 'running', is_warehouse: false };
  const [f, setF] = useState(site ? Object.fromEntries(SITE_FIELDS.map((k) => [k, site[k] ?? blank[k]])) : blank);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const locate = () => {
    if (!navigator.geolocation) return setErr('इस phone में GPS नहीं');
    navigator.geolocation.getCurrentPosition((p) => setF((x) => ({ ...x, lat: p.coords.latitude.toFixed(7), lng: p.coords.longitude.toFixed(7) })), (e) => setErr(`Location नहीं मिली: ${e.message}`), { enableHighAccuracy: true, timeout: 20000 });
  };
  async function submit() {
    setErr(''); setBusy(true);
    const body = {
      ...f, client_name: nz(f.client_name), client_gstin: nz(f.client_gstin?.toUpperCase?.() ?? f.client_gstin), address: nz(f.address),
      lat: numOrNull(f.lat), lng: numOrNull(f.lng), radius_m: Number(f.radius_m) || 150, budget: Number(f.budget) || 0, contract_value: Number(f.contract_value) || 0,
      gst_rate: Number(f.gst_rate), start_date: nz(f.start_date), end_date: nz(f.end_date),
    };
    try {
      if (site) await put(`/api/sites/${site.id}`, body); else await post('/api/sites', body);
      onSaved();
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  }
  return (
    <Modal wide title={site ? `Site बदलें — ${site.name}` : 'नई Site'} onClose={onClose} footer={<><button onClick={onClose}>रद्द</button><button className="pri" disabled={busy} onClick={submit}>Save</button></>}>
      <Msg kind="err">{err}</Msg>
      <div className="grid g3">
        <Input label="Code" req value={f.code} onChange={set('code')} hint="जैसे TPV-04" />
        <Input label="Site का नाम" req value={f.name} onChange={set('name')} />
        <Select label="Status" placeholder={null} value={f.status} onChange={set('status')} options={[['planning', 'Planning'], ['running', 'चालू (Running)'], ['on_hold', 'रुका हुआ'], ['completed', 'पूरा']]} />
        <Input label="Client का नाम" value={f.client_name} onChange={set('client_name')} />
        <Input label="Client GSTIN" value={f.client_gstin} onChange={set('client_gstin')} />
        <Input label="Client state code" value={f.client_state_code} onChange={set('client_state_code')} hint="05 = Uttarakhand" />
        <Input label="पता" value={f.address} onChange={set('address')} />
        <NumInput label="Budget (₹)" value={f.budget} onChange={set('budget')} />
        <NumInput label="Contract value (₹)" value={f.contract_value} onChange={set('contract_value')} />
        <Select label="GST %" placeholder={null} value={String(f.gst_rate)} onChange={set('gst_rate')} options={[0, 5, 12, 18, 28].map((g) => [String(g), `${g}%`])} />
        <Input label="शुरू तारीख़" type="date" value={f.start_date || ''} onChange={set('start_date')} />
        <Input label="ख़त्म तारीख़ (plan)" type="date" value={f.end_date || ''} onChange={set('end_date')} />
      </div>
      <h3>GPS Geofence (हाज़िरी अपने आप)</h3>
      <div className="grid g4">
        <Input label="Latitude" inputMode="decimal" value={f.lat ?? ''} onChange={set('lat')} />
        <Input label="Longitude" inputMode="decimal" value={f.lng ?? ''} onChange={set('lng')} />
        <NumInput label="घेरा (radius, मीटर)" value={f.radius_m} onChange={set('radius_m')} hint="20 – 5000" />
        <Field label={' '}><button type="button" onClick={locate}>मेरी location लें</button></Field>
      </div>
      <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}><input type="checkbox" checked={!!f.is_warehouse} onChange={set('is_warehouse')} /> यह गोदाम (Warehouse) है</label>
    </Modal>
  );
}
