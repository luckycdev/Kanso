import { db } from './db.js';
import { httpError } from './validate.js';

const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d);
// Per-account caps so nobody can fill the disk. Override in .env if you need more.
export const LIMITS = {
  get users() { return num(process.env.MAX_USERS, 500); }, // can be changed on the Admin page
  projects: 100,
  issuesPerProject: 5000,
  ideasPerProject: 5000,
  notes: 2000,
  noteBytes: 20 * 1024 * 1024, // total note text per account
  events: 20000,
  sessions: 10, // signed-in devices per account
  calendars: 20,
  images: 300,
  imageBytes: 40 * 1024 * 1024, // total image storage per account
  imageMax: 1.5 * 1024 * 1024, // per image, after the browser has shrunk it
};

export function checkCount(sql, params, max, what) {
  const n = db.prepare(sql).get(...params).n;
  if (n >= max) throw httpError(403, `Limit reached: at most ${max} ${what}`);
}
