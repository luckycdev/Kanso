import crypto from 'node:crypto';
import { promisify } from 'node:util';
import express from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { db, now, signupOpen } from './db.js';
import { parse, httpError } from './validate.js';
import { LIMITS, checkCount } from './limits.js';
import { mailEnabled, sendMail, appUrl } from './mail.js';
import { removeUserImages } from './images.js';

const scrypt = promisify(crypto.scrypt);
const COOKIE = 'kanso_sid';
const SESSION_MS = 30 * 24 * 3600 * 1000;
const N = 32768, R = 8, P = 1;

export async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(pw, salt, 64, { N, r: R, p: P, maxmem: 128 * N * R * 2 });
  return `scrypt$${N}$${R}$${P}$${salt.toString('base64')}$${key.toString('base64')}`;
}
export async function verifyPassword(pw, stored) {
  const [alg, n, r, p, salt, hash] = stored.split('$');
  if (alg !== 'scrypt') return false;
  const expected = Buffer.from(hash, 'base64');
  const key = await scrypt(pw, Buffer.from(salt, 'base64'), expected.length, {
    N: +n, r: +r, p: +p, maxmem: 128 * +n * +r * 2,
  });
  return crypto.timingSafeEqual(key, expected);
}
// Used so that unknown emails cost the same time as wrong passwords.
const dummyHash = await hashPassword(crypto.randomBytes(8).toString('hex'));

const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');

function cookieSecure(req) {
  const v = (process.env.COOKIE_SECURE || 'auto').toLowerCase();
  return v === 'true' ? true : v === 'false' ? false : req.secure;
}
function startSession(req, res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const t = Date.now();
  db.prepare('INSERT INTO sessions (id_hash,user_id,created_at,last_seen,expires_at) VALUES (?,?,?,?,?)').run(
    sha(token), userId, new Date(t).toISOString(), new Date(t).toISOString(), new Date(t + SESSION_MS).toISOString()
  );
  // keep only the newest sessions per account
  db.prepare('DELETE FROM sessions WHERE user_id=? AND id_hash NOT IN (SELECT id_hash FROM sessions WHERE user_id=? ORDER BY created_at DESC LIMIT ?)').run(userId, userId, LIMITS.sessions);
  res.cookie(COOKIE, token, {
    httpOnly: true, sameSite: 'strict', secure: cookieSecure(req), path: '/', maxAge: SESSION_MS,
  });
}
const clearCookie = (req, res) =>
  res.clearCookie(COOKIE, { httpOnly: true, sameSite: 'strict', secure: cookieSecure(req), path: '/' });

export function purgeSessions() {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now());
  db.prepare('DELETE FROM password_resets WHERE expires_at < ?').run(now());
}

// Attaches req.user if a valid session cookie is present.
export function attachUser(req, _res, next) {
  const token = req.cookies?.[COOKIE];
  if (typeof token === 'string' && token.length > 20 && token.length < 100) {
    const row = db
      .prepare(
        `SELECT s.id_hash, s.last_seen, u.id, u.email, u.tz, u.prefs, u.is_admin, u.news_seen_at FROM sessions s JOIN users u ON u.id=s.user_id
         WHERE s.id_hash=? AND s.expires_at > ? AND u.disabled=0`
      )
      .get(sha(token), now());
    if (row) {
      req.user = { id: row.id, email: row.email, tz: row.tz, prefs: parsePrefs(row.prefs), is_admin: !!row.is_admin, news_seen_at: row.news_seen_at };
      req.sessionHash = row.id_hash;
      if (Date.now() - Date.parse(row.last_seen) > 3600 * 1000) {
        db.prepare('UPDATE sessions SET last_seen=?, expires_at=? WHERE id_hash=?').run(
          now(), new Date(Date.now() + SESSION_MS).toISOString(), row.id_hash
        );
      }
    }
  }
  next();
}
export function requireAuth(req, _res, next) {
  if (!req.user) return next(httpError(401, 'Not signed in'));
  next();
}
// is_admin is read fresh from the database on every request (attachUser), so removing it takes effect at once.
export function requireAdmin(req, _res, next) {
  if (!req.user) return next(httpError(401, 'Not signed in'));
  if (!req.user.is_admin) return next(httpError(404, 'Not found')); // don't advertise that the admin area exists
  next();
}

/* The first admin comes from ADMIN_EMAILS in .env (comma separated). Those accounts are made admins when
   the server starts and when they sign up or sign in, and they can't be demoted from the site. */
