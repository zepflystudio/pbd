// Role permissions are enforced on the server for every route (not just hidden in the UI),
// plus edit-window rules, validation, idempotent offline sync, stock and transfer rules, audit log.
import { describe, it, expect, beforeAll } from 'vitest';
import { login, site, one, many, request, getApp } from './helpers.js';
import { today, addDays } from '../src/lib/dates.js';

let owner, manager, munshi1, munshi2, accountant, s1, s2, s3, wh;
const T = today();

beforeAll(async () => {
  [owner, manager, munshi1, munshi2, accountant] = await Promise.all(['owner', 'manager', 'munshi1', 'munshi2', 'accountant'].map(login));
  [s1, s2, s3, wh] = await Promise.all(['TPV-01', 'LXJ-02', 'RSK-03', 'WH-TPV'].map(site));
});

describe('authentication & CSRF', () => {
  it('rejects unauthenticated API access', async () => {
    const r = await request(getApp()).get('/api/sites');
    expect(r.status).toBe(401);
  });
  it('rejects wrong password with generic message', async () => {
    const r = await request(getApp()).post('/api/auth/login').set('X-Requested-With', 'pbd').send({ username: 'owner', password: 'wrong-pass1' });
    expect(r.status).toBe(401);
    expect(r.body.error).toBe('Username ya password galat hai');
    const r2 = await request(getApp()).post('/api/auth/login').set('X-Requested-With', 'pbd').send({ username: 'nobody', password: 'wrong-pass1' });
    expect(r2.body.error).toBe(r.body.error);
  });
  it('mutating request without CSRF header is blocked', async () => {
    const r = await owner.agent.post('/api/expenses').send({ site_id: s1.id, date: T, category: 'misc', amount: 10 });
    expect(r.status).toBe(403);
  });
  it('session cookie is HttpOnly + SameSite=Strict', async () => {
    const r = await request(getApp()).post('/api/auth/login').set('X-Requested-With', 'pbd').send({ username: 'accountant', password: 'Account@1234' });
    const c = r.headers['set-cookie'][0];
    expect(c).toMatch(/HttpOnly/);
    expect(c).toMatch(/SameSite=Strict/);
  });
  it('passwords stored as argon2id hashes', async () => {
    const u = await one(`SELECT password_hash FROM users WHERE username='owner'`);
    expect(u.password_hash.startsWith('$argon2id$')).toBe(true);
  });
});

describe('role matrix', () => {
  const cases = [
    // [who, method, url, body, allowed]
    ['munshi1', 'get', '/api/admin/users', null, false],
    ['manager', 'get', '/api/admin/users', null, false],
    ['accountant', 'get', '/api/admin/audit', null, false],
    ['munshi1', 'get', '/api/automation/rules', null, false],
    ['munshi1', 'get', '/api/whatsapp/status', null, false],
    ['manager', 'post', '/api/whatsapp/send', { to: 'owner', body: 'x' }, false],
    ['munshi1', 'get', '/api/billing/ra', null, false],
    ['manager', 'get', '/api/billing/gst', null, false],
    ['munshi1', 'get', '/api/billing/tally', null, false],
    ['munshi1', 'get', '/api/reports/site_finance', null, false],
    ['accountant', 'get', '/api/reports/site_finance', null, true],
    ['accountant', 'post', '/api/labour/attendance', 'ATT', false],
    ['munshi1', 'post', '/api/labour/labour-payments', 'LPAY', false],
    ['accountant', 'post', '/api/labour/labour-payments', 'LPAY', true],
    ['munshi1', 'get', '/api/tracking/live', null, false],
    ['owner', 'get', '/api/tracking/live', null, true],
    ['manager', 'post', '/api/sites', { code: 'X-1', name: 'Xyz' }, false],
    ['munshi1', 'post', '/api/material/po', 'PO', false],
    ['manager', 'post', '/api/material/po', 'PO', true],
    ['munshi1', 'post', '/api/admin/locks', { date: T, lock: true }, false],
    ['accountant', 'get', '/api/admin/export-all', null, false],
  ];
  for (const [who, method, url, body, allowed] of cases) {
    it(`${who} ${method.toUpperCase()} ${url} → ${allowed ? 'allowed' : '403'}`, async () => {
      const a = { owner, manager, munshi1, munshi2, accountant }[who];
      let b = body;
      if (body === 'ATT') b = { site_id: s1.id, date: T, entries: [{ employee_id: (await one('SELECT id FROM employees WHERE default_site_id=$1 LIMIT 1', [s1.id])).id, status: 'P' }] };
      if (body === 'LPAY') b = { site_id: s1.id, employee_id: (await one('SELECT id FROM employees WHERE default_site_id=$1 LIMIT 1', [s1.id])).id, date: T, amount: 100 };
      if (body === 'PO') b = { site_id: s1.id, date: T, items: [{ material_id: (await one('SELECT id FROM materials LIMIT 1')).id, qty: 1, rate: 1 }] };
      const r = await (b ? a[method](url).send(b) : a[method](url));
      if (allowed) expect(r.status, JSON.stringify(r.body)).toBeLessThan(400);
      else expect(r.status).toBe(403);
    });
  }
});

