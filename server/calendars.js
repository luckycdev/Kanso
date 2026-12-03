import crypto from 'node:crypto';
import express from 'express';
import { z } from 'zod';
import { db, now } from './db.js';
import { parse, httpError, idParam, color } from './validate.js';
import { LIMITS, checkCount } from './limits.js';

export const router = express.Router();
const token = () => crypto.randomBytes(24).toString('hex');

// Every account always has at least one calendar; older events without one are adopted by it.
export function ensureDefaultCalendar(userId) {
  let c = db.prepare('SELECT * FROM calendars WHERE user_id=? ORDER BY id LIMIT 1').get(userId);
  if (!c) {
    const info = db.prepare('INSERT INTO calendars (user_id,name,color,ics_token,created_at) VALUES (?,?,?,?,?)').run(userId, 'My calendar', '#7b8cde', token(), now());
    c = db.prepare('SELECT * FROM calendars WHERE id=?').get(info.lastInsertRowid);
  }
  db.prepare('UPDATE events SET calendar_id=? WHERE user_id=? AND calendar_id IS NULL').run(c.id, userId);
  return c;
}
export function ownCalendar(userId, id) {
  const c = db.prepare('SELECT * FROM calendars WHERE id=? AND user_id=?').get(id, userId);
  if (!c) throw httpError(400, 'Unknown calendar');
  return c;
}

const name = z.string().trim().min(1, 'Name is required').max(60);

router.get('/', (req, res) => {
  ensureDefaultCalendar(req.user.id);
  res.json(db.prepare('SELECT id,name,color,ics_token FROM calendars WHERE user_id=? ORDER BY id').all(req.user.id));
});
router.post('/', (req, res, next) => {
  try {
    const b = parse(z.object({ name, color: color.optional() }), req.body);
    ensureDefaultCalendar(req.user.id);
    checkCount('SELECT COUNT(*) n FROM calendars WHERE user_id=?', [req.user.id], LIMITS.calendars, 'calendars');
    const info = db.prepare('INSERT INTO calendars (user_id,name,color,ics_token,created_at) VALUES (?,?,?,?,?)').run(req.user.id, b.name, b.color || '#4fa095', token(), now());
    res.status(201).json(db.prepare('SELECT id,name,color,ics_token FROM calendars WHERE id=?').get(info.lastInsertRowid));
  } catch (e) { next(e); }
});
router.patch('/:id', (req, res, next) => {
  try {
    const c = ownCalendar(req.user.id, idParam(req.params.id));
    const b = parse(z.object({ name: name.optional(), color: color.optional() }), req.body);
    db.prepare('UPDATE calendars SET name=?, color=? WHERE id=?').run(b.name ?? c.name, b.color ?? c.color, c.id);
    res.json(db.prepare('SELECT id,name,color,ics_token FROM calendars WHERE id=?').get(c.id));
  } catch (e) { next(e); }
});
router.post('/:id/regenerate', (req, res, next) => {
  try {
    const c = ownCalendar(req.user.id, idParam(req.params.id));
    db.prepare('UPDATE calendars SET ics_token=? WHERE id=?').run(token(), c.id);
    res.json(db.prepare('SELECT id,name,color,ics_token FROM calendars WHERE id=?').get(c.id));
  } catch (e) { next(e); }
});
router.delete('/:id', (req, res, next) => {
  try {
    const c = ownCalendar(req.user.id, idParam(req.params.id));
    if (db.prepare('SELECT COUNT(*) n FROM calendars WHERE user_id=?').get(req.user.id).n <= 1) throw httpError(400, 'You need at least one calendar');
    db.prepare('DELETE FROM calendars WHERE id=?').run(c.id); // its events go with it
    res.json({ ok: true });
  } catch (e) { next(e); }
});
