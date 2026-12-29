'use client';
// Material: माल आया (GRN), माल लगा (consumption), Stock, Transfer, Request, PO, GRN list, Masters.
import { useEffect, useState } from 'react';
import { Page, NeedSite, useApp } from '@/components/AppShell';
import { Panel, Loading, NumInput, Input, Select, DataTable, Msg, useToast, Tabs, Modal } from '@/components/ui';
import { save, post, put, putSafe, api } from '@/lib/api';
import { useList, PhotoButton, fileUrl } from '@/components/ops';
import { todayIST, inr, num, dmy, dt, STAGE_LABEL, cls } from '@/lib/format';

const MAT_UNITS = ['bag', 'bora', 'ton', 'kg', 'cft', 'cum', 'nag', 'sqft', 'rft', 'ltr', 'trolley', 'brass', 'piece', 'box', 'meter'];
const GST = [0, 5, 12, 18, 28];
const FIN = ['owner', 'accountant'];

export default function MaterialPage() {
  const { role } = useApp();
  const [tab, setTab] = useState('in');
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab');
    if (t) setTab(t);
  }, []);
  const change = (t) => { setTab(t); window.history.replaceState(null, '', `?tab=${t}`); };
  const tabs = [['in', 'माल आया'], ['use', 'माल लगा'], ['stock', 'कितना बचा'], ['transfer', 'दूसरी Site भेजें'], ['request', 'माल की माँग'], ['po', 'खरीद Order (PO)'], ['grn', 'आए माल की सूची']];
  if (FIN.includes(role)) tabs.push(['master', 'माल और सप्लायर की सूची']);
  return (
    <Page title="माल और Stock (Material)" roles="omua">
      <Tabs tabs={tabs} value={tab} onChange={change} />
      {tab === 'master' ? <Masters /> : (
        <NeedSite>
          {tab === 'in' && <GrnForm />}
          {tab === 'use' && <UseForm />}
          {tab === 'stock' && <Stock />}
          {tab === 'transfer' && <Transfers />}
          {tab === 'request' && <Requests />}
          {tab === 'po' && <POs />}
          {tab === 'grn' && <GrnList />}
        </NeedSite>
      )}
    </Page>
  );
}

const matOptions = (mats) => (mats || []).filter((m) => m.active !== false).map((m) => [m.id, `${m.name} (${m.unit})`]);

