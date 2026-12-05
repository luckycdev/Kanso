import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { db, now, dataDir, imageDir, getSetting, setSetting, signupOpen } from './db.js';
import { parse, httpError, idParam } from './validate.js';
import { LIMITS, checkCount } from './limits.js';
import { hashPassword, envAdmins } from './auth.js';
import { mailEnabled, sendMail, appUrl } from './mail.js';
import { removeUserImages, deleteImage } from './images.js';
import { listConfig, setConfig } from './config.js';
import { state as updateState, checkForUpdate, updatesEnabled, sourceUrl, repoUrl } from './updates.js';
import { trashList, trashNote, trashProject, hardDeleteNote, hardDeleteProject, emptyTrash } from './trash.js';

/* Admin area. Every route here sits behind requireAdmin (see index.js), which checks is_admin in the
   database on each request. All input is validated with zod and every change is written to admin_log. */
export const router = express.Router();
router.use(rateLimit({ windowMs: 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => `a${req.user.id}` }));

const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
const email = z.string().trim().toLowerCase().max(254).regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Enter a valid email');
const password = z.string().min(5, 'Use at least 5 characters').max(200, 'Password too long');

function log(req, action, target, detail = '') {
  db.prepare('INSERT INTO admin_log (admin_id,admin_email,action,target_id,target_email,detail,created_at) VALUES (?,?,?,?,?,?,?)')
    .run(req.user.id, req.user.email, action, target?.id ?? null, target?.email ?? null, String(detail).slice(0, 500), now());
  db.prepare("DELETE FROM admin_log WHERE id NOT IN (SELECT id FROM admin_log ORDER BY id DESC LIMIT 5000)").run();
}
function getUser(id) {
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(idParam(id));
  if (!u) throw httpError(404, 'Account not found');
  return u;
}
const isEnvAdmin = (u) => envAdmins().includes(u.email);
function dirSize(dir) {
  let n = 0;
  try { for (const f of fs.readdirSync(dir)) { try { n += fs.statSync(path.join(dir, f)).size; } catch { /* gone */ } } } catch { /* none */ }
  return n;
}
const parsePrefs = (raw) => { try { const o = JSON.parse(raw || '{}'); return o && typeof o === 'object' ? o : {}; } catch { return {}; } };

/* ---------- overview ---------- */
router.get('/overview', (req, res) => {
  const c = (sql, ...p) => db.prepare(sql).get(...p).n;
  const week = new Date(Date.now() - 7 * 86400000).toISOString();
  res.json({
    users: c('SELECT COUNT(*) n FROM users'),
    admins: c('SELECT COUNT(*) n FROM users WHERE is_admin=1'),
    disabled: c('SELECT COUNT(*) n FROM users WHERE disabled=1'),
    active7d: c('SELECT COUNT(DISTINCT user_id) n FROM sessions WHERE last_seen > ?', week),
    signups7d: c('SELECT COUNT(*) n FROM users WHERE created_at > ?', week),
    projects: c('SELECT COUNT(*) n FROM projects WHERE deleted_at IS NULL'),
    issues: c('SELECT COUNT(*) n FROM issues'),
    ideas: c('SELECT COUNT(*) n FROM ideas'),
    notes: c('SELECT COUNT(*) n FROM notes WHERE deleted_at IS NULL'),
    trashed: c('SELECT (SELECT COUNT(*) FROM notes WHERE deleted_at IS NOT NULL)+(SELECT COUNT(*) FROM projects WHERE deleted_at IS NOT NULL) n'),
    events: c('SELECT COUNT(*) n FROM events'),
    images: c('SELECT COUNT(*) n FROM images'),
    imageBytes: dirSize(imageDir),
    dbBytes: ['kanso.db', 'kanso.db-wal'].reduce((a, f) => { try { return a + fs.statSync(path.join(dataDir, f)).size; } catch { return a; } }, 0),
    maxUsers: LIMITS.users,
    signupOpen: signupOpen(),
    signupSetting: getSetting('signup') || 'default',
    signupEnv: process.env.ALLOW_SIGNUP !== 'false',
    mail: mailEnabled(),
    envAdmins: envAdmins(),
    adminList: db.prepare('SELECT id, email FROM users WHERE is_admin=1 ORDER BY id').all().map((a) => ({ ...a, env: envAdmins().includes(a.email) })),
    recent: db.prepare('SELECT id, email, created_at FROM users ORDER BY id DESC LIMIT 8').all(),
  });
});

