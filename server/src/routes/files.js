// Secure uploads (OWASP File Upload Cheat Sheet):
//  * size limit, single file, memory buffer only
//  * type decided by magic bytes (file-type), not by name or client mime
//  * images re-encoded with sharp → strips EXIF/GPS metadata and any embedded payloads
//  * random server-side file names, stored outside the web root, served with nosniff + attachment for PDFs
//  * download requires login and site access
import express from 'express';
import multer from 'multer';
import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';
import { fileTypeFromBuffer } from 'file-type';
import { r, ALL } from '../lib/route.js';
import { one, many } from '../db.js';
import { config } from '../config.js';
import { randomToken } from '../lib/crypto.js';
import { canSite } from '../middleware/auth.js';
import { bad, notFound, forbidden } from '../lib/errors.js';
import { audit } from '../lib/audit.js';
import { dbRoot } from '../db.js';

const ALLOWED = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf']);
const ENTITIES = new Set(['dpr', 'expense', 'grn', 'bill', 'site', 'measurement', 'ai']);

export const uploadDir = () => path.join(config.dataDir, 'uploads');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.uploadMaxMb * 1024 * 1024, files: 1, fields: 10 } });

export async function storeUpload(buf, { ctx, site_id, entity, entity_id, caption }) {
  const ft = await fileTypeFromBuffer(buf);
  if (!ft || !ALLOWED.has(ft.mime)) throw bad('Sirf photo (JPG/PNG/WEBP) ya PDF upload karein');
  let out = buf, mime = ft.mime, ext = ft.ext;
  if (mime.startsWith('image/')) {
    try {
      out = await sharp(buf, { failOn: 'error', limitInputPixels: 40_000_000 }).rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 78 }).toBuffer();
    } catch { throw bad('Photo kharab hai ya padhi nahi ja saki'); }
    mime = 'image/jpeg'; ext = 'jpg';
  }
  fs.mkdirSync(uploadDir(), { recursive: true });
  const name = `${randomToken(16)}.${ext}`;
  fs.writeFileSync(path.join(uploadDir(), name), out, { flag: 'wx' });
  const row = await one(`INSERT INTO files (stored_name, mime, size, site_id, entity, entity_id, caption, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, mime, size, site_id, entity, entity_id, caption, created_at`,
    [name, mime, out.length, site_id || null, entity || null, entity_id || null, caption || null, ctx.user?.id ?? null]);
  await audit(dbRoot, ctx, { action: 'create', entity: 'files', entity_id: row.id, site_id: row.site_id, value: row });
  return { row, buffer: out };
}

export function filesRouter() {
  const router = express.Router();
  const R = r(router);

  R.post('/', ALL, async (req, ctx) => {
    if (!req.file) throw bad('File nahi mili');
    const site_id = req.body.site_id ? Number(req.body.site_id) : null;
    if (site_id && !canSite(ctx, site_id)) throw forbidden('Yeh site aapko assign nahi hai');
    const entity = req.body.entity && ENTITIES.has(req.body.entity) ? req.body.entity : null;
    const { row } = await storeUpload(req.file.buffer, { ctx, site_id, entity, entity_id: req.body.entity_id ? Number(req.body.entity_id) : null, caption: String(req.body.caption || '').slice(0, 200) });
    return row;
  }, { mw: [upload.single('file')] });

  R.get('/', ALL, async (req, ctx) => {
    const p = []; let w = 'WHERE 1=1';
    if (ctx.sites !== null) { p.push(ctx.sites, ctx.user.id); w += ` AND (site_id = ANY($1::int[]) OR uploaded_by=$2)`; }
    if (req.query.entity) { p.push(req.query.entity); w += ` AND entity=$${p.length}`; }
    if (req.query.entity_id) { p.push(req.query.entity_id); w += ` AND entity_id=$${p.length}`; }
    if (req.query.site_id) { p.push(req.query.site_id); w += ` AND site_id=$${p.length}`; }
    if (req.query.date) { p.push(req.query.date); w += ` AND (created_at AT TIME ZONE 'Asia/Kolkata')::date = $${p.length}::date`; }
    return many(`SELECT id, mime, size, site_id, entity, entity_id, caption, created_at FROM files ${w} ORDER BY id DESC LIMIT 200`, p);
  });

  R.get('/:id', ALL, async (req, ctx, res) => {
    const f = await one('SELECT * FROM files WHERE id=$1', [req.params.id]);
    if (!f) throw notFound();
    if (f.site_id && !canSite(ctx, f.site_id) && f.uploaded_by !== ctx.user.id) throw forbidden();
    const fp = path.join(uploadDir(), path.basename(f.stored_name));
    if (!fs.existsSync(fp)) throw notFound('File disk par nahi mili');
    res.setHeader('Content-Type', f.mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.setHeader('Content-Disposition', f.mime === 'application/pdf' ? `attachment; filename="file-${f.id}.pdf"` : 'inline');
    res.locals.streaming = true;
    res.sendFile(fp);
  });
  return router;
}
