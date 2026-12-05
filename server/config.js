import { z } from 'zod';
import { db, getSetting, setSetting } from './db.js';
import { resetTransport } from './mail.js';

/* Settings an admin can change on the site. A value set there overrides the same line in .env;
   "Use .env" removes the override again. Only these keys can be changed, each one is validated, and
   the SMTP password is write-only (the site only ever says whether one is set). */
const noBreaks = (max) => z.string().trim().max(max).refine((s) => !/[\r\n]/.test(s), 'No line breaks');
export const EDITABLE = {
  APP_URL: { label: 'Site address', help: 'Used in emailed links and link previews, e.g. https://kanso.example.com', schema: z.string().trim().max(300).regex(/^https?:\/\/[A-Za-z0-9.-]+(:\d{1,5})?(\/[^\s]*)?$/, 'Use a full http(s) address').transform((s) => s.replace(/\/+$/, '')) },
  MAX_USERS: { label: 'Account limit', help: 'Most accounts this server allows', schema: z.coerce.number().int().min(1).max(1000000).transform(String) },
  MAIL_FROM: { label: 'Email sender', help: 'e.g. "Kanso <noreply@example.com>". Must be allowed by your email provider', schema: noBreaks(254).pipe(z.string().regex(/^[^<>]*<?[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>?$/, 'Use an email address, optionally with a name')) },
  SMTP_HOST: { label: 'SMTP server', help: 'e.g. mail.smtp2go.com', schema: z.string().trim().max(253).regex(/^[A-Za-z0-9.-]+$/, 'Use a host name') },
  SMTP_PORT: { label: 'SMTP port', help: '587 (STARTTLS), 2525 or 465 (TLS)', schema: z.coerce.number().int().min(1).max(65535).transform(String) },
  SMTP_SECURE: { label: 'SMTP implicit TLS', help: 'Turn on for port 465', schema: z.enum(['true', 'false']) },
  SMTP_USER: { label: 'SMTP username', help: '', schema: noBreaks(254) },
  SMTP_PASS: { label: 'SMTP password', help: 'Never shown again after saving', secret: true, schema: z.string().max(500).refine((s) => !/[\r\n]/.test(s), 'No line breaks') },
  UPDATE_CHECK: { label: 'Check for updates', help: 'Looks for a newer Kanso every 6 hours', schema: z.enum(['true', 'false']) },
};
const ENV0 = Object.fromEntries(Object.keys(EDITABLE).map((k) => [k, process.env[k]])); // what .env / the environment said at start

export function applyOverrides() {
  for (const k of Object.keys(EDITABLE)) {
    const v = getSetting(`env:${k}`);
    if (v !== undefined) process.env[k] = v;
    else if (ENV0[k] === undefined) delete process.env[k];
    else process.env[k] = ENV0[k];
  }
  resetTransport();
}

export function listConfig() {
  return Object.entries(EDITABLE).map(([key, d]) => {
    const override = getSetting(`env:${key}`) !== undefined;
    const value = process.env[key];
    return {
      key, label: d.label, help: d.help, secret: !!d.secret, override,
      value: d.secret ? null : (value ?? ''), set: !!value,
      env: d.secret ? null : (ENV0[key] ?? ''), envSet: !!ENV0[key],
    };
  });
}

export function setConfig(key, value) {
  const d = EDITABLE[key];
  if (!d) { const e = new Error('Unknown setting'); e.status = 400; throw e; }
  if (value === null) db.prepare('DELETE FROM site_settings WHERE key=?').run(`env:${key}`);
  else {
    const r = d.schema.safeParse(value);
    if (!r.success) { const e = new Error(r.error.issues[0]?.message || 'Invalid value'); e.status = 400; throw e; }
    setSetting(`env:${key}`, r.data);
  }
  applyOverrides();
}