describe('site scoping', () => {
  it('munshi only sees own site', async () => {
    const r = await munshi1.get('/api/sites');
    expect(r.body.map((s) => s.code)).toEqual(['TPV-01']);
    const ex = await munshi1.get('/api/expenses');
    expect(ex.body.every((e) => e.site_id === s1.id)).toBe(true);
  });
  it('munshi cannot write to another site', async () => {
    const r = await munshi1.post('/api/expenses').send({ site_id: s2.id, date: T, category: 'misc', amount: 50 });
    expect(r.status).toBe(403);
    const a = await munshi1.get(`/api/labour/attendance?site_id=${s2.id}`);
    expect(a.status).toBe(403);
    const o = await munshi1.get(`/api/sites/${s2.id}/overview`);
    expect(o.status).toBe(403);
  });
  it('manager sees assigned sites only and no money in overview', async () => {
    const r = await manager.get('/api/sites');
    expect(r.body.map((s) => s.code).sort()).toEqual(['LXJ-02', 'TPV-01']);
    const o = await manager.get(`/api/sites/${s1.id}/overview`);
    expect(o.body.finance).toBeNull();
    expect((await manager.get(`/api/sites/${s3.id}/overview`)).status).toBe(403);
  });
  it('munshi cannot change dihadi rate, owner can', async () => {
    const e = await one('SELECT * FROM employees WHERE default_site_id=$1 AND type=$2 LIMIT 1', [s1.id, 'beldar']);
    expect((await munshi1.put(`/api/labour/employees/${e.id}`).send({ dihadi_rate: 900 })).status).toBe(403);
    expect((await owner.put(`/api/labour/employees/${e.id}`).send({ dihadi_rate: Number(e.dihadi_rate) })).status).toBe(200);
  });
});

describe('validation blocks empty / abnormal values', () => {
  it('future date, missing date, bad rate, huge dihadi, zero qty', async () => {
    const emp = await one('SELECT id FROM employees WHERE default_site_id=$1 LIMIT 1', [s1.id]);
    expect((await munshi1.post('/api/expenses').send({ site_id: s1.id, date: addDays(T, 2), category: 'misc', amount: 10 })).status).toBe(400);
    expect((await munshi1.post('/api/expenses').send({ site_id: s1.id, category: 'misc', amount: 10 })).status).toBe(400);
    expect((await munshi1.post('/api/expenses').send({ site_id: s1.id, date: '2026-13-45', category: 'misc', amount: 10 })).status).toBe(400);
    expect((await munshi1.post('/api/expenses').send({ site_id: s1.id, date: T, category: 'misc', amount: 0 })).status).toBe(400);
    expect((await munshi1.post('/api/expenses').send({ site_id: s1.id, date: T, category: 'misc', amount: 9999999 })).status).toBe(400);
    const r = await munshi1.post('/api/labour/attendance').send({ site_id: s1.id, date: T, entries: [{ employee_id: emp.id, status: 'P', rate: 25000 }] });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/Dihadi/);
    expect((await munshi1.post('/api/labour/attendance').send({ site_id: s1.id, date: T, entries: [{ employee_id: emp.id, status: 'P', rate: 20 }] })).status).toBe(400);
    expect((await munshi1.post('/api/measurements').send({ site_id: s1.id, date: T, work_type: 'plaster', calc_type: 'manual', qty: 0, unit: 'sqft', rate: 10 })).status).toBe(400);
    expect((await munshi1.post('/api/measurements').send({ site_id: s1.id, date: T, work_type: 'plaster', calc_type: 'plaster', dims: { L: 20, H: 10 }, rate: 0 })).status).toBe(400);
    expect((await munshi1.post('/api/measurements').send({ site_id: s1.id, date: T, work_type: 'plaster', calc_type: 'plaster', dims: { L: 20, H: 10 }, rate: 9999999 })).status).toBe(400);
  });
  it('amount is computed by server — client value ignored', async () => {
    const r = await munshi1.post('/api/measurements').send({ site_id: s1.id, date: T, work_type: 'plaster', calc_type: 'plaster', dims: { L: 20, H: 10 }, unit: 'sqft', rate: 10, amount: 999999, qty: 5 });
    expect(r.status).toBe(201);
    expect(r.body.qty).toBeCloseTo(200, 1);
    expect(r.body.amount).toBeCloseTo(2000, 0);
  });
});

