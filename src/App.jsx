import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { adoptPrefs, applyTheme, getTheme, parseHash, savePref } from './util.js';
import { Toaster, notice, clearNotice } from './ui.jsx';
import { ContextMenuHost } from './ContextMenu.jsx';

import Auth from './Auth.jsx';
import { ProjectsPage, ProjectPage } from './Projects.jsx';
const NotesPage = lazy(() => import('./Notes.jsx')); // the editor is big: only load it when Notes is opened
import CalendarPage from './Calendar.jsx';
import SettingsPage from './Settings.jsx';
const NewsPage = lazy(() => import('./News.jsx'));
import TrashPage from './Trash.jsx';
const AdminPage = lazy(() => import('./Admin.jsx'));

export default function App() {
  const [session, setSession] = useState(undefined); // undefined = loading
  const [route, setRoute] = useState(parseHash());
  const [theme, setTheme] = useState(getTheme());
  const userRef = useRef(null);

  useEffect(() => {
    api.get('/api/auth/me').then((r) => { if (r.user) adoptPrefs(r.user.prefs); setSession(r); }).catch(() => setSession({ user: null, signup: true }));
    const onHash = () => setRoute(parseHash());
    const onUnauth = () => setSession((s) => ({ ...(s || {}), user: null }));
    const onPrefs = () => setTheme(getTheme());
    const onSeen = () => setSession((s) => (s ? { ...s, unreadNews: 0 } : s));
    window.addEventListener('kanso-news-seen', onSeen);
    window.addEventListener('kanso-prefs', onPrefs);
    window.addEventListener('hashchange', onHash);
    window.addEventListener('kanso-unauth', onUnauth);
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const onMq = () => getTheme() === 'system' && applyTheme('system');
    mq.addEventListener('change', onMq);
    return () => { window.removeEventListener('hashchange', onHash); window.removeEventListener('kanso-unauth', onUnauth); mq.removeEventListener('change', onMq); window.removeEventListener('kanso-prefs', onPrefs); window.removeEventListener('kanso-news-seen', onSeen); };
  }, []);

  const [pageName, setPageName] = useState('');
  useEffect(() => { const on = (e) => setPageName(e.detail); window.addEventListener('kanso-pagename', on); return () => window.removeEventListener('kanso-pagename', on); }, []);
  const routeKey = route.parts[0] === 'p' ? route.parts.slice(0, 2).join('/') : (route.parts[0] || '');
  useEffect(() => { setPageName(''); }, [routeKey]);
  const authed = !!(session && session.user);
  const isAdmin = !!(session && session.user && session.user.is_admin);
  // Admins: show a notice when a Kanso update is out, or when checking for one failed.
  useEffect(() => {
    if (!isAdmin) return undefined;
    const store = (k, v) => { try { localStorage.setItem(k, v); } catch { /* ignore */ } };
    const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
    const check = () => api.get('/api/admin/update').then((u) => {
      if (!u.enabled) { clearNotice('update'); clearNotice('update-error'); return; }
      if (u.update && read('kanso-update-dismissed') !== u.latest) {
        notice({ id: 'update', text: `Kanso ${u.latest} is available. You're on ${u.current}.`, action: { label: 'How to update', onClick: () => { location.hash = '/admin/settings'; } }, onClose: () => store('kanso-update-dismissed', u.latest) });
      } else clearNotice('update');
      if (u.error && read('kanso-update-error-dismissed') !== u.error) {
        notice({ id: 'update-error', text: `Couldn't check for Kanso updates: ${u.error}`, action: { label: 'Details', onClick: () => { location.hash = '/admin/settings'; } }, onClose: () => store('kanso-update-error-dismissed', u.error) });
      } else if (!u.error) clearNotice('update-error');
    }).catch(() => {});
    check();
    const t = setInterval(check, 30 * 60 * 1000);
    window.addEventListener('kanso-update-checked', check);
    return () => { clearInterval(t); window.removeEventListener('kanso-update-checked', check); };
  }, [isAdmin]);
  userRef.current = authed;
  useEffect(() => {
    const a = route.parts[0];
    const sec = !authed ? (route.parts[0] === 'reset' ? 'Reset password' : 'Sign in') : a === 'notes' ? 'Notes' : a === 'calendar' ? 'Calendar' : a === 'settings' ? 'Settings' : a === 'news' ? 'News' : a === 'trash' ? 'Recently deleted' : a === 'admin' ? 'Admin' : a === 'p' ? 'Projects' : 'Projects';
    document.title = `${pageName || sec} · Kanso`;
  }, [route, pageName, authed]);

  const setUser = useCallback((u) => { if (u && u.prefs && !userRef.current) adoptPrefs(u.prefs); setSession((s) => ({ ...s, user: u })); }, []);
  const logout = async () => { try { await api.post('/api/auth/logout'); } catch { /* ignore */ } location.hash = ''; setUser(null); };

  if (session === undefined) return null;
  if (!session.user) return <><Auth signupOpen={session.signup} onAuthed={setUser} resetToken={route.parts[0] === 'reset' ? route.parts[1] : null} /><Toaster /><ContextMenuHost /></>;

  const [a, b, c] = route.parts;
  const section = ['notes', 'calendar', 'settings', 'news', 'trash'].includes(a) ? a : a === 'admin' && session.user.is_admin ? 'admin' : 'projects';
  let page;
  if (section === 'notes') page = <Suspense fallback={null}><NotesPage key="notes" noteId={b ? Number(b) : null} /></Suspense>;
  else if (section === 'calendar') page = <CalendarPage key="cal" user={session.user} />;
  else if (section === 'settings') page = <SettingsPage user={session.user} onUser={setUser} theme={theme} onTheme={(t) => { setTheme(t); applyTheme(t); savePref({ theme: t }); }} onLogout={logout} mail={session.mail} />;
  else if (section === 'news') page = <Suspense fallback={null}><NewsPage key="news" /></Suspense>;
  else if (section === 'trash') page = <TrashPage key="trash" />;
  else if (section === 'admin') page = <Suspense fallback={null}><AdminPage me={session.user} parts={route.parts} query={route.query} /></Suspense>;
  else if (a === 'p' && b) page = <ProjectPage key={b} id={Number(b)} tab={c === 'ideas' ? 'ideas' : 'board'} query={route.query} />;
  else page = <ProjectsPage />;

  return (
    <div className="app">
      <aside className="side">
        <a className="brand" href="#/">Kan<span className="brand-dot" aria-hidden="true" />so</a>
        <nav className="nav">
          <a href="#/" className={section === 'projects' ? 'on' : ''}>Projects</a>
          <a href="#/calendar" className={section === 'calendar' ? 'on' : ''}>Calendar</a>
          <a href="#/notes" className={section === 'notes' ? 'on' : ''}>Notes</a>
        </nav>
        <div className="side-foot">
          <a href="#/news" className={section === 'news' ? 'on' : ''}>News{session.unreadNews ? <span className="news-dot" title={`${session.unreadNews} new`} /> : null}</a>
          {session.user.is_admin && <a href="#/admin" className={section === 'admin' ? 'on' : ''}>Admin</a>}
          <a href="#/settings" className={section === 'settings' ? 'on' : ''}>Settings</a>
          <button onClick={logout}>Sign out</button>
        </div>
      </aside>
      <main className="main">{page}</main>
      <Toaster /><ContextMenuHost />
    </div>
  );
}
