// Automation rule triggers, cooldown, actions (WhatsApp mocked, alert, reminder), daily send limit,
// and the AI assistant path without an API key (rule parser → same API → audit source 'ai').
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { login, site, one, many, q } from './helpers.js';
import { runRule, runAllRules, BUILTIN_RULES } from '../src/services/automation.js';
import { setTransport, findContact } from '../src/services/whatsapp.js';
import { config } from '../src/config.js';
import { today } from '../src/lib/dates.js';
import { runBackup, restoreBackup, listBackups } from '../src/services/backup.js';

const sent = [];
let owner, munshi1, s1, s2;

beforeAll(async () => {
  setTransport(async (jid, text) => { sent.push({ jid, text }); });
  owner = await login('owner');
  munshi1 = await login('munshi1');
  s1 = await site('TPV-01'); s2 = await site('LXJ-02');
});
afterAll(() => setTransport(null));

async function makeRule(body) {
  const r = await owner.post('/api/automation/rules').send(body);
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return one('SELECT * FROM automation_rules WHERE id=$1', [r.body.id]);
}

describe('ready-made rules', () => {
  it('ships 8–10+ built-in rules', async () => {
    const rules = await many('SELECT * FROM automation_rules WHERE builtin');
    expect(rules.length).toBe(BUILTIN_RULES.length);
    expect(rules.length).toBeGreaterThanOrEqual(8);
  });
  it('runAllRules executes without errors', async () => {
    const out = await runAllRules();
    expect(out.filter((x) => x.error)).toEqual([]);
  });
});

describe('late arrival → WhatsApp owner', () => {
  it('fires once per employee, then cooldown blocks repeats', async () => {
    const rule = await makeRule({ name: 'Test late 5', trigger: 'late_arrival', params: { count: 5, days: 30, min_late_minutes: 15 }, cooldown_hours: 24,
      actions: [{ type: 'whatsapp', to: 'owner', message: '{employee} {count} baar late' }, { type: 'alert', severity: 'warning', message: 'Late: {employee}' }] });
    sent.length = 0;
    const r1 = await runRule(rule);
    const pappu = r1.fired.find((f) => String(f.vars.employee).startsWith('Pappu'));
    expect(pappu, JSON.stringify(r1.fired.map((f) => f.vars.employee))).toBeTruthy();
    expect(pappu.vars.count).toBeGreaterThanOrEqual(5);
    expect(sent.some((m) => m.text.startsWith(pappu.vars.employee) && m.jid === '919876500001@s.whatsapp.net')).toBe(true);
    const log = await one(`SELECT * FROM wa_messages WHERE source='automation' AND body LIKE $1 ORDER BY id DESC`, [`${pappu.vars.employee}%`]);
    expect(log.status).toBe('sent');
    expect(log.rule_id).toBe(rule.id);
    expect(await one(`SELECT 1 FROM alerts WHERE message=$1`, [`Late: ${pappu.vars.employee}`])).toBeTruthy();
    const audit = await one(`SELECT * FROM audit_log WHERE entity='automation_rules' AND entity_id=$1 AND source='automation'`, [String(rule.id)]);
    expect(audit).toBeTruthy();
    const r2 = await runRule(rule);
    expect(r2.fired.length).toBe(0);
    expect(r2.matches).toBe(r1.matches);
  });
  it('high threshold → no match', async () => {
    const rule = await makeRule({ name: 'Late 99', trigger: 'late_arrival', params: { count: 99, days: 30 }, actions: [{ type: 'alert', message: 'x' }] });
    expect((await runRule(rule)).matches).toBe(0);
  });
});

describe('other triggers', () => {
  it('missing entry (after 00:00) → alert for sites without attendance today', async () => {
    const rule = await makeRule({ name: 'Missing test', trigger: 'missing_entry', params: { after_time: '00:00', kinds: ['attendance'] }, actions: [{ type: 'alert', message: '{site}: {missing} nahi' }] });
    const r = await runRule(rule);
    const sitesWithAtt = new Set((await many('SELECT DISTINCT site_id FROM attendance WHERE date=$1', [today()])).map((x) => x.site_id));
    const running = await many(`SELECT id, name FROM sites WHERE status='running' AND NOT is_warehouse`);
    expect(r.fired.length).toBe(running.filter((s) => !sitesWithAtt.has(s.id)).length);
  });
  it('budget overrun with negative margin fires for every budgeted site', async () => {
    const rule = await makeRule({ name: 'Budget test', trigger: 'budget_overrun', params: { margin_pct: -100 }, actions: [{ type: 'reminder', hours: 2, message: 'Check {site}' }] });
    const r = await runRule(rule);
    expect(r.fired.length).toBeGreaterThanOrEqual(3);
    expect(await one(`SELECT 1 FROM reminders WHERE title LIKE 'Check %' AND source='automation'`)).toBeTruthy();
  });
  it('low stock trigger matches real low stock', async () => {
    const rule = await makeRule({ name: 'Low test', trigger: 'low_stock', actions: [{ type: 'alert', message: '{site} {material} {balance}' }] });
    const r = await runRule(rule, { dryRun: true });
    expect(r.matches).toBeGreaterThan(0);
    expect(await one('SELECT 1 FROM automation_runs WHERE rule_id=$1', [rule.id])).toBeNull(); // dry run records nothing
  });
  it('expense spike, payment due, advance high, stage delay evaluate', async () => {
    await munshi1.post('/api/expenses').send({ site_id: s1.id, date: today(), category: 'misc', amount: 50 });
    const emp = await one('SELECT id FROM employees WHERE default_site_id=$1 LIMIT 1', [s1.id]);
    expect((await munshi1.post('/api/labour/advances').send({ site_id: s1.id, employee_id: emp.id, date: today(), kind: 'advance', amount: 40000 })).status).toBe(201);
    for (const [trigger, params] of [['expense_spike', { amount: 1 }], ['payment_due', { party: 'vendor', days: 0 }], ['advance_high', { amount: 1000 }], ['stage_delay', { days: 1 }], ['absent_streak', { days: 1 }], ['low_manpower', { min: 100, after_time: '00:00' }], ['daily_report', { at_time: '00:00' }]]) {
      const rule = await makeRule({ name: `T ${trigger}`, trigger, params, actions: [{ type: 'alert', message: trigger }] });
      const r = await runRule(rule, { dryRun: true });
      expect(r.matches, trigger).toBeGreaterThan(0);
    }
  });
  it('rule validation via API', async () => {
    expect((await owner.post('/api/automation/rules').send({ name: 'Bad', trigger: 'nope', actions: [{ type: 'alert' }] })).status).toBe(400);
    expect((await owner.post('/api/automation/rules').send({ name: 'No actions', trigger: 'low_stock', actions: [] })).status).toBe(400);
    const t = await owner.post(`/api/automation/rules/${(await one('SELECT id FROM automation_rules LIMIT 1')).id}/test`).send({});
    expect(t.status).toBe(200);
  });
});

