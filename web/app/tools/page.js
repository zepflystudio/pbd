'use client';
// Tools & assets register: which site, who has it, issue / return / transfer / repair / lost, history.
import { useState } from 'react';
import { Page, useApp } from '@/components/AppShell';
import { Panel, Loading, Input, NumInput, Select, DataTable, Msg, Modal, useToast } from '@/components/ui';
import { get, post, put, save } from '@/lib/api';
import { useList } from '@/components/ops';
import { todayIST, dmy, cls } from '@/lib/format';

const STATUS = { available: 'खाली (Available)', issued: 'दिया हुआ', repair: 'Repair में', lost: 'खो गया', scrapped: 'Scrap' };
const KIND = { issue: 'किसी को देना (Issue)', return: 'वापस (Return)', transfer: 'दूसरी site भेजना', repair: 'Repair में भेजा', lost: 'खो गया' };

export default function ToolsPage() {
  const { role, site } = useApp();
  const toast = useToast();
  const [onlySite, setOnlySite] = useState(false);
  const [list, reload] = useList(`/api/tools${onlySite && site ? `?site_id=${site}` : ''}`);
  const [locs] = useList('/api/sites/all-locations');
  const [edit, setEdit] = useState(null);
  const [mv, setMv] = useState(null);
  const [hist, setHist] = useState(null);
  const canEdit = ['owner', 'manager', 'accountant'].includes(role);
  const canMove = ['owner', 'manager', 'munshi'].includes(role);

  async function saveTool() {
    const d = edit;
    const body = { code: d.code, name: d.name, category: d.category || null, site_id: d.site_id ? Number(d.site_id) : null, status: d.status || undefined, purchase_date: d.purchase_date || null, value: Number(d.value || 0) };
    try { d.id ? await put(`/api/tools/${d.id}`, body) : await post('/api/tools', body); toast('Save ✔'); setEdit(null); reload(); }
    catch (x) { toast(x.message, 'err', 4000); }
  }
  async function openHist(t) {
    try { setHist({ tool: t, rows: await get(`/api/tools/${t.id}/history`) }); } catch (x) { toast(x.message, 'err'); }
  }
  const e = (k) => ({ value: edit?.[k] ?? '', onChange: (ev) => setEdit({ ...edit, [k]: ev.target.value }) });

  return (
    <Page title="औज़ार और मशीन (Tools)" roles="omua" right={canEdit && <button className="pri" onClick={() => setEdit({ status: 'available', site_id: site ? String(site) : '' })}>+ नया Tool</button>}>
      <Panel title="Tools register" right={<label className="row" style={{ fontWeight: 400 }}><input type="checkbox" checked={onlySite} onChange={(ev) => setOnlySite(ev.target.checked)} /> सिर्फ़ इस site के</label>}>
        {!list ? <Loading /> : (
          <DataTable rows={list} csvName="tools" exportBase="/api/reports/tools?period=daily" columns={[
            { key: 'code', label: 'Code' }, { key: 'name', label: 'नाम' }, { key: 'category', label: 'Type' },
            { key: 'site_name', label: 'Site', render: (r) => r.site_name || '-' },
            { key: 'issued_to_name', label: 'किसके पास', render: (r) => r.issued_to_name || '-' },
            { key: 'status', label: 'Status', render: (r) => <span className={cls('tag', r.status === 'available' ? 'ok' : r.status === 'issued' ? 'warn' : 'bad')}>{STATUS[r.status] || r.status}</span>, text: (r) => r.status },
            { key: 'value', label: 'Value', money: true, total: true },
            { key: 'x', label: '', sort: false, render: (r) => (
              <span className="row">
                {canMove && <button className="sm pri" onClick={() => setMv({ tool: r, kind: r.status === 'issued' ? 'return' : 'issue', to_site_id: r.site_id ? String(r.site_id) : '', employee_id: '', date: todayIST(), note: '' })}>Action</button>}
                <button className="sm" onClick={() => openHist(r)}>History</button>
                {canEdit && <button className="sm" onClick={() => setEdit({ ...r, site_id: r.site_id ? String(r.site_id) : '' })}>Edit</button>}
              </span>
            ) },
          ]} />
        )}
      </Panel>

      {edit && (
        <Modal title={edit.id ? 'Tool बदलें' : 'नया Tool'} onClose={() => setEdit(null)} footer={<><button onClick={() => setEdit(null)}>रद्द</button><button className="pri" onClick={saveTool}>Save</button></>}>
          <div className="grid g2">
            <Input label="Code" req {...e('code')} />
            <Input label="नाम" req {...e('name')} />
            <Input label="Type / Category" {...e('category')} />
            <Select label="Site" options={(locs || []).map((l) => [String(l.id), l.name])} {...e('site_id')} />
            <Select label="Status" placeholder={null} options={Object.entries(STATUS)} {...e('status')} />
            <Input label="खरीद तारीख़" type="date" {...e('purchase_date')} />
            <NumInput label="Value (₹)" {...e('value')} />
          </div>
        </Modal>
      )}
      {mv && <MoveModal mv={mv} setMv={setMv} locs={locs || []} onDone={() => { setMv(null); reload(); }} />}
      {hist && (
        <Modal title={`History — ${hist.tool.code} ${hist.tool.name}`} onClose={() => setHist(null)} wide>
          <DataTable search={false} rows={hist.rows} columns={[
            { key: 'date', label: 'तारीख़', render: (r) => dmy(r.date) }, { key: 'kind', label: 'क्या', render: (r) => KIND[r.kind] || r.kind },
            { key: 'from_site', label: 'से' }, { key: 'to_site', label: 'को' }, { key: 'employee_name', label: 'व्यक्ति' }, { key: 'note', label: 'Note' },
          ]} />
        </Modal>
      )}
    </Page>
  );
}

