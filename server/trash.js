import express from 'express';
import { db, now } from './db.js';
import { httpError, idParam } from './validate.js';
import { LIMITS, checkCount } from './limits.js';

/* "Recently deleted": deleting a note or a project only marks it (deleted_at). Everything it was linked to
   (its issues and ideas, notes tagged with it, calendar links, images) stays in place, so restoring
   brings it back exactly as it was. Items are removed for good after TRASH_DAYS, when the person empties
   them, or (oldest first) when their deleted items take up more than TRASH_BYTES. */
export const TRASH_DAYS = 90;
export const TRASH_BYTES = 25 * 1024 * 1024;

const NOTE_SIZE = 'LENGTH(n.title)+LENGTH(n.content)';
const PROJECT_SIZE = `LENGTH(p.name)+LENGTH(p.description)
  +COALESCE((SELECT SUM(LENGTH(i.title)+LENGTH(i.description)) FROM issues i WHERE i.project_id=p.id),0)
  +COALESCE((SELECT SUM(LENGTH(d.title)+LENGTH(d.description)) FROM ideas d WHERE d.project_id=p.id),0)`;

export function hardDeleteNote(userId, id) {
  return db.prepare('DELETE FROM notes WHERE id=? AND user_id=?').run(id, userId).changes;
}
export function hardDeleteProject(userId, id) {
  return db.transaction(() => {
    db.prepare(`UPDATE events SET link_type=NULL, link_id=NULL WHERE user_id=? AND link_type='issue' AND link_id IN (SELECT id FROM issues WHERE project_id=?)`).run(userId, id);
    db.prepare(`UPDATE events SET link_type=NULL, link_id=NULL WHERE user_id=? AND link_type='idea' AND link_id IN (SELECT id FROM ideas WHERE project_id=?)`).run(userId, id);
    return db.prepare('DELETE FROM projects WHERE id=? AND user_id=?').run(id, userId).changes;
  })();
}

export function trashList(userId) {
  const notes = db.prepare(
    `SELECT n.id, n.title, n.project_id, p.name AS project_name, n.deleted_at, ${NOTE_SIZE} AS size,
       SUBSTR(n.content,1,160) AS preview
     FROM notes n LEFT JOIN projects p ON p.id=n.project_id WHERE n.user_id=? AND n.deleted_at IS NOT NULL ORDER BY n.deleted_at DESC`
  ).all(userId);
  const projects = db.prepare(
    `SELECT p.id, p.name, p.color, p.icon, p.deleted_at, ${PROJECT_SIZE} AS size,
       (SELECT COUNT(*) FROM issues i WHERE i.project_id=p.id) AS issues,
       (SELECT COUNT(*) FROM ideas d WHERE d.project_id=p.id) AS ideas,
       (SELECT COUNT(*) FROM notes x WHERE x.project_id=p.id AND x.deleted_at IS NULL) AS notes
     FROM projects p WHERE p.user_id=? AND p.deleted_at IS NOT NULL ORDER BY p.deleted_at DESC`
  ).all(userId);
  const bytes = [...notes, ...projects].reduce((a, r) => a + (r.size || 0), 0);
  return { notes, projects, bytes, maxBytes: TRASH_BYTES, days: TRASH_DAYS };
}

// Keep deleted items under the size cap by removing the oldest ones for good.
export function enforceTrashCap(userId) {
  let { notes, projects, bytes } = trashList(userId);
  const all = [...notes.map((n) => ({ ...n, kind: 'note' })), ...projects.map((p) => ({ ...p, kind: 'project' }))]
    .sort((a, b) => (a.deleted_at < b.deleted_at ? -1 : 1));
  while (bytes > TRASH_BYTES && all.length) {
    const x = all.shift();
    if (x.kind === 'note') hardDeleteNote(userId, x.id); else hardDeleteProject(userId, x.id);
    bytes -= x.size || 0;
  }
}