describe('WhatsApp', () => {
  it('finds contacts by name from staff / workers', async () => {
    expect((await findContact('Rakesh')).phone).toBe('919876500002');
    expect((await findContact('9876543210')).phone).toBe('919876543210');
    expect(await findContact('Zzzz Nobody')).toBeNull();
  });
  it('per-day send limit blocks extra messages', async () => {
    const old = config.whatsapp.dailyLimit;
    const n = (await one(`SELECT COUNT(*)::int n FROM wa_messages WHERE status='sent'`)).n;
    config.whatsapp.dailyLimit = n;
    const r = await owner.post('/api/whatsapp/send').send({ to: 'owner', body: 'limit test' });
    expect(r.body.status).toBe('blocked_limit');
    config.whatsapp.dailyLimit = old;
  });
});

describe('AI assistant without API key (rule parser path)', () => {
  it('expense command → confirm draft → normal API with X-Source ai', async () => {
    const r = await munshi1.post('/api/ai/command').send({ text: 'chai 230 kharcha', site_id: s1.id });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ kind: 'action', needs_confirm: true, via: 'rules', request: { method: 'POST', endpoint: '/api/expenses' } });
    expect(r.body.request.body).toMatchObject({ site_id: s1.id, amount: 230, category: 'chai_nashta' });
    const saved = await munshi1.post('/api/expenses').set('X-Source', 'ai').send(r.body.request.body);
    expect(saved.status).toBe(201);
    const a = await one(`SELECT source FROM audit_log WHERE entity='expenses' AND entity_id=$1 AND action='create'`, [String(saved.body.id)]);
    expect(a.source).toBe('ai');
  });
  it('attendance by spoken names resolves workers and previews dihadi from DB rates', async () => {
    const emp = await one(`SELECT * FROM employees WHERE default_site_id=$1 AND type='mistri' ORDER BY id LIMIT 1`, [s1.id]);
    const first = emp.name.split(' ')[0];
    const r = await munshi1.post('/api/ai/command').send({ text: `${first} hazir`, site_id: s1.id });
    expect(r.body.kind).toBe('action');
    expect(r.body.request.body.entries[0].employee_id).toBeDefined();
    expect(r.body.preview.rows[0].Dihadi).toContain('₹');
  });
  it('question → deterministic answer', async () => {
    const r = await munshi1.post('/api/ai/command').send({ text: 'aaj kitna kharcha hua', site_id: s1.id });
    expect(r.body.kind).toBe('answer');
    expect(r.body.text).toMatch(/kul kharcha ₹/);
  });
  it('role respected: munshi cannot ask dues', async () => {
    const r = await munshi1.post('/api/ai/command').send({ text: 'kitna payment baki hai?', site_id: s1.id });
    expect(r.body.text).toMatch(/Owner\/Accountant/);
  });
  it('unknown command → clarify, no crash', async () => {
    const r = await munshi1.post('/api/ai/command').send({ text: 'kuch bhi random', site_id: s1.id });
    expect(r.body.kind).toBe('clarify');
  });
  it('summary works without AI', async () => {
    const r = await owner.get(`/api/ai/summary?site_id=${s1.id}&period=weekly`);
    expect(r.status).toBe(200);
    expect(r.body.text).toMatch(/Hazri/);
  });
});

describe('backup & restore', () => {
  it('backup then restore gives identical row counts', async () => {
    const before = await one('SELECT (SELECT COUNT(*) FROM attendance) a, (SELECT COUNT(*) FROM expenses) e, (SELECT COUNT(*) FROM audit_log) l');
    const b = await runBackup({ reason: 'test' });
    expect(listBackups().some((x) => x.file === b.file)).toBe(true);
    await q(`DELETE FROM expenses WHERE description LIKE 'Chai%'`);
    await restoreBackup(path.join(config.backup.dir, b.file));
    const after = await one('SELECT (SELECT COUNT(*) FROM attendance) a, (SELECT COUNT(*) FROM expenses) e, (SELECT COUNT(*) FROM audit_log) l');
    expect(after).toEqual(before);
    // sequences continue after restore
    const r = await (await login('munshi1', { fresh: true })).post('/api/expenses').send({ site_id: s1.id, date: today(), category: 'misc', amount: 5 });
    expect(r.status).toBe(201);
    fs.rmSync(path.join(config.backup.dir, b.file));
  });
});
