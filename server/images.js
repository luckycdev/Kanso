import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import rateLimit from 'express-rate-limit';
import { db, now, imageDir } from './db.js';
import { httpError } from './validate.js';
import { LIMITS, checkCount } from './limits.js';

export const router = express.Router();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fileOf = (uuid) => path.join(imageDir, uuid);

// Decide the type from the file's own bytes, never from what the client claims. No SVG (script risk).
function sniff(b) {
  if (b.length < 12) return null;
  if (b[0] === 0x89 && b.toString('latin1', 1, 4) === 'PNG') return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.toString('latin1', 0, 4) === 'GIF8') return 'image/gif';
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return null;
}

const uploadLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => `u${req.user.id}`,
  message: { error: 'Too many image uploads. Try again in a while.' },
});

router.post('/', uploadLimiter, express.raw({ type: () => true, limit: LIMITS.imageMax }), (req, res, next) => {
  try {
    const buf = req.body;
    if (!Buffer.isBuffer(buf) || !buf.length) throw httpError(400, 'No image received');
    const mime = sniff(buf);
    if (!mime) throw httpError(400, 'Only PNG, JPEG, GIF and WebP images are allowed');
    checkCount('SELECT COUNT(*) n FROM images WHERE user_id=?', [req.user.id], LIMITS.images, 'images');
    const used = db.prepare('SELECT COALESCE(SUM(size),0) n FROM images WHERE user_id=?').get(req.user.id).n;
    if (used + buf.length > LIMITS.imageBytes) throw httpError(413, 'Image storage is full');
    const uuid = crypto.randomUUID();
    fs.writeFileSync(fileOf(uuid), buf, { flag: 'wx', mode: 0o600 });
    db.prepare('INSERT INTO images (user_id,uuid,mime,size,data,created_at) VALUES (?,?,?,?,?,?)').run(req.user.id, uuid, mime, buf.length, Buffer.alloc(0), now());
    res.status(201).json({ url: `/api/images/${uuid}` });
  } catch (e) { next(e); }
});

router.get('/:uuid', (req, res, next) => {
  try {
    const id = String(req.params.uuid);
    if (!UUID.test(id)) throw httpError(404, 'Not found');
    // Your own images; any image for an admin; and images used in site news for everyone signed in.
    const r = db.prepare(`SELECT mime FROM images WHERE uuid=? AND (user_id=? OR ?=1 OR EXISTS (SELECT 1 FROM news WHERE INSTR(body, ?) > 0))`)
      .get(id, req.user.id, req.user.is_admin ? 1 : 0, `/api/images/${id}`);
    if (!r) throw httpError(404, 'Not found');
    let data; try { data = fs.readFileSync(fileOf(id)); } catch { throw httpError(404, 'Not found'); }
    res.set({
      'Content-Type': r.mime,
      'Cache-Control': 'private, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
      'Cross-Origin-Resource-Policy': 'same-origin',
    });
    res.send(data);
  } catch (e) { next(e); }
});

export const ownsImage = (userId, url) => {
  const m = /^\/api\/images\/([0-9a-f-]{36})$/.exec(url || '');
  return !!m && !!db.prepare('SELECT 1 FROM images WHERE uuid=? AND user_id=?').get(m[1], userId);
};

export function deleteImage(uuid) {
  try { fs.unlinkSync(fileOf(uuid)); } catch { /* already gone */ }
  db.prepare('DELETE FROM images WHERE uuid=?').run(uuid);
}
// Delete a person's image files (used when they delete their account).
export function removeUserImages(userId) {
  for (const r of db.prepare('SELECT uuid FROM images WHERE user_id=?').all(userId)) { try { fs.unlinkSync(fileOf(r.uuid)); } catch { /* already gone */ } }
}

/* Clean-up: an image no note or project icon uses any more is deleted from disk once it has stayed
   unused for 24 hours. Undo (Ctrl+Z) or reusing it in that time brings it back into use. */
export function purgeImages() {
  const used = new Set(), re = /\/api\/images\/([0-9a-f-]{36})/g;
  for (const r of db.prepare("SELECT content FROM notes WHERE content LIKE '%/api/images/%'").iterate()) for (const m of r.content.matchAll(re)) used.add(m[1]);
  for (const r of db.prepare('SELECT icon FROM projects WHERE icon IS NOT NULL').iterate()) for (const m of r.icon.matchAll(re)) used.add(m[1]);
  for (const r of db.prepare("SELECT body FROM news WHERE body LIKE '%/api/images/%'").iterate()) for (const m of r.body.matchAll(re)) used.add(m[1]);
  const t = now(), cutoff = new Date(Date.now() - 24 * 3600 * 1000).toISOString(), known = new Set();
  for (const img of db.prepare('SELECT id, uuid, orphaned_at FROM images').all()) {
    known.add(img.uuid);
    if (used.has(img.uuid)) { if (img.orphaned_at) db.prepare('UPDATE images SET orphaned_at=NULL WHERE id=?').run(img.id); continue; }
    if (!img.orphaned_at) { db.prepare('UPDATE images SET orphaned_at=? WHERE id=?').run(t, img.id); continue; }
    if (img.orphaned_at < cutoff) {
      try { fs.unlinkSync(fileOf(img.uuid)); } catch { /* already gone */ }
      db.prepare('DELETE FROM images WHERE id=?').run(img.id);
      known.delete(img.uuid);
    }
  }
  // files with no database row (left over after a crash or a deleted account)
  for (const f of fs.readdirSync(imageDir)) {
    if (known.has(f) || !UUID.test(f)) continue;
    try { if (Date.now() - fs.statSync(fileOf(f)).mtimeMs > 24 * 3600 * 1000) fs.unlinkSync(fileOf(f)); } catch { /* ignore */ }
  }
}
