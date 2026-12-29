// Seed data: 3 running sites + 1 godown near Tapovan (Rishikesh), staff logins, labour, vendors, materials,
// BOQ, and ~10 days of history created through the same calculation code the app uses.
import { tx, one } from '../db.js';
import { hashPassword, randomToken } from '../lib/crypto.js';
import { insertRow } from '../lib/crud.js';
import { attendanceAmount } from '../lib/calc/payroll.js';
import { calculate } from '../lib/calc/calculators.js';
import { mul } from '../lib/money.js';
import { systemCtx } from '../lib/audit.js';
import { today, addDays } from '../lib/dates.js';
import { createGrn, consume } from '../routes/material.js';
import { STAGES } from '../routes/sites.js';
import { installBuiltinRules } from '../services/automation.js';

export const DEFAULT_LOGINS = [
  { username: 'owner', password: 'Owner@1234', name: 'Durvesh Singh', role: 'owner', phone: '9876500001', sites: [] },
  { username: 'manager', password: 'Manager@1234', name: 'Rakesh Negi', role: 'manager', phone: '9876500002', sites: ['TPV-01', 'LXJ-02'] },
  { username: 'munshi1', password: 'Munshi@1234', name: 'Mohan Lal', role: 'munshi', phone: '9876500003', sites: ['TPV-01'] },
  { username: 'munshi2', password: 'Munshi@1234', name: 'Sunil Rawat', role: 'munshi', phone: '9876500004', sites: ['LXJ-02', 'RSK-03'] },
  { username: 'accountant', password: 'Account@1234', name: 'Pooja Bhatt', role: 'accountant', phone: '9876500005', sites: [] },
];

// Simple deterministic pseudo-random so seed data is the same on every machine.
let seedN = 42;
const rnd = () => ((seedN = (seedN * 16807) % 2147483647) / 2147483647);
const pick = (a) => a[Math.floor(rnd() * a.length)];

