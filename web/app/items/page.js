'use client';
// Items: list with stock on the left, prices and stock movements on the right.
import { useEffect, useState } from 'react';
import { Page, useApp } from '@/components/AppShell';
import { DataTable, Loading, Msg, Empty, Kpi, Modal, Input, NumInput, Select, useToast } from '@/components/ui';
import { useGet, nz } from '@/components/fin';
import { post, put } from '@/lib/api';
import { inr, num, dmy, cls } from '@/lib/format';

const UNITS = ['bag', 'bora', 'ton', 'kg', 'cft', 'cum', 'nag', 'sqft', 'rft', 'ltr', 'trolley', 'brass', 'piece', 'box', 'meter'];
const MOVE = { grn: 'माल आया', consume: 'माल लगा', transfer_out: 'दूसरी Site भेजा', transfer_in: 'दूसरी Site से आया', adjust: 'Stock सुधार', opening: 'शुरुआती Stock', sale: 'Sale', sale_return: 'बिक्री वापसी', purchase_return: 'खरीद वापसी' };
export default function ItemsPage() {
  const { role } = useApp();
  const toast = useToast();
  const [rows, reload, err] = useGet(['owner', 'accountant'].includes(role) ? '/api/trade/items' : null);
  const [id, setId] = useState(null);
  const [q, setQ] = useState('');
  const [form, setForm] = useState(null);
  const cur = (rows || []).find((m) => m.id === id);
  useEffect(() => { if (!id && rows?.length && window.innerWidth > 900) setId(rows[0].id); }, [rows, id]);
  const [moves] = useGet(cur ? `/api/trade/items/${cur.id}/moves` : null);
  const list = (rows || []).filter((m) => m.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <Page title="Item (Items)" roles="oa" right={<button className="pri add" onClick={() => setForm({})}>+ Item जोड़ें</button>}>
      <Msg kind="err">{err}</Msg>
      {!rows ? <Loading /> : (
        <div className={cls('split', cur && 'open')}>
          <div className="split-list">
            <div className="split-tools"><input placeholder="Item खोजें…" value={q} onChange={(e) => setQ(e.target.value)} /></div>
            {!list.length && <Empty text="कोई item नहीं" />}
            {list.map((m) => <button type="button" key={m.id} className={cls('split-row', m.id === id && 'on')} onClick={() => setId(m.id)}><span><b>{m.name}</b><small>{m.category || '-'}</small></span><span className={Number(m.stock) <= Number(m.min_stock) && Number(m.min_stock) > 0 ? 'neg' : 'pos'}>{num(m.stock)} {m.unit}</span></button>)}
          </div>
          <div className="split-body">
            {!cur ? <Empty text="बाईं ओर से item चुनें" /> : <>
              <div className="card-head"><button className="only-mobile sm" onClick={() => setId(null)}>← वापस</button><div><h2>{cur.name}</h2><small>HSN {cur.hsn || '-'} · GST {Number(cur.gst_rate)}%</small></div><span className="sp" /><button className="sm" onClick={() => setForm(cur)}>बदलें</button></div>
              <div className="grid g4" style={{ marginBottom: 12 }}><Kpi k="बेचने का rate" v={inr(cur.sale_price, 2)} /><Kpi k="खरीद का rate" v={inr(cur.last_rate, 2)} /><Kpi k="Stock (सब जगह)" v={`${num(cur.stock)} ${cur.unit}`} /><Kpi k="Stock की कीमत" v={inr(cur.stock_value, 2)} /></div>
              {!moves ? <Loading /> : <DataTable rows={moves} csvName="item" empty="अभी कोई लेन-देन नहीं" columns={[{ key: 'date', label: 'Date', render: (r) => dmy(r.date) }, { key: 'kind', label: 'Type', render: (r) => MOVE[r.kind] || r.kind, text: (r) => MOVE[r.kind] || r.kind }, { key: 'site_name', label: 'Site' }, { key: 'note', label: 'Note' }, { key: 'qty', label: 'मात्रा', n: true }, { key: 'rate', label: 'Rate', money: true }]} />}
            </>}
          </div>
        </div>
      )}
      {form && <ItemForm m={form.id ? form : null} onClose={() => setForm(null)} onSaved={(m) => { setForm(null); setId(m.id); toast('Item save ✔'); reload(); }} />}
    </Page>
  );
}
function ItemForm({ m, onClose, onSaved }) {
  const [f, setF] = useState({ name: m?.name || '', unit: m?.unit || 'nag', category: m?.category || '', hsn: m?.hsn || '', gst_rate: String(Number(m?.gst_rate ?? 18)), sale_price: Number(m?.sale_price) || '', last_rate: Number(m?.last_rate) || '', min_stock: Number(m?.min_stock) || '' });
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function submit() {
    setErr('');
    const b = { name: f.name, unit: f.unit, category: nz(f.category), hsn: nz(f.hsn), gst_rate: Number(f.gst_rate), sale_price: Number(f.sale_price) || 0, last_rate: Number(f.last_rate) || 0, min_stock: Number(f.min_stock) || 0 };
    try { onSaved(m ? await put(`/api/material/materials/${m.id}`, b) : await post('/api/material/materials', b)); } catch (e) { setErr(e.message); }
  }
  return (
    <Modal title={m ? 'Item बदलें' : 'नया Item'} onClose={onClose} footer={<><button onClick={onClose}>रद्द करें</button><button className="pri" onClick={submit}>Save</button></>}>
      <Msg kind="err">{err}</Msg>
      <div className="grid g2">
        <Input label="Item का नाम" req value={f.name} onChange={set('name')} /><Select label="Unit" placeholder={null} value={f.unit} onChange={set('unit')} options={UNITS.map((u) => [u, u])} />
        <Input label="Category" value={f.category} onChange={set('category')} /><Input label="HSN" value={f.hsn} onChange={set('hsn')} />
        <NumInput label="बेचने का rate (₹)" value={f.sale_price} onChange={set('sale_price')} /><NumInput label="खरीद का rate (₹)" value={f.last_rate} onChange={set('last_rate')} />
        <Select label="GST" placeholder={null} value={f.gst_rate} onChange={set('gst_rate')} options={[0, 5, 12, 18, 28].map((g) => [String(g), `${g}%`])} /><NumInput label="कम से कम Stock (alert)" value={f.min_stock} onChange={set('min_stock')} />
      </div>
      <p className="hint">शुरुआती Stock "माल और Stock" page से डालें।</p>
    </Modal>
  );
}