function MoveModal({ mv, setMv, locs, onDone }) {
  const toast = useToast();
  const [emps] = useList('/api/labour/employees?active=true');
  const [err, setErr] = useState('');
  async function submit() {
    setErr('');
    if (mv.kind === 'issue' && !mv.employee_id) return setErr('किसको दिया — व्यक्ति चुनें');
    if (mv.kind === 'transfer' && !mv.to_site_id) return setErr('Site चुनें');
    try {
      const r = await save(`/api/tools/${mv.tool.id}/move`, { kind: mv.kind, to_site_id: mv.to_site_id ? Number(mv.to_site_id) : null, employee_id: mv.employee_id ? Number(mv.employee_id) : null, date: mv.date, note: mv.note || null });
      toast(r.queued ? 'Offline — बाद में sync होगा' : 'हो गया ✔'); onDone();
    } catch (x) { setErr(x.message); }
  }
  const s = (k) => ({ value: mv[k] ?? '', onChange: (e) => setMv({ ...mv, [k]: e.target.value }) });
  return (
    <Modal title={`${mv.tool.code} ${mv.tool.name}`} onClose={() => setMv(null)} footer={<><button onClick={() => setMv(null)}>रद्द</button><button className="pri" onClick={submit}>Save</button></>}>
      <div className="mobile-form">
        <Msg kind="err">{err}</Msg>
        <Select label="क्या करना है" placeholder={null} options={Object.entries(KIND)} {...s('kind')} />
        {(mv.kind === 'issue' || mv.kind === 'transfer' || mv.kind === 'return') && <Select label="Site" options={locs.map((l) => [String(l.id), l.name])} {...s('to_site_id')} />}
        {mv.kind === 'issue' && <Select label="किसको दिया" req options={(emps || []).map((x) => [String(x.id), x.name])} {...s('employee_id')} />}
        <Input label="तारीख़" type="date" max={todayIST()} {...s('date')} />
        <Input label="Note" {...s('note')} />
      </div>
    </Modal>
  );
}