router.patch('/settings', (req, res, next) => {
  try {
    const b = parse(z.object({ signup: z.enum(['open', 'closed', 'default']) }).strict(), req.body);
    if (b.signup === 'default') db.prepare("DELETE FROM site_settings WHERE key='signup'").run();
    else setSetting('signup', b.signup);
    log(req, 'settings', null, `sign-ups: ${b.signup}`);
    res.json({ signupOpen: signupOpen(), signupSetting: getSetting('signup') || 'default' });
  } catch (e) { next(e); }
});

/* ---------- server settings (override .env) ---------- */
router.get('/config', (_req, res) => res.json(listConfig()));
router.patch('/config', (req, res, next) => {
  try {
    const b = parse(z.object({ key: z.string().max(40), value: z.union([z.string().max(1000), z.number(), z.null()]) }).strict(), req.body);
    setConfig(b.key, b.value === null ? null : String(b.value));
    log(req, 'setting', null, `${b.key}: ${b.value === null ? 'use .env' : b.key === 'SMTP_PASS' ? '(changed)' : String(b.value).slice(0, 120)}`);
    res.json(listConfig());
  } catch (e) { next(e); }
});

/* ---------- updates ---------- */
const updateInfo = () => ({ ...updateState, enabled: updatesEnabled(), source: sourceUrl(), repo: repoUrl() });
router.get('/update', (_req, res) => res.json(updateInfo()));
router.post('/update/check', async (_req, res) => { await checkForUpdate(); res.json(updateInfo()); });

/* ---------- accounts ---------- */
const USER_LIST = `SELECT u.id, u.email, u.created_at, u.last_login, u.is_admin, u.disabled, u.tz,
    (SELECT MAX(last_seen) FROM sessions s WHERE s.user_id=u.id) AS last_seen,
    (SELECT COUNT(*) FROM projects p WHERE p.user_id=u.id AND p.deleted_at IS NULL) AS projects,
    (SELECT COUNT(*) FROM notes n WHERE n.user_id=u.id AND n.deleted_at IS NULL) AS notes,
    (SELECT COUNT(*) FROM events e WHERE e.user_id=u.id) AS events,
    (SELECT COALESCE(SUM(size),0) FROM images i WHERE i.user_id=u.id) AS image_bytes
  FROM users u`;

router.get('/users', (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 100);
  const like = `%${q.replace(/[%_\\]/g, '\\$&')}%`;
  const asId = /^\d+$/.test(q) ? Number(q) : -1;
  const f = String(req.query.filter || '');
  const week = new Date(Date.now() - 7 * 86400000).toISOString();
  const extra = f === 'admins' ? ' AND u.is_admin=1' : f === 'disabled' ? ' AND u.disabled=1'
    : f === 'active' ? ' AND EXISTS (SELECT 1 FROM sessions s WHERE s.user_id=u.id AND s.last_seen > @week)'
    : f === 'new' ? ' AND u.created_at > @week' : '';
  const rows = db.prepare(`${USER_LIST} WHERE (u.email LIKE @like ESCAPE '\\' OR u.id=@id)${extra} ORDER BY u.id LIMIT 500`).all({ like, id: asId, week });
  const env = envAdmins();
  res.json(rows.map((r) => ({ ...r, env_admin: env.includes(r.email) })));
});

router.post('/users', async (req, res, next) => {
  try {
    const b = parse(z.object({ email, password, is_admin: z.boolean().optional() }).strict(), req.body);
    if (db.prepare('SELECT 1 FROM users WHERE email=?').get(b.email)) throw httpError(409, 'That email is already registered');
    checkCount('SELECT COUNT(*) n FROM users', [], LIMITS.users, 'accounts on this server');
    const info = db.prepare('INSERT INTO users (email,pw_hash,tz,ics_token,created_at,is_admin,news_seen_at) VALUES (?,?,?,?,?,?,?)')
      .run(b.email, await hashPassword(b.password), 'UTC', crypto.randomBytes(24).toString('hex'), now(), b.is_admin ? 1 : 0, now());
    const u = getUser(info.lastInsertRowid);
    log(req, 'create account', u, b.is_admin ? 'as admin' : '');
    res.status(201).json({ id: u.id });
  } catch (e) { next(e); }
});

