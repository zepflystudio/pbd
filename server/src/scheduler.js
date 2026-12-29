import cron from 'node-cron';
import { config } from './config.js';
import { q } from './db.js';
import { runBackup } from './services/backup.js';
import { scanAlerts } from './services/alerts.js';
import { runAllRules } from './services/automation.js';
import { closeStaleVisits } from './routes/tracking.js';

const safe = (name, fn) => async () => { try { await fn(); } catch (e) { console.error(`[cron:${name}]`, e.message); } };

export function startScheduler() {
  const opts = { timezone: 'Asia/Kolkata' };
  cron.schedule(config.backup.cron, safe('backup', () => runBackup()), opts);                 // daily DB backup
  cron.schedule('*/30 * * * *', safe('alerts', scanAlerts), opts);                             // system alerts
  cron.schedule('*/15 * * * *', safe('automation', () => runAllRules()), opts);                // owner rules
  cron.schedule('*/10 * * * *', safe('gps-stale', closeStaleVisits), opts);                    // GPS visits with no signal
  cron.schedule('15 3 * * *', safe('cleanup', async () => {
    await q(`DELETE FROM idempotency_keys WHERE created_at < now() - interval '30 days'`);
    await q(`DELETE FROM sessions WHERE expires_at < now()`);
    await q(`DELETE FROM ai_cache WHERE created_at < now() - interval '60 days'`);
  }), opts);
  console.log('[cron] scheduler started (IST)');
}