export const envAdmins = () => (process.env.ADMIN_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
export function syncEnvAdmins() {
  const list = envAdmins();
  if (!list.length) return;
  const q = db.prepare('UPDATE users SET is_admin=1 WHERE email=? AND is_admin=0');
  for (const e of list) q.run(e);
}

const email = z.string().trim().toLowerCase().max(254).regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, 'Enter a valid email');
const password = z.string().min(5, 'Use at least 5 characters').max(200, 'Password too long');
const tzSchema = z.string().max(64).refine((tz) => {
  try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; }
}, 'Unknown timezone');

function parsePrefs(raw) { try { const o = JSON.parse(raw || '{}'); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch { return {}; } }

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, skipSuccessfulRequests: true, message: { error: 'Too many attempts. Try again later.' } });
const signupLimiter = rateLimit({ windowMs: 3600 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many sign-ups from this address.' } });

const publicUser = (u) => ({ id: u.id, email: u.email, tz: u.tz, is_admin: !!u.is_admin, prefs: typeof u.prefs === 'string' ? parsePrefs(u.prefs) : (u.prefs || {}) });
export const router = express.Router();
export { publicUser, startSession };

router.get('/me', (req, res) => {
  let unread = 0;
  if (req.user) unread = db.prepare('SELECT COUNT(*) n FROM news WHERE created_at > ?').get(req.user.news_seen_at || '').n;
  res.json({ user: req.user ? publicUser(req.user) : null, signup: signupOpen(), mail: mailEnabled(), unreadNews: unread });
});

router.post('/signup', signupLimiter, async (req, res, next) => {
  try {
    if (!signupOpen()) throw httpError(403, 'Sign-ups are closed');
    const b = parse(z.object({ email, password, tz: tzSchema.optional() }), req.body);
    if (db.prepare('SELECT 1 FROM users WHERE email=?').get(b.email)) throw httpError(409, 'That email is already registered');
    checkCount('SELECT COUNT(*) n FROM users', [], LIMITS.users, 'accounts on this server');
    const hash = await hashPassword(b.password);
    const info = db
      .prepare('INSERT INTO users (email,pw_hash,tz,ics_token,created_at,last_login,news_seen_at) VALUES (?,?,?,?,?,?,?)')
      .run(b.email, hash, b.tz || 'UTC', crypto.randomBytes(24).toString('hex'), now(), now(), now());
    syncEnvAdmins();
    startSession(req, res, info.lastInsertRowid);
    res.status(201).json({ user: publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(info.lastInsertRowid)) });
  } catch (e) { next(e); }
});

router.post('/login', authLimiter, async (req, res, next) => {
  try {
    const b = parse(z.object({ email, password: z.string().min(1).max(200) }), req.body);
    const u = db.prepare('SELECT * FROM users WHERE email=?').get(b.email);
    const ok = await verifyPassword(b.password, u ? u.pw_hash : dummyHash);
    if (!u || !ok) throw httpError(401, 'Wrong email or password');
    if (u.disabled) throw httpError(403, 'This account has been disabled');
    syncEnvAdmins();
    db.prepare('UPDATE users SET last_login=? WHERE id=?').run(now(), u.id);
    startSession(req, res, u.id);
    res.json({ user: publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(u.id)) });
  } catch (e) { next(e); }
});

/* ---------- password reset by email ----------
   Rate limited per IP and per email address. The answer is always the same, so nobody can use it
   to find out which emails have accounts. Only a SHA-256 hash of the token is stored; it works once
   and expires after an hour. The link puts the token after the # so it never reaches server logs. */
