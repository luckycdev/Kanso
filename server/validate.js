import { z } from 'zod';

export const ISSUE_TYPES = ['feature', 'task', 'bug', 'epic', 'improvement', 'chore'];
export const ISSUE_STATUSES = ['backlog', 'todo', 'in_progress', 'in_review', 'done', 'on_hold'];
export const LEVELS = ['none', 'low', 'medium', 'high', 'urgent'];
export const IDEA_STATUSES = ['idea', 'ready', 'in_progress', 'done', 'on_hold'];
export const FREQS = ['none', 'daily', 'weekly', 'monthly', 'yearly'];

export const dateStr = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid date')
  .refine((s) => {
    const d = new Date(s + 'T00:00:00Z');
    return !isNaN(d) && d.toISOString().slice(0, 10) === s;
  }, 'Invalid date');
export const timeStr = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Invalid time');

// A repository web address on any host (GitHub, GitLab, Gitea, Codeberg, self-hosted...). "owner/repo" is read as GitHub.
export const repoStr = z
  .string()
  .trim()
  .max(300)
  .transform((s) => (/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(s) ? `https://github.com/${s}` : s))
  .transform((s) => s.replace(/[?#].*$/, '').replace(/\.git$/i, '').replace(/\/+$/, ''))
  .refine((s) => s === '' || /^https?:\/\/[A-Za-z0-9.-]+(:\d{1,5})?(\/[A-Za-z0-9_.~%+-]+){2,8}$/.test(s), 'Use the full repository address, like https://github.com/owner/repo')
  .transform((s) => (s === '' ? null : s));

// Only allow http(s) URLs so a stored link can never be a javascript: URL.
export const urlStr = z
  .string()
  .trim()
  .max(500)
  .refine((s) => s === '' || /^https?:\/\/[^\s]+$/i.test(s), 'Must be an http(s) URL')
  .transform((s) => (s === '' ? null : s));

export const color = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Invalid color');

export function parse(schema, data) {
  const r = schema.safeParse(data);
  if (!r.success) {
    const e = new Error(r.error.issues[0]?.message || 'Invalid input');
    e.status = 400;
    throw e;
  }
  return r.data;
}

export const httpError = (status, message) => Object.assign(new Error(message), { status });
export const idParam = (v) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw httpError(400, 'Bad id');
  return n;
};
