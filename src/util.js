export const ISSUE_TYPES = [
  { id: 'feature', label: 'Feature' }, { id: 'task', label: 'Task' }, { id: 'bug', label: 'Bug' },
  { id: 'epic', label: 'Epic' }, { id: 'improvement', label: 'Improvement' }, { id: 'chore', label: 'Chore' },
];
export const ISSUE_COLUMNS = [
  { id: 'backlog', label: 'Backlog' }, { id: 'todo', label: 'To do' }, { id: 'in_progress', label: 'In progress' },
  { id: 'in_review', label: 'In review' }, { id: 'done', label: 'Done' }, { id: 'on_hold', label: 'On hold' },
];
export const IDEA_COLUMNS = [
  { id: 'idea', label: 'Idea' }, { id: 'ready', label: 'Ready' }, { id: 'in_progress', label: 'In progress' },
  { id: 'done', label: 'Done' }, { id: 'on_hold', label: 'On hold' },
];
export const LEVELS = [
  { id: 'none', label: 'None' }, { id: 'low', label: 'Low' }, { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' }, { id: 'urgent', label: 'Urgent' },
];
export const PROJECT_COLORS = ['#7b8cde', '#4fa095', '#d98a5f', '#c9697b', '#9a7bc4', '#c2a24d', '#5b9bd1', '#7d8a6b'];

/* ----- dates (all YYYY-MM-DD, handled in UTC so DST never shifts a day) ----- */
const pad = (n) => String(n).padStart(2, '0');
export const fmt = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
export const parseD = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
export const addDays = (s, n) => { const d = parseD(s); d.setUTCDate(d.getUTCDate() + n); return fmt(d); };
export const dayNum = (s) => Math.round(parseD(s).getTime() / 86400000);
export const todayStr = () => { const n = new Date(); return `${n.getFullYear()}-${pad(n.getMonth() + 1)}-${pad(n.getDate())}`; };
export const weekStart = (s) => { const d = parseD(s); return addDays(s, -((d.getUTCDay() + 6) % 7)); }; // Monday
export const monthStart = (s) => s.slice(0, 8) + '01';
export const addMonths = (s, n) => { const d = parseD(monthStart(s)); d.setUTCMonth(d.getUTCMonth() + n); return fmt(d); };
export const dow = (s) => parseD(s).getUTCDay();
const LOCALE = undefined;
export const fmtLong = (s) => parseD(s).toLocaleDateString(LOCALE, { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
export const fmtShort = (s) => parseD(s).toLocaleDateString(LOCALE, { month: 'short', day: 'numeric', timeZone: 'UTC' });
export const fmtMonth = (s) => parseD(s).toLocaleDateString(LOCALE, { month: 'long', year: 'numeric', timeZone: 'UTC' });
export const fmtWeekday = (s) => parseD(s).toLocaleDateString(LOCALE, { weekday: 'long', timeZone: 'UTC' });
export const fmtTime = (t) => {
  if (!t) return '';
  const [h, m] = t.split(':').map(Number);
  let pref = 'auto'; try { pref = localStorage.getItem('kanso-clock') || 'auto'; } catch { /* ignore */ }
  const d = new Date(2000, 0, 1, h, m);
  if (pref === '24') return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
  if (pref === '12') return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: m ? '2-digit' : undefined, hour12: true });
  return d.toLocaleTimeString(LOCALE, { hour: 'numeric', minute: m ? '2-digit' : undefined });
};
export const relDate = (s) => {
  const t = todayStr(), d = dayNum(s) - dayNum(t);
  if (d === 0) return 'Today'; if (d === 1) return 'Tomorrow'; if (d === -1) return 'Yesterday';
  return fmtShort(s);
};

/* ----- recurrence: does event e occur on date s? ----- */
export function occursOn(e, s) {
  if (s < e.start_date) return false;
  if (e.rec_freq === 'none') return s === e.start_date;
  if (e.rec_until && s > e.rec_until) return false;
  const n = e.rec_interval || 1;
  const a = parseD(e.start_date), b = parseD(s);
  switch (e.rec_freq) {
    case 'daily': return (dayNum(s) - dayNum(e.start_date)) % n === 0;
    case 'weekly': {
      const days = e.rec_days ? e.rec_days.split(',').map(Number) : [a.getUTCDay()];
      if (!days.includes(b.getUTCDay())) return false;
      const weeks = Math.round((dayNum(weekStart(s)) - dayNum(weekStart(e.start_date))) / 7);
      return weeks % n === 0;
    }
    case 'monthly': {
      const months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth();
      return months % n === 0 && b.getUTCDate() === a.getUTCDate();
    }
    case 'yearly':
      return (b.getUTCFullYear() - a.getUTCFullYear()) % n === 0 && b.getUTCMonth() === a.getUTCMonth() && b.getUTCDate() === a.getUTCDate();
    default: return false;
  }
}
export function describeRecurrence(e) {
  if (!e.rec_freq || e.rec_freq === 'none') return '';
  const n = e.rec_interval || 1;
  const unit = { daily: 'day', weekly: 'week', monthly: 'month', yearly: 'year' }[e.rec_freq];
  let s = n === 1 ? `Every ${unit}` : `Every ${n} ${unit}s`;
  if (e.rec_freq === 'weekly' && e.rec_days) {
    const names = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    s += ' on ' + e.rec_days.split(',').map((d) => names[+d]).join(', ');
  }
  if (e.rec_until) s += ` until ${fmtShort(e.rec_until)}`;
  return s;
}

/* ----- external links ----- */
const repoHost = (repo) => { try { return new URL(repo).hostname.replace(/^www\./, ''); } catch { return ''; } };
export const repoLabel = (repo) => (repo || '').replace(/^https?:\/\//, '');
export const repoSite = (repo) => { const h = repoHost(repo); return h === 'github.com' ? 'GitHub' : /gitlab/.test(h) ? 'GitLab' : h === 'codeberg.org' ? 'Codeberg' : /gitea/.test(h) ? 'Gitea' : h || 'the repository'; };
// "New issue" page with the title and text filled in. GitLab uses its own address style; GitHub, Gitea, Forgejo and Codeberg share one.
export function newIssueUrl(repo, { title, body, labels }) {
  const t = title.slice(0, 250), b = body.slice(0, 4000);
  if (/gitlab/.test(repoHost(repo))) {
    const p = new URLSearchParams(); p.set('issue[title]', t); p.set('issue[description]', b);
    return `${repo}/-/issues/new?${p.toString()}`;
  }
  const p = new URLSearchParams(); p.set('title', t); p.set('body', b);
  if (labels && repoHost(repo) === 'github.com') p.set('labels', labels);
  return `${repo}/issues/new?${p.toString()}`;
}
export function googleCalendarUrl(e, tz) {
  const c = (d) => d.replace(/-/g, '');
  const p = new URLSearchParams({ action: 'TEMPLATE', text: e.title });
  const details = [e.link_label ? `${e.link_label}${e.link_title ? ': ' + e.link_title : ''}` : '', e.notes].filter(Boolean).join('\n\n');
  if (details) p.set('details', details);
  if (e.start_time) {
    const st = `${c(e.start_date)}T${e.start_time.replace(':', '')}00`;
    let en = e.end_time ? `${c(e.start_date)}T${e.end_time.replace(':', '')}00` : null;
    if (!en) { const [h, m] = e.start_time.split(':').map(Number); const t = h * 60 + m + 30; en = `${c(e.start_date)}T${pad(Math.floor(t / 60) % 24)}${pad(t % 60)}00`; }
    p.set('dates', `${st}/${en}`);
    p.set('ctz', tz || 'UTC');
  } else {
    p.set('dates', `${c(e.start_date)}/${c(addDays(e.start_date, 1))}`);
  }
  if (e.rec_freq && e.rec_freq !== 'none') {
    const parts = [`FREQ=${e.rec_freq.toUpperCase()}`];
    if (e.rec_interval > 1) parts.push(`INTERVAL=${e.rec_interval}`);
    if (e.rec_freq === 'weekly' && e.rec_days) parts.push('BYDAY=' + e.rec_days.split(',').map((n) => ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'][+n]).join(','));
    if (e.rec_until) parts.push(`UNTIL=${c(e.rec_until)}`);
    p.set('recur', 'RRULE:' + parts.join(';'));
  }
  return `https://calendar.google.com/calendar/render?${p.toString()}`;
}

export function outlookCalendarUrl(e) {
  const p = new URLSearchParams({ path: '/calendar/action/compose', rru: 'addevent', subject: e.title });
  const details = [e.link_label ? `${e.link_label}${e.link_title ? ': ' + e.link_title : ''}` : '', e.notes].filter(Boolean).join('\n\n');
  if (details) p.set('body', details);
  if (e.start_time) {
    p.set('startdt', `${e.start_date}T${e.start_time}:00`);
    let en = e.end_time; if (!en) { const [h, m] = e.start_time.split(':').map(Number); const t = h * 60 + m + 30; en = `${pad(Math.floor(t / 60) % 24)}:${pad(t % 60)}`; }
    p.set('enddt', `${e.start_date}T${en}:00`);
  } else { p.set('startdt', e.start_date); p.set('enddt', addDays(e.start_date, 1)); p.set('allday', 'true'); }
  return `https://outlook.live.com/calendar/0/deeplink/compose?${p.toString()}`;
}
// A one-event .ics file: opens in Apple Calendar, Thunderbird, Outlook desktop and most other apps.
export function eventIcs(e) {
  const c = (d) => d.replace(/-/g, ''), esc = (t) => String(t).replace(/([\\;,])/g, '\\$1').replace(/\r?\n/g, '\\n');
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Kanso//EN', 'BEGIN:VEVENT', `UID:kanso-${Date.now()}@kanso`, `DTSTAMP:${new Date().toISOString().replace(/[-:]|\.\d+/g, '')}`, `SUMMARY:${esc(e.title)}`];
  const details = [e.link_label ? `${e.link_label}${e.link_title ? ': ' + e.link_title : ''}` : '', e.notes].filter(Boolean).join('\n\n');
  if (details) L.push(`DESCRIPTION:${esc(details)}`);
  if (e.start_time) {
    let en = e.end_time; if (!en) { const [h, m] = e.start_time.split(':').map(Number); const t = h * 60 + m + 30; en = `${pad(Math.floor(t / 60) % 24)}:${pad(t % 60)}`; }
    L.push(`DTSTART:${c(e.start_date)}T${e.start_time.replace(':', '')}00`, `DTEND:${c(e.start_date)}T${en.replace(':', '')}00`);
  } else L.push(`DTSTART;VALUE=DATE:${c(e.start_date)}`, `DTEND;VALUE=DATE:${c(addDays(e.start_date, 1))}`);
  if (e.rec_freq && e.rec_freq !== 'none') {
    const parts = [`FREQ=${e.rec_freq.toUpperCase()}`];
    if (e.rec_interval > 1) parts.push(`INTERVAL=${e.rec_interval}`);
    if (e.rec_freq === 'weekly' && e.rec_days) parts.push('BYDAY=' + e.rec_days.split(',').map((n) => ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'][+n]).join(','));
    if (e.rec_until) parts.push(`UNTIL=${c(e.rec_until)}`);
    L.push('RRULE:' + parts.join(';'));
  }
  L.push('END:VEVENT', 'END:VCALENDAR');
  return L.join('\r\n') + '\r\n';
}

/* ----- hash routing ----- */
export function parseHash() {
  const raw = location.hash.replace(/^#/, '') || '/';
  const [path, qs] = raw.split('?');
  return { parts: path.split('/').filter(Boolean), query: new URLSearchParams(qs || '') };
}
export const go = (path) => { location.hash = path; };

export function isoWeek(s) {
  const d = parseD(s);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7) + 3);
  const firstThu = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  return 1 + Math.round(((d - firstThu) / 86400000 - 3 + ((firstThu.getUTCDay() + 6) % 7)) / 7);
}
export const fmtDayHead = (s) => parseD(s).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
export const fmtWeekdayShort = (s) => parseD(s).toLocaleDateString(undefined, { weekday: 'short', timeZone: 'UTC' });

// Pages call this with their own name (a project, a note) so the tab title can say it.
export const setPageName = (name) => window.dispatchEvent(new CustomEvent('kanso-pagename', { detail: name || '' }));

/* ----- site font ----- */
export const FONTS = [
  { id: 'default', label: 'Default' }, { id: 'inter', label: 'Inter' }, { id: 'nunito', label: 'Nunito (rounded)' },
  { id: 'dmsans', label: 'DM Sans' }, { id: 'lora', label: 'Lora (serif)' }, { id: 'mono', label: 'JetBrains Mono' },
  { id: 'arial', label: 'Arial' }, { id: 'comic', label: 'Comic Sans' },
];
export function applyFont(f) {
  try { localStorage.setItem('kanso-font', f); } catch { /* ignore */ }
  if (f === 'default') delete document.documentElement.dataset.font; else document.documentElement.dataset.font = f;
}
export const getFont = () => { try { return localStorage.getItem('kanso-font') || 'default'; } catch { return 'default'; } };

/* ----- accent color (saved to the account and cached in this browser) ----- */
export const ACCENT_DEFAULT = '#d9573f';
const lum = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const mixWhite = (hex, k) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * k + 255 * (1 - k)).toString(16).padStart(2, '0')).join('');
export function applyAccent(c) {
  const root = document.documentElement;
  const ok = typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) && c.toLowerCase() !== ACCENT_DEFAULT;
  try { if (ok) localStorage.setItem('kanso-accent', c.toLowerCase()); else localStorage.removeItem('kanso-accent'); } catch { /* ignore */ }
  if (!ok) { root.removeAttribute('data-accent'); ['--user-accent', '--user-accent-d', '--user-fg', '--user-fg-d'].forEach((v) => root.style.removeProperty(v)); return; }
  const l = c.toLowerCase(), d = mixWhite(l, 0.82);
  root.dataset.accent = '1';
  root.style.setProperty('--user-accent', l); root.style.setProperty('--user-accent-d', d);
  root.style.setProperty('--user-fg', lum(l) > 0.45 ? '#1a1210' : '#ffffff'); root.style.setProperty('--user-fg-d', lum(d) > 0.45 ? '#1a1210' : '#ffffff');
}
export const getAccent = () => { try { return localStorage.getItem('kanso-accent') || ''; } catch { return ''; } };

/* ----- look-and-feel preferences: kept in this browser for an instant first paint, and in the account so they follow you to other devices ----- */
export function applyTheme(t) {
  try { localStorage.setItem('kanso-theme', t); } catch { /* ignore */ }
  const dark = t === 'dark' || t === 'amoled' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  if (t === 'amoled') document.documentElement.dataset.amoled = '1'; else delete document.documentElement.dataset.amoled;
}
// AMOLED is a hidden theme: clicking Dark 10 times unlocks it.
export const getAmoledUnlocked = () => { try { return localStorage.getItem('kanso-amoled') === '1' || getTheme() === 'amoled'; } catch { return false; } };
export const setAmoledUnlocked = (v) => { try { if (v) localStorage.setItem('kanso-amoled', '1'); else localStorage.removeItem('kanso-amoled'); } catch { /* ignore */ } };
export const getTheme = () => { try { return localStorage.getItem('kanso-theme') || 'system'; } catch { return 'system'; } };
export const getClock = () => { try { return localStorage.getItem('kanso-clock') || 'auto'; } catch { return 'auto'; } };
export const setClock = (v) => { try { localStorage.setItem('kanso-clock', v); } catch { /* ignore */ } };

let pending = {}, timer = null;
export function savePref(part) {
  pending = { ...pending, ...part };
  clearTimeout(timer);
  timer = setTimeout(() => {
    const body = pending; pending = {};
    import('./api.js').then(({ api }) => api.patch('/api/auth/prefs', body)).catch(() => { /* offline: it is still saved in this browser */ });
  }, 500);
}

const PREF_DEFAULTS = { theme: 'system', font: 'default', accent: '', clock: 'auto', amoled: false };
export function adoptPrefs(server) {
  const s = server && typeof server === 'object' ? server : {};
  const local = { theme: getTheme(), font: getFont(), accent: getAccent(), clock: getClock(), amoled: getAmoledUnlocked() };
  const push = {};
  for (const k of Object.keys(PREF_DEFAULTS)) {
    if (k in s) {
      if (s[k] === local[k]) continue;
      if (k === 'theme') applyTheme(s[k]); else if (k === 'font') applyFont(s[k]); else if (k === 'accent') applyAccent(s[k]); else if (k === 'amoled') setAmoledUnlocked(s[k]); else setClock(s[k]);
    } else if (local[k] !== PREF_DEFAULTS[k]) push[k] = local[k]; // first time on this account: keep what this browser already had
  }
  if (Object.keys(push).length) savePref(push);
  window.dispatchEvent(new Event('kanso-prefs'));
}

/* ----- small formatting helpers ----- */
export const fmtBytes = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB` : `${(n / 1048576).toFixed(1)} MB`);
export const fmtWhen = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—');
export const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '—');
export const daysSince = (iso) => Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 86400000));
export const ago = (iso) => {
  if (!iso) return 'never';
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return 'just now'; if (s < 3600) return `${Math.floor(s / 60)} min ago`; if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  const d = Math.floor(s / 86400); return d === 1 ? 'yesterday' : d < 30 ? `${d} days ago` : fmtDate(iso);
};