router.get('/users/:id', (req, res, next) => {
  try {
    const u = getUser(req.params.id);
    const id = u.id;
    const { pw_hash, ics_token, ...safe } = u; // never send the password hash or feed secret
    res.json({
      user: { ...safe, prefs: parsePrefs(u.prefs), env_admin: isEnvAdmin(u) },
      sessions: db.prepare('SELECT created_at, last_seen, expires_at FROM sessions WHERE user_id=? ORDER BY last_seen DESC').all(id),
      projects: db.prepare(`SELECT p.id, p.name, p.color, p.description, p.github_repo, p.created_at, p.updated_at, p.deleted_at,
          (SELECT COUNT(*) FROM issues i WHERE i.project_id=p.id) AS issues, (SELECT COUNT(*) FROM ideas d WHERE d.project_id=p.id) AS ideas
        FROM projects p WHERE p.user_id=? ORDER BY p.deleted_at IS NOT NULL, p.name COLLATE NOCASE`).all(id),
      notes: db.prepare(`SELECT n.id, n.title, n.project_id, n.pinned, n.created_at, n.updated_at, n.deleted_at, LENGTH(n.content) AS size
        FROM notes n WHERE n.user_id=? ORDER BY n.deleted_at IS NOT NULL, n.updated_at DESC`).all(id),
      calendars: db.prepare('SELECT id, name, color, created_at FROM calendars WHERE user_id=? ORDER BY id').all(id),
      events: db.prepare(`SELECT id, title, notes, start_date, start_time, end_time, rec_freq, rec_interval, rec_days, rec_until, someday, calendar_id, starred, hl
        FROM events WHERE user_id=? ORDER BY someday, start_date DESC, sort_order LIMIT 3000`).all(id),
      eventCount: db.prepare('SELECT COUNT(*) n FROM events WHERE user_id=?').get(id).n,
      images: db.prepare('SELECT uuid, mime, size, created_at, orphaned_at FROM images WHERE user_id=? ORDER BY id DESC').all(id),
      trash: trashList(id),
      limits: LIMITS,
    });
  } catch (e) { next(e); }
});

router.get('/users/:id/notes/:nid', (req, res, next) => {
  try {
    const u = getUser(req.params.id);
    const n = db.prepare('SELECT id, title, content, created_at, updated_at, deleted_at FROM notes WHERE id=? AND user_id=?').get(idParam(req.params.nid), u.id);
    if (!n) throw httpError(404, 'Note not found');
    res.json(n);
  } catch (e) { next(e); }
});
router.get('/users/:id/projects/:pid', (req, res, next) => {
  try {
    const u = getUser(req.params.id);
    const p = db.prepare('SELECT * FROM projects WHERE id=? AND user_id=?').get(idParam(req.params.pid), u.id);
    if (!p) throw httpError(404, 'Project not found');
    res.json({
      project: p,
      issues: db.prepare('SELECT * FROM issues WHERE project_id=? ORDER BY position, id').all(p.id),
      ideas: db.prepare('SELECT * FROM ideas WHERE project_id=? ORDER BY position, id').all(p.id),
      notes: db.prepare('SELECT id, title FROM notes WHERE project_id=? AND deleted_at IS NULL ORDER BY updated_at DESC').all(p.id),
    });
  } catch (e) { next(e); }
});