describe('edit window: same day free, back-date needs owner password, locked day blocked', () => {
  const Y = addDays(T, -1);
  it('back-dated entry needs owner password', async () => {
    const body = { site_id: s1.id, date: Y, category: 'misc', amount: 75, description: 'backdate test' };
    const r = await munshi1.post('/api/expenses').send(body);
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('OWNER_PASSWORD_REQUIRED');
    expect((await munshi1.post('/api/expenses').set('X-Owner-Password', 'wrong').send(body)).status).toBe(403);
    const ok = await munshi1.post('/api/expenses').set('X-Owner-Password', 'Owner@1234').send(body);
    expect(ok.status).toBe(201);
  });
  it('offline entry created on its own day syncs later without password', async () => {
    const created = new Date(Date.now() - 86400000).toISOString();
    const r = await munshi1.post('/api/expenses').set('X-Client-Created-At', created).send({ site_id: s1.id, date: Y, category: 'chai_nashta', amount: 60 });
    expect(r.status).toBe(201);
  });
  it('same-day edit allowed, editing old record needs password', async () => {
    const e = (await munshi1.post('/api/expenses').send({ site_id: s1.id, date: T, category: 'misc', amount: 40 })).body;
    expect((await munshi1.put(`/api/expenses/${e.id}`).send({ amount: 45 })).status).toBe(200);
    const old = await one('SELECT id FROM expenses WHERE site_id=$1 AND date < $2 LIMIT 1', [s1.id, T]);
    expect((await munshi1.put(`/api/expenses/${old.id}`).send({ amount: 999 })).status).toBe(403);
    expect((await munshi1.delete(`/api/expenses/${old.id}`)).status).toBe(403);
  });
  it('owner locks a day → nobody can change it until unlock', async () => {
    expect((await owner.post('/api/admin/locks').send({ date: T, site_id: s3.id, lock: true })).status).toBe(200);
    const r = await munshi2.post('/api/expenses').send({ site_id: s3.id, date: T, category: 'misc', amount: 10 });
    expect(r.status).toBe(423);
    const r2 = await owner.post('/api/expenses').set('X-Owner-Password', 'Owner@1234').send({ site_id: s3.id, date: T, category: 'misc', amount: 10 });
    expect(r2.status).toBe(423);
    expect((await munshi2.post('/api/expenses').send({ site_id: s2.id, date: T, category: 'misc', amount: 10 })).status).toBe(201); // other site fine
    await owner.post('/api/admin/locks').send({ date: T, site_id: s3.id, lock: false });
    expect((await munshi2.post('/api/expenses').send({ site_id: s3.id, date: T, category: 'misc', amount: 10 })).status).toBe(201);
  });
});

describe('offline sync idempotency', () => {
  it('same Idempotency-Key twice → one row, same response', async () => {
    const key = 'test-key-' + Date.now();
    const body = { site_id: s1.id, date: T, category: 'bhada', amount: 321, description: 'idem' };
    const a = await munshi1.post('/api/expenses').set('Idempotency-Key', key).send(body);
    const b = await munshi1.post('/api/expenses').set('Idempotency-Key', key).send(body);
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(b.headers['idempotent-replay']).toBe('true');
    expect(b.body.id).toBe(a.body.id);
    const n = await one(`SELECT COUNT(*)::int n FROM expenses WHERE description='idem'`);
    expect(n.n).toBe(1);
  });
  it('failed validation is not cached as success', async () => {
    const key = 'bad-key-' + Date.now();
    const r = await munshi1.post('/api/expenses').set('Idempotency-Key', key).send({ site_id: s1.id, date: T, category: 'misc', amount: -1 });
    expect(r.status).toBe(400);
  });
});

