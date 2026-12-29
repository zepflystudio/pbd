'use client';
// One site: plan vs actual stages, money (owner/accountant), BOQ.
import { useState } from 'react';
import { Page, useApp } from '@/components/AppShell';
import { Panel, DataTable, Loading, Msg, Kpi, Bar, Modal, Input, NumInput, Select, useToast } from '@/components/ui';
import { useGet, useQueryParam, SiteForm, nz } from '@/components/fin';
import { put, post } from '@/lib/api';
import { inr, num, dmy, STAGE_LABEL } from '@/lib/format';

export default function SitePage() {
  const id = useQueryParam('id');
  if (!id) return <Loading />;
  return <SiteDetail id={id} />;
}

function SiteDetail({ id }) {
  const { role } = useApp();
  const toast = useToast();
  const [ov, reload, err] = useGet(`/api/sites/${id}/overview`);
  const [boq, reloadBoq] = useGet(`/api/sites/boq?site_id=${id}`, []);
  const [stage, setStage] = useState(null);
  const [boqEdit, setBoqEdit] = useState(null);
  const [editSite, setEditSite] = useState(false);
  if (err && !ov) return <Page title="Site"><Msg kind="err">{err}</Msg></Page>;
  if (!ov) return <Loading />;
  const { site, stages, finance } = ov;
  const delayed = stages.filter((s) => s.delay_days > 0);
  const canStage = role === 'owner' || role === 'manager';
  const canBoq = role === 'owner' || role === 'accountant';
  return (
    <Page title={`${site.name} (${site.code})`} right={role === 'owner' && <button onClick={() => setEditSite(true)}>Site बदलें</button>}>
      <div className="grid g4" style={{ marginBottom: 10 }}>
        <Kpi k="कुल काम %" v={`${ov.progress_pct}%`} />
        <Kpi k="Client" v={site.client_name || '-'} />
        <Kpi k="Plan" v={`${dmy(site.start_date) || '-'} → ${dmy(site.end_date) || '-'}`} />
        <Kpi k="GPS घेरा" v={site.lat ? `${site.radius_m} m` : 'नहीं'} />
      </div>
      {delayed.length > 0 && <div className="msg err">देरी: {delayed.map((s) => `${STAGE_LABEL[s.stage] || s.stage} ${s.delay_days} दिन`).join(', ')}</div>}
      {finance && (
        <Panel title="पैसा (Budget vs ख़र्च)">
          <div className="grid g6">
            <Kpi k="Budget" v={inr(finance.budget)} />
            <Kpi k="कुल लागत" v={inr(finance.total_cost)} />
            <Kpi k="Budget खर्च %" v={finance.budget_used_pct === null ? '-' : `${finance.budget_used_pct}%`} tone={finance.budget_used_pct > ov.progress_pct + 10 ? 'neg' : undefined} />
            <Kpi k="Bill किया" v={inr(finance.billed)} />
            <Kpi k="मिला" v={inr(finance.received)} />
            <Kpi k="फ़ायदा" v={inr(finance.profit)} tone={finance.profit >= 0 ? 'pos' : 'neg'} />
          </div>
          <div className="hint" style={{ marginTop: 6 }}>लागत: लेबर {inr(finance.labour)} · माल {inr(finance.material)} · ठेकेदार {inr(finance.contractor)} · ख़र्चे {inr(finance.expenses)}</div>
        </Panel>
      )}
      <Panel title="काम के चरण (Plan vs Actual)">
        <DataTable search={false} rows={stages} columns={[
          { key: 'stage', label: 'Stage', render: (r) => STAGE_LABEL[r.stage] || r.stage },
          { key: 'planned_start', label: 'Plan शुरू', render: (r) => dmy(r.planned_start) }, { key: 'planned_end', label: 'Plan ख़त्म', render: (r) => dmy(r.planned_end) },
          { key: 'actual_start', label: 'असल शुरू', render: (r) => dmy(r.actual_start) }, { key: 'actual_end', label: 'असल ख़त्म', render: (r) => dmy(r.actual_end) },
          { key: 'planned_pct', label: 'Plan %', n: true, render: (r) => (r.planned_pct === null ? '-' : `${r.planned_pct}%`) },
          { key: 'progress_pct', label: 'असल %', render: (r) => <div style={{ minWidth: 100 }}><Bar pct={r.progress_pct} tone={r.planned_pct !== null && Number(r.progress_pct) < r.planned_pct ? 'bad' : 'ok'} /> {num(r.progress_pct)}%</div> },
          { key: 'delay_days', label: 'देरी', n: true, render: (r) => (r.delay_days > 0 ? <b className="neg">{r.delay_days} दिन</b> : '-') },
          ...(finance ? [{ key: 'budget', label: 'Budget', money: true }] : []),
          ...(canStage ? [{ key: 'x', label: '', sort: false, render: (r) => <button className="sm" onClick={() => setStage(r)}>बदलें</button> }] : []),
        ]} />
      </Panel>
      <Panel title="BOQ (Bill of Quantities)" right={canBoq && <button className="sm pri" onClick={() => setBoqEdit('new')}>+ BOQ item</button>}>
        <DataTable rows={boq || []} columns={[
          { key: 'code', label: 'Code' }, { key: 'description', label: 'काम' }, { key: 'stage', label: 'Stage', render: (r) => STAGE_LABEL[r.stage] || r.stage || '' },
          { key: 'unit', label: 'Unit' }, { key: 'qty', label: 'BOQ qty', n: true }, { key: 'rate', label: 'Rate', money: true },
          ...(finance ? [{ key: 'amount', label: 'Amount', money: true, total: true }] : []),
          { key: 'done', label: 'नापा गया', sort: false, render: (r) => (r.done_by_unit || []).map((d) => `${num(d.qty)} ${d.unit}`).join(', ') || '-' },
          ...(canBoq ? [{ key: 'x', label: '', sort: false, render: (r) => <button className="sm" onClick={() => setBoqEdit(r)}>बदलें</button> }] : []),
        ]} />
      </Panel>
      {stage && <StageForm stage={stage} role={role} onClose={() => setStage(null)} onSaved={() => { setStage(null); toast('Save ✔'); reload(); }} />}
      {boqEdit && <BoqForm siteId={Number(id)} item={boqEdit === 'new' ? null : boqEdit} onClose={() => setBoqEdit(null)} onSaved={() => { setBoqEdit(null); toast('Save ✔'); reloadBoq(); }} />}
      {editSite && <SiteForm site={site} onClose={() => setEditSite(false)} onSaved={() => { setEditSite(false); reload(); }} />}
    </Page>
  );
}