router.patch('/users/:id', (req, res, next) => {
  try {
    const u = getUser(req.params.id);
    const b = parse(z.object({ email, is_admin: z.boolean(), disabled: z.boolean() }).partial().strict(), req.body);
    const self = u.id === req.user.id;
    if (self && (b.is_admin === false || b.disabled === true)) throw httpError(400, "You can't remove your own admin rights or disable your own account");
    if (isEnvAdmin(u) && (b.is_admin === false || b.disabled === true)) throw httpError(400, 'This account is listed in ADMIN_EMAILS. Remove it there first.');
    if (b.email && b.email !== u.email && db.prepare('SELECT 1 FROM users WHERE email=?').get(b.email)) throw httpError(409, 'That email is already registered');
    db.transaction(() => {
      if (b.email !== undefined) db.prepare('UPDATE users SET email=? WHERE id=?').run(b.email, u.id);
      if (b.is_admin !== undefined) db.prepare('UPDATE users SET is_admin=? WHERE id=?').run(b.is_admin ? 1 : 0, u.id);
      if (b.disabled !== undefined) {
        db.prepare('UPDATE users SET disabled=? WHERE id=?').run(b.disabled ? 1 : 0, u.id);
        if (b.disabled) db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);
      }
    })();
    const parts = [];
    if (b.email !== undefined && b.email !== u.email) parts.push(`email ${u.email} → ${b.email}`);
    if (b.is_admin !== undefined) parts.push(b.is_admin ? 'made admin' : 'removed admin');
    if (b.disabled !== undefined) parts.push(b.disabled ? 'disabled' : 'enabled');
    log(req, 'update account', u, parts.join(', '));
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.post('/users/:id/password', async (req, res, next) => {
  try {
    const u = getUser(req.params.id);
    const b = parse(z.object({ password }).strict(), req.body);
    db.prepare('UPDATE users SET pw_hash=? WHERE id=?').run(await hashPassword(b.password), u.id);
    if (u.id !== req.user.id) db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);
    log(req, 'set password', u);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.post('/users/:id/reset-link', (req, res, next) => {
  try {
    const u = getUser(req.params.id);
    const token = crypto.randomBytes(32).toString('base64url');
    db.prepare('DELETE FROM password_resets WHERE user_id=?').run(u.id);
    db.prepare('INSERT INTO password_resets (user_id,token_hash,expires_at,created_at) VALUES (?,?,?,?)').run(u.id, sha(token), new Date(Date.now() + 3600 * 1000).toISOString(), now());
    const link = `${appUrl()}/#/reset/${token}`;
    log(req, 'reset link', u, mailEnabled() ? 'emailed' : 'shown to admin');
    if (!mailEnabled()) return res.json({ link }); // no email set up: the admin passes the link on
    sendMail({
      to: u.email,
      subject: 'Reset your Kanso password',
      text: `An administrator sent you a link to choose a new Kanso password:\n${link}\n\nIt works once and expires in an hour.`,
      html: `<p>An administrator sent you a link to choose a new Kanso password.</p><p><a href="${link}">Choose a new password</a><br><small>It works once and expires in an hour.</small></p>`,
    }).catch((e) => console.error('[kanso] Could not send reset email:', e.message));
    res.json({ emailed: true });
  } catch (e) { next(e); }
});

const ACTIONS = ['signout', 'reset-prefs', 'rotate-feeds', 'clear-notes', 'clear-projects', 'clear-calendar', 'empty-trash', 'delete-images'];
router.post('/users/:id/action', (req, res, next) => {
  try {
    const u = getUser(req.params.id);
    const { action } = parse(z.object({ action: z.enum(ACTIONS) }).strict(), req.body);
    const id = u.id;
    db.transaction(() => {
      if (action === 'signout') db.prepare('DELETE FROM sessions WHERE user_id=?' + (id === req.user.id ? ' AND id_hash<>?' : '')).run(...(id === req.user.id ? [id, req.sessionHash] : [id]));
      if (action === 'reset-prefs') db.prepare("UPDATE users SET prefs='{}' WHERE id=?").run(id);
      if (action === 'rotate-feeds') {
        db.prepare('UPDATE users SET ics_token=? WHERE id=?').run(crypto.randomBytes(24).toString('hex'), id);
        for (const c of db.prepare('SELECT id FROM calendars WHERE user_id=?').all(id)) db.prepare('UPDATE calendars SET ics_token=? WHERE id=?').run(crypto.randomBytes(24).toString('hex'), c.id);
      }
      // "Clear" moves notes and projects to Recently deleted (so they can still be restored); calendar entries are deleted.
      if (action === 'clear-notes') for (const n of db.prepare('SELECT id FROM notes WHERE user_id=? AND deleted_at IS NULL').all(id)) trashNote(id, n.id);
      if (action === 'clear-projects') for (const p of db.prepare('SELECT id FROM projects WHERE user_id=? AND deleted_at IS NULL').all(id)) trashProject(id, p.id);
      if (action === 'clear-calendar') db.prepare('DELETE FROM events WHERE user_id=?').run(id);
      if (action === 'empty-trash') emptyTrash(id);
      if (action === 'delete-images') for (const im of db.prepare('SELECT uuid FROM images WHERE user_id=?').all(id)) deleteImage(im.uuid);
    })();
    log(req, action, u);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

// Move one note or project to Recently deleted, restore it, or delete it for good.
router.post('/users/:id/:kind(notes|projects)/:itemId/:op(trash|restore|purge)', (req, res, next) => {
  try {
    const u = getUser(req.params.id);
    const itemId = idParam(req.params.itemId);
    const { kind, op } = req.params;
    const table = kind === 'notes' ? 'notes' : 'projects';
    const row = db.prepare(`SELECT id, ${kind === 'notes' ? 'title' : 'name'} AS label, deleted_at FROM ${table} WHERE id=? AND user_id=?`).get(itemId, u.id);
    if (!row) throw httpError(404, 'Not found');
    if (op === 'trash') { if (kind === 'notes') trashNote(u.id, itemId); else trashProject(u.id, itemId); }
    if (op === 'restore') db.prepare(`UPDATE ${table} SET deleted_at=NULL WHERE id=?`).run(itemId);
    if (op === 'purge') { if (kind === 'notes') hardDeleteNote(u.id, itemId); else hardDeleteProject(u.id, itemId); }
    log(req, `${op} ${kind === 'notes' ? 'note' : 'project'}`, u, row.label);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.post('/users/:id/events/:eid/delete', (req, res, next) => {
  try {
    const u = getUser(req.params.id);
    const e = db.prepare('SELECT id, title FROM events WHERE id=? AND user_id=?').get(idParam(req.params.eid), u.id);
    if (!e) throw httpError(404, 'Not found');
    db.prepare('DELETE FROM events WHERE id=?').run(e.id);
    log(req, 'delete calendar entry', u, e.title);
    res.json({ ok: true });
  } catch (err) { next(err); }
});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
router.post('/users/:id/images/:uuid/delete', (req, res, next) => {
  try {
    const u = getUser(req.params.id);
    if (!UUID.test(req.params.uuid)) throw httpError(404, 'Not found');
    if (!db.prepare('SELECT 1 FROM images WHERE uuid=? AND user_id=?').get(req.params.uuid, u.id)) throw httpError(404, 'Not found');
    deleteImage(req.params.uuid);
    log(req, 'delete image', u, req.params.uuid);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

router.delete('/users/:id', (req, res, next) => {
  try {
    const u = getUser(req.params.id);
    if (u.id === req.user.id) throw httpError(400, "You can't delete your own account here. Use Settings.");
    if (isEnvAdmin(u)) throw httpError(400, 'This account is listed in ADMIN_EMAILS. Remove it there first.');
    removeUserImages(u.id);
    db.prepare('DELETE FROM users WHERE id=?').run(u.id);
    log(req, 'delete account', u);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

/* ---------- browse everything (across all accounts) ---------- */
const BROWSE = {
  notes: { sql: `SELECT n.id, n.title, n.user_id, u.email, n.updated_at, n.deleted_at, LENGTH(n.content) AS size, p.name AS project
      FROM notes n JOIN users u ON u.id=n.user_id LEFT JOIN projects p ON p.id=n.project_id
      WHERE (n.title LIKE @like ESCAPE '\\' OR u.email LIKE @like ESCAPE '\\') ORDER BY n.updated_at DESC`,
    count: 'SELECT COUNT(*) n FROM notes' },
  projects: { sql: `SELECT p.id, p.name, p.color, p.user_id, u.email, p.created_at, p.deleted_at,
        (SELECT COUNT(*) FROM issues i WHERE i.project_id=p.id) AS issues, (SELECT COUNT(*) FROM ideas d WHERE d.project_id=p.id) AS ideas
      FROM projects p JOIN users u ON u.id=p.user_id
      WHERE (p.name LIKE @like ESCAPE '\\' OR u.email LIKE @like ESCAPE '\\') ORDER BY p.created_at DESC`,
    count: 'SELECT COUNT(*) n FROM projects' },
  events: { sql: `SELECT e.id, e.title, e.notes, e.start_date, e.start_time, e.end_time, e.rec_freq, e.rec_interval, e.rec_days, e.rec_until, e.someday, e.starred, e.hl, e.user_id, u.email, c.name AS calendar
      FROM events e JOIN users u ON u.id=e.user_id LEFT JOIN calendars c ON c.id=e.calendar_id
      WHERE (e.title LIKE @like ESCAPE '\\' OR u.email LIKE @like ESCAPE '\\') ORDER BY e.start_date DESC, e.id DESC`,
    count: 'SELECT COUNT(*) n FROM events' },
  images: { sql: `SELECT i.uuid, i.mime, i.size, i.created_at, i.orphaned_at, i.user_id, u.email
      FROM images i JOIN users u ON u.id=i.user_id WHERE (u.email LIKE @like ESCAPE '\\') ORDER BY i.id DESC`,
    count: 'SELECT COUNT(*) n FROM images' },
};
router.get('/browse/:kind(notes|projects|events|images)', (req, res) => {
  const b = BROWSE[req.params.kind];
  const q = String(req.query.q || '').slice(0, 100);
  const offset = Math.max(0, Math.min(1e6, Number(req.query.offset) || 0));
  const rows = db.prepare(`${b.sql} LIMIT 100 OFFSET @offset`).all({ like: `%${q.replace(/[%_\\]/g, '\\$&')}%`, offset });
  res.json({ rows, total: db.prepare(b.count).get().n, offset });
});

/* ---------- database explorer (read-only; secrets are never sent) ---------- */
const HIDDEN = {
  users: ['pw_hash', 'ics_token'], sessions: ['id_hash'], calendars: ['ics_token'], password_resets: ['token_hash'],
  email_changes: ['code_hash'], images: ['data'],
};
const tableNames = () => db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => r.name);
router.get('/db', (_req, res) => {
  res.json(tableNames().map((t) => ({ name: t, rows: db.prepare(`SELECT COUNT(*) n FROM "${t}"`).get().n, hidden: HIDDEN[t] || [] })));
});
router.get('/db/:table', (req, res, next) => {
  try {
    const t = String(req.params.table);
    if (!tableNames().includes(t)) throw httpError(404, 'Unknown table'); // only real table names ever reach the SQL
    const cols = db.prepare(`PRAGMA table_info("${t}")`).all().map((c) => c.name).filter((c) => !(HIDDEN[t] || []).includes(c));
    const offset = Math.max(0, Math.min(1e7, Number(req.query.offset) || 0));
    const order = cols.includes('id') ? 'ORDER BY id DESC' : '';
    const rows = db.prepare(`SELECT ${cols.map((c) => `"${c}"`).join(',')} FROM "${t}" ${order} LIMIT 100 OFFSET ?`).all(offset)
      .map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'string' && v.length > 300 ? v.slice(0, 300) + '…' : Buffer.isBuffer(v) ? `(${v.length} bytes)` : v])));
    res.json({ columns: cols, hidden: HIDDEN[t] || [], rows, total: db.prepare(`SELECT COUNT(*) n FROM "${t}"`).get().n, offset });
  } catch (e) { next(e); }
});

/* ---------- news ---------- */
const newsBase = z.object({ title: z.string().trim().min(1, 'Title is required').max(200), body: z.string().max(200000), pinned: z.boolean() });
router.get('/news', (_req, res) => {
  res.json(db.prepare('SELECT n.*, u.email AS author FROM news n LEFT JOIN users u ON u.id=n.author_id ORDER BY n.pinned DESC, n.created_at DESC').all());
});
router.post('/news', (req, res, next) => {
  try {
    const b = parse(newsBase.partial({ body: true, pinned: true }).strict(), req.body);
    const t = now();
    const info = db.prepare('INSERT INTO news (title,body,pinned,author_id,created_at,updated_at) VALUES (?,?,?,?,?,?)').run(b.title, b.body || '', b.pinned ? 1 : 0, req.user.id, t, t);
    log(req, 'post news', null, b.title);
    res.status(201).json({ id: Number(info.lastInsertRowid) });
  } catch (e) { next(e); }
});
router.patch('/news/:id', (req, res, next) => {
  try {
    const id = idParam(req.params.id);
    const cur = db.prepare('SELECT * FROM news WHERE id=?').get(id);
    if (!cur) throw httpError(404, 'Not found');
    const b = parse(newsBase.partial().strict(), req.body);
    const m = { ...cur, ...b };
    db.prepare('UPDATE news SET title=?, body=?, pinned=?, updated_at=? WHERE id=?').run(m.title, m.body, m.pinned ? 1 : 0, now(), id);
    log(req, 'edit news', null, m.title);
    res.json({ ok: true });
  } catch (e) { next(e); }
});
router.delete('/news/:id', (req, res, next) => {
  try {
    const id = idParam(req.params.id);
    const cur = db.prepare('SELECT title FROM news WHERE id=?').get(id);
    if (!cur) throw httpError(404, 'Not found');
    db.prepare('DELETE FROM news WHERE id=?').run(id);
    log(req, 'delete news', null, cur.title);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

/* ---------- activity log ---------- */
router.get('/log', (_req, res) => {
  res.json(db.prepare('SELECT * FROM admin_log ORDER BY id DESC LIMIT 300').all());
});
