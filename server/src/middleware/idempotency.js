// Offline sync safety: every queued write carries Idempotency-Key (client UUID).
// The first request is executed and its response stored; any retry returns the stored response.
import { one, q } from '../db.js';

const KEY_RE = /^[A-Za-z0-9_-]{8,80}$/;
const CLEAR = 'DELETE FROM idempotency_keys WHERE key=$1';

export async function idempotency(req, res, next) {
  const key = req.get('idempotency-key');
  if (!key || req.method === 'GET') return next();
  if (!KEY_RE.test(key)) return res.status(400).json({ error: 'Bad Idempotency-Key' });
  const uid = req.ctx?.user?.id ?? 0;
  const k = `${uid}:${key}`;
  try {
    const ins = await one(`INSERT INTO idempotency_keys(key, user_id, status, response) VALUES ($1,$2,0,'{}') ON CONFLICT (key) DO NOTHING RETURNING key`, [k, uid]);
    if (!ins) {
      const prev = await one('SELECT status, response FROM idempotency_keys WHERE key=$1', [k]);
      if (!prev || prev.status === 0) return res.status(409).json({ error: 'Pehle wali request abhi chal rahi hai', retry: true });
      res.set('Idempotent-Replay', 'true');
      return res.status(prev.status).json(prev.response);
    }
  } catch (e) { return next(e); }

  const json = res.json.bind(res);
  let stored = false;
  res.json = (body) => {
    stored = true;
    const st = res.statusCode;
    const retryable = st >= 500 || st === 401 || st === 409 || st === 423 || st === 429 || (st === 403 && body?.code === 'OWNER_PASSWORD_REQUIRED');
    const p = retryable ? q(CLEAR, [k]) : q('UPDATE idempotency_keys SET status=$2, response=$3 WHERE key=$1', [k, st, JSON.stringify(body ?? {})]);
    p.catch((e) => console.error('[idem]', e.message));
    return json(body);
  };
  res.on('close', () => { if (!stored) q(CLEAR + ' AND status=0', [k]).catch(() => {}); });
  next();
}
