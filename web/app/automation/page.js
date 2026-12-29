'use client';
// No-code "अगर ___ तो ___" automation rule builder (owner only).
import { useEffect, useRef, useState } from 'react';
import { Page } from '@/components/AppShell';
import { Panel, DataTable, Tabs, Loading, Msg, Modal, Input, Select, useToast } from '@/components/ui';
import { get, post, put, del } from '@/lib/api';
import { dt } from '@/lib/format';
import { ContactPicker } from '@/components/control';

const PARAM_LABEL = {
  count: 'कितनी बार', days: 'पिछले कितने दिन', min_late_minutes: 'कम से कम कितने मिनट late', min: 'कम से कम आदमी', after_time: 'इस समय के बाद (HH:MM)',
  party: 'किसका', amount: '₹ रकम', margin_pct: 'काम % से कितना % ज़्यादा खर्च', kinds: 'कौनसी entry', at_time: 'किस समय (HH:MM)',
};
const ACTION_LABEL = { whatsapp: 'WhatsApp message', alert: 'App में Alert', reminder: 'Reminder बनाएँ' };

export default function AutomationPage() {
  const [tab, setTab] = useState('rules');
  const [cat, setCat] = useState(null);
  const [rules, setRules] = useState(null);
  const [edit, setEdit] = useState(null);
  const [test, setTest] = useState(null);
  const toast = useToast();
  const load = () => get('/api/automation/rules').then(setRules).catch(() => setRules([]));
  useEffect(() => { get('/api/automation/catalog').then(setCat).catch(() => {}); load(); }, []);

  const toggle = async (r) => { try { await put(`/api/automation/rules/${r.id}`, { enabled: !r.enabled }); load(); } catch (e) { toast(e.message, 'err'); } };
  const remove = async (r) => { if (!confirm(`"${r.name}" rule हटाएँ?`)) return; await del(`/api/automation/rules/${r.id}`); load(); };
  const runTest = async (r) => { setTest({ rule: r, loading: true }); try { setTest({ rule: r, res: await post(`/api/automation/rules/${r.id}/test`, {}) }); } catch (e) { setTest({ rule: r, error: e.message }); } };
  const runNow = async (r) => { if (!confirm('Rule अभी चलाएँ? (असली WhatsApp/alert जाएँगे)')) return; try { const x = await post(`/api/automation/rules/${r.id}/run`, {}); toast(`${x.matches} मिले, ${x.fired.length} पर action हुआ`); load(); } catch (e) { toast(e.message, 'err'); } };

  return (
    <Page title="अपने-आप Message (Automation)" roles="o" right={<button className="pri" onClick={() => setEdit({})}>+ नया Rule</button>}>
      <Tabs tabs={[['rules', 'Rules'], ['runs', 'क्या-क्या चला (log)']]} value={tab} onChange={setTab} />
      {tab === 'rules' && (!rules || !cat ? <Loading /> : (
        <Panel title={`Rules (${rules.length})`}>
          <DataTable rows={rules} columns={[
            { key: 'enabled', label: 'चालू', render: (r) => <input type="checkbox" checked={r.enabled} onChange={() => toggle(r)} aria-label="चालू/बंद" /> },
            { key: 'name', label: 'Rule', render: (r) => <span>{r.name} {r.builtin && <span className="tag">ready-made</span>}</span>, text: (r) => r.name },
            { key: 'trigger', label: 'अगर', render: (r) => cat.triggers[r.trigger]?.label || r.trigger },
            { key: 'actions', label: 'तो', sort: false, render: (r) => r.actions.map((a) => ACTION_LABEL[a.type] + (a.to ? ` → ${a.to}` : '')).join(', ') },
            { key: 'cooldown_hours', label: 'दोबारा (घंटे बाद)', n: true },
            { key: 'runs', label: 'कितनी बार चला', n: true },
            { key: 'last_run_at', label: 'आख़िरी check', render: (r) => dt(r.last_run_at) },
            { key: 'x', label: '', sort: false, render: (r) => <span className="row"><button className="sm" onClick={() => setEdit(r)}>बदलें</button><button className="sm" onClick={() => runTest(r)}>Test</button><button className="sm" onClick={() => runNow(r)}>अभी चलाएँ</button><button className="sm bad" onClick={() => remove(r)}>हटाएँ</button></span> },
          ]} />
          <div className="hint">Rules हर 15 मिनट अपने आप check होते हैं (हाज़िरी/माल/खर्चा save होते ही भी)। एक ही बात पर "दोबारा" घंटे से पहले फिर message नहीं जाता।</div>
        </Panel>
      ))}
      {tab === 'runs' && <Runs />}
      {edit && cat && <RuleEditor cat={cat} rule={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); toast('Rule save ✔'); }} />}
      {test && (
        <Modal title={`Test: ${test.rule.name}`} wide onClose={() => setTest(null)}>
          {test.loading ? <Loading /> : test.error ? <Msg kind="err">{test.error}</Msg> : (
            <>
              <Msg kind="info">अभी {test.res.matches} बातें मिलीं (कुछ भेजा नहीं गया — सिर्फ़ test)।</Msg>
              {test.res.fired.slice(0, 50).map((f) => (
                <div key={f.key} className="panel"><div className="pb">
                  {f.results.map((x, i) => <div key={i}><span className="tag">{ACTION_LABEL[x.type]}{x.to ? ` → ${x.to}` : ''}</span> {x.text}</div>)}
                </div></div>
              ))}
            </>
          )}
        </Modal>
      )}
    </Page>
  );
}

