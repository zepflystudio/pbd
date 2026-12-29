// Audit log: every create / update / delete with who, when, source, old and new value.
const SKIP = new Set(['password_hash', 'token_hash', 'track_token']);

function clean(v) {
  if (!v || typeof v !== 'object') return v ?? null;
  const o = {};
  for (const [k, val] of Object.entries(v)) if (!SKIP.has(k)) o[k] = val;
  return o;
}

/** Only changed fields are kept for updates (old/new pairs stay comparable). */
function diff(oldV, newV) {
  if (!oldV || !newV) return [clean(oldV), clean(newV)];
  const o = {}, n = {};
  for (const k of new Set([...Object.keys(oldV), ...Object.keys(newV)])) {
    if (SKIP.has(k) || k === 'updated_at') continue;
    if (JSON.stringify(oldV[k]) !== JSON.stringify(newV[k])) { o[k] = oldV[k] ?? null; n[k] = newV[k] ?? null; }
  }
  return [o, n];
}

export async function audit(db, ctx, { action, entity, entity_id = null, site_id = null, old = null, value = null }) {
  const [o, n] = action === 'update' ? diff(old, value) : [clean(old), clean(value)];
  if (action === 'update' && Object.keys(n).length === 0) return;
  await db.q(
    `INSERT INTO audit_log (user_id, user_name, source, action, entity, entity_id, site_id, old_value, new_value, ip)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [ctx?.user?.id ?? null, ctx?.user?.name ?? ctx?.actor ?? null, ctx?.source || 'ui', action, entity,
      entity_id === null ? null : String(entity_id), site_id ?? o?.site_id ?? n?.site_id ?? null,
      o ? JSON.stringify(o) : null, n ? JSON.stringify(n) : null, ctx?.ip ?? null]
  );
}

export const systemCtx = (source = 'system', actor = 'System') => ({ user: null, sites: null, system: true, source, actor, ip: null });
