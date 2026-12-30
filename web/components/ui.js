'use client';
import { useEffect, useMemo, useState, useCallback, createContext, useContext } from 'react';
import { inr, num, cls } from '@/lib/format';
import { download } from '@/lib/api';
import { Icon } from './icons';

// ---------------- Toast ----------------
const ToastCtx = createContext(() => {});
export function ToastHost({ children }) {
  const [t, setT] = useState(null);
  const show = useCallback((text, kind = 'ok', ms = 2800) => { setT({ text, kind }); clearTimeout(window.__toastT); window.__toastT = setTimeout(() => setT(null), ms); }, []);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {t && <div className={cls('toast', t.kind)} role="status" onClick={() => setT(null)}>{t.text}</div>}
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

// ---------------- Layout bits ----------------
export function Panel({ title, right, children, className, bodyClass }) {
  return (
    <div className={cls('panel', className)}>
      {title !== undefined && <div className="ph"><span>{title}</span><span className="sp" />{right}</div>}
      <div className={cls('pb', bodyClass)}>{children}</div>
    </div>
  );
}
export function Msg({ kind = 'info', children }) { return children ? <div className={cls('msg', kind)}>{children}</div> : null; }
export const Loading = ({ text = 'लोड हो रहा है…' }) => <div className="loading">{text}</div>;
export const Empty = ({ text = 'कोई entry नहीं' }) => <div className="empty">{text}</div>;
export function Kpi({ k, v, tone }) { return <div className={cls('kpi', tone)}><div className="k">{k}</div><div className="v">{v}</div></div>; }
export function Tabs({ tabs, value, onChange }) {
  return <div className="tabs">{tabs.map(([k, l]) => <button key={k} type="button" className={value === k ? 'on' : ''} onClick={() => onChange(k)}>{l}</button>)}</div>;
}
export function Bar({ pct, tone }) { const p = Math.max(0, Math.min(100, Number(pct) || 0)); return <div className={cls('bar', tone)} title={`${p}%`}><i style={{ width: `${p}%` }} /></div>; }

export function Modal({ title, onClose, children, footer, wide }) {
  useEffect(() => { const k = (e) => e.key === 'Escape' && onClose?.(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className={cls('modal', wide && 'wide')} role="dialog" aria-modal="true">
        <div className="mh"><span>{title}</span><span className="sp" />{onClose && <button type="button" onClick={onClose} aria-label="बंद करें">✕</button>}</div>
        <div className="mb">{children}</div>
        {footer && <div className="mf">{footer}</div>}
      </div>
    </div>
  );
}

// ---------------- Form fields ----------------
export function Field({ label, req, error, hint, children }) {
  return (
    <label className="f">
      <span>{label}{req && <b className="req"> *</b>}</span>
      {children}
      {hint && <div className="hint">{hint}</div>}
      {error && <div className="ferr">{error}</div>}
    </label>
  );
}
/** Password field with an eye button to show / hide what was typed. Use it for every password input. */
export function PasswordInput(props) {
  const [show, setShow] = useState(false);
  return (
    <span className="pwf">
      <input {...props} type={show ? 'text' : 'password'} autoCapitalize="none" spellCheck={false} />
      <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? 'Password छिपाएँ' : 'Password दिखाएँ'} aria-pressed={show}><Icon name={show ? 'eyeoff' : 'eye'} /></button>
    </span>
  );
}
export function Input({ label, req, error, hint, ...p }) {
  const El = p.type === 'password' ? PasswordInput : 'input';
  return <Field label={label} req={req} error={error} hint={hint}><El {...p} className={cls(p.className, error && 'err-input')} /></Field>;
}
export function NumInput(props) { return <Input inputMode="decimal" type="number" step="any" min="0" {...props} />; }
export function Select({ label, req, error, hint, options, placeholder = '— चुनें —', ...p }) {
  return (
    <Field label={label} req={req} error={error} hint={hint}>
      <select {...p} className={cls(p.className, error && 'err-input')}>
        {placeholder !== null && <option value="">{placeholder}</option>}
        {options.map((o) => (Array.isArray(o) ? <option key={o[0]} value={o[0]}>{o[1]}</option> : <option key={o.value ?? o.id} value={o.value ?? o.id}>{o.label ?? o.name}</option>))}
      </select>
    </Field>
  );
}
export function Text({ label, req, error, hint, ...p }) { return <Field label={label} req={req} error={error} hint={hint}><textarea {...p} /></Field>; }

/** Small form state helper: const f = useForm({a:1}); <input {...f.bind('a')} /> */
export function useForm(initial) {
  const [v, setV] = useState(initial);
  const set = (k, val) => setV((s) => ({ ...s, [k]: val }));
  const bind = (k, { number } = {}) => ({ name: k, value: v[k] ?? '', onChange: (e) => set(k, number ? (e.target.value === '' ? '' : e.target.value) : e.target.value) });
  return { v, set, setV, bind, reset: () => setV(initial) };
}

// ---------------- Data table ----------------
/**
 * columns: [{ key, label, n (right align), money, render(row), total: true|fn, sort }]
 * Client-side search, sort and CSV export of what is shown. `exportBase` adds server Excel/PDF/CSV buttons.
 */
export function DataTable({ columns, rows, empty, search = true, exportBase, csvName = 'data', onRow, rowClass, maxRows = 1000, footer }) {
  const [q, setQ] = useState('');
  const [sort, setSort] = useState(null);
  const list = useMemo(() => {
    let r = rows || [];
    if (q) { const s = q.toLowerCase(); r = r.filter((x) => columns.some((c) => String(c.text ? c.text(x) : x[c.key] ?? '').toLowerCase().includes(s))); }
    if (sort) {
      const c = columns.find((x) => x.key === sort.key);
      r = [...r].sort((a, b) => { const va = c.text ? c.text(a) : a[c.key], vb = c.text ? c.text(b) : b[c.key]; const na = Number(va), nb = Number(vb); const cmp = !Number.isNaN(na) && !Number.isNaN(nb) && va !== '' && vb !== '' ? na - nb : String(va ?? '').localeCompare(String(vb ?? '')); return sort.dir * cmp; });
    }
    return r;
  }, [rows, q, sort, columns]);
  const totals = useMemo(() => {
    if (!columns.some((c) => c.total)) return null;
    const o = {};
    for (const c of columns) if (c.total) o[c.key] = typeof c.total === 'function' ? c.total(list) : list.reduce((s, x) => s + (Number(x[c.key]) || 0), 0);
    return o;
  }, [columns, list]);
  const csv = () => {
    const esc = (v) => { let s = v === null || v === undefined ? '' : String(v); if (/^[=+\-@]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const lines = [columns.map((c) => esc(c.label)).join(',')].concat(list.map((r) => columns.map((c) => esc(c.text ? c.text(r) : r[c.key])).join(',')));
    const blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${csvName}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  const fmt = (c, r) => (c.render ? c.render(r) : c.money ? inr(r[c.key], 2) : c.n ? num(r[c.key]) : r[c.key] ?? '');
  return (
    <div>
      {(search || exportBase) && (
        <div className="row noprint" style={{ marginBottom: 6 }}>
          {search && <input style={{ maxWidth: 260 }} placeholder="खोजें…" value={q} onChange={(e) => setQ(e.target.value)} />}
          <span className="muted">{list.length} rows</span>
          <span className="sp" />
          <button type="button" className="sm" onClick={csv}>CSV</button>
          {exportBase && <>
            <button type="button" className="sm" onClick={() => download(`${exportBase}${exportBase.includes('?') ? '&' : '?'}format=xlsx`)}>Excel</button>
            <button type="button" className="sm" onClick={() => download(`${exportBase}${exportBase.includes('?') ? '&' : '?'}format=pdf`)}>PDF</button>
          </>}
        </div>
      )}
      {!list.length ? <Empty text={empty} /> : (
        <div className="tw">
          <table className="t">
            <thead><tr>{columns.map((c) => <th key={c.key} className={cls((c.n || c.money) && 'n', c.sort !== false && 'sort')} onClick={() => c.sort !== false && setSort((s) => ({ key: c.key, dir: s?.key === c.key ? -s.dir : 1 }))}>{c.label}{sort?.key === c.key ? (sort.dir > 0 ? ' ▲' : ' ▼') : ''}</th>)}</tr></thead>
            <tbody>
              {list.slice(0, maxRows).map((r, i) => (
                <tr key={r.id ?? i} className={rowClass?.(r)} onClick={onRow ? () => onRow(r) : undefined} style={onRow ? { cursor: 'pointer' } : undefined}>
                  {columns.map((c) => <td key={c.key} className={(c.n || c.money) ? 'n' : undefined}>{fmt(c, r)}</td>)}
                </tr>
              ))}
            </tbody>
            {(totals || footer) && <tfoot><tr>{columns.map((c, i) => <td key={c.key} className={(c.n || c.money) ? 'n' : undefined}>{i === 0 && !c.total ? 'कुल' : totals && c.key in totals ? (c.money ? inr(totals[c.key], 2) : num(totals[c.key])) : footer?.[c.key] ?? ''}</td>)}</tr></tfoot>}
          </table>
        </div>
      )}
      {list.length > maxRows && <div className="hint">पहली {maxRows} rows दिखाई गई हैं — पूरा data Export करें</div>}
    </div>
  );
}

export function Money({ v, sign }) {
  const n = Number(v);
  return <span className={sign ? (n >= 0 ? 'pos' : 'neg') : undefined}>{inr(v, 2)}</span>;
}

/** Date range + period picker used by reports. */
export function PeriodPicker({ value, onChange }) {
  const set = (k, v) => onChange({ ...value, [k]: v });
  return (
    <div className="row">
      <select style={{ width: 130 }} value={value.period} onChange={(e) => set('period', e.target.value)}>
        <option value="daily">रोज़ (Daily)</option><option value="weekly">हफ़्ता (Weekly)</option><option value="monthly">महीना (Monthly)</option><option value="custom">Custom</option>
      </select>
      {value.period === 'custom' ? <>
        <input type="date" style={{ width: 150 }} value={value.from} onChange={(e) => set('from', e.target.value)} />
        <span>से</span>
        <input type="date" style={{ width: 150 }} value={value.to} onChange={(e) => set('to', e.target.value)} />
      </> : <input type="date" style={{ width: 150 }} value={value.date} onChange={(e) => set('date', e.target.value)} />}
    </div>
  );
}
export const periodQuery = (p) => (p.period === 'custom' ? `period=custom&from=${p.from}&to=${p.to}` : `period=${p.period}&date=${p.date}`);
