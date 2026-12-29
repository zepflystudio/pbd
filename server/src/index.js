import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config, assertProdSecrets } from './config.js';
import { migrate, one } from './db.js';
import { createApp } from './app.js';
import { setLimits } from './lib/validate.js';
import { installBuiltinRules, attachEventTriggers } from './services/automation.js';
import { startScheduler } from './scheduler.js';
import { startWhatsApp, hasSession } from './services/whatsapp.js';

import net from 'node:net';

/** Windows can let two programs share a port silently (IPv4 vs IPv6). Refuse to start if something already answers. */
function portBusy(port) {
  return new Promise((resolve) => {
    const sock = net.connect({ port, host: '127.0.0.1' });
    sock.setTimeout(800);
    sock.once('connect', () => { sock.destroy(); resolve(true); });
    sock.once('timeout', () => { sock.destroy(); resolve(false); });
    sock.once('error', () => resolve(false));
  });
}

export async function boot() {
  if (await portBusy(config.port)) {
    throw new Error(`Port ${config.port} is already used by another program. Set a different PORT in .env (e.g. PORT=4010) and start again.`);
  }
  if (config.isProd) assertProdSecrets();
  await migrate();
  setLimits((await one(`SELECT value FROM settings WHERE key='limits'`))?.value);
  await installBuiltinRules();
  attachEventTriggers();
  if (config.schedulerEnabled) {
    startScheduler();
    import('./services/alerts.js').then((m) => m.scanAlerts()).catch((e) => console.error('[alerts]', e.message));
  }
  if (config.whatsapp.enabled && config.encryptionKey && (await hasSession())) startWhatsApp().catch((e) => console.error('[whatsapp]', e.message));
  const app = createApp();
  return new Promise((resolve) => {
    const srv = app.listen(config.port, () => { console.log(`[server] PBD ERP running on http://localhost:${config.port}`); resolve(srv); });
  });
}

// Run directly (`node server/src/index.js`): start the server. When imported (start.js, tests) only `boot` is exported.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  boot().catch((e) => { console.error(e); process.exit(1); });
}
