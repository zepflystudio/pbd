'use client';
// Business summary at the top of the owner / accountant home page.
import Link from 'next/link';
import { Panel, Loading, Msg, DataTable } from './ui';
import { useGet } from './fin';
import { inr, dmy } from '@/lib/format';

const TYPE = { invoice: 'Sale Invoice', estimate: 'Estimate', proforma: 'Proforma', order: 'Sale Order', challan: 'Delivery Challan', credit_note: 'Credit Note', debit_note: 'Debit Note', ra_bill: 'RA Bill', purchase: 'Purchase', payment_in: 'Payment-In', payment_out: 'Payment-Out', expense: 'खर्चा' };
export function BusinessHome() {
  const [d, , err] = useGet('/api/trade/summary');
  if (err) return <Msg kind="err">{err}</Msg>;
  if (!d) return <Loading />;
  return (
    <div className="home">
      <div>
        <div className="two">
          <Link href="/parties/" className="card"><div className="k">कुल लेना है ↓</div><div className="v pos">{inr(d.receive, 2)}</div><div className="s">{d.receive_parties} party से</div></Link>
          <Link href="/parties/" className="card"><div className="k">कुल देना है ↑</div><div className="v neg">{inr(d.give, 2)}</div><div className="s">{d.give_parties} party को</div></Link>
        </div>
        <Panel title="Sale — पिछले 30 दिन" right={<Link href="/reports/">Report देखें →</Link>}><SaleChart days={d.days} /></Panel>
        <Panel title="हाल के लेन-देन"><DataTable search={false} rows={d.recent.map((r, i) => ({ ...r, id: i }))} empty="अभी कोई लेन-देन नहीं" columns={[{ key: 'date', label: 'Date', render: (r) => dmy(r.date) }, { key: 'type', label: 'Type', render: (r) => TYPE[r.type] }, { key: 'ref', label: 'No.' }, { key: 'party', label: 'Party का नाम' }, { key: 'amount', label: 'Amount', money: true }]} /></Panel>
      </div>
      <div className="side">
        {[['इस महीने की Sale', d.sale_month, '/sale/'], ['इस महीने की खरीद', d.purchase_month, '/purchase/'], ['इस महीने का खर्चा', d.expense_month, '/expense/'], ['हाथ में नकद', d.cash, '/cash-bank/'], ['Bank में', d.bank, '/cash-bank/'], ['Stock की कीमत', d.stock_value, '/items/']].map(([k, v, href]) => (
          <Link key={k} href={href} className="card"><div className="k">{k}</div><div className={v < 0 ? 'v neg' : 'v'}>{inr(v, 2)}</div></Link>
        ))}
      </div>
    </div>
  );
}
function SaleChart({ days }) {
  const max = Math.max(...days.map((x) => Number(x.sale)), 0);
  if (!max) return <div className="empty">पिछले 30 दिन में कोई sale नहीं</div>;
  const W = 720, H = 190, L = 66, B = 24, T = 10, step = (W - L) / days.length, y = (v) => T + (H - T - B) * (1 - Math.max(0, v) / max);
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Sale">
      {[0, 0.5, 1].map((f) => <g key={f}><line x1={L} x2={W} y1={y(max * f)} y2={y(max * f)} stroke="#e5ebf3" /><text x={L - 8} y={y(max * f) + 4} textAnchor="end">{inr(Math.round(max * f))}</text></g>)}
      {days.map((x, i) => <g key={x.date}><rect x={L + i * step} y={T} width={step} height={H - T - B} fill="transparent"><title>{`${dmy(x.date)}: ${inr(x.sale, 2)}`}</title></rect><rect x={L + i * step + 2} y={y(x.sale)} width={step - 4} height={H - B - y(x.sale)} rx="2" fill="#1789fc" pointerEvents="none" />{i % 7 === 0 && <text x={L + i * step + 2} y={H - 6}>{dmy(x.date).slice(0, 5)}</text>}</g>)}
    </svg>
  );
}
