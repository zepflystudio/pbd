// Every read endpoint responds without server errors for the owner (catches SQL / wiring mistakes).
import { describe, it, expect, beforeAll } from 'vitest';
import { login, site } from './helpers.js';

const GETS = [
  '/api/auth/me', '/api/sites', '/api/sites/all-locations', '/api/sites/stages', '/api/sites/boq',
  '/api/labour/employees', '/api/labour/advances', '/api/labour/labour-payments', '/api/labour/attendance/list', '/api/labour/payroll',
  '/api/measurements', '/api/measurements/calculators', '/api/measurements/pnl',
  '/api/contractors', '/api/contractors/dues', '/api/contractors/bills', '/api/contractors/payments',
  '/api/material/materials', '/api/material/vendors', '/api/material/requests', '/api/material/stock', '/api/material/moves', '/api/material/low-stock', '/api/material/po', '/api/material/grn', '/api/material/transfers',
  '/api/tools', '/api/expenses', '/api/expenses/summary', '/api/billing/ra', '/api/billing/receipts', '/api/billing/vendor-payments', '/api/billing/dues', '/api/billing/gst',
  '/api/files', '/api/dpr', '/api/tracking/live', '/api/tracking/sites', '/api/reports',
  '/api/admin/users', '/api/admin/settings', '/api/admin/locks', '/api/admin/audit', '/api/admin/backups',
  '/api/alerts', '/api/alerts/health', '/api/alerts/labour-suggestions', '/api/alerts/reminders',
  '/api/automation/catalog', '/api/automation/rules', '/api/automation/runs', '/api/whatsapp/status', '/api/whatsapp/messages', '/api/ai/status', '/api/ai/summary',
];

describe('API smoke (owner)', () => {
  let owner, s1;
  beforeAll(async () => { owner = await login('owner'); s1 = await site('TPV-01'); });

  for (const url of GETS) {
    it(`GET ${url}`, async () => {
      const r = await owner.get(url);
      expect(r.status, JSON.stringify(r.body).slice(0, 300)).toBe(200);
    });
  }

  it('site overview + attendance sheet + dpr summary + ra preview', async () => {
    for (const url of [`/api/sites/${s1.id}/overview`, `/api/labour/attendance?site_id=${s1.id}`, `/api/dpr/summary?site_id=${s1.id}`, `/api/billing/ra/preview?site_id=${s1.id}`, `/api/labour/employees/1/track-link`]) {
      const r = await owner.get(url);
      expect(r.status, `${url} ${JSON.stringify(r.body).slice(0, 300)}`).toBe(200);
    }
  });

  it('every report in every format', async () => {
    const list = (await owner.get('/api/reports')).body;
    expect(list.length).toBeGreaterThan(10);
    for (const rep of list) {
      for (const fmt of ['json', 'csv', 'xlsx', 'pdf']) {
        const r = await owner.get(`/api/reports/${rep.name}?period=monthly&format=${fmt}`);
        expect(r.status, `${rep.name} ${fmt} ${r.text?.slice(0, 200)}`).toBe(200);
      }
    }
  });

  it('DPR PDF, RA bill PDF, Tally XML, full export', async () => {
    expect((await owner.get(`/api/dpr/pdf?site_id=${s1.id}`)).status).toBe(200);
    const m = await owner.get('/api/billing/tally?part=masters&from=2000-01-01');
    expect(m.status).toBe(200);
    expect(m.text).toContain('<LEDGER NAME="Purchase - Construction Material"');
    const v = await owner.get('/api/billing/tally?part=vouchers&from=2000-01-01');
    expect(v.text).toContain('VCHTYPE="Purchase"');
    const x = await owner.get('/api/admin/export-all');
    expect(x.status).toBe(200);
  });
});
