'use client';
// Munshi daily attendance: 2-minute flow. Tap P / H / A per worker, optional OT, Save. Works offline.
import { useEffect, useMemo, useState } from 'react';
import { Page, NeedSite, useApp } from '@/components/AppShell';
import { Panel, Loading, useToast, Msg } from '@/components/ui';
import { get, save } from '@/lib/api';
import { AddWorker } from '@/components/forms';
import { todayIST, inr, EMP_TYPE, cls, time } from '@/lib/format';

export default function AttendancePage() {
  return <Page title="हाज़िरी (Attendance)"><NeedSite><Attendance /></NeedSite></Page>;
}

function Attendance() {
  const { site, role } = useApp();
  const toast = useToast();
  const [date, setDate] = useState(todayIST());
  const [rows, setRows] = useState(null);
  const [marks, setMarks] = useState({});
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [add, setAdd] = useState(false);
  const [saved, setSaved] = useState(null);

  const load = () => {
    setRows(null); setErr('');
    get(`/api/labour/attendance?site_id=${site}&date=${date}`).then((r) => {
      setRows(r);
      const m = {};
      for (const x of r) if (x.status) m[x.employee_id] = { status: x.status, ot_hours: x.ot_hours || 0, saved: true, other: x.att_site_id && x.att_site_id !== site };
      setMarks(m);
    }).catch((e) => { setRows([]); setErr(e.message); });
  };
  useEffect(load, [site, date]);

  const setMark = (id, patch) => setMarks((m) => ({ ...m, [id]: { status: 'P', ot_hours: 0, ...m[id], ...patch, saved: false } }));
  const counts = useMemo(() => Object.values(marks).reduce((c, m) => ({ ...c, [m.status]: (c[m.status] || 0) + 1 }), {}), [marks]);
  const dirty = Object.entries(marks).filter(([, m]) => !m.saved && !m.other);

  async function submit() {
    if (!dirty.length) return toast('कोई बदलाव नहीं', 'err');
    setBusy(true); setErr('');
    try {
      const r = await save('/api/labour/attendance', { site_id: site, date, entries: dirty.map(([id, m]) => ({ employee_id: Number(id), status: m.status, ot_hours: Number(m.ot_hours) || 0 })) });
      if (r.queued) { toast('Offline — phone में save। Network आने पर अपने आप sync होगा', 'ok', 4000); setMarks((m) => Object.fromEntries(Object.entries(m).map(([k, v]) => [k, { ...v, saved: true }]))); }
      else { setSaved(r.rows); toast(`${r.saved} लोगों की हाज़िरी save ✔`); load(); }
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  }

  const visible = rows || [];
  const total = saved ? saved.reduce((s, x) => s + Number(x.amount), 0) : null;
  return (
    <div className="mobile-form">
      <div className="row" style={{ marginBottom: 8 }}>
        <input type="date" value={date} max={todayIST()} onChange={(e) => setDate(e.target.value)} style={{ maxWidth: 190 }} aria-label="तारीख़" />
        {date !== todayIST() && <span className="tag warn">पुरानी तारीख़ — Owner password लगेगा</span>}
        <span className="sp" />
        <button type="button" onClick={() => setAdd(true)}>+ नया लेबर</button>
      </div>
      <Msg kind="err">{err}</Msg>
      {!rows ? <Loading /> : !visible.length ? <div className="empty">इस site पर कोई लेबर नहीं। "+ नया लेबर" दबाएँ।</div> : (
        <Panel title={<span>लेबर ({visible.length}) · <span className="pos">पूरा {counts.P || 0}</span> · <span style={{ color: '#b85c00' }}>आधा {counts.H || 0}</span> · <span className="neg">गैरहाज़िर {counts.A || 0}</span></span>}
          right={<button type="button" className="sm" onClick={() => visible.forEach((w) => !marks[w.employee_id] && setMark(w.employee_id, { status: 'P' }))}>बाकी सब पूरा</button>} bodyClass="">
          <div className="tw" style={{ border: 0 }}>
            <table className="t">
              <thead><tr><th>नाम</th><th>हाज़िरी</th><th className="n">OT घंटे</th></tr></thead>
              <tbody>
                {visible.map((w) => {
                  const m = marks[w.employee_id];
                  return (
                    <tr key={w.employee_id} style={m && !m.saved ? { outline: '2px solid #f0b400' } : undefined}>
                      <td style={{ verticalAlign: 'middle' }}>
                        <b>{w.name}</b><br /><small>{EMP_TYPE[w.type] || w.type} · {inr(w.dihadi_rate)}/दिन{w.source === 'gps' ? ' · GPS' : ''}{w.in_time ? ` · ${time(w.in_time)}` : ''}{w.late_minutes > 0 ? ` · ${w.late_minutes} min late` : ''}</small>
                        {m?.other && <div className="tag warn">दूसरी site पर हाज़िर</div>}
                      </td>
                      <td style={{ verticalAlign: 'middle' }}>
                        <div className="seg" role="group" aria-label={`${w.name} हाज़िरी`}>
                          {['P', 'H', 'A'].map((s) => <button type="button" key={s} disabled={m?.other} className={cls(m?.status === s && 'on', s)} onClick={() => setMark(w.employee_id, { status: s })} aria-pressed={m?.status === s}>{s === 'P' ? 'पूरा' : s === 'H' ? 'आधा' : 'नहीं'}</button>)}
                        </div>
                      </td>
                      <td className="n" style={{ verticalAlign: 'middle', width: 90 }}>
                        <input type="number" inputMode="decimal" min="0" max="8" step="0.5" style={{ width: 70 }} disabled={!m || m.status === 'A' || m.other} value={m?.ot_hours ?? ''} onChange={(e) => setMark(w.employee_id, { ot_hours: e.target.value })} aria-label="OT" />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
      {total !== null && <div className="msg ok">Save हुआ। आज की कुल दिहाड़ी (server हिसाब): <b>{inr(total, 2)}</b></div>}
      <div className="stickybar">
        <button className="pri big" disabled={busy || !dirty.length} onClick={submit}>{busy ? 'Save हो रहा है…' : `Save करें (${dirty.length})`}</button>
      </div>
      {add && <AddWorker site={site} canRate={role !== 'manager'} onClose={() => setAdd(false)} onSaved={() => { setAdd(false); load(); }} />}
    </div>
  );
}
