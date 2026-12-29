'use client';
// नाप + calculators. All quantity/amount maths runs on the server (POST /api/measurements/calculate);
// the saved entry is recalculated by the server again from the same dimensions.
import { useEffect, useMemo, useState } from 'react';
import { Page, NeedSite, useApp } from '@/components/AppShell';
import { Panel, Loading, Msg, Select, Field, DataTable, useToast } from '@/components/ui';
import { useGet } from '@/components/fin';
import { post, save, delSafe } from '@/lib/api';
import { todayIST, inr, num, WORK_LABEL, STAGE_LABEL, EMP_TYPE, cls } from '@/lib/format';

const LEN = new Set(['L', 'W', 'H', 'B', 'D', 'T', 'length', 'jamb_depth', 'door_width']);
const LABEL = {
  L: 'लंबाई (L)', W: 'चौड़ाई (W)', H: 'ऊँचाई (H)', B: 'चौड़ाई (B)', D: 'गहराई / मोटाई (D)', T: 'दीवार मोटाई (T)', nos: 'गिनती (Nos)', length: 'सरिया लंबाई (एक)',
  faces: 'कितनी तरफ़ (Face)', jamb_depth: 'Jamb गहराई', thickness_mm: 'मोटाई (mm)', mortar_ratio: 'मसाला (1:x)', brick: 'ईंट size',
  tile_w_mm: 'Tile चौड़ाई (mm)', tile_h_mm: 'Tile लंबाई (mm)', wastage_pct: 'Wastage %', per_box: 'Tile प्रति box', door_width: 'दरवाज़े की चौड़ाई (skirting minus)',
  grade: 'Grade (मसाला)', steel_pct: 'सरिया % (optional)', member: 'हिस्सा (Member)', dia_mm: 'सरिया dia (mm)',
};
const SELECTS = {
  faces: [['1', '1 तरफ़'], ['2', '2 तरफ़']],
  mortar_ratio: [['3', '1:3'], ['4', '1:4'], ['5', '1:5'], ['6', '1:6']],
  brick: [['modular', 'Modular 190×90×90'], ['traditional', 'पुरानी 230×110×75']],
  grade: [['M5', 'M5 (1:5:10)'], ['M7_5', 'M7.5 (1:4:8)'], ['M10', 'M10 (1:3:6)'], ['M15', 'M15 (1:2:4)'], ['M20', 'M20 (1:1.5:3)'], ['M25', 'M25 (1:1:2)']],
  member: [['slab', 'Slab (छत)'], ['beam', 'Beam'], ['column', 'Column'], ['footing', 'Footing']],
  dia_mm: [6, 8, 10, 12, 16, 20, 25, 28, 32].map((d) => [String(d), `${d} mm`]),
};
const OPENINGS = new Set(['brickwork', 'plaster', 'tiles', 'flooring']);
const WORK_OF = { plaster: 'plaster', brickwork: 'chinai', tiles: 'tiles', flooring: 'flooring', concrete: 'rcc', excavation: 'khudai', shuttering: 'shuttering', steel: 'steel', generic: 'other' };
const MANUAL_UNITS = ['sqft', 'sqm', 'cft', 'cum', 'rft', 'rmt', 'nos', 'kg', 'ton'];

export default function MeasurePage() {
  return <Page title="नाप — काम की मात्रा (Measurement)" roles="omu"><NeedSite><Measure /></NeedSite></Page>;
}

