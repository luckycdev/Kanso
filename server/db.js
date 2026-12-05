import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const dataDir = path.resolve(process.env.DATA_DIR || './data');
fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });

export const db = new Database(path.join(dataDir, 'kanso.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  pw_hash TEXT NOT NULL,
  tz TEXT NOT NULL DEFAULT 'UTC',
  ics_token TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  id_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  last_seen TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS projects (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  key TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#6b7cff',
  description TEXT NOT NULL DEFAULT '',
  github_repo TEXT,
  issue_counter INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(user_id, key)
);

CREATE TABLE IF NOT EXISTS issues (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  type TEXT NOT NULL DEFAULT 'task',
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'backlog',
  priority TEXT NOT NULL DEFAULT 'none',
  position REAL NOT NULL DEFAULT 0,
  due_date TEXT,
  github_url TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS issues_project ON issues(project_id);

CREATE TABLE IF NOT EXISTS ideas (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'idea',
  urgency TEXT NOT NULL DEFAULT 'none',
  position REAL NOT NULL DEFAULT 0,
  github_url TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ideas_project ON ideas(project_id);

CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  title TEXT NOT NULL DEFAULT 'Untitled',
  content TEXT NOT NULL DEFAULT '',
  pinned INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS notes_user ON notes(user_id);

CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  start_date TEXT NOT NULL,
  start_time TEXT,
  end_time TEXT,
  rec_freq TEXT NOT NULL DEFAULT 'none',
  rec_interval INTEGER NOT NULL DEFAULT 1,
  rec_days TEXT NOT NULL DEFAULT '',
  rec_until TEXT,
  link_type TEXT,
  link_id INTEGER,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS events_user_date ON events(user_id, start_date);

CREATE TABLE IF NOT EXISTS completions (
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  date TEXT NOT NULL,
  PRIMARY KEY (event_id, date)
);
`);

db.exec(`
CREATE TABLE IF NOT EXISTS calendars (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  color TEXT NOT NULL DEFAULT '#7b8cde',
  ics_token TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS images (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mime TEXT NOT NULL,
  data BLOB NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS images_user ON images(user_id);
CREATE TABLE IF NOT EXISTS email_changes (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  new_email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS password_resets (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
`);

// Migrations for databases created by earlier versions.
const eventCols = new Set(db.prepare('PRAGMA table_info(events)').all().map((c) => c.name));
const noteCols = new Set(db.prepare('PRAGMA table_info(notes)').all().map((c) => c.name));
if (!noteCols.has('issue_id')) db.exec('ALTER TABLE notes ADD COLUMN issue_id INTEGER REFERENCES issues(id) ON DELETE SET NULL');
db.exec('CREATE INDEX IF NOT EXISTS notes_issue ON notes(issue_id)');
if (!eventCols.has('someday')) db.exec('ALTER TABLE events ADD COLUMN someday INTEGER NOT NULL DEFAULT 0');
if (!eventCols.has('someday_area')) db.exec('ALTER TABLE events ADD COLUMN someday_area INTEGER NOT NULL DEFAULT 0');
if (!eventCols.has('sort_order')) { db.exec('ALTER TABLE events ADD COLUMN sort_order REAL NOT NULL DEFAULT 0'); db.exec('UPDATE events SET sort_order=id'); }
if (!eventCols.has('starred')) db.exec('ALTER TABLE events ADD COLUMN starred INTEGER NOT NULL DEFAULT 0');
if (!eventCols.has('hl')) db.exec('ALTER TABLE events ADD COLUMN hl TEXT');
db.exec("UPDATE projects SET github_repo='https://github.com/'||github_repo WHERE github_repo IS NOT NULL AND github_repo<>'' AND github_repo NOT LIKE 'http%'");
if (!eventCols.has('calendar_id')) db.exec('ALTER TABLE events ADD COLUMN calendar_id INTEGER REFERENCES calendars(id) ON DELETE CASCADE');

// Admin, news and "Recently deleted" (notes and projects are kept for 90 days after deletion).
{
  const u = new Set(db.prepare('PRAGMA table_info(users)').all().map((c) => c.name));
  if (!u.has('is_admin')) db.exec('ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0');
  if (!u.has('disabled')) db.exec('ALTER TABLE users ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0');
  if (!u.has('last_login')) db.exec('ALTER TABLE users ADD COLUMN last_login TEXT');
  if (!u.has('news_seen_at')) db.exec('ALTER TABLE users ADD COLUMN news_seen_at TEXT');
  const n = new Set(db.prepare('PRAGMA table_info(notes)').all().map((c) => c.name));
  if (!n.has('deleted_at')) db.exec('ALTER TABLE notes ADD COLUMN deleted_at TEXT');
  const p = new Set(db.prepare('PRAGMA table_info(projects)').all().map((c) => c.name));
  if (!p.has('deleted_at')) db.exec('ALTER TABLE projects ADD COLUMN deleted_at TEXT');
  db.exec(`
    CREATE TABLE IF NOT EXISTS news (
      id INTEGER PRIMARY KEY,
      title TEXT NOT NULL,
      body TEXT NOT NULL DEFAULT '',
      pinned INTEGER NOT NULL DEFAULT 0,
      author_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS admin_log (
      id INTEGER PRIMARY KEY,
      admin_id INTEGER,
      admin_email TEXT NOT NULL,
      action TEXT NOT NULL,
      target_id INTEGER,
      target_email TEXT,
      detail TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS admin_log_time ON admin_log(created_at);
    CREATE TABLE IF NOT EXISTS site_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS notes_deleted ON notes(user_id, deleted_at);
    CREATE INDEX IF NOT EXISTS projects_deleted ON projects(user_id, deleted_at);
  `);
}
// Manual order for notes and projects (drag to reorder). Starts from the order people saw before:
// notes newest-edited first, projects by name.
{
  const n = new Set(db.prepare('PRAGMA table_info(notes)').all().map((c) => c.name));
  if (!n.has('sort_order')) {
    db.exec('ALTER TABLE notes ADD COLUMN sort_order REAL NOT NULL DEFAULT 0');
    db.exec(`UPDATE notes SET sort_order = (SELECT COUNT(*) FROM notes x WHERE x.user_id=notes.user_id
      AND (x.updated_at > notes.updated_at OR (x.updated_at = notes.updated_at AND x.id > notes.id)))`);
  }
  const p = new Set(db.prepare('PRAGMA table_info(projects)').all().map((c) => c.name));
  if (!p.has('sort_order')) {
    db.exec('ALTER TABLE projects ADD COLUMN sort_order REAL NOT NULL DEFAULT 0');
    db.exec(`UPDATE projects SET sort_order = (SELECT COUNT(*) FROM projects x WHERE x.user_id=projects.user_id
      AND (LOWER(x.name) < LOWER(projects.name) OR (LOWER(x.name) = LOWER(projects.name) AND x.id < projects.id)))`);
  }
}
// Save a new order: ids in the order shown. Only rows owned by userId are touched.
export function saveOrder(table, userId, ids) {
  const q = db.prepare(`UPDATE ${table} SET sort_order=? WHERE id=? AND user_id=?`);
  db.transaction(() => ids.forEach((id, i) => q.run(i, id, userId)))();
}
export const getSetting = (k) => db.prepare('SELECT value FROM site_settings WHERE key=?').get(k)?.value;
export const setSetting = (k, v) => db.prepare('INSERT INTO site_settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, String(v));
// Sign-ups: an admin's choice on the site wins; otherwise ALLOW_SIGNUP in .env.
export const signupOpen = () => { const v = getSetting('signup'); return v ? v === 'open' : process.env.ALLOW_SIGNUP !== 'false'; };

export const now = () => new Date().toISOString();

// Update whitelisted columns (keys come from zod-parsed data, never from raw input).
export function updateRow(table, id, userId, data) {
  const keys = Object.keys(data);
  if (!keys.length) return;
  const params = { _id: id, _uid: userId, _now: now() };
  for (const k of keys) params[k] = typeof data[k] === 'boolean' ? (data[k] ? 1 : 0) : data[k];
  db.prepare(
    `UPDATE ${table} SET ${keys.map((k) => `${k}=@${k}`).join(', ')}, updated_at=@_now WHERE id=@_id AND user_id=@_uid`
  ).run(params);
}

// ---- images: UUID-named files on disk (not guessable, not served without a login + ownership check) ----
export const imageDir = path.join(dataDir, 'images');
fs.mkdirSync(imageDir, { recursive: true, mode: 0o700 });
{
  const cols = new Set(db.prepare('PRAGMA table_info(images)').all().map((c) => c.name));
  if (!cols.has('uuid')) db.exec('ALTER TABLE images ADD COLUMN uuid TEXT');
  if (!cols.has('size')) db.exec('ALTER TABLE images ADD COLUMN size INTEGER NOT NULL DEFAULT 0');
  if (!cols.has('orphaned_at')) db.exec('ALTER TABLE images ADD COLUMN orphaned_at TEXT');
  const ucols = new Set(db.prepare('PRAGMA table_info(users)').all().map((c) => c.name));
  if (!ucols.has('prefs')) db.exec("ALTER TABLE users ADD COLUMN prefs TEXT NOT NULL DEFAULT '{}'");
  const pcols = new Set(db.prepare('PRAGMA table_info(projects)').all().map((c) => c.name));
  if (!pcols.has('icon')) db.exec('ALTER TABLE projects ADD COLUMN icon TEXT');
  // Move images saved by earlier versions (integer ids, stored in the database) onto disk with a UUID.
  const old = db.prepare('SELECT id, user_id, data FROM images WHERE uuid IS NULL').all();
  if (old.length) {
    const map = new Map();
    for (const r of old) {
      const u = crypto.randomUUID();
      fs.writeFileSync(path.join(imageDir, u), r.data, { mode: 0o600 });
      db.prepare('UPDATE images SET uuid=?, size=?, data=x\'\' WHERE id=?').run(u, r.data.length, r.id);
      map.set(`${r.user_id}:${r.id}`, u);
    }
    for (const n of db.prepare("SELECT id, user_id, content FROM notes WHERE content LIKE '%/api/images/%'").all()) {
      const next = n.content.replace(/\/api\/images\/(\d+)(?=[)#"\s]|$)/g, (m, id) => (map.has(`${n.user_id}:${id}`) ? `/api/images/${map.get(`${n.user_id}:${id}`)}` : m));
      if (next !== n.content) db.prepare('UPDATE notes SET content=? WHERE id=?').run(next, n.id);
    }
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS images_uuid ON images(uuid)');
}