function Runs() {
  const [rows, setRows] = useState(null);
  useEffect(() => { get('/api/automation/runs').then(setRows).catch(() => setRows([])); }, []);
  if (!rows) return <Loading />;
  return (
    <Panel title="पिछले 200 runs">
      <DataTable rows={rows} empty="अभी कोई rule नहीं चला" columns={[
        { key: 'at', label: 'कब', render: (r) => dt(r.at), text: (r) => r.at }, { key: 'name', label: 'Rule' }, { key: 'match_key', label: 'किस पर' },
        { key: 'result', label: 'नतीजा', sort: false, render: (r) => (r.result?.results || []).map((x) => `${ACTION_LABEL[x.type] || x.type}${x.status ? ': ' + x.status : ''}`).join(', ') },
      ]} />
    </Panel>
  );
}

function RuleEditor({ cat, rule, onClose, onSaved }) {
  const isNew = !rule.id;
  const first = Object.keys(cat.triggers)[0];
  const [f, setF] = useState({
    name: rule.name || '', trigger: rule.trigger || first, cooldown_hours: rule.cooldown_hours ?? 24, enabled: rule.enabled ?? true,
    params: { ...(cat.triggers[rule.trigger || first]?.params || {}), ...(rule.params || {}) },
    actions: rule.actions?.length ? rule.actions.map((a) => ({ ...a })) : [{ type: 'whatsapp', to: 'owner', message: '' }],
  });
  const [err, setErr] = useState('');
  const def = cat.triggers[f.trigger];
  const msgRefs = useRef([]);

  const setTrigger = (t) => setF((s) => ({ ...s, trigger: t, params: { ...(cat.triggers[t]?.params || {}) } }));
  const setParam = (k, v) => setF((s) => ({ ...s, params: { ...s.params, [k]: v } }));
  const setAction = (i, patch) => setF((s) => ({ ...s, actions: s.actions.map((a, j) => (j === i ? { ...a, ...patch } : a)) }));
  const insertVar = (i, v) => {
    const el = msgRefs.current[i];
    const cur = f.actions[i].message || '';
    const pos = el ? el.selectionStart : cur.length;
    setAction(i, { message: cur.slice(0, pos) + `{${v}}` + cur.slice(pos) });
  };

  const groups = {};
  for (const [k, t] of Object.entries(cat.triggers)) (groups[t.module] ||= []).push([k, t.label]);

  async function save() {
    setErr('');
    const params = {};
    for (const [k, dv] of Object.entries(def.params || {})) {
      const v = f.params[k];
      params[k] = typeof dv === 'number' ? Number(v) : v;
    }
    const body = { name: f.name, trigger: f.trigger, params, cooldown_hours: Number(f.cooldown_hours), enabled: f.enabled, actions: f.actions.map((a) => ({ type: a.type, to: a.type === 'whatsapp' ? a.to || 'owner' : undefined, message: a.message || undefined, severity: a.type === 'alert' ? a.severity || 'warning' : undefined, hours: a.type === 'reminder' ? Number(a.hours || 0) : undefined })) };
    try { if (isNew) await post('/api/automation/rules', body); else await put(`/api/automation/rules/${rule.id}`, body); onSaved(); }
    catch (e) { setErr(e.message); }
  }

  return (
    <Modal title={isNew ? 'नया Rule' : `Rule बदलें: ${rule.name}`} wide onClose={onClose} footer={<><button onClick={onClose}>रद्द</button><button className="pri" onClick={save}>Save</button></>}>
      <Msg kind="err">{err}</Msg>
      <Input label="Rule का नाम" req value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="जैसे: Worker 10 दिन late तो WhatsApp" />
      <div className="panel"><div className="ph">अगर (Trigger)</div><div className="pb">
        <Field2 label="क्या होने पर">
          <select value={f.trigger} onChange={(e) => setTrigger(e.target.value)}>
            {Object.entries(groups).map(([m, list]) => <optgroup key={m} label={m}>{list.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</optgroup>)}
          </select>
        </Field2>
        <div className="grid g3">
          {Object.entries(def.params || {}).map(([k, dv]) => <ParamInput key={k} name={k} def={dv} value={f.params[k]} onChange={(v) => setParam(k, v)} />)}
        </div>
      </div></div>
      <div className="panel"><div className="ph"><span>तो (Action)</span><span className="sp" /><button className="sm" onClick={() => setF((s) => ({ ...s, actions: [...s.actions, { type: 'alert', severity: 'warning', message: '' }] }))}>+ Action</button></div><div className="pb">
        {f.actions.map((a, i) => (
          <div key={i} style={{ borderBottom: '1px solid #c9d0d6', paddingBottom: 6, marginBottom: 6 }}>
            <div className="grid g3">
              <Select label="क्या करें" placeholder={null} value={a.type} onChange={(e) => setAction(i, { type: e.target.value })} options={cat.actions.map((t) => [t, ACTION_LABEL[t] || t])} />
              {a.type === 'whatsapp' && <ContactPicker value={a.to || 'owner'} onChange={(v) => setAction(i, { to: v })} />}
              {a.type === 'alert' && <Select label="स्तर" placeholder={null} value={a.severity || 'warning'} onChange={(e) => setAction(i, { severity: e.target.value })} options={[['info', 'जानकारी'], ['warning', 'ध्यान दें'], ['critical', 'गंभीर']]} />}
              {a.type === 'reminder' && <Input label="कितने घंटे बाद" type="number" min="0" value={a.hours ?? 0} onChange={(e) => setAction(i, { hours: e.target.value })} />}
              <div style={{ alignSelf: 'end', marginBottom: 6 }}>{f.actions.length > 1 && <button className="sm bad" onClick={() => setF((s) => ({ ...s, actions: s.actions.filter((_, j) => j !== i) }))}>हटाएँ</button>}</div>
            </div>
            <Field2 label="Message (खाली छोड़ें तो अपने आप बनेगा)">
              <textarea ref={(el) => (msgRefs.current[i] = el)} value={a.message || ''} onChange={(e) => setAction(i, { message: e.target.value })} />
            </Field2>
            <div className="row">{(def.vars || []).map((v) => <button key={v} type="button" className="sm" onClick={() => insertVar(i, v)}>{`{${v}}`}</button>)}</div>
          </div>
        ))}
      </div></div>
      <div className="grid g3">
        <Input label="दोबारा message कितने घंटे बाद (cooldown)" type="number" min="0" value={f.cooldown_hours} onChange={(e) => setF({ ...f, cooldown_hours: e.target.value })} hint="0 = एक बात पर सिर्फ़ एक बार" />
        <label className="f"><span>चालू</span><input type="checkbox" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} /></label>
      </div>
    </Modal>
  );
}