export function trashNote(userId, id) {
  const r = db.prepare('UPDATE notes SET deleted_at=? WHERE id=? AND user_id=? AND deleted_at IS NULL').run(now(), id, userId);
  if (r.changes) enforceTrashCap(userId);
  return r.changes;
}
export function trashProject(userId, id) {
  const r = db.prepare('UPDATE projects SET deleted_at=? WHERE id=? AND user_id=? AND deleted_at IS NULL').run(now(), id, userId);
  if (r.changes) enforceTrashCap(userId);
  return r.changes;
}

export function purgeTrash() {
  const cutoff = new Date(Date.now() - TRASH_DAYS * 86400000).toISOString();
  for (const r of db.prepare('SELECT id, user_id FROM projects WHERE deleted_at IS NOT NULL AND deleted_at < ?').all(cutoff)) hardDeleteProject(r.user_id, r.id);
  db.prepare('DELETE FROM notes WHERE deleted_at IS NOT NULL AND deleted_at < ?').run(cutoff);
}

export const router = express.Router();

router.get('/', (req, res) => res.json(trashList(req.user.id)));

router.post('/notes/:id/restore', (req, res, next) => {
  try {
    const id = idParam(req.params.id);
    const n = db.prepare('SELECT id, LENGTH(content) len FROM notes WHERE id=? AND user_id=? AND deleted_at IS NOT NULL').get(id, req.user.id);
    if (!n) throw httpError(404, 'Not found');
    checkCount('SELECT COUNT(*) n FROM notes WHERE user_id=? AND deleted_at IS NULL', [req.user.id], LIMITS.notes, 'notes');
    const used = db.prepare('SELECT COALESCE(SUM(LENGTH(content)),0) n FROM notes WHERE user_id=? AND deleted_at IS NULL').get(req.user.id).n;
    if (used + n.len > LIMITS.noteBytes) throw httpError(413, 'Your notes have reached the storage limit');
    db.prepare('UPDATE notes SET deleted_at=NULL WHERE id=?').run(id);
    res.json({ ok: true });
  } catch (e) { next(e); }
});
router.delete('/notes/:id', (req, res, next) => {
  try {
    const id = idParam(req.params.id);
    if (!db.prepare('SELECT 1 FROM notes WHERE id=? AND user_id=? AND deleted_at IS NOT NULL').get(id, req.user.id)) throw httpError(404, 'Not found');
    hardDeleteNote(req.user.id, id);
    res.json({ ok: true });
  } catch (e) { next(e); }
});
router.post('/projects/:id/restore', (req, res, next) => {
  try {
    const id = idParam(req.params.id);
    if (!db.prepare('SELECT 1 FROM projects WHERE id=? AND user_id=? AND deleted_at IS NOT NULL').get(id, req.user.id)) throw httpError(404, 'Not found');
    checkCount('SELECT COUNT(*) n FROM projects WHERE user_id=? AND deleted_at IS NULL', [req.user.id], LIMITS.projects, 'projects');
    db.prepare('UPDATE projects SET deleted_at=NULL WHERE id=?').run(id);
    res.json({ ok: true });
  } catch (e) { next(e); }
});
router.delete('/projects/:id', (req, res, next) => {
  try {
    const id = idParam(req.params.id);
    if (!db.prepare('SELECT 1 FROM projects WHERE id=? AND user_id=? AND deleted_at IS NOT NULL').get(id, req.user.id)) throw httpError(404, 'Not found');
    hardDeleteProject(req.user.id, id);
    res.json({ ok: true });
  } catch (e) { next(e); }
});
router.delete('/', (req, res) => {
  emptyTrash(req.user.id);
  res.json({ ok: true });
});
export function emptyTrash(userId) {
  for (const r of db.prepare('SELECT id FROM projects WHERE user_id=? AND deleted_at IS NOT NULL').all(userId)) hardDeleteProject(userId, r.id);
  db.prepare('DELETE FROM notes WHERE user_id=? AND deleted_at IS NOT NULL').run(userId);
}
