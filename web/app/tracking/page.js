'use client';
import { useEffect, useState } from 'react';
import { Page } from '@/components/AppShell';
import { Panel, DataTable, Tabs, Loading, Msg, useToast } from '@/components/ui';
import { useLeaflet, copyText, minutesAgo } from '@/components/control';
import { get } from '@/lib/api';
import { todayIST, time, dt, EMP_TYPE } from '@/lib/format';

export default function TrackingPage() {
  const [tab, setTab] = useState('live');
  return (
    <Page title="GPS — कौन कहाँ है (Tracking)" roles="om">
      <Tabs value={tab} onChange={setTab} tabs={[['live', 'Live नक्शा'], ['timeline', 'रास्ता / Timeline'], ['links', 'Tracking links']]} />
      {tab === 'live' && <Live />}
      {tab === 'timeline' && <Timeline />}
      {tab === 'links' && <Links />}
      <Msg kind="info">
        <b>ध्यान दें (browser की सीमा):</b> Phone का browser/PWA background में location नहीं देता। Tracking तभी चलती है जब कर्मचारी का tracking page खुला हो और screen on हो।
        Screen lock, browser बंद या network न होने पर रास्ते में gap दिखेगा। Site से निकलना (out) तब लगता है जब 2 बार site से बाहर location मिले, या 45 मिनट तक कोई location न आए (तब आख़िरी location के समय पर out)।
      </Msg>
    </Page>
  );
}

function Live() {
  const [sites, setSites] = useState([]);
  const [live, setLive] = useState(null);
  const load = () => get('/api/tracking/live').then(setLive).catch(() => setLive([]));
  useEffect(() => {
    get('/api/tracking/sites').then(setSites).catch(() => {});
    load();
    const iv = setInterval(load, 60000);
    return () => clearInterval(iv);
  }, []);
  const mapRef = useLeaflet((L, map, layer) => {
    const pts = [];
    for (const s of sites) {
      if (s.lat == null) continue;
      L.circle([s.lat, s.lng], { radius: Number(s.radius_m), color: '#1f5f8b', weight: 2, fillOpacity: 0.08 }).bindTooltip(s.name).addTo(layer);
      pts.push([s.lat, s.lng]);
    }
    for (const e of live || []) {
      if (e.lat == null) continue;
      const stale = minutesAgo(e.at) > 15;
      L.circleMarker([e.lat, e.lng], { radius: 7, color: '#000', weight: 1, fillColor: stale ? '#c62828' : e.site_id ? '#2e7d32' : '#b85c00', fillOpacity: 1 })
        .bindTooltip(`${e.name} — ${e.site_name || 'site के बाहर'} (${time(e.at)})`).addTo(layer);
      pts.push([e.lat, e.lng]);
    }
    if (pts.length) map.fitBounds(pts, { padding: [30, 30], maxZoom: 16 });
  }, [sites, live]);
  return (
    <>
      <Panel title="Live नक्शा" right={<button className="sm" onClick={load}>Refresh</button>}>
        <div ref={mapRef} className="map" />
        <div className="hint">हरा = site पर · नारंगी = site के बाहर · लाल = 15 मिनट से location नहीं आई</div>
      </Panel>
      <Panel title="Staff अभी कहाँ">
        {!live ? <Loading /> : (
          <DataTable rows={live} empty="किसी की tracking चालू नहीं" columns={[
            { key: 'name', label: 'नाम' }, { key: 'type', label: 'Type', render: (r) => EMP_TYPE[r.type] || r.type },
            { key: 'site_name', label: 'अभी Site', render: (r) => r.site_name || <span className="muted">बाहर / पता नहीं</span> },
            { key: 'entered_at', label: 'कब से', render: (r) => (r.entered_at ? time(r.entered_at) : '-') },
            { key: 'at', label: 'आख़िरी location', render: (r) => (r.at ? <span className={minutesAgo(r.at) > 15 ? 'neg' : ''}>{dt(r.at)} ({minutesAgo(r.at)} min)</span> : <span className="neg">कभी नहीं</span>) },
            { key: 'accuracy', label: 'Accuracy (m)', n: true },
          ]} />
        )}
      </Panel>
    </>
  );
}