const forgotLimiter = rateLimit({ windowMs: 3600 * 1000, limit: 6, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many reset requests. Try again later.' } });
const resetLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many attempts. Try again later.' } });
const perEmail = new Map(); // email -> timestamps of recent requests
function emailAllowed(addr) {
  const t = Date.now(), recent = (perEmail.get(addr) || []).filter((x) => t - x < 3600 * 1000);
  if (recent.length >= 3) { perEmail.set(addr, recent); return false; }
  recent.push(t); perEmail.set(addr, recent);
  if (perEmail.size > 5000) for (const [k, v] of perEmail) if (!v.some((x) => t - x < 3600 * 1000)) perEmail.delete(k);
  return true;
}

router.post('/forgot', forgotLimiter, (req, res, next) => {
  try {
    const b = parse(z.object({ email }), req.body);
    res.json({ ok: true }); // same answer whether or not the account exists
    const u = db.prepare('SELECT id, email FROM users WHERE email=? AND disabled=0').get(b.email);
    if (!u || !emailAllowed(b.email)) return;
    const token = crypto.randomBytes(32).toString('base64url');
    db.prepare('DELETE FROM password_resets WHERE user_id=?').run(u.id); // older links stop working
    db.prepare('INSERT INTO password_resets (user_id,token_hash,expires_at,created_at) VALUES (?,?,?,?)').run(u.id, sha(token), new Date(Date.now() + 3600 * 1000).toISOString(), now());
    const link = `${appUrl()}/#/reset/${token}`;
    if (!mailEnabled()) { console.log(`[kanso] Email is not set up, so here is the reset link for ${u.email}: ${link}`); return; }
    sendMail({
      to: u.email,
      subject: 'Reset your Kanso password',
      text: `Someone asked to reset the password for your Kanso account.\n\nOpen this link within an hour to choose a new password:\n${link}\n\nIf that wasn't you, ignore this email. Your password stays the same.`,
      html: `<p>Someone asked to reset the password for your Kanso account.</p><p><a href="${link}">Choose a new password</a><br><small>This link works once and expires in an hour.</small></p><p>If that wasn't you, ignore this email. Your password stays the same.</p>`,
    }).catch((e) => console.error('[kanso] Could not send reset email:', e.message));
  } catch (e) { next(e); }
});

router.post('/reset', resetLimiter, async (req, res, next) => {
  try {
    const b = parse(z.object({ token: z.string().min(20).max(100), password }), req.body);
    const row = db.prepare('SELECT * FROM password_resets WHERE token_hash=? AND expires_at > ?').get(sha(b.token), now());
    if (!row) throw httpError(400, 'This reset link is invalid or has expired');
    const hash = await hashPassword(b.password);
    db.transaction(() => {
      db.prepare('UPDATE users SET pw_hash=? WHERE id=?').run(hash, row.user_id);
      db.prepare('DELETE FROM sessions WHERE user_id=?').run(row.user_id); // sign out everywhere
      db.prepare('DELETE FROM password_resets WHERE user_id=?').run(row.user_id);
    })();
    res.json({ ok: true });
  } catch (e) { next(e); }
});

router.post('/logout', (req, res) => {
  if (req.sessionHash) db.prepare('DELETE FROM sessions WHERE id_hash=?').run(req.sessionHash);
  clearCookie(req, res);
  res.json({ ok: true });
});

router.post('/password', requireAuth, authLimiter, async (req, res, next) => {
  try {
    const b = parse(z.object({ current: z.string().max(200), next: password }), req.body);
    const u = db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id);
    if (!(await verifyPassword(b.current, u.pw_hash))) throw httpError(403, 'Current password is wrong');
    db.prepare('UPDATE users SET pw_hash=? WHERE id=?').run(await hashPassword(b.next), u.id);
    db.prepare('DELETE FROM sessions WHERE user_id=? AND id_hash<>?').run(u.id, req.sessionHash);
    res.json({ ok: true });
  } catch (e) { next(e); }
});

/* ---------- change email: a 6-digit code goes to the NEW address, so you prove you own it ---------- */
const emailReqLimiter = rateLimit({ windowMs: 3600 * 1000, limit: 8, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => `u${req.user?.id || 0}`, message: { error: 'Too many requests. Try again later.' } });
const emailCodeLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 12, standardHeaders: true, legacyHeaders: false, keyGenerator: (req) => `u${req.user?.id || 0}`, message: { error: 'Too many attempts. Try again later.' } });
const codeHash = (uid, code) => sha(`${uid}:${code}`);

