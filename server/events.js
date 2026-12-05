import express from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { db, now, updateRow } from './db.js';
import { parse, httpError, idParam, dateStr, timeStr, FREQS } from './validate.js';
import { LIMITS, checkCount } from './limits.js';
import { ensureDefaultCalendar, ownCalendar } from './calendars.js';

export const router = express.Router();
export const icsRouter = express.Router();

const eventBase = z.object({
  title: z.string().trim().min(1, 'Title is required').max(200),
  notes: z.string().max(10000),
  start_date: dateStr,
  start_time: timeStr.nullable(),
  end_time: timeStr.nullable(),
  rec_freq: z.enum(FREQS),
  rec_interval: z.number().int().min(1).max(99),
  rec_days: z.string().regex(/^([0-6](,[0-6]){0,6})?$/, 'Bad weekdays'),
  rec_until: dateStr.nullable(),
  link_type: z.enum(['issue', 'idea']).nullable(),
  link_id: z.number().int().nullable(),
  someday: z.boolean(),
  someday_area: z.number().int().min(0).max(2),
  calendar_id: z.number().int(),
  starred: z.number().int().min(0).max(1),
  hl: z.string().regex(/^#[0-9a-fA-F]{6}$/).transform((v) => v.toLowerCase()).nullable(), // highlight color
  sort_order: z.number().finite().min(-1e12).max(1e12),
});

function checkLink(userId, type, id) {
  if (!type && id == null) return;
  if (!type || id == null) throw httpError(400, 'Link needs a type and an id');
  const table = type === 'issue' ? 'issues' : 'ideas';
  if (!db.prepare(`SELECT 1 FROM ${table} WHERE id=? AND user_id=?`).get(id, userId)) throw httpError(400, 'Linked item not found');
}
function normalize(b) {
  if (b.start_time === null || b.start_time === undefined) { if ('start_time' in b) b.end_time = null; }
  if (b.end_time && b.start_time && b.end_time <= b.start_time) throw httpError(400, 'End time must be after start time');
  return b;
}

const SELECT_EVENTS = `
  SELECT e.*,
    CASE e.link_type WHEN 'issue' THEN (SELECT p.name||' #'||i.number FROM issues i JOIN projects p ON p.id=i.project_id WHERE i.id=e.link_id AND p.deleted_at IS NULL)
                     WHEN 'idea' THEN (SELECT p.name FROM ideas d JOIN projects p ON p.id=d.project_id WHERE d.id=e.link_id AND p.deleted_at IS NULL) END AS link_label,
    CASE e.link_type WHEN 'issue' THEN (SELECT i.project_id FROM issues i WHERE i.id=e.link_id)
                     WHEN 'idea' THEN (SELECT d.project_id FROM ideas d WHERE d.id=e.link_id) END AS link_project,
    CASE e.link_type WHEN 'issue' THEN (SELECT i.title FROM issues i WHERE i.id=e.link_id)
                     WHEN 'idea' THEN (SELECT d.title FROM ideas d WHERE d.id=e.link_id) END AS link_title
  FROM events e`;

router.get('/', (req, res, next) => {
  try {
    const from = parse(dateStr, req.query.from), to = parse(dateStr, req.query.to);
    const rows = db.prepare(
      `${SELECT_EVENTS} WHERE e.user_id=? AND e.someday=0 AND e.start_date<=? AND
        ((e.rec_freq='none' AND e.start_date>=?) OR (e.rec_freq<>'none' AND (e.rec_until IS NULL OR e.rec_until>=?)))
       ORDER BY e.sort_order, e.id`
    ).all(req.user.id, to, from, from);
    const done = db.prepare(
      `SELECT c.event_id, c.date FROM completions c JOIN events e ON e.id=c.event_id WHERE e.user_id=? AND c.date BETWEEN ? AND ?`
    ).all(req.user.id, from, to);
    res.json({ events: rows, completions: done });
  } catch (e) { next(e); }
});

router.get('/someday', (req, res) => {
  res.json(db.prepare(
    `${SELECT_EVENTS.replace('SELECT e.*,', "SELECT e.*, EXISTS(SELECT 1 FROM completions c WHERE c.event_id=e.id AND c.date=e.start_date) AS done,")}
     WHERE e.user_id=? AND e.someday=1 ORDER BY e.someday_area, e.sort_order, e.id`
  ).all(req.user.id));
});

router.post('/', (req, res, next) => {
  try {
    const b = normalize(parse(eventBase.partial({
      notes: true, start_time: true, end_time: true, rec_freq: true, rec_interval: true, rec_days: true, rec_until: true, link_type: true, link_id: true, someday: true, someday_area: true, calendar_id: true, starred: true, sort_order: true, hl: true,
    }), req.body));
    checkLink(req.user.id, b.link_type, b.link_id);
    const calId = b.calendar_id ? ownCalendar(req.user.id, b.calendar_id).id : ensureDefaultCalendar(req.user.id).id;
    checkCount('SELECT COUNT(*) n FROM events WHERE user_id=?', [req.user.id], LIMITS.events, 'events');
    const t = now();
    const info = db.prepare(
      `INSERT INTO events (user_id,title,notes,start_date,start_time,end_time,rec_freq,rec_interval,rec_days,rec_until,link_type,link_id,someday,someday_area,calendar_id,starred,hl,sort_order,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,(SELECT COALESCE(MAX(sort_order),0)+1 FROM events WHERE user_id=?),?,?)`
    ).run(req.user.id, b.title, b.notes || '', b.start_date, b.start_time ?? null, b.end_time ?? null, b.rec_freq || 'none',
      b.rec_interval || 1, b.rec_days || '', b.rec_until ?? null, b.link_type ?? null, b.link_id ?? null, b.someday ? 1 : 0, b.someday_area ?? 0, calId, b.starred ?? 0, b.hl ?? null, req.user.id, t, t);
    res.status(201).json(db.prepare(`${SELECT_EVENTS} WHERE e.id=?`).get(info.lastInsertRowid));
  } catch (e) { next(e); }
});

router.patch('/:id', (req, res, next) => {
  try {
    const id = idParam(req.params.id);
    const cur = db.prepare('SELECT * FROM events WHERE id=? AND user_id=?').get(id, req.user.id);
    if (!cur) throw httpError(404, 'Event not found');
    const b = normalize(parse(eventBase.partial(), req.body));
    if ('link_type' in b || 'link_id' in b) {
      const lt = 'link_type' in b ? b.link_type : cur.link_type;
      const li = 'link_id' in b ? b.link_id : cur.link_id;
      checkLink(req.user.id, lt, li);
    }
    if (b.calendar_id) ownCalendar(req.user.id, b.calendar_id);
    const merged = { ...cur, ...b };
    if (merged.end_time && merged.start_time && merged.end_time <= merged.start_time) throw httpError(400, 'End time must be after start time');
    updateRow('events', id, req.user.id, b);
    res.json(db.prepare(`${SELECT_EVENTS} WHERE e.id=?`).get(id));
  } catch (e) { next(e); }
});

router.delete('/:id', (req, res, next) => {
  try {
    const r = db.prepare('DELETE FROM events WHERE id=? AND user_id=?').run(idParam(req.params.id), req.user.id);
    if (!r.changes) throw httpError(404, 'Event not found');
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.post('/:id/complete', (req, res, next) => {
  try {
    const id = idParam(req.params.id);
    if (!db.prepare('SELECT 1 FROM events WHERE id=? AND user_id=?').get(id, req.user.id)) throw httpError(404, 'Event not found');
    const b = parse(z.object({ date: dateStr, done: z.boolean() }), req.body);
    if (b.done) db.prepare('INSERT OR IGNORE INTO completions (event_id,date) VALUES (?,?)').run(id, b.date);
    else db.prepare('DELETE FROM completions WHERE event_id=? AND date=?').run(id, b.date);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

/* ---------- ICS feed (subscribe from Google Calendar / Apple / etc.) ---------- */
const esc = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
function fold(line) {
  const out = []; let cur = '', bytes = 0;
  for (const ch of line) {
    const b = Buffer.byteLength(ch);
    if (bytes + b > 74) { out.push(cur); cur = ' ' + ch; bytes = 1 + b; } else { cur += ch; bytes += b; }
  }
  out.push(cur);
  return out.join('\r\n');
}
const compact = (d) => d.replace(/-/g, '');
const addDay = (d) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); };
const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

export function rrule(e) {
  if (e.rec_freq === 'none') return null;
  const parts = [`FREQ=${e.rec_freq.toUpperCase()}`];
  if (e.rec_interval > 1) parts.push(`INTERVAL=${e.rec_interval}`);
  if (e.rec_freq === 'weekly' && e.rec_days) parts.push(`BYDAY=${e.rec_days.split(',').map((n) => DAYS[+n]).join(',')}`);
  if (e.rec_until) parts.push(`UNTIL=${compact(e.rec_until)}`);
  return parts.join(';');
}

const feedLimiter = rateLimit({ windowMs: 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false });
icsRouter.get('/:token.ics', feedLimiter, (req, res) => {
  const token = req.params.token;
  const valid = /^[0-9a-f]{48}$/.test(token);
  let u = valid ? db.prepare('SELECT id, tz FROM users WHERE ics_token=? AND disabled=0').get(token) : null;
  let calId = null, calName = 'Kanso';
  if (!u && valid) {
    const c = db.prepare('SELECT c.id, c.name, c.user_id, us.tz FROM calendars c JOIN users us ON us.id=c.user_id WHERE c.ics_token=? AND us.disabled=0').get(token);
    if (c) { u = { id: c.user_id, tz: c.tz }; calId = c.id; calName = c.name; }
  }
  if (!u) return res.status(404).type('text/plain').send('Not found');
  const rows = calId
    ? db.prepare(`${SELECT_EVENTS} WHERE e.user_id=? AND e.someday=0 AND e.calendar_id=?`).all(u.id, calId)
    : db.prepare(`${SELECT_EVENTS} WHERE e.user_id=? AND e.someday=0`).all(u.id);
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Kanso//Calendar//EN', 'CALSCALE:GREGORIAN', `X-WR-CALNAME:${esc(calName)}`, `X-WR-TIMEZONE:${u.tz}`];
  for (const e of rows) {
    L.push('BEGIN:VEVENT', `UID:kanso-event-${e.id}@kanso`, `DTSTAMP:${stamp}`, `SUMMARY:${esc(e.title)}`);
    if (e.start_time) {
      L.push(`DTSTART;TZID=${u.tz}:${compact(e.start_date)}T${e.start_time.replace(':', '')}00`);
      const end = e.end_time || e.start_time;
      if (e.end_time) L.push(`DTEND;TZID=${u.tz}:${compact(e.start_date)}T${end.replace(':', '')}00`);
      else L.push('DURATION:PT30M');
    } else {
      L.push(`DTSTART;VALUE=DATE:${compact(e.start_date)}`, `DTEND;VALUE=DATE:${compact(addDay(e.start_date))}`);
    }
    const rr = rrule(e);
    if (rr) L.push(`RRULE:${rr}`);
    const desc = [e.link_label ? `${e.link_label}${e.link_title ? ': ' + e.link_title : ''}` : '', e.notes].filter(Boolean).join('\n\n');
    if (desc) L.push(`DESCRIPTION:${esc(desc)}`);
    L.push('END:VEVENT');
  }
  L.push('END:VCALENDAR');
  res.set({ 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Disposition': 'inline; filename="kanso.ics"' });
  res.send(L.map(fold).join('\r\n') + '\r\n');
});
