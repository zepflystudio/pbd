import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { loadSession, csrfGuard } from './middleware/auth.js';
import { idempotency } from './middleware/idempotency.js';
import { authRouter } from './routes/auth.js';
import { sitesRouter } from './routes/sites.js';
import { labourRouter } from './routes/labour.js';
import { measurementsRouter } from './routes/measurements.js';
import { contractorsRouter } from './routes/contractors.js';
import { materialRouter } from './routes/material.js';
import { toolsRouter, expensesRouter } from './routes/tools.js';
import { billingRouter } from './routes/billing.js';
import { tradeRouter } from './routes/trade.js';
import { filesRouter } from './routes/files.js';
import { dprRouter } from './routes/dpr.js';
import { trackingRouter, trackPublicRouter } from './routes/tracking.js';
import { reportsRouter } from './routes/reports.js';
import { adminRouter, alertsRouter, automationRouter, whatsappRouter, aiRouter } from './routes/system.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', process.env.TRUST_PROXY ? Number(process.env.TRUST_PROXY) : 'loopback');

  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'", "'unsafe-inline'"], // Next.js static export inlines bootstrap scripts
        'style-src': ["'self'", "'unsafe-inline'"],
        'img-src': ["'self'", 'data:', 'blob:', 'https://*.tile.openstreetmap.org'],
        'connect-src': ["'self'"],
        'worker-src': ["'self'"],
        'media-src': ["'self'", 'blob:'],
        'frame-ancestors': ["'none'"],
        'upgrade-insecure-requests': config.isProd ? [] : null,
      },
    },
    crossOriginEmbedderPolicy: false,
    hsts: config.isProd,
  }));
  app.use((req, res, next) => { res.setHeader('Permissions-Policy', 'geolocation=(self), microphone=(self), camera=(self)'); next(); });

  if (config.corsOrigin) {
    app.use('/api', (req, res, next) => {
      if (req.get('origin') === config.corsOrigin) {
        res.setHeader('Access-Control-Allow-Origin', config.corsOrigin);
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Requested-With, X-Source, X-Owner-Password, X-Client-Created-At, Idempotency-Key');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE');
        if (req.method === 'OPTIONS') return res.sendStatus(204);
      }
      next();
    });
  }

  app.use('/api', rateLimit({ windowMs: 60_000, limit: config.isTest ? 100000 : 600, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Bahut zyada requests — thoda rukiye' } }));
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  app.get('/api/health', (req, res) => res.json({ ok: true, time: new Date().toISOString() }));
  app.use('/api/track', trackPublicRouter()); // token link for employees, no login

  app.use('/api', loadSession, csrfGuard, idempotency);
  app.use('/api/auth', authRouter());
  app.use('/api/sites', sitesRouter());
  app.use('/api/labour', labourRouter());
  app.use('/api/measurements', measurementsRouter());
  app.use('/api/contractors', contractorsRouter());
  app.use('/api/material', materialRouter());
  app.use('/api/tools', toolsRouter());
  app.use('/api/expenses', expensesRouter());
  app.use('/api/billing', billingRouter());
  app.use('/api/trade', tradeRouter());
  app.use('/api/files', filesRouter());
  app.use('/api/dpr', dprRouter());
  app.use('/api/tracking', trackingRouter());
  app.use('/api/reports', reportsRouter());
  app.use('/api/admin', adminRouter());
  app.use('/api/alerts', alertsRouter());
  app.use('/api/automation', automationRouter());
  app.use('/api/whatsapp', whatsappRouter());
  app.use('/api/ai', aiRouter());
  app.use('/api', (req, res) => res.status(404).json({ error: 'API route nahi mila' }));

  // Static PWA (Next.js export)
  if (fs.existsSync(config.webDir)) {
    app.use('/sw.js', (req, res, next) => { res.setHeader('Cache-Control', 'no-cache'); res.setHeader('Service-Worker-Allowed', '/'); next(); });
    app.use(express.static(config.webDir, { extensions: ['html'], index: 'index.html', setHeaders: (res, fp) => { if (fp.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache'); else if (fp.includes(`${path.sep}_next${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable'); } }));
    app.use((req, res) => res.status(404).sendFile(path.join(config.webDir, '404.html'), (e) => e && res.end()));
  }

  // Errors — never leak stack traces to the client.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, _next) => {
    if (err?.type === 'entity.too.large' || err?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'File/data bahut bada hai' });
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Galat data' });
    if (err?.code === '23505') return res.status(409).json({ error: 'Yeh entry pehle se hai (duplicate)' });
    if (err?.code === '23503') return res.status(400).json({ error: 'Juda hua record nahi mila ya abhi use mein hai' });
    if (err?.code === '23514' || err?.code === '22P02' || err?.code === '22007' || err?.code === '22008') return res.status(400).json({ error: 'Galat value — check karein' });
    const status = err?.status && err.status >= 400 && err.status < 600 ? err.status : 500;
    if (status >= 500) console.error('[error]', req.method, req.originalUrl, err);
    const body = { error: status >= 500 ? 'Server mein dikkat — dobara try karein' : err.message };
    if (err?.field) body.field = err.field;
    if (err?.code && typeof err.code === 'string' && /^[A-Z_]+$/.test(err.code)) body.code = err.code;
    if (err?.issues) body.issues = err.issues;
    res.status(status).json(body);
  });
  return app;
}