// ---------------------------------------------------------------- GRN (material in)
function GrnForm() {
  const { site, me, online } = useApp();
  const toast = useToast();
  const [mats] = useList('/api/material/materials');
  const [vendors] = useList('/api/material/vendors');
  const blankItem = { material_id: '', qty: '', rate: '', gst_rate: '' };
  const blank = { vendor_id: '', challan_no: '', bill_no: '', vehicle_no: '', date: todayIST(), note: '', photo_id: null, items: [{ ...blankItem }] };
  const [f, setF] = useState(blank);
  const [err, setErr] = useState('');
  const [warn, setWarn] = useState([]);
  const [busy, setBusy] = useState(false);
  const [reading, setReading] = useState(false);
  const [result, setResult] = useState(null);

  const setItem = (i, patch) => setF((x) => ({ ...x, items: x.items.map((it, j) => (j === i ? { ...it, ...patch } : it)) }));
  const pickMat = (i, id) => {
    const m = (mats || []).find((x) => String(x.id) === String(id));
    setItem(i, { material_id: id, rate: m && !f.items[i].rate ? String(m.last_rate || '') : f.items[i].rate, gst_rate: m ? String(m.gst_rate) : '' });
  };

  async function readBill(file) {
    if (!file) return;
    setReading(true); setErr(''); setWarn([]);
    try {
      const fd = new FormData(); fd.append('file', file); fd.append('site_id', String(site));
      const r = await api('/api/ai/read-bill', { method: 'POST', form: fd });
      const s = r.suggestion || {};
      setF((x) => ({
        ...x, photo_id: r.photo_id, date: s.date || x.date, vendor_id: s.vendor_id ? String(s.vendor_id) : x.vendor_id,
        bill_no: s.bill_no || x.bill_no, challan_no: s.challan_no || x.challan_no, vehicle_no: s.vehicle_no || x.vehicle_no,
        items: (s.items || []).length ? s.items.map((it) => ({ material_id: it.material_id ? String(it.material_id) : '', qty: it.qty ?? '', rate: it.rate ?? '', gst_rate: String(it.gst_rate ?? ''), read_name: it.read_name })) : x.items,
      }));
      setWarn([...(r.warnings || []), 'AI ने bill पढ़ा है — हर line ध्यान से check करें, फिर Save करें।']);
    } catch (x) { setErr(x.message); }
    finally { setReading(false); }
  }

  async function submit(e) {
    e.preventDefault();
    setErr(''); setResult(null);
    const items = f.items.filter((it) => it.material_id || it.qty);
    if (!items.length) return setErr('कम से कम एक item भरें');
    for (const it of items) if (!it.material_id || !(Number(it.qty) > 0) || it.rate === '' || Number(it.rate) < 0) return setErr('हर item में material, qty और rate भरें');
    setBusy(true);
    try {
      const body = {
        site_id: site, date: f.date, vendor_id: f.vendor_id ? Number(f.vendor_id) : null, challan_no: f.challan_no || null, bill_no: f.bill_no || null,
        vehicle_no: f.vehicle_no || null, note: f.note || null, photo_id: f.photo_id || null,
        items: items.map((it) => ({ material_id: Number(it.material_id), qty: Number(it.qty), rate: Number(it.rate), ...(it.gst_rate !== '' ? { gst_rate: Number(it.gst_rate) } : {}) })),
      };
      const r = await save('/api/material/grn', body);
      if (r.queued) toast('Offline — phone में save, बाद में sync होगा', 'ok', 3500);
      else { setResult(r); toast(`${r.grn_no} Save ✔`); }
      setF({ ...blank, date: f.date }); setWarn([]);
    } catch (x) { setErr(x.message); }
    finally { setBusy(false); }
  }

  if (!mats || !vendors) return <Loading />;
  return (
    <Panel title="माल आया — GRN / Challan" className="mobile-form">
      <form onSubmit={submit}>
        <Msg kind="err">{err}</Msg>
        {warn.map((w) => <div key={w} className="msg warn">{w}</div>)}
        {me.ai && online && (
          <div className="row" style={{ marginBottom: 8 }}>
            <label className="btn pri" style={{ cursor: 'pointer' }}>
              {reading ? 'Bill पढ़ा जा रहा है…' : 'Bill photo से भरें (AI)'}
              <input type="file" accept="image/*" capture="environment" style={{ display: 'none' }} disabled={reading} onChange={(e) => { const x = e.target.files?.[0]; e.target.value = ''; readBill(x); }} />
            </label>
            <span className="hint">AI सिर्फ़ सुझाव देगा, हिसाब system करेगा</span>
          </div>
        )}
        <div className="grid g2">
          <Select label="Vendor (सप्लायर)" value={f.vendor_id} onChange={(e) => setF({ ...f, vendor_id: e.target.value })} options={vendors.filter((v) => v.active !== false).map((v) => [v.id, v.name])} placeholder="— बिना vendor / नकद —" />
          <Input label="तारीख़" type="date" max={todayIST()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
          <Input label="Challan नं." value={f.challan_no} onChange={(e) => setF({ ...f, challan_no: e.target.value })} />
          <Input label="Bill नं." value={f.bill_no} onChange={(e) => setF({ ...f, bill_no: e.target.value })} />
          <Input label="गाड़ी नं." value={f.vehicle_no} onChange={(e) => setF({ ...f, vehicle_no: e.target.value })} />
        </div>
        <h3>Items</h3>
        {f.items.map((it, i) => (
          <div key={i} className="panel" style={{ marginBottom: 6 }}>
            <div className="pb">
              {it.read_name && <div className="hint">Bill पर लिखा: {it.read_name}</div>}
              <Select label={`Material ${i + 1}`} req value={it.material_id} onChange={(e) => pickMat(i, e.target.value)} options={matOptions(mats)} />
              <div className="grid g3">
                <NumInput label="Qty" req value={it.qty} onChange={(e) => setItem(i, { qty: e.target.value })} />
                <NumInput label="Rate (₹)" req value={it.rate} onChange={(e) => setItem(i, { rate: e.target.value })} />
                <Select label="GST %" placeholder="Default" value={it.gst_rate} onChange={(e) => setItem(i, { gst_rate: e.target.value })} options={GST.map((g) => [String(g), `${g}%`])} />
              </div>
              {f.items.length > 1 && <button type="button" className="sm bad" onClick={() => setF((x) => ({ ...x, items: x.items.filter((_, j) => j !== i) }))}>यह item हटाएँ</button>}
            </div>
          </div>
        ))}
        <button type="button" onClick={() => setF((x) => ({ ...x, items: [...x.items, { ...blankItem }] }))}>+ और item</button>
        <div className="row" style={{ margin: '8px 0' }}>
          {online ? <PhotoButton label="Challan / Bill फोटो" site_id={site} entity="grn" onUploaded={(r) => setF((x) => ({ ...x, photo_id: r.id }))} /> : <span className="tag warn">Offline — photo बाद में</span>}
          {f.photo_id && <a href={fileUrl(f.photo_id)} target="_blank" rel="noreferrer">Photo लगी ✔</a>}
        </div>
        <Input label="Note" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
        {f.date !== todayIST() && <div className="msg warn">पुरानी तारीख़ — Owner password लगेगा</div>}
        <button className="pri big" disabled={busy}>{busy ? 'Save हो रहा है…' : 'GRN Save करें'}</button>
      </form>
      {result && (
        <div className="msg ok" style={{ marginTop: 8 }}>
          <b>{result.grn_no}</b> — Taxable {inr(result.subtotal, 2)} · CGST {inr(result.cgst, 2)} · SGST {inr(result.sgst, 2)} · IGST {inr(result.igst, 2)} · Total <b>{inr(result.total, 2)}</b> (server हिसाब)
        </div>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------- consumption
function UseForm() {
  const { site } = useApp();
  const toast = useToast();
  const [mats] = useList('/api/material/materials');
  const [stock, reloadStock] = useList(`/api/material/stock?site_id=${site}`);
  const blank = { material_id: '', qty: '', stage: '', note: '', date: todayIST() };
  const [f, setF] = useState(blank);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const bal = (stock || []).find((s) => String(s.material_id) === String(f.material_id));

  async function submit(e) {
    e.preventDefault();
    setErr('');
    if (!f.material_id) return setErr('Material चुनें');
    if (!(Number(f.qty) > 0)) return setErr('Qty सही भरें');
    setBusy(true);
    try {
      const r = await save('/api/material/consume', { site_id: site, date: f.date, material_id: Number(f.material_id), qty: Number(f.qty), stage: f.stage || null, note: f.note || null });
      toast(r.queued ? 'Offline — phone में save, बाद में sync होगा' : 'Save ✔', 'ok', 3500);
      setF({ ...blank, date: f.date, stage: f.stage });
      if (!r.queued) reloadStock();
    } catch (x) { setErr(x.message); }
    finally { setBusy(false); }
  }
  if (!mats) return <Loading />;
  return (
    <Panel title="माल लगा (Consumption)" className="mobile-form">
      <form onSubmit={submit}>
        <Msg kind="err">{err}</Msg>
        <Select label="Material" req value={f.material_id} onChange={(e) => setF({ ...f, material_id: e.target.value })} options={matOptions(mats)} />
        {f.material_id && <div className="msg info">अभी Stock: <b>{bal ? `${num(bal.balance, 3)} ${bal.unit}` : '0'}</b></div>}
        <div className="grid g2">
          <NumInput label="कितना लगा (Qty)" req value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} />
          <Input label="तारीख़" type="date" max={todayIST()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} />
        </div>
        <Select label="किस काम में (Stage)" value={f.stage} onChange={(e) => setF({ ...f, stage: e.target.value })} options={Object.entries(STAGE_LABEL)} />
        <Input label="Note" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
        {f.date !== todayIST() && <div className="msg warn">पुरानी तारीख़ — Owner password लगेगा</div>}
        <button className="pri big" disabled={busy}>{busy ? 'Save हो रहा है…' : 'Save करें'}</button>
      </form>
    </Panel>
  );
}

// ---------------------------------------------------------------- stock
function Stock() {
  const { site, role } = useApp();
  const toast = useToast();
  const [rows, reload] = useList(`/api/material/stock?site_id=${site}`);
  const canPo = ['owner', 'accountant', 'manager'].includes(role);
  async function draft() {
    try {
      const r = await post('/api/material/low-stock/draft-po', { site_id: site });
      toast(r.created?.length ? `${r.created.length} Draft PO बने — PO tab में approve करें` : r.message || 'कोई PO नहीं बना', 'ok', 4000);
    } catch (x) { toast(x.message, 'err', 4000); }
  }
  return (
    <Panel title="Stock (इस site का)" right={<>{canPo && <button className="sm pri" onClick={draft}>कम माल का Draft PO बनाएँ</button>}<button className="sm" onClick={reload}>Refresh</button></>}>
      {!rows ? <Loading /> : (
        <DataTable rows={rows.map((r) => ({ ...r, id: r.material_id }))} csvName="stock" exportBase={`/api/reports/stock?period=daily&site_id=${site}`} rowClass={(r) => (r.low ? 'neg' : undefined)} columns={[
          { key: 'name', label: 'Material' },
          { key: 'balance', label: 'बचा', n: true, render: (r) => `${num(r.balance, 3)} ${r.unit}` },
          { key: 'min_stock', label: 'Min', n: true },
          { key: 'avg_daily_use', label: 'रोज़ खपत (14 दिन)', n: true, render: (r) => num(r.avg_daily_use, 2) },
          { key: 'days_left', label: 'कितने दिन चलेगा', n: true, render: (r) => (r.days_left === null ? '-' : r.days_left) },
          { key: 'low', label: 'Status', render: (r) => (r.low ? <span className="tag bad">कम है</span> : <span className="tag ok">ठीक</span>), text: (r) => (r.low ? 'low' : 'ok') },
        ]} />
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------- transfers
function Transfers() {
  const { site, me, role } = useApp();
  const toast = useToast();
  const [locs] = useList('/api/sites/all-locations');
  const [mats] = useList('/api/material/materials');
  const [list, reload] = useList('/api/material/transfers');
  const blank = { from_site_id: String(site), to_site_id: '', material_id: '', qty: '', note: '' };
  const [f, setF] = useState(blank);
  const [err, setErr] = useState('');
  const mine = (id) => role === 'owner' || role === 'accountant' || me.sites.some((s) => s.id === id);

  async function submit(e) {
    e.preventDefault(); setErr('');
    if (!f.from_site_id || !f.to_site_id || !f.material_id || !(Number(f.qty) > 0)) return setErr('सब भरें');
    if (f.from_site_id === f.to_site_id) return setErr('दोनों site अलग होनी चाहिए');
    try {
      const r = await save('/api/material/transfers', { from_site_id: Number(f.from_site_id), to_site_id: Number(f.to_site_id), material_id: Number(f.material_id), qty: Number(f.qty), date: todayIST(), note: f.note || null });
      toast(r.queued ? 'Offline — बाद में sync होगा' : 'Transfer बना — भेजने वाली site Dispatch करे', 'ok', 4000);
      setF(blank); if (!r.queued) reload();
    } catch (x) { setErr(x.message); }
  }
  async function act(t, action) {
    try {
      let body = {};
      if (action === 'receive') {
        const q = window.prompt(`कितना माल मिला? (भेजा: ${t.qty} ${t.unit})`, String(t.qty));
        if (q === null) return;
        body = { received_qty: Number(q) };
      }
      if (action === 'cancel' && !confirm('Transfer cancel करें?')) return;
      await post(`/api/material/transfers/${t.id}/${action}`, body);
      toast('हो गया ✔'); reload();
    } catch (x) { toast(x.message, 'err', 4000); }
  }
  if (!locs || !mats) return <Loading />;
  const locOpts = locs.map((l) => [String(l.id), l.name]);
  return (
    <div>
      <Panel title="नया Transfer (site से site)" className="mobile-form">
        <form onSubmit={submit}>
          <Msg kind="err">{err}</Msg>
          <div className="grid g2">
            <Select label="कहाँ से (भेजने वाली)" req value={f.from_site_id} onChange={(e) => setF({ ...f, from_site_id: e.target.value })} options={locOpts} />
            <Select label="कहाँ (लेने वाली)" req value={f.to_site_id} onChange={(e) => setF({ ...f, to_site_id: e.target.value })} options={locOpts} />
          </div>
          <Select label="Material" req value={f.material_id} onChange={(e) => setF({ ...f, material_id: e.target.value })} options={matOptions(mats)} />
          <NumInput label="Qty" req value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} />
          <Input label="Note" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
          <button className="pri big">Transfer बनाएँ</button>
          <p className="hint">भेजने वाली site "Dispatch" करेगी, फिर लेने वाली site का दूसरा व्यक्ति "Receive" करेगा — दोनों की पुष्टि ज़रूरी।</p>
        </form>
      </Panel>
      <Panel title="Transfers">
        {!list ? <Loading /> : (
          <DataTable rows={list} csvName="transfers" columns={[
            { key: 'date', label: 'तारीख़', render: (r) => dmy(r.date) },
            { key: 'material_name', label: 'Material' },
            { key: 'qty', label: 'Qty', n: true, render: (r) => `${num(r.qty, 3)} ${r.unit}` },
            { key: 'from_site', label: 'से' }, { key: 'to_site', label: 'को' },
            { key: 'status', label: 'Status', render: (r) => <span className={cls('tag', r.status === 'received' ? 'ok' : r.status === 'cancelled' ? 'bad' : 'warn')}>{{ requested: 'बना', dispatched: 'भेजा गया', received: 'मिल गया', cancelled: 'रद्द' }[r.status]}</span> },
            { key: 'received_qty', label: 'मिला', n: true, render: (r) => (r.received_qty === null ? '-' : num(r.received_qty, 3)) },
            { key: 'who', label: 'भेजा / लिया', render: (r) => `${r.dispatched_by_name || '-'} / ${r.received_by_name || '-'}` },
            { key: 'x', label: '', sort: false, render: (r) => (
              <span className="row">
                {r.status === 'requested' && mine(r.from_site_id) && <button className="sm pri" onClick={() => act(r, 'dispatch')}>Dispatch</button>}
                {r.status === 'dispatched' && mine(r.to_site_id) && <button className="sm ok" onClick={() => act(r, 'receive')}>Receive</button>}
                {r.status === 'requested' && <button className="sm bad" onClick={() => act(r, 'cancel')}>Cancel</button>}
              </span>
            ) },
          ]} />
        )}
      </Panel>
    </div>
  );
}

// ---------------------------------------------------------------- requests
function Requests() {
  const { site, role } = useApp();
  const toast = useToast();
  const [mats] = useList('/api/material/materials');
  const [list, reload] = useList(`/api/material/requests?site_id=${site}`);
  const blank = { material_id: '', qty: '', needed_by: '', note: '' };
  const [f, setF] = useState(blank);
  const [err, setErr] = useState('');
  const canApprove = FIN.includes(role);
  const canCreate = ['owner', 'manager', 'munshi'].includes(role);

  async function submit(e) {
    e.preventDefault(); setErr('');
    if (!f.material_id || !(Number(f.qty) > 0)) return setErr('Material और qty भरें');
    try {
      const r = await save('/api/material/requests', { site_id: site, material_id: Number(f.material_id), qty: Number(f.qty), needed_by: f.needed_by || null, note: f.note || null });
      toast(r.queued ? 'Offline — बाद में sync होगा' : 'माँग भेज दी ✔', 'ok'); setF(blank); if (!r.queued) reload();
    } catch (x) { setErr(x.message); }
  }
  async function setStatus(r, status) {
    try { await putSafe(`/api/material/requests/${r.id}`, { status }); reload(); } catch (x) { toast(x.message, 'err', 4000); }
  }
  return (
    <div>
      {canCreate && mats && (
        <Panel title="माल की माँग (Request)" className="mobile-form">
          <form onSubmit={submit}>
            <Msg kind="err">{err}</Msg>
            <Select label="Material" req value={f.material_id} onChange={(e) => setF({ ...f, material_id: e.target.value })} options={matOptions(mats)} />
            <div className="grid g2">
              <NumInput label="Qty" req value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} />
              <Input label="कब तक चाहिए" type="date" value={f.needed_by} onChange={(e) => setF({ ...f, needed_by: e.target.value })} />
            </div>
            <Input label="Note" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
            <button className="pri big">माँग भेजें</button>
          </form>
        </Panel>
      )}
      <Panel title="माँगें">
        {!list ? <Loading /> : (
          <DataTable rows={list} csvName="requests" columns={[
            { key: 'created_at', label: 'कब', render: (r) => dt(r.created_at) },
            { key: 'material_name', label: 'Material' },
            { key: 'qty', label: 'Qty', n: true, render: (r) => `${num(r.qty, 3)} ${r.unit}` },
            { key: 'needed_by', label: 'कब तक', render: (r) => dmy(r.needed_by) },
            { key: 'note', label: 'Note' },
            { key: 'status', label: 'Status', render: (r) => <span className={cls('tag', r.status === 'approved' || r.status === 'fulfilled' ? 'ok' : r.status === 'rejected' ? 'bad' : 'warn')}>{r.status}</span> },
            { key: 'x', label: '', sort: false, render: (r) => (canApprove && r.status === 'open' ? (
              <span className="row"><button className="sm ok" onClick={() => setStatus(r, 'approved')}>Approve</button><button className="sm bad" onClick={() => setStatus(r, 'rejected')}>Reject</button></span>
            ) : canApprove && r.status === 'approved' ? <button className="sm" onClick={() => setStatus(r, 'ordered')}>Ordered</button> : null) },
          ]} />
        )}
      </Panel>
    </div>
  );
}

// ---------------------------------------------------------------- purchase orders
function POs() {
  const { site, role } = useApp();
  const toast = useToast();
  const [list, reload] = useList('/api/material/po');
  const [mats] = useList('/api/material/materials');
  const [vendors] = useList('/api/material/vendors');
  const [show, setShow] = useState(null);
  const [create, setCreate] = useState(false);
  const canApprove = FIN.includes(role);
  const canCreate = ['owner', 'accountant', 'manager'].includes(role);
  async function act(po, a) {
    if (a === 'cancel' && !confirm(`${po.po_no} cancel करें?`)) return;
    try { await post(`/api/material/po/${po.id}/${a}`, {}); toast('हो गया ✔'); reload(); } catch (x) { toast(x.message, 'err', 4000); }
  }
  const rows = (list || []).filter((p) => p.site_id === site);
  return (
    <Panel title="Purchase Orders (PO)" right={canCreate && <button className="sm pri" onClick={() => setCreate(true)}>+ नया PO</button>}>
      {!list ? <Loading /> : (
        <DataTable rows={rows} csvName="po" onRow={setShow} columns={[
          { key: 'po_no', label: 'PO नं.' }, { key: 'date', label: 'तारीख़', render: (r) => dmy(r.date) },
          { key: 'vendor_name', label: 'Vendor', render: (r) => r.vendor_name || '-' },
          { key: 'items', label: 'Items', sort: false, render: (r) => r.items.map((i) => `${i.name} ${num(i.qty)} ${i.unit}`).join(', '), text: (r) => r.items.map((i) => i.name).join(' ') },
          { key: 'total', label: 'Total', money: true },
          { key: 'status', label: 'Status', render: (r) => <span className={cls('tag', r.status === 'approved' || r.status === 'received' ? 'ok' : r.status === 'cancelled' ? 'bad' : 'warn')}>{r.status}{r.auto ? ' (auto)' : ''}</span> },
          { key: 'x', label: '', sort: false, render: (r) => (canApprove ? (
            <span className="row" onClick={(e) => e.stopPropagation()}>
              {r.status === 'draft' && <button className="sm ok" onClick={() => act(r, 'approve')}>Approve</button>}
              {['draft', 'approved'].includes(r.status) && <button className="sm bad" onClick={() => act(r, 'cancel')}>Cancel</button>}
            </span>
          ) : null) },
        ]} />
      )}
      {show && (
        <Modal title={`${show.po_no} — ${show.vendor_name || 'बिना vendor'}`} onClose={() => setShow(null)} wide>
          <DataTable search={false} rows={show.items} columns={[
            { key: 'name', label: 'Material' }, { key: 'qty', label: 'Qty', n: true }, { key: 'unit', label: 'Unit' }, { key: 'rate', label: 'Rate', money: true },
            { key: 'gst_rate', label: 'GST %', n: true }, { key: 'amount', label: 'Amount', money: true }, { key: 'received_qty', label: 'मिला', n: true },
          ]} />
          <div className="kv" style={{ marginTop: 8 }}><b>Subtotal</b><span>{inr(show.subtotal, 2)}</span><b>GST</b><span>{inr(show.gst, 2)}</span><b>Total</b><span><b>{inr(show.total, 2)}</b></span><b>Note</b><span>{show.note || '-'}</span></div>
        </Modal>
      )}
      {create && mats && vendors && <PoCreate site={site} mats={mats} vendors={vendors} onClose={() => setCreate(false)} onSaved={() => { setCreate(false); reload(); }} />}
    </Panel>
  );
}

function PoCreate({ site, mats, vendors, onClose, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState({ vendor_id: '', note: '', items: [{ material_id: '', qty: '', rate: '' }] });
  const [err, setErr] = useState('');
  const setItem = (i, p) => setF((x) => ({ ...x, items: x.items.map((it, j) => (j === i ? { ...it, ...p } : it)) }));
  async function submit() {
    setErr('');
    const items = f.items.filter((i) => i.material_id);
    if (!items.length || items.some((i) => !(Number(i.qty) > 0) || i.rate === '')) return setErr('हर item में qty और rate भरें');
    try {
      const r = await post('/api/material/po', { site_id: site, date: todayIST(), vendor_id: f.vendor_id ? Number(f.vendor_id) : null, note: f.note || null, items: items.map((i) => ({ material_id: Number(i.material_id), qty: Number(i.qty), rate: Number(i.rate) })) });
      toast(`${r.po_no} बना — Total ${inr(r.total, 2)}`); onSaved();
    } catch (x) { setErr(x.message); }
  }
  return (
    <Modal title="नया PO (Draft)" onClose={onClose} wide footer={<><button onClick={onClose}>रद्द</button><button className="pri" onClick={submit}>Save</button></>}>
      <Msg kind="err">{err}</Msg>
      <Select label="Vendor" value={f.vendor_id} onChange={(e) => setF({ ...f, vendor_id: e.target.value })} options={vendors.map((v) => [v.id, v.name])} />
      {f.items.map((it, i) => (
        <div key={i} className="grid g3">
          <Select label="Material" value={it.material_id} onChange={(e) => { const m = mats.find((x) => String(x.id) === e.target.value); setItem(i, { material_id: e.target.value, rate: it.rate || String(m?.last_rate || '') }); }} options={matOptions(mats)} />
          <NumInput label="Qty" value={it.qty} onChange={(e) => setItem(i, { qty: e.target.value })} />
          <NumInput label="Rate" value={it.rate} onChange={(e) => setItem(i, { rate: e.target.value })} />
        </div>
      ))}
      <button type="button" onClick={() => setF((x) => ({ ...x, items: [...x.items, { material_id: '', qty: '', rate: '' }] }))}>+ item</button>
      <Input label="Note" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
    </Modal>
  );
}

// ---------------------------------------------------------------- GRN list
function GrnList() {
  const { site } = useApp();
  const [list] = useList(`/api/material/grn?site_id=${site}`);
  const [show, setShow] = useState(null);
  return (
    <Panel title="GRN list (माल आया)">
      {!list ? <Loading /> : (
        <DataTable rows={list} csvName="grn" onRow={setShow} exportBase={`/api/reports/material_in?period=monthly&site_id=${site}`} columns={[
          { key: 'grn_no', label: 'GRN' }, { key: 'date', label: 'तारीख़', render: (r) => dmy(r.date) },
          { key: 'vendor_name', label: 'Vendor', render: (r) => r.vendor_name || '-' },
          { key: 'challan_no', label: 'Challan' }, { key: 'bill_no', label: 'Bill' },
          { key: 'subtotal', label: 'Taxable', money: true, total: true },
          { key: 'total', label: 'Total (GST सहित)', money: true, total: true },
          { key: 'payment_status', label: 'Payment', render: (r) => <span className={cls('tag', r.payment_status === 'paid' ? 'ok' : 'warn')}>{r.payment_status}</span> },
          { key: 'photo_id', label: 'Photo', sort: false, render: (r) => (r.photo_id ? <a href={fileUrl(r.photo_id)} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>देखें</a> : '') },
        ]} />
      )}
      {show && (
        <Modal title={`${show.grn_no} — ${show.vendor_name || ''}`} onClose={() => setShow(null)} wide>
          <DataTable search={false} rows={show.items} columns={[
            { key: 'name', label: 'Material' }, { key: 'qty', label: 'Qty', n: true }, { key: 'unit', label: 'Unit' }, { key: 'rate', label: 'Rate', money: true },
            { key: 'gst_rate', label: 'GST %', n: true }, { key: 'amount', label: 'Amount', money: true }, { key: 'gst_amount', label: 'GST', money: true },
          ]} />
          <div className="kv" style={{ marginTop: 8 }}>
            <b>Taxable</b><span>{inr(show.subtotal, 2)}</span><b>CGST</b><span>{inr(show.cgst, 2)}</span><b>SGST</b><span>{inr(show.sgst, 2)}</span><b>IGST</b><span>{inr(show.igst, 2)}</span><b>Total</b><span><b>{inr(show.total, 2)}</b></span><b>गाड़ी</b><span>{show.vehicle_no || '-'}</span>
          </div>
        </Modal>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------- masters (owner / accountant)
function Masters() {
  const toast = useToast();
  const [mats, reloadMats] = useList('/api/material/materials');
  const [vendors, reloadVendors] = useList('/api/material/vendors');
  const [editM, setEditM] = useState(null);
  const [editV, setEditV] = useState(null);

  async function saveMat() {
    const d = { ...editM };
    const body = { name: d.name, unit: d.unit, category: d.category || null, hsn: d.hsn || null, gst_rate: Number(d.gst_rate || 0), min_stock: Number(d.min_stock || 0), reorder_qty: Number(d.reorder_qty || 0), last_rate: Number(d.last_rate || 0), preferred_vendor_id: d.preferred_vendor_id ? Number(d.preferred_vendor_id) : null };
    try { d.id ? await put(`/api/material/materials/${d.id}`, body) : await post('/api/material/materials', body); toast('Save ✔'); setEditM(null); reloadMats(); }
    catch (x) { toast(x.message, 'err', 4000); }
  }
  async function saveVendor() {
    const d = { ...editV };
    const body = { name: d.name, phone: d.phone || null, gstin: d.gstin ? d.gstin.toUpperCase() : null, state_code: d.state_code || undefined, address: d.address || null };
    try { d.id ? await put(`/api/material/vendors/${d.id}`, body) : await post('/api/material/vendors', body); toast('Save ✔'); setEditV(null); reloadVendors(); }
    catch (x) { toast(x.message, 'err', 4000); }
  }
  const m = (k) => ({ value: editM?.[k] ?? '', onChange: (e) => setEditM({ ...editM, [k]: e.target.value }) });
  const v = (k) => ({ value: editV?.[k] ?? '', onChange: (e) => setEditV({ ...editV, [k]: e.target.value }) });
  return (
    <div>
      <Panel title="Material master" right={<button className="sm pri" onClick={() => setEditM({ unit: 'bag', gst_rate: '18' })}>+ Material</button>}>
        {!mats ? <Loading /> : (
          <DataTable rows={mats} csvName="materials" onRow={(r) => setEditM({ ...r, gst_rate: String(r.gst_rate), preferred_vendor_id: r.preferred_vendor_id ? String(r.preferred_vendor_id) : '' })} columns={[
            { key: 'name', label: 'नाम' }, { key: 'unit', label: 'Unit' }, { key: 'category', label: 'Category' }, { key: 'hsn', label: 'HSN' },
            { key: 'gst_rate', label: 'GST %', n: true }, { key: 'min_stock', label: 'Min stock', n: true }, { key: 'reorder_qty', label: 'Reorder qty', n: true }, { key: 'last_rate', label: 'पिछला rate', money: true },
          ]} />
        )}
      </Panel>
      <Panel title="Vendors (सप्लायर)" right={<button className="sm pri" onClick={() => setEditV({})}>+ Vendor</button>}>
        {!vendors ? <Loading /> : (
          <DataTable rows={vendors} csvName="vendors" onRow={(r) => setEditV({ ...r })} columns={[
            { key: 'name', label: 'नाम' }, { key: 'phone', label: 'Phone' }, { key: 'gstin', label: 'GSTIN' }, { key: 'state_code', label: 'State' }, { key: 'address', label: 'पता' },
          ]} />
        )}
      </Panel>
      {editM && (
        <Modal title={editM.id ? 'Material बदलें' : 'नया Material'} onClose={() => setEditM(null)} footer={<><button onClick={() => setEditM(null)}>रद्द</button><button className="pri" onClick={saveMat}>Save</button></>}>
          <Input label="नाम" req {...m('name')} />
          <div className="grid g2">
            <Select label="Unit" req placeholder={null} options={MAT_UNITS.map((u) => [u, u])} {...m('unit')} />
            <Select label="GST %" placeholder={null} options={GST.map((g) => [String(g), `${g}%`])} {...m('gst_rate')} />
            <Input label="Category" {...m('category')} />
            <Input label="HSN" {...m('hsn')} />
            <NumInput label="Min stock (alert)" {...m('min_stock')} />
            <NumInput label="Reorder qty" {...m('reorder_qty')} />
            <NumInput label="पिछला rate" {...m('last_rate')} />
            <Select label="पसंदीदा vendor" options={(vendors || []).map((x) => [String(x.id), x.name])} {...m('preferred_vendor_id')} />
          </div>
        </Modal>
      )}
      {editV && (
        <Modal title={editV.id ? 'Vendor बदलें' : 'नया Vendor'} onClose={() => setEditV(null)} footer={<><button onClick={() => setEditV(null)}>रद्द</button><button className="pri" onClick={saveVendor}>Save</button></>}>
          <Input label="नाम" req {...v('name')} />
          <div className="grid g2">
            <Input label="Phone" inputMode="tel" {...v('phone')} />
            <Input label="GSTIN" hint="15 अक्षर — check digit जाँचा जाएगा" {...v('gstin')} />
            <Input label="State code" hint="Uttarakhand = 05" {...v('state_code')} />
          </div>
          <Input label="पता" {...v('address')} />
        </Modal>
      )}
    </div>
  );
}
