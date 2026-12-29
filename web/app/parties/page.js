'use client';
// Parties: everyone we deal with on the left with balance, their ledger on the right.
import { useEffect, useState } from 'react';
import { Page, useApp } from '@/components/AppShell';
import { DataTable, Loading, Msg, Empty, useToast } from '@/components/ui';
import { useGet } from '@/components/fin';
import { PartyForm, PaymentInForm } from '@/components/trade';
import { inr, dmy, cls } from '@/lib/format';

const TYPE = { customer: 'Customer', vendor: 'Supplier', contractor: 'ठेकेदार', client: 'Site Client' };
export default function PartiesPage() {
  const { role } = useApp();
  const toast = useToast();
  const [rows, reload, err] = useGet(['owner', 'accountant'].includes(role) ? '/api/trade/parties' : null);
  const [key, setKey] = useState(null);
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [form, setForm] = useState(null);
  const [pay, setPay] = useState(false);
  const [tick, setTick] = useState(0);
  const list = (rows || []).filter((p) => (!type || p.type === type) && (!q || `${p.name} ${p.phone || ''} ${p.site_name || ''}`.toLowerCase().includes(q.toLowerCase())));
  const cur = (rows || []).find((p) => p.key === key);
  useEffect(() => { if (!key && rows?.length && window.innerWidth > 900) setKey(rows[0].key); }, [rows, key]);
  const [led] = useGet(cur ? `/api/billing/ledger?party=${cur.type}&id=${cur.id}&t=${tick}` : null);
  const done = (msg) => { toast(msg); reload(); setTick((x) => x + 1); };
  return (
    <Page title="Party (Parties)" roles="oa" right={<button className="pri add" onClick={() => setForm({})}>+ Party जोड़ें</button>}>
      <Msg kind="err">{err}</Msg>
      {!rows ? <Loading /> : (
        <div className={cls('split', cur && 'open')}>
          <div className="split-list">
            <div className="split-tools"><input placeholder="Party खोजें…" value={q} onChange={(e) => setQ(e.target.value)} />
              <select aria-label="Type" value={type} onChange={(e) => setType(e.target.value)}><option value="">सभी</option>{Object.entries(TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
            {!list.length && <Empty text="कोई party नहीं" />}
            {list.map((p) => <button type="button" key={p.key} className={cls('split-row', p.key === key && 'on')} onClick={() => setKey(p.key)}><span><b>{p.name}</b><small>{TYPE[p.type]}{p.site_name && p.site_name !== p.name ? ` · ${p.site_name}` : ''}</small></span><span className={p.balance > 0 ? 'pos' : p.balance < 0 ? 'neg' : 'muted'}>{inr(Math.abs(p.balance), 2)}</span></button>)}
          </div>
          <div className="split-body">
            {!cur ? <Empty text="बाईं ओर से party चुनें" /> : <>
              <div className="card-head">
                <button className="only-mobile sm" onClick={() => setKey(null)}>← वापस</button>
                <div><h2>{cur.name}</h2><small>{[TYPE[cur.type], cur.phone, cur.gstin && `GSTIN ${cur.gstin}`, cur.address].filter(Boolean).join(' · ')}</small></div>
                <span className="sp" />
                <div className="r"><small>{cur.balance > 0 ? 'लेना है' : cur.balance < 0 ? 'देना है' : 'हिसाब बराबर'}</small><br /><b className={cur.balance > 0 ? 'pos' : cur.balance < 0 ? 'neg' : ''}>{inr(Math.abs(cur.balance), 2)}</b></div>
                {cur.type === 'customer' && <button className="sm pri" onClick={() => setPay(true)}>Payment आई</button>}
                {['customer', 'vendor'].includes(cur.type) && <button className="sm" onClick={() => setForm(cur)}>बदलें</button>}
              </div>
              {!led || led.id !== cur.id || led.party !== cur.type ? <Loading /> : <DataTable rows={led.rows.map((r, i) => ({ ...r, id: i }))} csvName={`ledger-${cur.name}`} empty="अभी कोई लेन-देन नहीं" columns={[
                { key: 'date', label: 'Date', render: (r) => dmy(r.date) || '-' }, { key: 'particulars', label: 'विवरण' }, { key: 'debit', label: 'Debit', money: true }, { key: 'credit', label: 'Credit', money: true }, { key: 'balance', label: 'Balance', money: true }]} />}
            </>}
          </div>
        </div>
      )}
      {form && <PartyForm allowType party={form.id ? form : null} onClose={() => setForm(null)} onSaved={(p) => { setForm(null); setKey(`${p.type}-${p.id}`); done('Party save ✔'); }} />}
      {pay && <PaymentInForm customerId={cur.id} onClose={() => setPay(false)} onSaved={() => { setPay(false); done('Payment save ✔'); }} />}
    </Page>
  );
}