describe('stock & transfers', () => {
  it('cannot consume more than stock', async () => {
    const m = await one(`SELECT id FROM materials WHERE name='PVC Pipe 4 inch'`);
    const r = await munshi1.post('/api/material/consume').send({ site_id: s1.id, date: T, material_id: m.id, qty: 5 });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/Stock kam/);
  });
  it('GRN adds stock with GST, consumption reduces it', async () => {
    const m = await one(`SELECT id FROM materials WHERE name='PVC Pipe 4 inch'`);
    const g = await munshi1.post('/api/material/grn').send({ site_id: s1.id, date: T, items: [{ material_id: m.id, qty: 10, rate: 640 }] });
    expect(g.status).toBe(201);
    expect(g.body.subtotal).toBe(6400);
    expect(g.body.cgst).toBe(576);
    expect(g.body.total).toBe(7552);
    expect((await munshi1.post('/api/material/consume').send({ site_id: s1.id, date: T, material_id: m.id, qty: 4 })).status).toBe(201);
    const bal = await one('SELECT SUM(qty) b FROM stock_moves WHERE site_id=$1 AND material_id=$2', [s1.id, m.id]);
    expect(bal.b).toBe(6);
  });
  it('transfer needs sender dispatch then a different receiver confirm', async () => {
    const m = await one(`SELECT id FROM materials WHERE name='PVC Pipe 4 inch'`);
    const t = (await munshi1.post('/api/material/transfers').send({ from_site_id: s1.id, to_site_id: s2.id, material_id: m.id, qty: 3, date: T })).body;
    expect(t.status).toBe('requested');
    expect((await munshi2.post(`/api/material/transfers/${t.id}/receive`).send({})).status).toBe(400); // not dispatched yet
    expect((await munshi2.post(`/api/material/transfers/${t.id}/dispatch`).send({})).status).toBe(403); // not sender site
    expect((await munshi1.post(`/api/material/transfers/${t.id}/dispatch`).send({})).status).toBe(200);
    expect((await munshi1.post(`/api/material/transfers/${t.id}/receive`).send({})).status).toBe(403); // receiver site only
    const rec = await munshi2.post(`/api/material/transfers/${t.id}/receive`).send({ received_qty: 2 });
    expect(rec.status).toBe(200);
    expect(rec.body.shortage).toBe(1);
    const b1 = await one('SELECT SUM(qty) b FROM stock_moves WHERE site_id=$1 AND material_id=$2', [s1.id, m.id]);
    const b2 = await one('SELECT SUM(qty) b FROM stock_moves WHERE site_id=$1 AND material_id=$2', [s2.id, m.id]);
    expect(b1.b).toBe(3);
    expect(b2.b).toBe(2);
  });
  it('low stock → draft PO (needs approval)', async () => {
    const r = await manager.post('/api/material/low-stock/draft-po').send({ site_id: s2.id });
    expect(r.status).toBe(201);
    const pos = await many(`SELECT * FROM purchase_orders WHERE site_id=$1 AND auto`, [s2.id]);
    expect(pos.every((p) => p.status === 'draft')).toBe(true);
  });
});

describe('audit log', () => {
  it('records create/update/delete with old and new values and AI source', async () => {
    const e = (await munshi1.post('/api/expenses').set('X-Source', 'ai').send({ site_id: s1.id, date: T, category: 'misc', amount: 11, description: 'audit-me' })).body;
    await munshi1.put(`/api/expenses/${e.id}`).send({ amount: 12 });
    await munshi1.delete(`/api/expenses/${e.id}`);
    const rows = await many(`SELECT * FROM audit_log WHERE entity='expenses' AND entity_id=$1 ORDER BY id`, [String(e.id)]);
    expect(rows.map((r) => r.action)).toEqual(['create', 'update', 'delete']);
    expect(rows[0].source).toBe('ai');
    expect(rows[0].user_name).toBe('Mohan Lal');
    expect(rows[1].old_value).toEqual({ amount: 11 });
    expect(rows[1].new_value).toEqual({ amount: 12 });
    expect(rows[2].old_value.description).toBe('audit-me');
  });
});

describe('secure uploads', () => {
  it('rejects non-image disguised as jpg', async () => {
    const r = await munshi1.post('/api/files').attach('file', Buffer.from('<script>alert(1)</script>'), { filename: 'x.jpg', contentType: 'image/jpeg' }).field('site_id', String(s1.id));
    expect(r.status).toBe(400);
  });
  it('accepts a real PNG and re-encodes to JPEG', async () => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    const r = await munshi1.post('/api/files').attach('file', png, { filename: 'a.png', contentType: 'image/png' }).field('site_id', String(s1.id)).field('entity', 'expense');
    expect(r.status).toBe(201);
    expect(r.body.mime).toBe('image/jpeg');
    expect((await munshi2.get(`/api/files/${r.body.id}`)).status).toBe(403); // other site's munshi
    expect((await owner.get(`/api/files/${r.body.id}`)).status).toBe(200);
  });
});

