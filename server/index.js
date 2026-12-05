import './env.js';
import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { attachUser, requireAuth, requireAdmin, router as authRouter, purgeSessions, syncEnvAdmins } from './auth.js';
import { router as adminRouter } from './admin.js';
import { router as newsRouter } from './news.js';
import { router as trashRouter, purgeTrash } from './trash.js';
import { applyOverrides } from './config.js';
import { startUpdateChecks } from './updates.js';

applyOverrides(); // settings changed on the Admin page win over .env
import { router as boards } from './boards.js';
import { router as notes } from './notes.js';
import { router as events, icsRouter } from './events.js';
import { router as calendars } from './calendars.js';
import { router as images, purgeImages } from './images.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(__dirname, '..', 'dist');
const app = express();

app.disable('x-powered-by');
const tp = process.env.TRUST_PROXY;
if (tp) app.set('trust proxy', /^\d+$/.test(tp) ? Number(tp) : tp);

app.use(
  helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'default-src': ["'self'"],
        'script-src': ["'self'"],
        'style-src': ["'self'", "'unsafe-inline'"],
        'img-src': ["'self'", 'data:'],
        'connect-src': ["'self'"],
        'object-src': ["'none'"],
        'base-uri': ["'self'"],
        'form-action': ["'self'"],
        'frame-ancestors': ["'none'"],
        'upgrade-insecure-requests': null, // keep plain-HTTP LAN installs working
      },
    },
    referrerPolicy: { policy: 'same-origin' },
  })
);
app.use(cookieParser());
app.use(express.json({ limit: '1mb', strict: true })); // request bodies over 1 MB are rejected

// CSRF defence in depth (cookies are SameSite=Strict already): reject cross-site writes.
const allowedHosts = (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean).map((s) => { try { return new URL(s).host; } catch { return s; } });
app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.headers.origin;
  if (origin) {
    let host = '';
    try { host = new URL(origin).host; } catch { /* fallthrough */ }
    if (host !== req.headers.host && !allowedHosts.includes(host)) return res.status(403).json({ error: 'Cross-origin request blocked' });
  } else if (req.headers['sec-fetch-site'] && !['same-origin', 'none'].includes(req.headers['sec-fetch-site'])) {
    return res.status(403).json({ error: 'Cross-origin request blocked' });
  }
  next();
});

app.use('/api', rateLimit({ windowMs: 60 * 1000, limit: 600, standardHeaders: true, legacyHeaders: false }));
app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

app.use('/cal', icsRouter);
app.use('/api', attachUser);
app.use('/api/auth', authRouter);
app.use('/api/admin', requireAdmin, adminRouter);
app.use('/api/news', requireAuth, newsRouter);
app.use('/api/trash', requireAuth, trashRouter);
app.use('/api/notes', requireAuth, notes);
app.use('/api/events', requireAuth, events);
app.use('/api/calendars', requireAuth, calendars);
app.use('/api/images', requireAuth, images);
app.use('/api', requireAuth, boards);
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found' }));

if (fs.existsSync(dist)) {
  app.use(express.static(dist, { index: false, maxAge: '1h', setHeaders: (res, p) => { if (p.includes(`${path.sep}assets${path.sep}`)) res.set('Cache-Control', 'public, max-age=31536000, immutable'); } }));
  // The page's link-preview tags need absolute URLs, so fill in the site address (APP_URL, or the address this request came to).
  const indexHtml = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
  app.get('*', (req, res) => {
    const base = (process.env.APP_URL || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '').replace(/[<>"&]/g, '');
    res.type('html').send(indexHtml.replaceAll('__APP_URL__', base));
  });
}

app.use((err, _req, res, _next) => {
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Too large' });
  const status = err.status && err.status < 500 ? err.status : 500;
  if (status === 500) console.error(err);
  res.status(status).json({ error: status === 500 ? 'Something went wrong' : err.message });
});

syncEnvAdmins();
startUpdateChecks();
purgeSessions(); purgeTrash(); purgeImages();
setInterval(() => { purgeSessions(); purgeTrash(); purgeImages(); }, 15 * 60 * 1000).unref();

const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '127.0.0.1';
const server = app.listen(port, host, () => console.log(`Kanso listening on http://${host}:${port}`));
server.requestTimeout = 30_000; // drop slow or stalled uploads
server.headersTimeout = 15_000;
server.keepAliveTimeout = 5_000;
server.maxHeadersCount = 50;