function Timeline() {
  const [emps, setEmps] = useState([]);
  const [emp, setEmp] = useState('');
  const [date, setDate] = useState(todayIST());
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => { get('/api/labour/employees?active=true').then((e) => setEmps(e.filter((x) => x.tracking_enabled))).catch(() => {}); }, []);
  useEffect(() => {
    if (!emp) return;
    setData(null); setErr('');
    get(`/api/tracking/timeline?employee_id=${emp}&date=${date}`).then(setData).catch((e) => setErr(e.message));
  }, [emp, date]);
  const mapRef = useLeaflet((L, map, layer) => {
    if (!data?.points?.length) return;
    const ll = data.points.map((p) => [p.lat, p.lng]);
    L.polyline(ll, { color: '#1f5f8b', weight: 3 }).addTo(layer);
    L.circleMarker(ll[0], { radius: 6, color: '#000', weight: 1, fillColor: '#2e7d32', fillOpacity: 1 }).bindTooltip(`शुरू ${time(data.points[0].at)}`).addTo(layer);
    L.circleMarker(ll[ll.length - 1], { radius: 6, color: '#000', weight: 1, fillColor: '#c62828', fillOpacity: 1 }).bindTooltip(`आख़िरी ${time(data.points[data.points.length - 1].at)}`).addTo(layer);
    map.fitBounds(ll, { padding: [30, 30], maxZoom: 17 });
  }, [data]);
  return (
    <>
      <Panel title="किसका रास्ता देखना है">
        <div className="row">
          <select style={{ maxWidth: 260 }} value={emp} onChange={(e) => setEmp(e.target.value)}>
            <option value="">— कर्मचारी चुनें —</option>
            {emps.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
          <input type="date" style={{ maxWidth: 170 }} value={date} max={todayIST()} onChange={(e) => setDate(e.target.value)} />
          {data && <span className="muted">{data.points.length} location points</span>}
        </div>
      </Panel>
      <Msg kind="err">{err}</Msg>
      <Panel title="रास्ता (Route)"><div ref={mapRef} className="map" />{data && !data.points.length && <div className="hint">इस दिन कोई location नहीं मिली</div>}</Panel>
      {data && (
        <div className="grid g2 stack">
          <Panel title="Site पर कब पहुँचे / कब निकले">
            <DataTable search={false} rows={data.visits} empty="किसी site पर नहीं गए" columns={[
              { key: 'site_name', label: 'Site' }, { key: 'entered_at', label: 'पहुँचे', render: (r) => time(r.entered_at) },
              { key: 'left_at', label: 'निकले', render: (r) => (r.left_at ? time(r.left_at) : <span className="pos">अभी वहीं</span>) },
              { key: 'minutes', label: 'मिनट', n: true, render: (r) => Math.round(r.minutes) },
              { key: 'close_reason', label: 'कैसे', render: (r) => (r.close_reason === 'signal_lost' ? <span className="tag warn">signal गया</span> : r.close_reason === 'exit' ? 'बाहर निकले' : '-') },
            ]} />
          </Panel>
          <Panel title="Tracking रुकी (gaps)">
            {!data.gaps.length ? <div className="muted">कोई बड़ा gap नहीं</div> : (
              <table className="t"><thead><tr><th>से</th><th>तक</th><th className="n">मिनट</th></tr></thead>
                <tbody>{data.gaps.map((g, i) => <tr key={i}><td>{time(g.from)}</td><td>{time(g.to)}</td><td className="n">{g.minutes}</td></tr>)}</tbody></table>
            )}
            <div className="hint">Gap = tracking रुकी: screen off / browser बंद / network नहीं।</div>
          </Panel>
        </div>
      )}
    </>
  );
}

function Links() {
  const toast = useToast();
  const [emps, setEmps] = useState(null);
  const [links, setLinks] = useState({});
  useEffect(() => { get('/api/labour/employees?active=true').then(setEmps).catch(() => setEmps([])); }, []);
  const getLink = async (e) => {
    try {
      const r = await get(`/api/labour/employees/${e.id}/track-link`);
      const url = `${location.origin}${r.path}`;
      setLinks((l) => ({ ...l, [e.id]: url }));
      if (await copyText(url)) toast('Link copy हो गया — WhatsApp पर भेजें');
    } catch (x) { toast(x.message, 'err'); }
  };
  if (!emps) return <Loading />;
  return (
    <Panel title="कर्मचारी के tracking links">
      <p className="hint">Link कर्मचारी के phone पर खोलें → "Tracking शुरू करें" → location की permission दें। Tracking चालू/बंद लेबर/स्टाफ़ page पर (Owner)।</p>
      <DataTable rows={emps} columns={[
        { key: 'name', label: 'नाम' }, { key: 'type', label: 'Type', render: (r) => EMP_TYPE[r.type] || r.type },
        { key: 'tracking_enabled', label: 'Tracking', render: (r) => (r.tracking_enabled ? <span className="tag ok">चालू</span> : <span className="tag">बंद</span>) },
        { key: 'link', label: 'Link', sort: false, render: (r) => (links[r.id] ? <code style={{ fontSize: 11, wordBreak: 'break-all' }}>{links[r.id]}</code> : <button className="sm" onClick={() => getLink(r)}>Link लें / Copy</button>) },
        { key: 'wa', label: '', sort: false, render: (r) => links[r.id] && r.phone ? <a className="btn sm" target="_blank" rel="noopener noreferrer" href={`https://wa.me/91${String(r.phone).slice(-10)}?text=${encodeURIComponent('PBD tracking link: ' + links[r.id])}`}>WhatsApp</a> : null },
      ]} />
    </Panel>
  );
}
