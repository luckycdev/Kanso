// Manage admins from the command line:
//   npm run admin add you@example.com
//   npm run admin remove you@example.com
//   npm run admin list
import './env.js';
import { db } from './db.js';

const [cmd, emailArg] = process.argv.slice(2);
const usage = () => { console.log('Usage:\n  npm run admin add you@example.com\n  npm run admin remove you@example.com\n  npm run admin list'); process.exit(1); };

if (cmd === 'list') {
  const rows = db.prepare('SELECT id, email FROM users WHERE is_admin=1 ORDER BY id').all();
  console.log(rows.length ? rows.map((r) => `#${r.id} ${r.email}`).join('\n') : 'No admins yet.');
  process.exit(0);
}
if (!['add', 'remove'].includes(cmd) || !emailArg) usage();
const email = emailArg.trim().toLowerCase();
const u = db.prepare('SELECT id FROM users WHERE email=?').get(email);
if (!u) { console.log(`No account with the email ${email}. Sign up on the site first.`); process.exit(1); }
db.prepare('UPDATE users SET is_admin=? WHERE id=?').run(cmd === 'add' ? 1 : 0, u.id);
console.log(cmd === 'add' ? `${email} is now an admin. Reload the site to see Admin in the sidebar.` : `${email} is no longer an admin.`);
