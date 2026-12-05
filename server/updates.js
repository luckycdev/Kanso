import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/* Update checker: every 6 hours it reads the version in package.json on GitHub and compares it with
   this server's. Turn it off with UPDATE_CHECK=false (or on the Admin page). UPDATE_REPO (owner/repo)
   or UPDATE_URL (full address of a package.json) point it somewhere else, e.g. your own fork. */
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CURRENT = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version || '0.0.0';
const EVERY = 6 * 3600 * 1000;

export const state = { current: CURRENT, latest: null, update: false, checked_at: null, error: null };
export const updatesEnabled = () => (process.env.UPDATE_CHECK || 'true').toLowerCase() !== 'false';
const repo = () => (/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(process.env.UPDATE_REPO || '') ? process.env.UPDATE_REPO : 'luckycdev/Kanso');
export const sourceUrl = () => {
  const u = process.env.UPDATE_URL;
  return u && /^https?:\/\/[^\s]+$/.test(u) ? u : `https://raw.githubusercontent.com/${repo()}/HEAD/package.json`;
};
export const repoUrl = () => `https://github.com/${repo()}`;

/* Versions like 1.2.3, 1.2.3-beta1, 1.2.3-rc.2. A pre-release is lower than the same version without one
   (1.0.1-beta1 < 1.0.1), and pre-release names compare piece by piece with numbers as numbers (beta2 < beta10). */
const VER = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;
export function parseVersion(v) {
  const m = VER.exec(String(v || '').trim());
  return m ? { nums: [+m[1], +m[2], +m[3]], pre: m[4] ? m[4].split(/[.-]/).flatMap((p) => p.match(/\d+|\D+/g) || []) : [] } : null;
}
export function compareVersions(a, b) {
  const x = parseVersion(a), y = parseVersion(b);
  if (!x || !y) throw new Error(`Can't compare versions "${a}" and "${b}"`);
  for (let i = 0; i < 3; i++) if (x.nums[i] !== y.nums[i]) return x.nums[i] < y.nums[i] ? -1 : 1;
  if (!x.pre.length || !y.pre.length) return x.pre.length === y.pre.length ? 0 : x.pre.length ? -1 : 1;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i], q = y.pre[i];
    if (p === undefined) return -1; if (q === undefined) return 1;
    const pn = /^\d+$/.test(p), qn = /^\d+$/.test(q);
    if (pn && qn) { if (+p !== +q) return +p < +q ? -1 : 1; continue; }
    if (pn !== qn) return pn ? -1 : 1;
    if (p !== q) return p < q ? -1 : 1;
  }
  return 0;
}

let running = null;
export function checkForUpdate() {
  if (running) return running;
  running = (async () => {
    try {
      const res = await fetch(sourceUrl(), { signal: AbortSignal.timeout(15000), headers: { 'User-Agent': `Kanso/${CURRENT}`, Accept: 'application/json, text/plain' } });
      if (!res.ok) throw new Error(`GitHub answered ${res.status}${res.status === 404 ? ' (repository or file not found)' : ''}`);
      const text = (await res.text()).slice(0, 200000);
      let latest;
      try { latest = JSON.parse(text).version; } catch { throw new Error('The downloaded package.json is not valid JSON'); }
      if (!parseVersion(latest)) throw new Error(`The latest version "${String(latest).slice(0, 40)}" isn't a version number`);
      Object.assign(state, { latest, update: compareVersions(CURRENT, latest) < 0, error: null, checked_at: new Date().toISOString() });
    } catch (e) {
      const msg = e.name === 'TimeoutError' ? 'Timed out reaching GitHub' : e.cause?.code ? `Couldn't reach GitHub (${e.cause.code})` : e.message;
      Object.assign(state, { error: String(msg).slice(0, 200), checked_at: new Date().toISOString() });
    } finally { running = null; }
    return state;
  })();
  return running;
}

export function startUpdateChecks() {
  const tick = () => { if (updatesEnabled()) checkForUpdate(); };
  setTimeout(tick, 20 * 1000).unref();
  setInterval(tick, EVERY).unref();
}
