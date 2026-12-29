'use client';
// Public tracking page opened from the employee's link (/track/?t=TOKEN). No login.
// Browser limits: location only while this page is open and the screen is on (no background location for PWAs).
import { useEffect, useRef, useState } from 'react';
import { gpsAdd, gpsAll, gpsRemove, uuid } from '@/lib/outbox';
import { distanceM } from '@/components/control';
import { time, dt } from '@/lib/format';

const SEND_EVERY_MS = 30000;
const MIN_MOVE_M = 15;
const MIN_GAP_MS = 60000;

export default function TrackPage() {
  const [token, setToken] = useState(null);
  const [info, setInfo] = useState(null);
  const [err, setErr] = useState('');
  const [on, setOn] = useState(false);
  const [fix, setFix] = useState(null);
  const [queued, setQueued] = useState(0);
  const [wake, setWake] = useState(false);
  const [sync, setSync] = useState(null);
  const [events, setEvents] = useState([]);
  const [disabled, setDisabled] = useState(false);
  const watchRef = useRef(null);
  const lastStored = useRef(null);
  const wakeRef = useRef(null);
  const sending = useRef(false);

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('t');
    setToken(t);
    if (!t) { setErr('Link अधूरा है — owner से सही link लें'); return; }
    fetch(`/api/track/${encodeURIComponent(t)}`).then(async (r) => {
      const b = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(b.error || 'Link galat hai');
      setInfo(b);
      if (!b.tracking_enabled) setDisabled(true);
    }).catch((e) => setErr(navigator.onLine ? e.message : 'Network नहीं है — बाद में खोलें'));
    gpsAll().then((a) => setQueued(a.length)).catch(() => {});
  }, []);

  async function flush() {
    if (!token || sending.current || !navigator.onLine) return;
    sending.current = true;
    try {
      const pts = (await gpsAll()).slice(0, 500);
      if (!pts.length) return;
      const r = await fetch(`/api/track/${encodeURIComponent(token)}/points`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'pbd' },
        body: JSON.stringify({ points: pts.map(({ id, t, lat, lng, acc }) => ({ id, t, lat, lng, acc })) }),
      });
      const b = await r.json().catch(() => ({}));
      if (r.ok) {
        await gpsRemove(pts.map((p) => p.id));
        setSync({ ok: true, at: Date.now(), n: pts.length, inside: b.inside });
        if (b.events?.length) setEvents((e) => [...b.events.map((x) => ({ ...x, site: info?.sites?.find((s) => s.id === x.site_id)?.name })), ...e].slice(0, 20));
      } else if (r.status === 403) { setDisabled(true); setSync({ ok: false, at: Date.now(), error: b.error || 'Tracking बंद है' }); }
      else if (r.status === 400) { await gpsRemove(pts.map((p) => p.id)); setSync({ ok: false, at: Date.now(), error: b.error }); }
      else setSync({ ok: false, at: Date.now(), error: b.error || `Error ${r.status}` });
    } catch { setSync({ ok: false, at: Date.now(), error: 'Network नहीं — location phone में जमा है' }); }
    finally { sending.current = false; setQueued((await gpsAll().catch(() => [])).length); }
  }

  async function onPos(pos) {
    const p = { lat: pos.coords.latitude, lng: pos.coords.longitude, acc: Math.round(pos.coords.accuracy), t: pos.timestamp || Date.now() };
    setFix(p);
    const last = lastStored.current;
    if (last && distanceM(last.lat, last.lng, p.lat, p.lng) < MIN_MOVE_M && p.t - last.t < MIN_GAP_MS) return;
    lastStored.current = p;
    await gpsAdd({ id: uuid(), ...p }).catch(() => {});
    setQueued((q) => q + 1);
  }

  async function lockScreen() {
    try { if ('wakeLock' in navigator) { wakeRef.current = await navigator.wakeLock.request('screen'); setWake(true); wakeRef.current.addEventListener('release', () => setWake(false)); } } catch { setWake(false); }
  }

  function start() {
    if (!navigator.geolocation) { setErr('इस phone में location नहीं चलती'); return; }
    setErr('');
    watchRef.current = navigator.geolocation.watchPosition(onPos, (e) => setErr(e.code === 1 ? 'Location की permission दें (Settings → Site settings → Location → Allow)' : 'Location नहीं मिल रही — खुली जगह में जाएँ / GPS चालू करें'), { enableHighAccuracy: true, maximumAge: 15000, timeout: 30000 });
    setOn(true);
    lockScreen();
  }
  function stop() {
    if (watchRef.current !== null) navigator.geolocation.clearWatch(watchRef.current);
    watchRef.current = null;
    wakeRef.current?.release().catch(() => {});
    setOn(false);
    flush();
  }

  useEffect(() => {
    if (!on) return;
    const iv = setInterval(flush, SEND_EVERY_MS);
    const vis = () => { if (document.visibilityState === 'visible') { lockScreen(); flush(); } };
    const online = () => flush();
    document.addEventListener('visibilitychange', vis);
    window.addEventListener('online', online);
    return () => { clearInterval(iv); document.removeEventListener('visibilitychange', vis); window.removeEventListener('online', online); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on, token, info]);
  useEffect(() => () => { if (watchRef.current !== null) navigator.geolocation.clearWatch(watchRef.current); }, []);

  const near = fix && info?.sites?.length ? info.sites.map((s) => ({ ...s, d: distanceM(fix.lat, fix.lng, s.lat, s.lng) })).sort((a, b) => a.d - b.d)[0] : null;
  const insideName = near && near.d <= Number(near.radius_m) ? near.name : null;

  return (
    <div style={{ maxWidth: 520, margin: '0 auto', padding: 8 }} className="mobile-form">
      <div className="topbar" style={{ position: 'static' }}><span className="brand">PBD — GPS हाज़िरी</span></div>
      <div className="panel"><div className="pb">
        {err && <div className="msg err">{err}</div>}
        {info && <h1>{info.name}</h1>}
        {disabled && <div className="msg warn">Tracking बंद है — owner से चालू करवाएँ।</div>}
        {info && !disabled && (!on
          ? <button className="pri big" onClick={start}>Tracking शुरू करें</button>
          : <button className="bad big" onClick={stop}>Tracking रोकें</button>)}
        {on && (
          <div className="kv" style={{ marginTop: 10, fontSize: 15 }}>
            <b>अभी</b><span>{insideName ? <span className="pos">{insideName} (site पर)</span> : near ? `site से बाहर — ${near.name} ${Math.round(near.d)} m दूर` : 'location ढूँढ रहा है…'}</span>
            <b>आख़िरी location</b><span>{fix ? `${time(fix.t)} · ±${fix.acc} m` : '-'}</span>
            <b>भेजना बाकी</b><span>{queued}</span>
            <b>Screen on (wake lock)</b><span>{wake ? <span className="pos">चालू</span> : <span className="neg">बंद — screen खुद बंद हो सकती है</span>}</span>
            <b>आख़िरी sync</b><span>{sync ? (sync.ok ? <span className="pos">{time(sync.at)} ✔ ({sync.n})</span> : <span className="neg">{time(sync.at)} — {sync.error}</span>) : '-'}</span>
          </div>
        )}
        {info?.current_visit && !events.length && <div className="msg ok" style={{ marginTop: 8 }}>{info.current_visit.site_name} पर हाज़िरी लगी है ({dt(info.current_visit.entered_at)} से)</div>}
        {events.length > 0 && (
          <table className="t" style={{ marginTop: 8 }}><thead><tr><th>समय</th><th>क्या हुआ</th></tr></thead>
            <tbody>{events.map((e, i) => <tr key={i}><td>{time(e.at)}</td><td>{e.kind === 'in' ? <span className="pos">{e.site || 'Site'} — पहुँचे (हाज़िरी लगी)</span> : <span className="neg">{e.site || 'Site'} — निकले</span>}</td></tr>)}</tbody></table>
        )}
      </div></div>
      <div className="msg info">
        <b>ज़रूरी:</b> यह page खुला रखें, screen on रखें, phone charger पर रखें। Browser बंद करने या screen lock होने पर location रुक जाती है — अगली बार खोलने पर बाकी रास्ता नहीं मिलेगा, पर हाज़िरी आख़िरी location तक लगेगी।
      </div>
      <div className="msg info">
        <b>Home screen पर जोड़ें:</b> Chrome menu (⋮) → "Add to Home screen" / "Install app" — फिर रोज़ वहीं से खोलें।
      </div>
      <div className="hint">Network न होने पर location phone में जमा रहती है और network आने पर अपने आप भेजी जाती है।</div>
    </div>
  );
}
