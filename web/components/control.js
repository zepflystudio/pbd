'use client';
// Shared helpers for control / admin pages (tracking, alerts, automation, whatsapp, settings).
import { useEffect, useRef, useState } from 'react';
import { get } from '@/lib/api';
import { cls } from '@/lib/format';

export function SeverityTag({ s }) {
  const label = { critical: 'गंभीर', warning: 'ध्यान दें', info: 'जानकारी' }[s] || s;
  return <span className={cls('tag', s === 'critical' ? 'bad' : s === 'warning' ? 'warn' : '')}>{label}</span>;
}

export function StatusTag({ s }) {
  const map = { sent: ['ok', 'भेजा'], failed: ['bad', 'फेल'], blocked_limit: ['warn', 'limit पूरी'], not_connected: ['warn', 'connected नहीं'], queued: ['', 'queue'] };
  const [c, l] = map[s] || ['', s];
  return <span className={cls('tag', c)}>{l}</span>;
}

/** Compact old → new diff of audit JSON. */
export function JsonDiff({ oldV, newV }) {
  const o = oldV || {}, n = newV || {};
  const keys = [...new Set([...Object.keys(o), ...Object.keys(n)])].slice(0, 12);
  if (!keys.length) return <span className="muted">—</span>;
  const show = (v) => (v === null || v === undefined ? '∅' : typeof v === 'object' ? JSON.stringify(v).slice(0, 60) : String(v).slice(0, 60));
  return (
    <div style={{ fontSize: 11, lineHeight: 1.35 }}>
      {keys.map((k) => (
        <div key={k}><b>{k}</b>: {k in o && <span className="neg">{show(o[k])}</span>}{k in o && k in n && ' → '}{k in n && <span className="pos">{show(n[k])}</span>}</div>
      ))}
    </div>
  );
}

export async function copyText(t) {
  try { await navigator.clipboard.writeText(t); return true; } catch {
    const ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy'); ta.remove(); return ok;
  }
}

/** Display-only distance (server decides attendance). */
export function distanceM(lat1, lng1, lat2, lng2) {
  const R = 6371000, r = (d) => (Number(d) * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lng2 - lng1) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** Leaflet map hook: loads Leaflet dynamically (client only). draw(L, map, layer) is called on every change of deps. */
export function useLeaflet(draw, deps) {
  const el = useRef(null);
  const st = useRef({});
  useEffect(() => {
    let dead = false;
    (async () => {
      const L = (await import('leaflet')).default;
      if (dead || !el.current) return;
      if (!st.current.map) {
        const map = L.map(el.current, { center: [30.1305, 78.3247], zoom: 13 });
        L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(map);
        st.current = { L, map, layer: L.layerGroup().addTo(map) };
      }
      st.current.layer.clearLayers();
      draw(st.current.L, st.current.map, st.current.layer);
    })();
    return () => { dead = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => () => { st.current.map?.remove(); st.current = {}; }, []);
  return el;
}

export const minutesAgo = (ts) => (ts ? Math.round((Date.now() - new Date(ts).getTime()) / 60000) : null);

/** WhatsApp recipient input: 'owner', a name, or a phone; suggests contacts. */
export function ContactPicker({ value, onChange }) {
  const [q, setQ] = useState('');
  const [list, setList] = useState([]);
  useEffect(() => {
    if (q.length < 2) { setList([]); return; }
    const t = setTimeout(() => get(`/api/whatsapp/contacts?q=${encodeURIComponent(q)}`).then(setList).catch(() => setList([])), 300);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <div>
      <label className="f"><span>किसको (owner / नाम / mobile)</span>
        <input value={value} onChange={(e) => { onChange(e.target.value); setQ(e.target.value); }} list="wa-contacts" />
      </label>
      <datalist id="wa-contacts">
        <option value="owner">Owner (मालिक)</option>
        {list.map((c, i) => <option key={i} value={c.name}>{`${c.name} · ${c.phone} · ${c.src}`}</option>)}
      </datalist>
    </div>
  );
}