function StageForm({ stage, role, onClose, onSaved }) {
  const owner = role === 'owner';
  const [f, setF] = useState({ planned_start: stage.planned_start || '', planned_end: stage.planned_end || '', actual_start: stage.actual_start || '', actual_end: stage.actual_end || '', progress_pct: stage.progress_pct, budget: stage.budget });
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function submit() {
    setErr('');
    const body = { actual_start: nz(f.actual_start), actual_end: nz(f.actual_end), progress_pct: Number(f.progress_pct) };
    if (owner) Object.assign(body, { planned_start: nz(f.planned_start), planned_end: nz(f.planned_end), budget: Number(f.budget) || 0 });
    try { await put(`/api/sites/stages/${stage.id}`, body); onSaved(); } catch (e) { setErr(e.message); }
  }
  return (
    <Modal title={`Stage: ${STAGE_LABEL[stage.stage] || stage.stage}`} onClose={onClose} footer={<><button onClick={onClose}>रद्द</button><button className="pri" onClick={submit}>Save</button></>}>
      <Msg kind="err">{err}</Msg>
      <div className="grid g2">
        <Input label="Plan शुरू" type="date" disabled={!owner} value={f.planned_start} onChange={set('planned_start')} />
        <Input label="Plan ख़त्म" type="date" disabled={!owner} value={f.planned_end} onChange={set('planned_end')} />
        <Input label="असल शुरू" type="date" value={f.actual_start} onChange={set('actual_start')} />
        <Input label="असल ख़त्म" type="date" value={f.actual_end} onChange={set('actual_end')} />
        <NumInput label="काम पूरा %" max="100" value={f.progress_pct} onChange={set('progress_pct')} />
        <NumInput label="Budget (₹)" disabled={!owner} value={f.budget} onChange={set('budget')} />
      </div>
      {!owner && <p className="hint">Plan और Budget सिर्फ़ Owner बदल सकते हैं।</p>}
    </Modal>
  );
}

function BoqForm({ siteId, item, onClose, onSaved }) {
  const [f, setF] = useState(item ? { code: item.code, description: item.description, stage: item.stage || '', unit: item.unit, qty: item.qty, rate: item.rate } : { code: '', description: '', stage: '', unit: 'sqm', qty: '', rate: '' });
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function submit() {
    setErr('');
    const body = { site_id: siteId, ...f, stage: nz(f.stage), qty: Number(f.qty), rate: Number(f.rate) };
    try { if (item) await put(`/api/sites/boq/${item.id}`, body); else await post('/api/sites/boq', body); onSaved(); } catch (e) { setErr(e.message); }
  }
  return (
    <Modal title={item ? 'BOQ item बदलें' : 'नया BOQ item'} onClose={onClose} footer={<><button onClick={onClose}>रद्द</button><button className="pri" onClick={submit}>Save</button></>}>
      <Msg kind="err">{err}</Msg>
      <div className="grid g2">
        <Input label="Code" req value={f.code} onChange={set('code')} />
        <Select label="Stage" value={f.stage} onChange={set('stage')} options={Object.entries(STAGE_LABEL)} />
      </div>
      <Input label="काम का विवरण" req value={f.description} onChange={set('description')} />
      <div className="grid g3">
        <Select label="Unit" req placeholder={null} value={f.unit} onChange={set('unit')} options={['sqm', 'sqft', 'cum', 'cft', 'rmt', 'rft', 'nos', 'kg', 'ton'].map((u) => [u, u])} />
        <NumInput label="Qty" req value={f.qty} onChange={set('qty')} />
        <NumInput label="Rate (₹)" req value={f.rate} onChange={set('rate')} />
      </div>
      <p className="hint">Amount (qty × rate) server लगाएगा।</p>
    </Modal>
  );
}