function Measure() {
  const { site } = useApp();
  const toast = useToast();
  const [calcs] = useGet('/api/measurements/calculators');
  const [date, setDate] = useState(todayIST());
  const [type, setType] = useState('plaster');
  const [unitSys, setUnitSys] = useState('ft');
  const [outUnit, setOutUnit] = useState('');
  const [dims, setDims] = useState({});
  const [openings, setOpenings] = useState([]);
  const [rate, setRate] = useState('');
  const [manual, setManual] = useState({ qty: '', unit: 'sqft' });
  const [meta, setMeta] = useState({ work_type: 'plaster', stage: '', mistri_id: '', contractor_id: '', boq_item_id: '', note: '' });
  const [team, setTeam] = useState([]);
  const [res, setRes] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const [workers] = useGet(`/api/labour/attendance?site_id=${site}&date=${date}`, []);
  const [contractors] = useGet('/api/contractors', []);
  const [boq] = useGet(`/api/sites/boq?site_id=${site}`, []);
  const [list, reloadList] = useGet(`/api/measurements?site_id=${site}&from=${date}&to=${date}`, []);

  const def = type === 'manual' ? null : calcs?.[type];
  useEffect(() => { if (def) setOutUnit(def.units[0]); setRes(null); setMeta((m) => ({ ...m, work_type: WORK_OF[type] || m.work_type })); }, [type, def]);

  const present = useMemo(() => {
    const w = workers || [];
    return [...w.filter((x) => x.status === 'P' || x.status === 'H'), ...w.filter((x) => !(x.status === 'P' || x.status === 'H'))];
  }, [workers]);
  const mistris = present.filter((w) => w.type === 'mistri');

  function dimsPayload() {
    const d = {};
    for (const [k, v] of Object.entries(dims)) if (v !== '' && v !== undefined && def?.fields.includes(k)) d[k] = v;
    if (OPENINGS.has(type)) { const o = openings.filter((x) => x.w && x.h); if (o.length) d.openings = o; }
    return d;
  }

  async function preview() {
    setErr(''); setRes(null);
    try { setRes(await post('/api/measurements/calculate', { type, dims: dimsPayload(), unit: unitSys, out_unit: outUnit, rate: Number(rate) || 0 })); }
    catch (e) { setErr(e.message); }
  }

  async function submit() {
    setErr(''); setBusy(true);
    const body = {
      site_id: site, date, work_type: meta.work_type, stage: meta.stage || null, rate: Number(rate),
      mistri_id: meta.mistri_id ? Number(meta.mistri_id) : null, team, contractor_id: meta.contractor_id ? Number(meta.contractor_id) : null,
      boq_item_id: meta.boq_item_id ? Number(meta.boq_item_id) : null, note: meta.note || null,
    };
    if (type === 'manual') Object.assign(body, { calc_type: 'manual', qty: Number(manual.qty), unit: manual.unit });
    else Object.assign(body, { calc_type: type, dims: dimsPayload(), unit_system: unitSys, unit: outUnit });
    try {
      const r = await save('/api/measurements', body);
      if (r.queued) toast('Offline — phone में save, network आने पर sync होगा', 'ok', 4000);
      else toast(`Save ✔ ${num(r.qty)} ${r.unit} × ${inr(r.rate)} = ${inr(r.amount, 2)}`, 'ok', 4000);
      setRes(null); setDims({}); setOpenings([]); setManual({ ...manual, qty: '' }); setTeam([]);
      reloadList();
    } catch (e) { setErr(e.message); }
    finally { setBusy(false); }
  }

  async function remove(row) {
    if (!confirm('यह नाप हटाएँ?')) return;
    try { await delSafe(`/api/measurements/${row.id}`); toast('हटा दिया'); reloadList(); } catch (e) { toast(e.message, 'err'); }
  }

  if (!calcs) return <Loading />;
  return (
    <div className="mobile-form">
      <div className="row" style={{ marginBottom: 8 }}>
        <input type="date" value={date} max={todayIST()} onChange={(e) => setDate(e.target.value)} style={{ maxWidth: 190 }} aria-label="तारीख़" />
        {date !== todayIST() && <span className="tag warn">पुरानी तारीख़ — Owner password लगेगा</span>}
      </div>
      <Panel title="1. Calculator चुनें">
        <div className="row" style={{ gap: 4 }}>
          {Object.entries(calcs).map(([k, c]) => <button type="button" key={k} className={cls('sm', type === k && 'pri')} onClick={() => setType(k)}>{c.label}</button>)}
          <button type="button" className={cls('sm', type === 'manual' && 'pri')} onClick={() => setType('manual')}>सीधी मात्रा (Manual)</button>
        </div>
      </Panel>

      <Panel title="2. नाप भरें">
        <Msg kind="err">{err}</Msg>
        {type === 'manual' ? (
          <div className="grid g2">
            <Field label="मात्रा (Qty)" req><input type="number" inputMode="decimal" min="0" step="any" value={manual.qty} onChange={(e) => setManual({ ...manual, qty: e.target.value })} /></Field>
            <Select label="Unit" placeholder={null} value={manual.unit} onChange={(e) => setManual({ ...manual, unit: e.target.value })} options={MANUAL_UNITS.map((u) => [u, u])} />
          </div>
        ) : (
          <>
            <div className="row" style={{ marginBottom: 6 }}>
              <span>नाप किसमें:</span>
              <div className="seg">{[['ft', 'फ़ुट (ft)'], ['m', 'मीटर (m)']].map(([k, l]) => <button type="button" key={k} className={unitSys === k ? 'on' : ''} onClick={() => setUnitSys(k)}>{l}</button>)}</div>
              {unitSys === 'ft' && <span className="hint">10 फ़ुट 6 इंच = 10'6"</span>}
            </div>
            <div className="grid g3">
              {def.fields.filter((f) => f !== 'openings').map((f) => SELECTS[f] ? (
                <Select key={f} label={LABEL[f] || f} value={dims[f] ?? ''} onChange={(e) => setDims({ ...dims, [f]: e.target.value })} options={SELECTS[f]} placeholder="— default —" />
              ) : (
                <Field key={f} label={`${LABEL[f] || f}${LEN.has(f) ? ` (${unitSys})` : ''}`}>
                  <input inputMode="decimal" type={LEN.has(f) && unitSys === 'ft' ? 'text' : 'number'} step="any" min="0" value={dims[f] ?? ''} onChange={(e) => setDims({ ...dims, [f]: e.target.value })} />
                </Field>
              ))}
            </div>
            {OPENINGS.has(type) && (
              <div style={{ marginTop: 6 }}>
                <b>दरवाज़े / खिड़की (कटौती)</b> <span className="hint">IS 1200 नियम से server घटाएगा</span>
                {openings.map((o, i) => (
                  <div key={i} className="row" style={{ marginTop: 4 }}>
                    <input style={{ width: 90 }} placeholder={`चौड़ाई ${unitSys}`} value={o.w} onChange={(e) => setOpenings(openings.map((x, j) => (j === i ? { ...x, w: e.target.value } : x)))} />
                    <span>×</span>
                    <input style={{ width: 90 }} placeholder={`ऊँचाई ${unitSys}`} value={o.h} onChange={(e) => setOpenings(openings.map((x, j) => (j === i ? { ...x, h: e.target.value } : x)))} />
                    <span>Nos</span>
                    <input style={{ width: 60 }} type="number" min="1" value={o.nos} onChange={(e) => setOpenings(openings.map((x, j) => (j === i ? { ...x, nos: e.target.value } : x)))} />
                    <button type="button" className="sm bad" onClick={() => setOpenings(openings.filter((_, j) => j !== i))}>हटाएँ</button>
                  </div>
                ))}
                <button type="button" className="sm" style={{ marginTop: 4 }} onClick={() => setOpenings([...openings, { w: '', h: '', nos: 1 }])}>+ दरवाज़ा / खिड़की</button>
              </div>
            )}
            <div className="grid g2" style={{ marginTop: 6 }}>
              <Select label="नतीजा किस unit में" placeholder={null} value={outUnit} onChange={(e) => { setOutUnit(e.target.value); setRes(null); }} options={def.units.map((u) => [u, u])} />
            </div>
          </>
        )}
        <div className="grid g2">
          <Field label={`Rate (₹ प्रति ${type === 'manual' ? manual.unit : outUnit})`} req><input type="number" inputMode="decimal" min="0" step="any" value={rate} onChange={(e) => { setRate(e.target.value); setRes(null); }} /></Field>
        </div>
        {type !== 'manual' && <button type="button" className="big" onClick={preview}>हिसाब देखें</button>}
        {res && (
          <div className="msg ok" style={{ marginTop: 8 }}>
            <div style={{ fontSize: 18 }}><b>{num(res.qty, 3)} {res.unit}</b>{res.alt && <span className="muted"> ({num(res.alt.qty, 3)} {res.alt.unit})</span>} × {inr(res.rate)} = <b>{inr(res.amount, 2)}</b></div>
            {res.steps?.map((s) => <div key={s} className="hint">{s}</div>)}
            {res.materials && Object.keys(res.materials).length > 0 && (
              <div className="hint">माल अंदाज़ा: {Object.entries(res.materials).filter(([, v]) => v !== null).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v}`).join(' · ')}</div>
            )}
          </div>
        )}
      </Panel>

      <Panel title="3. किसने किया / काम">
        <div className="grid g2">
          <Select label="काम (Work type)" req placeholder={null} value={meta.work_type} onChange={(e) => setMeta({ ...meta, work_type: e.target.value })} options={Object.entries(WORK_LABEL)} />
          <Select label="Stage" value={meta.stage} onChange={(e) => setMeta({ ...meta, stage: e.target.value })} options={Object.entries(STAGE_LABEL)} />
          <Select label="मिस्त्री" value={meta.mistri_id} onChange={(e) => setMeta({ ...meta, mistri_id: e.target.value })} options={(mistris.length ? mistris : present).map((w) => [w.employee_id, `${w.name}${w.status ? ` (${w.status})` : ''}`])} />
          <Select label="ठेकेदार (अगर ठेके का काम है)" value={meta.contractor_id} onChange={(e) => setMeta({ ...meta, contractor_id: e.target.value })} options={(contractors || []).filter((c) => c.active).map((c) => [c.id, c.name])} />
          <Select label="BOQ item (client bill के लिए)" value={meta.boq_item_id} onChange={(e) => setMeta({ ...meta, boq_item_id: e.target.value })} options={(boq || []).map((b) => [b.id, `${b.code} ${b.description} (${b.unit})`])} />
          <Field label="Note"><input value={meta.note} onChange={(e) => setMeta({ ...meta, note: e.target.value })} /></Field>
        </div>
        {!meta.contractor_id && (
          <Field label="साथ में लेबर (Team) — दिहाड़ी इस काम में जुड़ेगी">
            <div className="tw" style={{ maxHeight: 220, overflowY: 'auto', padding: 4 }}>
              {present.filter((w) => String(w.employee_id) !== String(meta.mistri_id)).map((w) => (
                <label key={w.employee_id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '4px 2px', fontWeight: 400 }}>
                  <input type="checkbox" style={{ width: 22, height: 22 }} checked={team.includes(w.employee_id)} onChange={(e) => setTeam(e.target.checked ? [...team, w.employee_id] : team.filter((x) => x !== w.employee_id))} />
                  {w.name} <small className="muted">{EMP_TYPE[w.type] || w.type}{w.status ? ` · ${w.status}` : ' · हाज़िरी नहीं'}</small>
                </label>
              ))}
              {!present.length && <div className="muted">इस तारीख़ की हाज़िरी नहीं मिली</div>}
            </div>
          </Field>
        )}
      </Panel>

      <div className="stickybar">
        <button className="pri big" disabled={busy || !rate || (type === 'manual' && !manual.qty)} onClick={submit}>{busy ? 'Save हो रहा है…' : 'नाप Save करें'}</button>
      </div>

      <Panel title={`इस तारीख़ के नाप (${(list || []).length})`}>
        <DataTable search={false} rows={list || []} empty="आज कोई नाप नहीं" columns={[
          { key: 'work_type', label: 'काम', render: (r) => WORK_LABEL[r.work_type] || r.work_type },
          { key: 'qty', label: 'मात्रा', n: true, render: (r) => `${num(r.qty, 3)} ${r.unit}` },
          { key: 'rate', label: 'Rate', money: true },
          { key: 'amount', label: 'रकम', money: true, total: true },
          { key: 'mistri_name', label: 'मिस्त्री / ठेकेदार', render: (r) => r.contractor_name ? `ठेका: ${r.contractor_name}` : r.mistri_name || '-' },
          { key: 'team', label: 'Team', n: true, render: (r) => (r.team || []).length },
          { key: 'x', label: '', sort: false, render: (r) => (r.contractor_bill_id || r.ra_bill_id ? <span className="tag">Bill बना</span> : <button className="sm bad" onClick={() => remove(r)}>हटाएँ</button>) },
        ]} />
      </Panel>
    </div>
  );
}
