import express from 'express';
import { z } from 'zod';
import { db, now, updateRow, saveOrder } from './db.js';
import { parse, httpError, idParam } from './validate.js';
import { LIMITS, checkCount } from './limits.js';
import { trashNote } from './trash.js';

function checkBytes(userId, excludeId, add) {
  const used = db.prepare('SELECT COALESCE(SUM(LENGTH(content)),0) n FROM notes WHERE user_id=? AND id<>? AND deleted_at IS NULL').get(userId, excludeId).n;
  if (used + add > LIMITS.noteBytes) throw httpError(413, 'Your notes have reached the storage limit');
}

export const router = express.Router();
const SEL = `SELECT n.*, i.title AS issue_title, i.number AS issue_number, i.project_id AS issue_project, pr.name AS issue_pname
  FROM notes n LEFT JOIN issues i ON i.id=n.issue_id AND i.project_id IN (SELECT id FROM projects WHERE deleted_at IS NULL) LEFT JOIN projects pr ON pr.id=i.project_id`;
const noteBase = z.object({
  title: z.string().trim().min(1).max(200),
  content: z.string().max(500000),
  pinned: z.boolean(),
  project_id: z.number().int().nullable(),
  issue_id: z.number().int().nullable(),
});
function checkIssue(userId, iid) {
  if (iid != null && !db.prepare('SELECT 1 FROM issues i JOIN projects p ON p.id=i.project_id WHERE i.id=? AND i.user_id=? AND p.deleted_at IS NULL').get(iid, userId))
    throw httpError(400, 'Unknown issue');
}
function checkProject(userId, pid) {
  if (pid != null && !db.prepare('SELECT 1 FROM projects WHERE id=? AND user_id=? AND deleted_at IS NULL').get(pid, userId))
    throw httpError(400, 'Unknown project');
}
router.get('/', (req, res) => {
  if (req.query.light !== undefined) { // names only, for pickers
    return res.json(db.prepare('SELECT id,title,project_id,issue_id,updated_at FROM notes WHERE user_id=? AND deleted_at IS NULL ORDER BY updated_at DESC').all(req.user.id));
  }
  if (req.query.issue_id !== undefined) { // light list for an issue's "Notes" section
    const rows = db.prepare('SELECT id,title,updated_at FROM notes WHERE user_id=? AND issue_id=? AND deleted_at IS NULL ORDER BY updated_at DESC').all(req.user.id, Number(req.query.issue_id) || 0);
    return res.json(rows);
  }
  res.json(db.prepare(`${SEL} WHERE n.user_id=? AND n.deleted_at IS NULL ORDER BY n.pinned DESC, n.sort_order, n.id DESC`).all(req.user.id));
});
router.post('/', (req, res, next) => {
  try {
    const b = parse(noteBase.partial(), req.body);
    checkProject(req.user.id, b.project_id);
    checkIssue(req.user.id, b.issue_id);
    checkCount('SELECT COUNT(*) n FROM notes WHERE user_id=? AND deleted_at IS NULL', [req.user.id], LIMITS.notes, 'notes');
    checkBytes(req.user.id, 0, (b.content || '').length);
    const t = now();
    // new notes go to the top
    const info = db.prepare(`INSERT INTO notes (user_id,project_id,issue_id,title,content,pinned,created_at,updated_at,sort_order)
      VALUES (?,?,?,?,?,?,?,?,(SELECT COALESCE(MIN(sort_order),0)-1 FROM notes WHERE user_id=?))`)
      .run(req.user.id, b.project_id ?? null, b.issue_id ?? null, b.title || 'Untitled', b.content || '', b.pinned ? 1 : 0, t, t, req.user.id);
    res.status(201).json(db.prepare(`${SEL} WHERE n.id=?`).get(info.lastInsertRowid));
  } catch (e) { next(e); }
});
router.post('/reorder', (req, res, next) => {
  try {
    const b = parse(z.object({ ids: z.array(z.number().int().positive()).max(5000) }).strict(), req.body);
    saveOrder('notes', req.user.id, b.ids);
    res.json({ ok: true });
  } catch (e) { next(e); }
});
router.patch('/:id', (req, res, next) => {
  try {
    const id = idParam(req.params.id);
    if (!db.prepare('SELECT 1 FROM notes WHERE id=? AND user_id=? AND deleted_at IS NULL').get(id, req.user.id)) throw httpError(404, 'Note not found');
    const b = parse(noteBase.partial(), req.body);
    checkProject(req.user.id, b.project_id);
    checkIssue(req.user.id, b.issue_id);
    if (b.content !== undefined) checkBytes(req.user.id, id, b.content.length);
    updateRow('notes', id, req.user.id, b);
    res.json(db.prepare(`${SEL} WHERE n.id=?`).get(id));
  } catch (e) { next(e); }
});
router.delete('/:id', (req, res, next) => {
  try {
    if (!trashNote(req.user.id, idParam(req.params.id))) throw httpError(404, 'Note not found'); // kept in Recently deleted
    res.json({ ok: true });
  } catch (e) { next(e); }
});