router.post('/email/request', requireAuth, emailReqLimiter, async (req, res, next) => {
  try {
    const b = parse(z.object({ email, password: z.string().max(200) }), req.body);
    const u = db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id);
    if (!(await verifyPassword(b.password, u.pw_hash))) throw httpError(403, 'Password is wrong');
    if (b.email === u.email) throw httpError(400, 'That is already your email');
    const taken = db.prepare('SELECT 1 FROM users WHERE email=?').get(b.email);
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    res.json({ ok: true, mail: mailEnabled() }); // same answer whether or not the address is free
    if (taken) return;
    db.prepare('INSERT OR REPLACE INTO email_changes (user_id,new_email,code_hash,attempts,expires_at) VALUES (?,?,?,0,?)').run(u.id, b.email, codeHash(u.id, code), new Date(Date.now() + 15 * 60 * 1000).toISOString());
    if (!mailEnabled()) { console.log(`[kanso] Email is not set up, so here is the email-change code for ${u.email} -> ${b.email}: ${code}`); return; }
    sendMail({
      to: b.email,
      subject: `Your Kanso code: ${code}`,
      text: `Use this code to confirm your new Kanso email address:\n\n${code}\n\nIt expires in 15 minutes. If you didn't ask for this, ignore this email.`,
      html: `<p>Use this code to confirm your new Kanso email address:</p><p style="font-size:26px;letter-spacing:4px"><b>${code}</b></p><p><small>It expires in 15 minutes. If you didn't ask for this, ignore this email.</small></p>`,
    }).catch((e) => console.error('[kanso] Could not send email-change code:', e.message));
  } catch (e) { next(e); }
});

router.post('/email/confirm', requireAuth, emailCodeLimiter, (req, res, next) => {
  try {
    const b = parse(z.object({ code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code') }), req.body);
    const row = db.prepare('SELECT * FROM email_changes WHERE user_id=?').get(req.user.id);
    if (!row || row.expires_at < now()) throw httpError(400, 'That code is wrong or has expired');
    const a = Buffer.from(codeHash(req.user.id, b.code)), c = Buffer.from(row.code_hash);
    if (a.length !== c.length || !crypto.timingSafeEqual(a, c)) {
      if (row.attempts + 1 >= 5) db.prepare('DELETE FROM email_changes WHERE user_id=?').run(req.user.id);
      else db.prepare('UPDATE email_changes SET attempts=attempts+1 WHERE user_id=?').run(req.user.id);
      throw httpError(400, 'That code is wrong or has expired');
    }
    try { db.prepare('UPDATE users SET email=? WHERE id=?').run(row.new_email, req.user.id); }
    catch { throw httpError(400, 'That code is wrong or has expired'); }
    db.prepare('DELETE FROM email_changes WHERE user_id=?').run(req.user.id);
    res.json({ user: { ...req.user, email: row.new_email } });
  } catch (e) { next(e); }
});

// Look-and-feel choices (theme, font, accent, clock) follow the account across devices.
const prefsSchema = z.object({
  theme: z.enum(['system', 'light', 'dark', 'amoled']),
  font: z.enum(['default', 'inter', 'nunito', 'dmsans', 'lora', 'mono', 'arial', 'comic']),
  accent: z.union([z.literal(''), z.string().regex(/^#[0-9a-fA-F]{6}$/)]).transform((v) => v.toLowerCase()),
  clock: z.enum(['auto', '12', '24']),
  amoled: z.boolean(),
}).partial().strict();

router.patch('/prefs', requireAuth, (req, res, next) => {
  try {
    const b = parse(prefsSchema, req.body);
    const prefs = { ...(req.user.prefs || {}), ...b };
    db.prepare('UPDATE users SET prefs=? WHERE id=?').run(JSON.stringify(prefs), req.user.id);
    res.json({ prefs });
  } catch (e) { next(e); }
});

router.patch('/settings', requireAuth, (req, res, next) => {
  try {
    const b = parse(z.object({ tz: tzSchema }), req.body);
    db.prepare('UPDATE users SET tz=? WHERE id=?').run(b.tz, req.user.id);
    res.json({ user: { ...req.user, tz: b.tz } });
  } catch (e) { next(e); }
});

router.get('/feed', requireAuth, (req, res) => {
  res.json({ token: db.prepare('SELECT ics_token t FROM users WHERE id=?').get(req.user.id).t });
});
router.post('/feed/regenerate', requireAuth, (req, res) => {
  const t = crypto.randomBytes(24).toString('hex');
  db.prepare('UPDATE users SET ics_token=? WHERE id=?').run(t, req.user.id);
  res.json({ token: t });
});

router.delete('/account', requireAuth, authLimiter, async (req, res, next) => {
  try {
    const b = parse(z.object({ password: z.string().max(200) }), req.body);
    const u = db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id);
    if (!(await verifyPassword(b.password, u.pw_hash))) throw httpError(403, 'Password is wrong');
    removeUserImages(u.id);
    db.prepare('DELETE FROM users WHERE id=?').run(u.id);
    clearCookie(req, res);
    res.json({ ok: true });
  } catch (e) { next(e); }
});