function Field2({ label, children }) { return <label className="f"><span>{label}</span>{children}</label>; }

function ParamInput({ name, def, value, onChange }) {
  const label = PARAM_LABEL[name] || name;
  if (name === 'party') return <Select label={label} placeholder={null} value={value} onChange={(e) => onChange(e.target.value)} options={[['vendor', 'Vendor (माल वाला)'], ['client', 'Client (RA bill)'], ['contractor', 'ठेकेदार']]} />;
  if (name === 'kinds') {
    const cur = Array.isArray(value) ? value : [];
    const opts = [['attendance', 'हाज़िरी'], ['dpr', 'DPR'], ['measurement', 'नाप']];
    return (
      <Field2 label={label}><div className="row">{opts.map(([k, l]) => (
        <label key={k} className="row" style={{ gap: 4 }}><input type="checkbox" checked={cur.includes(k)} onChange={(e) => onChange(e.target.checked ? [...cur, k] : cur.filter((x) => x !== k))} />{l}</label>
      ))}</div></Field2>
    );
  }
  if (/time/.test(name)) return <Input label={label} type="time" value={value || ''} onChange={(e) => onChange(e.target.value)} />;
  if (typeof def === 'number') return <Input label={label} type="number" min="-1000" value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
  return <Input label={label} value={value ?? ''} onChange={(e) => onChange(e.target.value)} />;
}