describe('GPS geofence auto-attendance (token link)', () => {
  it('enter marks present, leaving marks out, duplicates ignored', async () => {
    const emp = await one(`SELECT * FROM employees WHERE type='supervisor' LIMIT 1`);
    const base = Date.now() - 60 * 60000;
    const inside = { lat: Number(s3.lat), lng: Number(s3.lng) };
    const pts = [
      { id: 'gps-p1', t: base, ...inside, acc: 15 },
      { id: 'gps-p2', t: base + 10 * 60000, lat: inside.lat + 0.0003, lng: inside.lng, acc: 15 },
    ];
    const r1 = await request(getApp()).post(`/api/track/${emp.track_token}/points`).send({ points: pts });
    expect(r1.status, JSON.stringify(r1.body)).toBe(200);
    expect(r1.body.events[0]).toMatchObject({ kind: 'in', site_id: s3.id });
    const att = await one('SELECT * FROM attendance WHERE employee_id=$1 AND date=$2', [emp.id, T]);
    expect(att.source).toBe('gps');
    const away = [{ id: 'gps-p3', t: base + 20 * 60000, lat: inside.lat + 0.01, lng: inside.lng, acc: 15 }, { id: 'gps-p4', t: base + 22 * 60000, lat: inside.lat + 0.02, lng: inside.lng, acc: 15 }];
    const r2 = await request(getApp()).post(`/api/track/${emp.track_token}/points`).send({ points: away });
    expect(r2.body.events[0]).toMatchObject({ kind: 'out', site_id: s3.id });
    const again = await request(getApp()).post(`/api/track/${emp.track_token}/points`).send({ points: away });
    expect(again.body.inserted).toBe(0);
    const att2 = await one('SELECT * FROM attendance WHERE employee_id=$1 AND date=$2', [emp.id, T]);
    expect(att2.out_time).not.toBeNull();
    const tl = await owner.get(`/api/tracking/timeline?employee_id=${emp.id}`);
    expect(tl.body.visits.length).toBeGreaterThanOrEqual(1);
    expect(tl.body.points.length).toBe(4);
  });
  it('bad token → 404; tracking disabled → 403', async () => {
    expect((await request(getApp()).get('/api/track/not-a-real-token-123')).status).toBe(404);
    const e = await one(`SELECT * FROM employees WHERE tracking_enabled=false LIMIT 1`);
    const r = await request(getApp()).post(`/api/track/${e.track_token}/points`).send({ points: [{ id: 'xx1234', t: Date.now(), lat: 30, lng: 78, acc: 10 }] });
    expect(r.status).toBe(403);
  });
});

describe('client billing', () => {
  it('RA bill from measured BOQ work, receipt updates status, no over-receipt', async () => {
    const pv = await accountant.get(`/api/billing/ra/preview?site_id=${s1.id}`);
    expect(pv.body.items.length).toBeGreaterThan(0);
    const b = await accountant.post('/api/billing/ra').send({ site_id: s1.id, date: T, retention_pct: 5, tds_pct: 1 });
    expect(b.status, JSON.stringify(b.body)).toBe(201);
    expect(b.body.net_receivable).toBeGreaterThan(0);
    const again = await accountant.get(`/api/billing/ra/preview?site_id=${s1.id}`);
    expect(again.body.items.length).toBe(0); // everything measured is now billed
    expect((await accountant.post('/api/billing/receipts').send({ site_id: s1.id, ra_bill_id: b.body.id, date: T, amount: b.body.net_receivable + 100 })).status).toBe(400);
    expect((await accountant.post('/api/billing/receipts').send({ site_id: s1.id, ra_bill_id: b.body.id, date: T, amount: 1000 })).status).toBe(201);
    expect((await one('SELECT status FROM ra_bills WHERE id=$1', [b.body.id])).status).toBe('partly_paid');
  });
  it('petty contractor bill from MB, balance = bills − payments', async () => {
    const c = await one(`SELECT id FROM contractors WHERE name LIKE 'Bhupendra%'`);
    const ms = await many('SELECT id, amount FROM measurements WHERE contractor_id=$1 AND contractor_bill_id IS NULL', [c.id]);
    const b = await accountant.post('/api/contractors/bills').send({ contractor_id: c.id, site_id: s1.id, date: T, measurement_ids: ms.map((m) => m.id), deduction: 100 });
    expect(b.status, JSON.stringify(b.body)).toBe(201);
    const gross = ms.reduce((s, m) => s + m.amount, 0);
    expect(b.body.net).toBeCloseTo(gross - 100, 2);
    const st = await accountant.get(`/api/contractors/${c.id}/statement`);
    expect(st.body.balance).toBeCloseTo(gross - 100 - 3000, 2);
    expect((await accountant.post('/api/contractors/bills').send({ contractor_id: c.id, site_id: s1.id, date: T, measurement_ids: [ms[0].id] })).status).toBe(400); // already billed
  });
});
