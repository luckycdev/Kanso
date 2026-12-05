import express from 'express';
import { db, now } from './db.js';

/* News posted by admins, readable by every signed-in account. Title and body are plain text:
   the page shows them as text (never as HTML), so a post can't run scripts. */
export const router = express.Router();

router.get('/', (req, res) => {
  const items = db.prepare('SELECT id, title, body, pinned, created_at, updated_at FROM news ORDER BY pinned DESC, created_at DESC LIMIT 200').all();
  res.json({ items, seen_at: req.user.news_seen_at || null });
});

router.post('/seen', (req, res) => {
  db.prepare('UPDATE users SET news_seen_at=? WHERE id=?').run(now(), req.user.id);
  res.json({ ok: true });
});