export async function seed({ days = 10 } = {}) {
  const exists = await one('SELECT COUNT(*)::int n FROM users');
  if (exists.n > 0) return { skipped: true };
  const ctx = systemCtx('system', 'Seed');
  const t = today();
  await tx(async (db) => {
    await db.q(`INSERT INTO settings (key, value) VALUES ('company', $1) ON CONFLICT DO NOTHING`, [JSON.stringify({ name: 'PBD Construction', address: 'Tapovan, Rishikesh, Uttarakhand', gstin: '05DIJPS9240G1ZY', owner: 'Durvesh Singh' })]);
    const site = async (s) => {
      const row = await insertRow(db, 'sites', s);
      if (!s.is_warehouse) for (const [i, st] of STAGES.entries()) await db.q('INSERT INTO site_stages(site_id, stage, seq) VALUES ($1,$2,$3)', [row.id, st, i]);
      return row;
    };
    const s1 = await site({ code: 'TPV-01', name: 'Ganga View Residency, Tapovan', client_name: 'Shri Ram Developers', client_gstin: '05AAACS1234B1Z1'.slice(0, 14) + 'X', client_state_code: '05', address: 'Badrinath Road, Tapovan', lat: 30.1305, lng: 78.3247, radius_m: 150, budget: 4500000, contract_value: 5200000, gst_rate: 18, start_date: addDays(t, -60), end_date: addDays(t, 120), status: 'running' });
    const s2 = await site({ code: 'LXJ-02', name: 'Laxman Jhula Commercial Complex', client_name: 'Himalayan Hotels Pvt Ltd', client_state_code: '05', address: 'Laxman Jhula Road', lat: 30.1236, lng: 78.3296, radius_m: 120, budget: 8000000, contract_value: 9400000, gst_rate: 18, start_date: addDays(t, -40), end_date: addDays(t, 200), status: 'running' });
    const s3 = await site({ code: 'RSK-03', name: 'Rishikesh Bypass Villa', client_name: 'Dr. A. K. Sharma', client_state_code: '05', address: 'Haridwar Bypass Road, Rishikesh', lat: 30.0869, lng: 78.2676, radius_m: 100, budget: 2200000, contract_value: 2600000, gst_rate: 18, start_date: addDays(t, -25), end_date: addDays(t, 90), status: 'running' });
    const wh = await site({ code: 'WH-TPV', name: 'Tapovan Godown (Warehouse)', lat: 30.133, lng: 78.322, radius_m: 60, status: 'running', is_warehouse: true });
    // Fix client GSTIN for site 1 to a checksum-valid one
    const { gstinCheckChar } = await import('../lib/calc/gst.js');
    const g14 = '05AAACS1234B1Z'; await db.q('UPDATE sites SET client_gstin=$2 WHERE id=$1', [s1.id, g14 + gstinCheckChar(g14)]);

    // Stage plan
    const plan = { khudai: [-60, -50, 100], foundation: [-50, -35, 100], chinai: [-35, 10, 70], plaster: [-10, 40, 25], shuttering: [-40, -5, 90], plumbing: [0, 50, 5], finishing: [40, 120, 0] };
    for (const s of [s1, s2, s3]) {
      const k = s.id === s3.id ? 0.6 : 1;
      for (const [st, [a, b, p]] of Object.entries(plan)) {
        await db.q(`UPDATE site_stages SET planned_start=$3, planned_end=$4, progress_pct=$5::numeric, actual_start=CASE WHEN $5::numeric>0 THEN $3::date ELSE NULL END, actual_end=CASE WHEN $5::numeric>=100 THEN $4::date ELSE NULL END, budget=$6 WHERE site_id=$1 AND stage=$2`,
          [s.id, st, addDays(t, Math.round(a * k)), addDays(t, Math.round(b * k)), Math.round(p * (s.id === s2.id ? 0.7 : 1)), Math.round(Number(s.budget) / 7)]);
      }
    }
    // Site 2 chinai is behind plan → delay alert demo
    await db.q(`UPDATE site_stages SET planned_end=$2 WHERE site_id=$1 AND stage='shuttering'`, [s2.id, addDays(t, -8)]);
    await db.q(`UPDATE site_stages SET progress_pct=80, actual_end=NULL WHERE site_id=$1 AND stage='shuttering'`, [s2.id]);

    // BOQ
    const boq = [['1.1', 'Earthwork in excavation (khudai)', 'khudai', 'cum', 420, 220], ['2.1', 'PCC 1:4:8 in foundation', 'foundation', 'cum', 60, 5200], ['2.2', 'RCC M20 in footing & columns', 'foundation', 'cum', 95, 7800],
      ['3.1', 'Brickwork 1:6 in superstructure (chinai)', 'chinai', 'cum', 310, 6100], ['4.1', '12mm internal plaster 1:4', 'plaster', 'sqm', 2800, 260], ['4.2', '18mm external plaster 1:4', 'plaster', 'sqm', 1400, 330],
      ['5.1', 'Vitrified tile flooring 600x600', 'finishing', 'sqm', 900, 1150], ['6.1', 'Centering & shuttering', 'shuttering', 'sqm', 1500, 420]];
    const boqIds = {};
    for (const s of [s1, s2, s3]) {
      const f = s.id === s1.id ? 1 : s.id === s2.id ? 1.6 : 0.5;
      for (const [code, d, st, unit, qty, rate] of boq) {
        const r = await insertRow(db, 'boq_items', { site_id: s.id, code, description: d, stage: st, unit, qty: Math.round(qty * f), rate, amount: mul(Math.round(qty * f), rate) });
        boqIds[`${s.id}:${st}:${unit}`] = r.id;
      }
    }

    // Labour
    const first = ['Ramesh', 'Suresh', 'Mahesh', 'Dinesh', 'Rajesh', 'Mukesh', 'Naresh', 'Kamal', 'Vijay', 'Ajay', 'Sanjay', 'Raju', 'Pappu', 'Bablu', 'Ravi', 'Gopal', 'Hari', 'Shyam', 'Kishan', 'Lakhan', 'Bhola', 'Chhotu', 'Santosh', 'Anil', 'Manoj', 'Deepak', 'Pradeep', 'Rohit'];
    const last = ['Kumar', 'Singh', 'Rawat', 'Negi', 'Bisht', 'Prasad', 'Yadav', 'Pal', 'Thapa', 'Chauhan'];
    const emps = { [s1.id]: [], [s2.id]: [], [s3.id]: [] };
    let ni = 0;
    for (const s of [s1, s2, s3]) {
      const layout = s.id === s3.id ? [['mistri', 2], ['beldar', 3], ['helper', 2]] : [['mistri', 3], ['beldar', 4], ['helper', 3]];
      for (const [type, n] of layout) {
        for (let i = 0; i < n; i++) {
          const rate = type === 'mistri' ? pick([900, 1000, 1100]) : type === 'beldar' ? pick([550, 600]) : 500;
          const e = await insertRow(db, 'employees', { name: `${first[ni % first.length]} ${last[ni % last.length]}`, phone: `98${String(10000000 + ni * 7919).slice(0, 8)}`, type, dihadi_rate: rate, ot_rate: Math.round(rate / 8), default_site_id: s.id, track_token: randomToken(18), shift_start: '09:00' });
          ni++;
          emps[s.id].push(e);
        }
      }
    }
    // Staff (employees for GPS tracking) linked to user logins
    const staff = {};
    for (const u of DEFAULT_LOGINS) {
      const e = await insertRow(db, 'employees', { name: u.name, phone: u.phone, type: u.role === 'manager' ? 'supervisor' : u.role === 'munshi' ? 'munshi' : 'staff', dihadi_rate: 0, track_token: randomToken(18), tracking_enabled: u.role === 'manager' || u.role === 'munshi', shift_start: '09:00' });
      const user = await insertRow(db, 'users', { username: u.username, name: u.name, phone: u.phone, role: u.role, employee_id: e.id, password_hash: await hashPassword(u.password) });
      staff[u.username] = { user, emp: e };
      for (const code of u.sites) {
        const sid = { 'TPV-01': s1.id, 'LXJ-02': s2.id, 'RSK-03': s3.id }[code];
        await db.q('INSERT INTO user_sites VALUES ($1,$2)', [user.id, sid]);
      }
    }
    await db.q(`INSERT INTO settings (key, value) VALUES ('owner_whatsapp', '"9876500001"') ON CONFLICT DO NOTHING`);

    // Contractors, vendors, materials
    const pc1 = await insertRow(db, 'contractors', { name: 'Bhupendra Tile Wala', phone: '9811100001', trade: 'tiles' });
    const pc2 = await insertRow(db, 'contractors', { name: 'Jagdish Plumbing Works', phone: '9811100002', trade: 'plumbing' });
    await insertRow(db, 'contractors', { name: 'Harish Painter', phone: '9811100003', trade: 'painting' });
    const g = (p) => p + gstinCheckChar(p);
    const v1 = await insertRow(db, 'vendors', { name: 'Garhwal Cement Agency', phone: '9897000001', gstin: g('05AABCG1111A1Z'), state_code: '05', address: 'Rishikesh' });
    const v2 = await insertRow(db, 'vendors', { name: 'Doon Steel Traders', phone: '9897000002', gstin: g('05AABCD2222B1Z'), state_code: '05', address: 'Dehradun' });
    const v3 = await insertRow(db, 'vendors', { name: 'Ganga Reta Bajri Supplier', phone: '9897000003', state_code: '05', address: 'Tapovan' });
    const v4 = await insertRow(db, 'vendors', { name: 'Saharanpur Tiles House', phone: '9897000004', gstin: g('09AABCS4444D1Z'), state_code: '09', address: 'Saharanpur, UP' });
    const mats = {};
    for (const [name, unit, cat, hsn, gst, min, reorder, rate, vendor] of [
      ['Cement OPC 43', 'bag', 'cement', '2523', 28, 80, 200, 390, v1.id], ['Steel TMT 12mm', 'kg', 'steel', '7214', 18, 500, 2000, 62, v2.id], ['Steel TMT 8mm', 'kg', 'steel', '7214', 18, 300, 1000, 64, v2.id],
      ['Sand (Reta)', 'cft', 'aggregate', '2505', 5, 300, 800, 55, v3.id], ['Aggregate 20mm (Bajri)', 'cft', 'aggregate', '2517', 5, 300, 800, 48, v3.id], ['Bricks (Eent)', 'nag', 'bricks', '6901', 5, 3000, 10000, 8, v3.id],
      ['Vitrified Tile 600x600', 'box', 'tiles', '6907', 18, 20, 60, 780, v4.id], ['PVC Pipe 4 inch', 'piece', 'plumbing', '3917', 18, 10, 30, 640, null]]) {
      mats[name] = await insertRow(db, 'materials', { name, unit, category: cat, hsn, gst_rate: gst, min_stock: min, reorder_qty: reorder, last_rate: rate, preferred_vendor_id: vendor });
    }

    // Tools
    let tc = 1;
    for (const [n, cat, sid, val] of [['Concrete Mixer 10/7', 'machine', s1.id, 145000], ['Needle Vibrator', 'machine', s1.id, 18000], ['Concrete Mixer 10/7', 'machine', s2.id, 150000], ['Plate Compactor', 'machine', s2.id, 42000], ['Water Pump 1HP', 'pump', s3.id, 9500], ['Scaffolding Set (50)', 'shuttering', wh.id, 60000], ['Leveling Machine', 'survey', wh.id, 22000], ['Cutter Machine', 'tool', s3.id, 6500]]) {
      await insertRow(db, 'tools', { code: `T-${String(tc++).padStart(3, '0')}`, name: n, category: cat, site_id: sid, status: 'available', value: val, purchase_date: addDays(t, -200) });
    }

    // Opening stock at godown + history at sites
    for (const [m, qty] of [['Cement OPC 43', 300], ['Steel TMT 12mm', 3000], ['Bricks (Eent)', 15000], ['Sand (Reta)', 1000]]) {
      await insertRow(db, 'stock_moves', { site_id: wh.id, material_id: mats[m].id, date: addDays(t, -days - 1), qty, kind: 'opening', rate: mats[m].last_rate });
    }

    const mistriOf = (sid) => emps[sid].filter((e) => e.type === 'mistri');
    const helpersOf = (sid) => emps[sid].filter((e) => e.type !== 'mistri');
    for (let d = days; d >= 1; d--) {
      const date = addDays(t, -d);
      const dow = new Date(date + 'T00:00:00Z').getUTCDay();
      if (dow === 0) continue; // Sunday off
      for (const s of [s1, s2, s3]) {
        // Attendance (a few late arrivals, occasional absent/half)
        for (const e of emps[s.id]) {
          const r = rnd();
          const status = r < 0.06 ? 'A' : r < 0.12 ? 'H' : 'P';
          const lateMin = e.name.startsWith('Pappu') || (rnd() < 0.08) ? 20 + Math.floor(rnd() * 40) : 0;
          const ot = status === 'P' && rnd() < 0.15 ? 2 : 0;
          await insertRow(db, 'attendance', {
            site_id: s.id, employee_id: e.id, date, status, ot_hours: ot, rate: e.dihadi_rate, ot_rate: e.ot_rate,
            amount: attendanceAmount({ status, rate: e.dihadi_rate, ot_hours: ot, ot_rate: e.ot_rate }), late_minutes: lateMin,
            in_time: status === 'A' ? null : new Date(`${date}T09:${String(Math.min(59, lateMin)).padStart(2, '0')}:00+05:30`), source: 'manual',
          });
        }
        // Daily work measurements by mistri gangs
        const ms = mistriOf(s.id), hs = helpersOf(s.id);
        const works = s.id === s1.id ? ['plaster', 'chinai', 'plaster'] : s.id === s2.id ? ['chinai', 'chinai', 'shuttering'] : ['chinai', 'plaster'];
        for (const [i, mi] of ms.entries()) {
          const wt = works[i] || 'chinai';
          const team = hs.filter((_, j) => j % ms.length === i).map((h) => h.id);
          let calc;
          if (wt === 'plaster') calc = calculate('plaster', { dims: { L: 20 + Math.round(rnd() * 10), H: 10, faces: 1 }, unit: 'ft', out_unit: 'sqft', rate: 12 });
          else if (wt === 'chinai') calc = calculate('brickwork', { dims: { L: 18 + Math.round(rnd() * 8), H: 4, T: 0.75 }, unit: 'ft', out_unit: 'cft', rate: 38 });
          else calc = calculate('shuttering', { dims: { member: 'slab', L: 20, B: 10 + Math.round(rnd() * 6) }, unit: 'ft', out_unit: 'sqft', rate: 14 });
          const boqKey = wt === 'plaster' ? `${s.id}:plaster:sqm` : wt === 'chinai' ? `${s.id}:chinai:cum` : `${s.id}:shuttering:sqm`;
          await insertRow(db, 'measurements', {
            site_id: s.id, date, work_type: wt, stage: wt, calc_type: wt === 'chinai' ? 'brickwork' : wt, dims: { _unit: 'ft', _steps: calc.steps },
            qty: calc.qty, unit: calc.unit, rate: calc.rate, amount: calc.amount, mistri_id: mi.id, team, boq_item_id: boqIds[boqKey] ?? null,
          });
        }
        // Expenses
        await insertRow(db, 'expenses', { site_id: s.id, date, category: 'chai_nashta', amount: 150 + Math.round(rnd() * 10) * 10, description: 'Chai nashta labour', status: 'paid', mode: 'cash', created_by: null });
        if (rnd() < 0.4) await insertRow(db, 'expenses', { site_id: s.id, date, category: 'bhada', amount: 800 + Math.round(rnd() * 12) * 100, description: 'Tractor bhada reta', paid_to: 'Tractor wala', status: rnd() < 0.5 ? 'paid' : 'pending', mode: 'cash' });
        if (rnd() < 0.2) await insertRow(db, 'expenses', { site_id: s.id, date, category: 'machinery', amount: 3500, description: 'JCB 2 ghante', paid_to: 'Negi JCB', status: 'pending', mode: 'cash' });
        // DPR
        await insertRow(db, 'dprs', { site_id: s.id, date, weather: pick(['Saaf', 'Badal', 'Halki baarish']), work_done: `${works.join(', ')} ka kaam chala. ${emps[s.id].length} labour.`, issues: rnd() < 0.2 ? 'Reta der se aaya' : null, next_plan: 'Kaam jaari rahega', stage: works[0] });
      }
    }

    // Material flow: GRNs at sites, consumption, petty contractor work
    for (const [s, d] of [[s1, 9], [s2, 8], [s3, 7], [s1, 4], [s2, 3]]) {
      await createGrn(db, ctx, { site_id: s.id, vendor_id: v1.id, date: addDays(t, -d), challan_no: `GC-${100 + d}`, bill_no: `GCA/${500 + d}`, vehicle_no: 'UK07CA1234', items: [{ material_id: mats['Cement OPC 43'].id, qty: 150, rate: 390 }] });
      await createGrn(db, ctx, { site_id: s.id, vendor_id: v3.id, date: addDays(t, -d), challan_no: `RB-${d}`, items: [{ material_id: mats['Sand (Reta)'].id, qty: 400, rate: 55 }, { material_id: mats['Bricks (Eent)'].id, qty: 8000, rate: 8 }] });
    }
    await createGrn(db, ctx, { site_id: s2.id, vendor_id: v2.id, date: addDays(t, -6), bill_no: 'DST/2211', items: [{ material_id: mats['Steel TMT 12mm'].id, qty: 1800, rate: 62 }, { material_id: mats['Steel TMT 8mm'].id, qty: 600, rate: 64 }] });
    await createGrn(db, ctx, { site_id: s1.id, vendor_id: v4.id, date: addDays(t, -5), bill_no: 'STH/889', items: [{ material_id: mats['Vitrified Tile 600x600'].id, qty: 30, rate: 780 }] });
    for (let d = days - 1; d >= 1; d--) {
      for (const s of [s1, s2, s3]) {
        const date = addDays(t, -d);
        try { await consume(db, ctx, { site_id: s.id, date, material_id: mats['Cement OPC 43'].id, qty: 18 + Math.round(rnd() * 10), stage: 'chinai' }); } catch { /* insufficient stock early on */ }
        try { await consume(db, ctx, { site_id: s.id, date, material_id: mats['Bricks (Eent)'].id, qty: 900 + Math.round(rnd() * 400), stage: 'chinai' }); } catch { /* skip */ }
        try { await consume(db, ctx, { site_id: s.id, date, material_id: mats['Sand (Reta)'].id, qty: 40 + Math.round(rnd() * 20), stage: 'plaster' }); } catch { /* skip */ }
      }
    }
    // Petty contractor MB
    for (let d = 5; d >= 1; d--) {
      const c = calculate('tiles', { dims: { L: 12, W: 10 }, unit: 'ft', out_unit: 'sqft', rate: 18 });
      await insertRow(db, 'measurements', { site_id: s1.id, date: addDays(t, -d), work_type: 'tiles', stage: 'finishing', calc_type: 'tiles', dims: { L: 12, W: 10, _unit: 'ft' }, qty: c.qty, unit: c.unit, rate: c.rate, amount: c.amount, contractor_id: pc1.id, team: [] });
    }
    await insertRow(db, 'measurements', { site_id: s2.id, date: addDays(t, -2), work_type: 'plumbing', stage: 'plumbing', calc_type: 'manual', dims: {}, qty: 85, unit: 'rft', rate: 45, amount: mul(85, 45), contractor_id: pc2.id, team: [] });
    await insertRow(db, 'contractor_payments', { contractor_id: pc1.id, site_id: s1.id, date: addDays(t, -2), amount: 3000, mode: 'cash', note: 'Advance' });

    // Advances / kharchi / labour payment
    for (const e of emps[s1.id].slice(0, 4)) await insertRow(db, 'advances', { site_id: s1.id, employee_id: e.id, date: addDays(t, -3), kind: 'kharchi', amount: 500 });
    await insertRow(db, 'advances', { site_id: s2.id, employee_id: emps[s2.id][0].id, date: addDays(t, -6), kind: 'advance', amount: 7000, note: 'Ghar ke liye' });
    await insertRow(db, 'labour_payments', { site_id: s1.id, employee_id: emps[s1.id][0].id, date: addDays(t, -1), amount: 4000, mode: 'cash', period_from: addDays(t, -days), period_to: addDays(t, -1) });

    // Vendor payment, RA bill (older), receipt
    await insertRow(db, 'vendor_payments', { vendor_id: v1.id, site_id: s1.id, date: addDays(t, -2), amount: 30000, mode: 'bank', ref: 'NEFT 4411' });
  });
  await installBuiltinRules();
  return { ok: true };
}
