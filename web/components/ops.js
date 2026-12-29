'use client';
// Shared helpers for daily operation pages (material, expense, advance, tools, DPR).
import { useEffect, useState, useCallback } from 'react';
import { get, api } from '@/lib/api';
import { useToast } from './ui';

/** Load a GET endpoint; returns [data, reload, error]. Pass null url to skip. */
export function useList(url) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => {
    if (!url) { setData([]); return; }
    setErr('');
    get(url).then(setData).catch((e) => { setErr(e.message); setData([]); });
  }, [url]);
  useEffect(() => { load(); }, [load]);
  return [data, load, err];
}

/** Upload a photo/PDF. Returns file row ({id,...}). Throws if offline. */
export async function uploadFile(file, { site_id, entity, entity_id, caption } = {}) {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new Error('Offline — photo network आने पर ही upload होगी');
  const fd = new FormData();
  fd.append('file', file);
  if (site_id) fd.append('site_id', String(site_id));
  if (entity) fd.append('entity', entity);
  if (entity_id) fd.append('entity_id', String(entity_id));
  if (caption) fd.append('caption', caption);
  return api('/api/files', { method: 'POST', form: fd });
}

/** Camera / file picker button that uploads and calls onUploaded(fileRow). */
export function PhotoButton({ label = 'Bill फोटो लें', site_id, entity, entity_id, caption, onUploaded, accept = 'image/*,application/pdf' }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <label className="btn" style={{ cursor: 'pointer' }}>
      {busy ? 'Upload हो रहा है…' : label}
      <input type="file" accept={accept} capture="environment" style={{ display: 'none' }} disabled={busy}
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          setBusy(true);
          try { const r = await uploadFile(f, { site_id, entity, entity_id, caption }); onUploaded?.(r); toast('Photo upload ✔'); }
          catch (x) { toast(x.message, 'err', 4000); }
          finally { setBusy(false); }
        }} />
    </label>
  );
}

export const fileUrl = (id) => `/api/files/${id}`;

/** Site-scoped worker list (default site + unassigned). */
export function useWorkers(site) {
  return useList(site ? `/api/labour/attendance?site_id=${site}` : null);
}
