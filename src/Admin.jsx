import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from './api.js';
import { ConfirmButton, Field, Modal, toast } from './ui.jsx';
import {
  ago, fmtBytes, fmtDate, fmtWhen, go, setPageName, ISSUE_COLUMNS, IDEA_COLUMNS, LEVELS, ISSUE_TYPES,
  occursOn, describeRecurrence, todayStr, monthStart, addMonths, addDays, weekStart, fmtMonth, fmtTime, dow,
} from './util.js';
import { RichDoc } from './Notes.jsx';
import Kanban from './Kanban.jsx';
import { IssueCard, IdeaCard } from './Projects.jsx';

/* Admin area. The server refuses every /api/admin request from a non-admin, so this page is only a view;
   everything shown here goes through React (escaped text) or the note renderer (no raw HTML). */
export default function AdminPage({ me, parts, query }) {
  const sub = parts[1];
  const tab = ['users', 'browse', 'news', 'log', 'settings'].includes(sub) ? sub : 'overview';
  useEffect(() => { setPageName('Admin'); }, []);
  return (
    <div className="page admin">
      <div className="page-head">
        <h1>Admin</h1>
        <div className="seg">
          {[['overview', 'Overview'], ['users', 'Accounts'], ['browse', 'Browse'], ['news', 'News'], ['log', 'Activity'], ['settings', 'Settings']].map(([k, l]) => (
            <button key={k} className={tab === k ? 'on' : ''} onClick={() => go(k === 'overview' ? '/admin' : `/admin/${k}`)}>{l}</button>
          ))}
        </div>
      </div>
      {tab === 'overview' && <Overview />}
      {tab === 'users' && (parts[2] ? <UserDetail key={parts[2]} id={Number(parts[2])} me={me} /> : <Users filter={query.get('filter') || ''} />)}
      {tab === 'browse' && <Browse kind={parts[2] || 'notes'} table={parts[3]} />}
      {tab === 'news' && <NewsAdmin />}
      {tab === 'log' && <Log />}
      {tab === 'settings' && <ServerSettings />}
    </div>
  );
}

function useLoad(url) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => (url ? api.get(url).then((d) => { setData(d); setErr(''); }).catch((e) => setErr(e.message)) : null), [url]);
  useEffect(() => { load(); }, [load]);
  return [data, load, err];
}
const run = async (fn, msg, after) => { try { const r = await fn(); if (msg) toast(msg); if (after) after(r); return r; } catch (e) { toast(e.message); return null; } };
const UserLink = ({ id, email }) => <a className="user-link" href={`#/admin/users/${id}`} onClick={(e) => e.stopPropagation()}>{email}</a>;
const labelOf = (list, id) => list.find((x) => x.id === id)?.label || id;

/* ---------- overview ---------- */
function Overview() {
  const [o, load, err] = useLoad('/api/admin/overview');
  if (err) return <div className="empty">{err}</div>;
  if (!o) return null;
  const Stat = ({ label, v, hint, to }) => (
    <button className="stat" onClick={() => go(to)}><div className="stat-v">{v}</div><div className="stat-l">{label}</div>{hint && <div className="muted small">{hint}</div>}</button>
  );
  const setSignup = (v) => run(() => api.patch('/api/admin/settings', { signup: v }), 'Saved', load);
  return (
    <>
      <div className="stats">
        <Stat label="Accounts" v={o.users} hint={`limit ${o.maxUsers}`} to="/admin/users" />
        <Stat label="New this week" v={o.signups7d} to="/admin/users?filter=new" />
        <Stat label="Active this week" v={o.active7d} to="/admin/users?filter=active" />
        <Stat label="Admins" v={o.admins} to="/admin/users?filter=admins" />
        <Stat label="Disabled" v={o.disabled} to="/admin/users?filter=disabled" />
        <Stat label="Projects" v={o.projects} hint={`${o.issues} issues · ${o.ideas} ideas`} to="/admin/browse/projects" />
        <Stat label="Notes" v={o.notes} hint={`${o.trashed} items in Recently deleted`} to="/admin/browse/notes" />
        <Stat label="Calendar entries" v={o.events} to="/admin/browse/events" />
        <Stat label="Images" v={o.images} hint={fmtBytes(o.imageBytes)} to="/admin/browse/images" />
        <Stat label="Database" v={fmtBytes(o.dbBytes)} hint="Browse all tables" to="/admin/browse/database" />
      </div>
      <div className="admin-grid">
        <div className="section card">
          <h2>Admins</h2>
          {o.adminList.map((a) => (
            <div key={a.id} className="kv link" onClick={() => go(`/admin/users/${a.id}`)}>
              <span>#{a.id} {a.email}</span><span>{a.env ? <span className="tag-pill">from .env</span> : <span className="muted small">set on the site</span>}</span>
            </div>
          ))}
          <p className="muted small" style={{ marginTop: 10 }}>Accounts in ADMIN_EMAILS (.env) are always admins and can't be demoted here.</p>
        </div>
        <div className="section card">
          <h2>Newest accounts</h2>
          {o.recent.map((u) => <div key={u.id} className="kv link" onClick={() => go(`/admin/users/${u.id}`)}><span>#{u.id} {u.email}</span><span className="muted">{fmtDate(u.created_at)}</span></div>)}
        </div>
      </div>
      <div className="section card">
        <div className="card-head"><h2>Server</h2><span className="spacer" /><button className="btn sm" onClick={() => go('/admin/settings')}>Settings</button></div>
        <div className="kv link" onClick={() => go('/admin/settings')}><span>Sign-ups</span><span>{o.signupOpen ? 'Open' : 'Closed'}</span></div>
        <div className="kv link" onClick={() => go('/admin/settings')}><span>Email</span><span>{o.mail ? 'Set up' : 'Not set up'}</span></div>
      </div>
    </>
  );
}

/* ---------- accounts ---------- */
const FILTERS = [['', 'All'], ['active', 'Active this week'], ['new', 'New this week'], ['admins', 'Admins'], ['disabled', 'Disabled']];
function Users({ filter }) {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState(null);
  const [adding, setAdding] = useState(false);
  const load = useCallback(() => api.get(`/api/admin/users?q=${encodeURIComponent(q)}&filter=${filter}`).then(setRows).catch((e) => toast(e.message)), [q, filter]);
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load]);
  return (
    <>
      <div className="admin-bar">
        <input className="input" placeholder="Search by email or id" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 300 }} />
        <div className="seg">{FILTERS.map(([k, l]) => <button key={k} className={filter === k ? 'on' : ''} onClick={() => go(k ? `/admin/users?filter=${k}` : '/admin/users')}>{l}</button>)}</div>
        <span className="spacer" />
        <button className="btn" onClick={() => setAdding(true)}>New account</button>
      </div>
      {rows && (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>ID</th><th>Email</th><th>Joined</th><th>Last seen</th><th>Projects</th><th>Notes</th><th>Calendar</th><th>Images</th></tr></thead>
            <tbody>
              {rows.map((u) => (
                <tr key={u.id} onClick={() => go(`/admin/users/${u.id}`)}>
                  <td className="muted">{u.id}</td>
                  <td>{u.email} {u.is_admin ? <span className="tag-pill">Admin{u.env_admin ? ' · .env' : ''}</span> : null} {u.disabled ? <span className="tag-pill danger">Disabled</span> : null}</td>
                  <td className="muted">{fmtDate(u.created_at)}</td>
                  <td className="muted">{ago(u.last_seen || u.last_login)}</td>
                  <td>{u.projects}</td><td>{u.notes}</td><td>{u.events}</td><td className="muted">{fmtBytes(u.image_bytes)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && <div className="empty">No accounts found.</div>}
        </div>
      )}
      {adding && <NewAccount onClose={() => setAdding(false)} onDone={(newId) => { setAdding(false); go(`/admin/users/${newId}`); }} />}
    </>
  );
}

function NewAccount({ onClose, onDone }) {
  const [f, setF] = useState({ email: '', password: '', is_admin: false });
  const [err, setErr] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    try { const r = await api.post('/api/admin/users', f); toast('Account created'); onDone(r.id); } catch (x) { setErr(x.message); }
  };
  return (
    <Modal onClose={onClose}>
      <form onSubmit={submit}>
        <h2 style={{ marginBottom: 20 }}>New account</h2>
        <Field label="Email"><input className="input" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="Password (5+ characters)"><input className="input" type="text" required minLength={5} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
        <label className="check-row"><input type="checkbox" className="chk" checked={f.is_admin} onChange={(e) => setF({ ...f, is_admin: e.target.checked })} /> Admin</label>
        <div className="error">{err}</div>
        <div className="modal-foot"><span className="spacer" /><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary">Create</button></div>
      </form>
    </Modal>
  );
}

/* ---------- one account ---------- */
function UserDetail({ id, me }) {
  const [d, load, err] = useLoad(`/api/admin/users/${id}`);
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [link, setLink] = useState('');
  const [view, setView] = useState(null); // { kind, id, deleted }
  const [calMode, setCalMode] = useState('month');
  useEffect(() => { if (d) setEmail(d.user.email); }, [d]);
  if (err) return <div className="empty">{err} <a href="#/admin/users">Back to accounts</a></div>;
  if (!d) return null;
  const u = d.user, self = u.id === me.id, base = `/api/admin/users/${u.id}`;
  const patch = (body, msg) => run(() => api.patch(base, body), msg, load);
  const action = (a, msg) => run(() => api.post(`${base}/action`, { action: a }), msg, load);
  const prefs = u.prefs || {};
  const live = (x) => !x.deleted_at;
  return (
    <>
      <p className="small"><a href="#/admin/users">← All accounts</a></p>
      <div className="user-head">
        <h2 className="user-email">{u.email}</h2>
        <span className="muted">#{u.id}</span>
        {u.is_admin ? <span className="tag-pill">Admin{u.env_admin ? ' · from .env' : ''}</span> : null}
        {u.disabled ? <span className="tag-pill danger">Disabled</span> : null}
        {self && <span className="tag-pill">You</span>}
      </div>
      <p className="muted small">Joined {fmtWhen(u.created_at)} · last sign-in {fmtWhen(u.last_login)} · {d.sessions.length} signed-in device{d.sessions.length === 1 ? '' : 's'}</p>

      <div className="admin-grid">
        <div className="section card">
          <h2>Account</h2>
          <form className="inline-form" onSubmit={(e) => { e.preventDefault(); patch({ email }, 'Email changed'); }}>
            <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Email" />
            <button className="btn" disabled={email.trim().toLowerCase() === u.email}>Change email</button>
          </form>
          <div className="btn-row">
            <button className="btn" disabled={self || u.env_admin} onClick={() => patch({ is_admin: !u.is_admin }, u.is_admin ? 'Admin removed' : 'Made admin')}>{u.is_admin ? 'Remove admin' : 'Make admin'}</button>
            <button className="btn" disabled={self || u.env_admin} onClick={() => patch({ disabled: !u.disabled }, u.disabled ? 'Account enabled' : 'Account disabled')}>{u.disabled ? 'Enable account' : 'Disable account'}</button>
            <ConfirmButton label="Sign out everywhere" className="btn" onConfirm={() => action('signout', 'Signed out')} />
          </div>
          {(self || u.env_admin) && <p className="muted small">{self ? "You can't remove your own admin rights or disable yourself." : 'Listed in ADMIN_EMAILS in .env, so it stays an admin.'}</p>}
        </div>

        <div className="section card">
          <h2>Password</h2>
          <form className="inline-form" onSubmit={async (e) => { e.preventDefault(); if (await run(() => api.post(`${base}/password`, { password: pw }), 'Password set, other devices signed out')) setPw(''); }}>
            <input className="input" type="text" placeholder="New password (5+ characters)" minLength={5} value={pw} onChange={(e) => setPw(e.target.value)} aria-label="New password" />
            <button className="btn" disabled={pw.length < 5}>Set</button>
          </form>
          <button className="btn" onClick={() => run(() => api.post(`${base}/reset-link`), null, (r) => { if (r.emailed) toast('Reset link emailed'); else setLink(r.link); })}>Send reset link</button>
          {link && <p className="small mono-wrap">Email isn't set up, so send this link yourself (works once, for an hour):<br /><code>{link}</code></p>}
        </div>

        <div className="section card">
          <h2>Settings</h2>
          <div className="kv"><span>Timezone</span><span>{u.tz}</span></div>
          <div className="kv"><span>Theme</span><span>{prefs.theme || 'system'}{prefs.amoled ? ' (AMOLED unlocked)' : ''}</span></div>
          <div className="kv"><span>Accent</span><span>{prefs.accent ? <><span className="dot" style={{ background: prefs.accent }} /> {prefs.accent}</> : 'default'}</span></div>
          <div className="kv"><span>Font</span><span>{prefs.font || 'default'}</span></div>
          <div className="kv"><span>Clock</span><span>{prefs.clock || 'auto'}</span></div>
          <div className="btn-row">
            <ConfirmButton label="Reset settings" className="btn" onConfirm={() => action('reset-prefs', 'Settings reset')} />
            <ConfirmButton label="New calendar links" className="btn" onConfirm={() => action('rotate-feeds', 'Old calendar links stopped working')} />
          </div>
        </div>

        <div className="section card">
          <h2>Storage</h2>
          <div className="kv"><span>Projects</span><span>{d.projects.filter(live).length} / {d.limits.projects}</span></div>
          <div className="kv"><span>Notes</span><span>{d.notes.filter(live).length} / {d.limits.notes}</span></div>
          <div className="kv"><span>Calendar entries</span><span>{d.eventCount} / {d.limits.events}</span></div>
          <div className="kv"><span>Images</span><span>{d.images.length} · {fmtBytes(d.images.reduce((a, i) => a + i.size, 0))} / {fmtBytes(d.limits.imageBytes)}</span></div>
          <div className="kv"><span>Recently deleted</span><span>{d.trash.notes.length + d.trash.projects.length} items · {fmtBytes(d.trash.bytes)}</span></div>
        </div>
      </div>

      <div className="section card">
        <h2>Projects ({d.projects.length})</h2>
        {!d.projects.length && <p className="muted">None.</p>}
        <div className="proj-tiles">
          {d.projects.map((p) => (
            <button key={p.id} className={'proj-tile' + (p.deleted_at ? ' gone' : '')} onClick={() => setView({ kind: 'project', uid: u.id, id: p.id })}>
              <span className="proj-badge sm" style={{ '--pc': p.color }}>{p.name.slice(0, 1).toUpperCase()}</span>
              <span className="proj-tile-text"><b>{p.name}</b><span className="muted small">{p.issues} issues · {p.ideas} ideas{p.deleted_at ? ` · deleted ${ago(p.deleted_at)}` : ''}</span></span>
            </button>
          ))}
        </div>
      </div>

      <div className="section card">
        <h2>Notes ({d.notes.length})</h2>
        {!d.notes.length && <p className="muted">None.</p>}
        {d.notes.map((n) => (
          <div key={n.id} className={'admin-row link' + (n.deleted_at ? ' gone' : '')} onClick={() => setView({ kind: 'note', uid: u.id, id: n.id })}>
            <span className="linkish">{n.pinned ? '● ' : ''}{n.title}</span>
            <span className="muted small">{fmtBytes(n.size)} · edited {ago(n.updated_at)}{n.deleted_at ? ` · deleted ${ago(n.deleted_at)}` : ''}</span>
          </div>
        ))}
      </div>

      <div className="section card">
        <div className="card-head">
          <h2>Calendar ({d.eventCount})</h2><span className="spacer" />
          <div className="seg">{[['month', 'Month'], ['list', 'List']].map(([k, l]) => <button key={k} className={calMode === k ? 'on' : ''} onClick={() => setCalMode(k)}>{l}</button>)}</div>
        </div>
        <p className="muted small">Calendars: {d.calendars.map((c) => c.name).join(', ') || 'none'}{d.eventCount > d.events.length ? ` · showing the first ${d.events.length}` : ''}</p>
        {calMode === 'month'
          ? <MonthView events={d.events} calendars={d.calendars} onOpen={(e) => setView({ kind: 'event', uid: u.id, id: e.id, event: e, cal: d.calendars.find((c) => c.id === e.calendar_id) })} />
          : <EventList events={d.events} calendars={d.calendars} onOpen={(e) => setView({ kind: 'event', uid: u.id, id: e.id, event: e, cal: d.calendars.find((c) => c.id === e.calendar_id) })} />}
      </div>

      <div className="section card">
        <h2>Images ({d.images.length})</h2>
        {!d.images.length && <p className="muted">None.</p>}
        <div className="img-grid">
          {d.images.map((im) => (
            <button key={im.uuid} className="img-tile" onClick={() => setView({ kind: 'image', uid: u.id, id: im.uuid, image: im })} title={`${fmtBytes(im.size)} · ${fmtDate(im.created_at)}`}>
              <img src={`/api/images/${im.uuid}`} alt="" loading="lazy" />
              {im.orphaned_at && <span className="img-flag">unused</span>}
            </button>
          ))}
        </div>
      </div>

      <div className="section card">
        <h2>Signed-in devices</h2>
        {!d.sessions.length && <p className="muted">None.</p>}
        {d.sessions.map((s, i) => <div key={i} className="kv"><span>Signed in {fmtWhen(s.created_at)}</span><span className="muted">active {ago(s.last_seen)}</span></div>)}
      </div>

      <div className="section card danger-zone">
        <h2>Danger zone</h2>
        <p className="muted small">Clearing notes or projects moves them to Recently deleted, so they can still be restored for 90 days. Calendar entries, images and deleted accounts can't be brought back.</p>
        <div className="btn-row">
          <ConfirmButton label="Clear all notes" className="btn danger" onConfirm={() => action('clear-notes', 'Notes moved to Recently deleted')} />
          <ConfirmButton label="Clear all projects" className="btn danger" onConfirm={() => action('clear-projects', 'Projects moved to Recently deleted')} />
          <ConfirmButton label="Delete all calendar entries" className="btn danger" onConfirm={() => action('clear-calendar', 'Calendar cleared')} />
          <ConfirmButton label="Delete all images" className="btn danger" onConfirm={() => action('delete-images', 'Images deleted')} />
          <ConfirmButton label="Empty Recently deleted" className="btn danger" onConfirm={() => action('empty-trash', 'Emptied')} />
          {!self && !u.env_admin && <ConfirmButton label="Delete account" confirmLabel={`Delete ${u.email} and everything in it?`} className="btn danger" onConfirm={() => run(() => api.del(base), 'Account deleted', () => go('/admin/users'))} />}
        </div>
      </div>

      {view && <Viewer view={view} onClose={() => setView(null)} onChanged={() => { setView(null); load(); }} />}
    </>
  );
}

/* ---------- viewers (shared by an account page and Browse) ---------- */
function Viewer({ view, onClose, onChanged }) {
  if (view.kind === 'note') return <NoteViewer {...view} onClose={onClose} onChanged={onChanged} />;
  if (view.kind === 'project') return <ProjectViewer {...view} onClose={onClose} onChanged={onChanged} />;
  if (view.kind === 'event') return <EventViewer {...view} onClose={onClose} onChanged={onChanged} />;
  if (view.kind === 'image') return <ImageViewer {...view} onClose={onClose} onChanged={onChanged} />;
  return null;
}
function TrashButtons({ uid, kind, id, deleted, onChanged }) {
  const op = (o, msg) => run(() => api.post(`/api/admin/users/${uid}/${kind}/${id}/${o}`), msg, onChanged);
  return deleted
    ? <><button className="btn" onClick={() => op('restore', 'Restored')}>Restore</button><ConfirmButton label="Delete forever" confirmLabel="Sure? This can't be undone" onConfirm={() => op('purge', 'Deleted forever')} /></>
    : <ConfirmButton label="Delete" confirmLabel="Move to Recently deleted?" onConfirm={() => op('trash', 'Moved to Recently deleted')} />;
}

function NoteViewer({ uid, id, onClose, onChanged }) {
  const [n, , err] = useLoad(`/api/admin/users/${uid}/notes/${id}`);
  return (
    <Modal onClose={onClose} className="xwide">
      {err && <p className="error">{err}</p>}
      {n && <>
        <div className="viewer-meta muted small">Note #{n.id} · created {fmtWhen(n.created_at)} · edited {fmtWhen(n.updated_at)}{n.deleted_at ? ` · in Recently deleted since ${fmtWhen(n.deleted_at)}` : ''}</div>
        <h3 className="viewer-title">{n.title}</h3>
        <div className="viewer-doc"><RichDoc content={n.content} /></div>
        <div className="modal-foot"><TrashButtons uid={uid} kind="notes" id={n.id} deleted={!!n.deleted_at} onChanged={onChanged} /><span className="spacer" /><button className="btn" onClick={onClose}>Close</button></div>
      </>}
    </Modal>
  );
}

function ProjectViewer({ uid, id, onClose, onChanged }) {
  const [d, , err] = useLoad(`/api/admin/users/${uid}/projects/${id}`);
  const [tab, setTab] = useState('board');
  const [item, setItem] = useState(null);
  return (
    <Modal onClose={onClose} className="xwide">
      {err && <p className="error">{err}</p>}
      {d && <>
        <div className="proj-view-head">
          {d.project.icon ? <img className="proj-badge" src={d.project.icon} alt="" /> : <span className="proj-badge" style={{ '--pc': d.project.color }}>{d.project.name.slice(0, 1).toUpperCase()}</span>}
          <div>
            <h3 className="viewer-title">{d.project.name}</h3>
            <div className="muted small">Created {fmtDate(d.project.created_at)}{d.project.github_repo ? ` · ${d.project.github_repo}` : ''}{d.project.deleted_at ? ` · in Recently deleted since ${fmtWhen(d.project.deleted_at)}` : ''}</div>
          </div>
          <span className="spacer" />
          <div className="seg">
            <button className={tab === 'board' ? 'on' : ''} onClick={() => setTab('board')}>Board · {d.issues.length}</button>
            <button className={tab === 'ideas' ? 'on' : ''} onClick={() => setTab('ideas')}>Ideas · {d.ideas.length}</button>
          </div>
        </div>
        {d.project.description && <p className="viewer-desc">{d.project.description}</p>}
        <div className="proj-view-board">
          <Kanban readOnly columns={tab === 'board' ? ISSUE_COLUMNS : IDEA_COLUMNS} items={tab === 'board' ? d.issues : d.ideas}
            renderCard={(it) => (tab === 'board' ? <IssueCard it={it} /> : <IdeaCard it={it} />)}
            onOpen={(it) => setItem({ ...it, kind: tab === 'board' ? 'issue' : 'idea' })} onMove={() => {}} />
        </div>
        {d.notes.length > 0 && <p className="muted small">Notes tagged with this project: {d.notes.map((n) => n.title).join(', ')}</p>}
        <div className="modal-foot"><TrashButtons uid={uid} kind="projects" id={d.project.id} deleted={!!d.project.deleted_at} onChanged={onChanged} /><span className="spacer" /><button className="btn" onClick={onClose}>Close</button></div>
        {item && (
          <Modal onClose={() => setItem(null)}>
            <div className="muted small">{item.kind === 'issue' ? `#${item.number} · ${labelOf(ISSUE_TYPES, item.type)} · ${labelOf(ISSUE_COLUMNS, item.status)}` : `Idea · ${labelOf(IDEA_COLUMNS, item.status)}`}</div>
            <h3 className="viewer-title">{item.title}</h3>
            <div className="kv"><span>{item.kind === 'issue' ? 'Priority' : 'Urgency'}</span><span>{labelOf(LEVELS, item.kind === 'issue' ? item.priority : item.urgency)}</span></div>
            {item.due_date && <div className="kv"><span>Due</span><span>{item.due_date}</span></div>}
            {item.github_url && <div className="kv"><span>Linked</span><span>{item.github_url}</span></div>}
            <div className="kv"><span>Created</span><span>{fmtWhen(item.created_at)}</span></div>
            {item.description ? <pre className="viewer-body">{item.description}</pre> : <p className="muted">No description.</p>}
            <div className="modal-foot"><span className="spacer" /><button className="btn" onClick={() => setItem(null)}>Close</button></div>
          </Modal>
        )}
      </>}
    </Modal>
  );
}

function EventViewer({ uid, event: e, cal, onClose, onChanged }) {
  return (
    <Modal onClose={onClose}>
      <div className="muted small">{cal ? cal.name : 'Calendar entry'}{e.email ? ` · ${e.email}` : ''}</div>
      <h3 className="viewer-title">{e.starred ? '★ ' : ''}{e.title}</h3>
      <div className="kv"><span>When</span><span>{e.someday ? 'Someday list' : e.start_date}{e.start_time ? ` · ${fmtTime(e.start_time)}${e.end_time ? `–${fmtTime(e.end_time)}` : ''}` : ''}</span></div>
      {e.rec_freq !== 'none' && <div className="kv"><span>Repeats</span><span>{describeRecurrence(e)}</span></div>}
      {e.hl && <div className="kv"><span>Highlight</span><span><span className="dot" style={{ background: e.hl }} /> {e.hl}</span></div>}
      {e.notes ? <pre className="viewer-body">{e.notes}</pre> : null}
      <div className="modal-foot">
        <ConfirmButton label="Delete" confirmLabel="Delete this entry? It can't be undone" onConfirm={() => run(() => api.post(`/api/admin/users/${uid}/events/${e.id}/delete`), 'Deleted', onChanged)} />
        <span className="spacer" /><button className="btn" onClick={onClose}>Close</button>
      </div>
    </Modal>
  );
}

function ImageViewer({ uid, id, image, onClose, onChanged }) {
  return (
    <Modal onClose={onClose} className="xwide">
      <div className="img-view"><img src={`/api/images/${id}`} alt="" /></div>
      <p className="muted small">{image.mime} · {fmtBytes(image.size)} · uploaded {fmtWhen(image.created_at)}{image.orphaned_at ? ' · not used in any note (removed automatically after 24 hours)' : ''}{image.email ? ` · ${image.email}` : ''}</p>
      <div className="modal-foot">
        <ConfirmButton label="Delete image" confirmLabel="Delete it? Notes using it will show a broken image" onConfirm={() => run(() => api.post(`/api/admin/users/${uid}/images/${id}/delete`), 'Image deleted', onChanged)} />
        <span className="spacer" /><button className="btn" onClick={onClose}>Close</button>
      </div>
    </Modal>
  );
}

/* A read-only month view of someone's calendar (repeating entries included). */
function MonthView({ events, calendars, onOpen }) {
  const [month, setMonth] = useState(monthStart(todayStr()));
  const colors = useMemo(() => Object.fromEntries(calendars.map((c) => [c.id, c.color])), [calendars]);
  const dated = events.filter((e) => !e.someday);
  const someday = events.filter((e) => e.someday);
  const start = weekStart(month);
  const days = Array.from({ length: 42 }, (_, i) => addDays(start, i));
  const today = todayStr();
  return (
    <>
      <div className="mv-head">
        <button className="btn sm" onClick={() => setMonth(addMonths(month, -1))}>‹</button>
        <b>{fmtMonth(month)}</b>
        <button className="btn sm" onClick={() => setMonth(addMonths(month, 1))}>›</button>
        <button className="btn ghost sm" onClick={() => setMonth(monthStart(today))}>Today</button>
      </div>
      <div className="mv-grid">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((w) => <div key={w} className="mv-dow">{w}</div>)}
        {days.map((s) => {
          const list = dated.filter((e) => occursOn(e, s));
          return (
            <div key={s} className={'mv-day' + (s.slice(0, 7) !== month.slice(0, 7) ? ' out' : '') + (s === today ? ' today' : '') + (dow(s) === 0 || dow(s) === 6 ? ' wkend' : '')}>
              <div className="mv-n">{Number(s.slice(8))}</div>
              {list.slice(0, 5).map((e) => (
                <button key={e.id} className="mv-ev" style={{ '--ec': e.hl || colors[e.calendar_id] || 'var(--muted)' }} onClick={() => onOpen(e)} title={e.title}>
                  {e.start_time ? <span className="muted">{fmtTime(e.start_time)} </span> : null}{e.title}
                </button>
              ))}
              {list.length > 5 && <div className="muted small">+{list.length - 5} more</div>}
            </div>
          );
        })}
      </div>
      {someday.length > 0 && <>
        <h2 style={{ margin: '18px 0 6px' }}>Someday ({someday.length})</h2>
        {someday.map((e) => <div key={e.id} className="admin-row link" onClick={() => onOpen(e)}><span>{e.title}</span></div>)}
      </>}
    </>
  );
}
function EventList({ events, calendars, onOpen }) {
  const [q, setQ] = useState('');
  const cals = Object.fromEntries(calendars.map((c) => [c.id, c.name]));
  const list = events.filter((e) => !q || e.title.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <input className="input" style={{ maxWidth: 260, marginBottom: 10 }} placeholder="Filter" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="table-wrap tall">
        <table className="table">
          <thead><tr><th>Date</th><th>Time</th><th>Title</th><th>Repeats</th><th>Calendar</th></tr></thead>
          <tbody>
            {list.map((e) => (
              <tr key={e.id} onClick={() => onOpen(e)}>
                <td className="muted">{e.someday ? 'Someday' : e.start_date}</td>
                <td className="muted">{e.start_time ? `${fmtTime(e.start_time)}${e.end_time ? `–${fmtTime(e.end_time)}` : ''}` : ''}</td>
                <td>{e.starred ? '★ ' : ''}{e.hl ? <span className="dot" style={{ background: e.hl }} /> : null} {e.title}</td>
                <td className="muted">{e.rec_freq === 'none' ? '' : describeRecurrence(e)}</td>
                <td className="muted">{cals[e.calendar_id] || ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/* ---------- browse everything ---------- */
const KINDS = [['notes', 'Notes'], ['projects', 'Projects'], ['events', 'Calendar'], ['images', 'Images'], ['database', 'Database']];
function Browse({ kind, table }) {
  const k = KINDS.some(([x]) => x === kind) ? kind : 'notes';
  return (
    <>
      <div className="admin-bar"><div className="seg">{KINDS.map(([x, l]) => <button key={x} className={k === x ? 'on' : ''} onClick={() => go(`/admin/browse/${x}`)}>{l}</button>)}</div></div>
      {k === 'database' ? <DbExplorer table={table} /> : <BrowseList key={k} kind={k} />}
    </>
  );
}
function BrowseList({ kind }) {
  const [q, setQ] = useState('');
  const [data, setData] = useState(null);
  const [view, setView] = useState(null);
  const load = useCallback((offset = 0) => api.get(`/api/admin/browse/${kind}?q=${encodeURIComponent(q)}&offset=${offset}`)
    .then((r) => setData((cur) => (offset && cur ? { ...r, rows: [...cur.rows, ...r.rows] } : r))).catch((e) => toast(e.message)), [kind, q]);
  useEffect(() => { const t = setTimeout(() => load(0), 200); return () => clearTimeout(t); }, [load]);
  const open = (r) => {
    if (kind === 'notes') setView({ kind: 'note', uid: r.user_id, id: r.id });
    if (kind === 'projects') setView({ kind: 'project', uid: r.user_id, id: r.id });
    if (kind === 'events') setView({ kind: 'event', uid: r.user_id, id: r.id, event: r, cal: r.calendar ? { name: r.calendar } : null });
    if (kind === 'images') setView({ kind: 'image', uid: r.user_id, id: r.uuid, image: r });
  };
  return (
    <>
      <div className="admin-bar">
        <input className="input" style={{ maxWidth: 320 }} placeholder={kind === 'images' ? 'Search by owner email' : 'Search by title or owner email'} value={q} onChange={(e) => setQ(e.target.value)} />
        {data && <span className="muted small">{data.total} in total</span>}
      </div>
      {data && kind === 'images' && (
        <div className="img-grid">
          {data.rows.map((r) => (
            <button key={r.uuid} className="img-tile" onClick={() => open(r)} title={`${r.email} · ${fmtBytes(r.size)}`}>
              <img src={`/api/images/${r.uuid}`} alt="" loading="lazy" />
              <span className="img-owner">{r.email}</span>
            </button>
          ))}
        </div>
      )}
      {data && kind !== 'images' && (
        <div className="table-wrap">
          <table className="table">
            <thead>
              {kind === 'notes' && <tr><th>Title</th><th>Owner</th><th>Project</th><th>Size</th><th>Edited</th></tr>}
              {kind === 'projects' && <tr><th>Name</th><th>Owner</th><th>Issues</th><th>Ideas</th><th>Created</th></tr>}
              {kind === 'events' && <tr><th>Date</th><th>Time</th><th>Title</th><th>Owner</th><th>Calendar</th></tr>}
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.id} onClick={() => open(r)} className={r.deleted_at ? 'gone' : ''}>
                  {kind === 'notes' && <><td>{r.title}{r.deleted_at ? <span className="tag-pill" style={{ marginLeft: 8 }}>deleted</span> : null}</td><td><UserLink id={r.user_id} email={r.email} /></td><td className="muted">{r.project || ''}</td><td className="muted">{fmtBytes(r.size)}</td><td className="muted">{ago(r.updated_at)}</td></>}
                  {kind === 'projects' && <><td><span className="dot" style={{ background: r.color }} /> {r.name}{r.deleted_at ? <span className="tag-pill" style={{ marginLeft: 8 }}>deleted</span> : null}</td><td><UserLink id={r.user_id} email={r.email} /></td><td>{r.issues}</td><td>{r.ideas}</td><td className="muted">{fmtDate(r.created_at)}</td></>}
                  {kind === 'events' && <><td className="muted">{r.someday ? 'Someday' : r.start_date}</td><td className="muted">{r.start_time ? fmtTime(r.start_time) : ''}</td><td>{r.starred ? '★ ' : ''}{r.title}{r.rec_freq !== 'none' ? ' ↻' : ''}</td><td><UserLink id={r.user_id} email={r.email} /></td><td className="muted">{r.calendar || ''}</td></>}
                </tr>
              ))}
            </tbody>
          </table>
          {!data.rows.length && <div className="empty">Nothing found.</div>}
        </div>
      )}
      {data && data.rows.length < data.total && data.rows.length % 100 === 0 && <p style={{ textAlign: 'center' }}><button className="btn" onClick={() => load(data.rows.length)}>Load more</button></p>}
      {view && <Viewer view={view} onClose={() => setView(null)} onChanged={() => { setView(null); load(0); }} />}
    </>
  );
}

function DbExplorer({ table }) {
  const [tables] = useLoad('/api/admin/db');
  const [data, setData] = useState(null);
  const [cell, setCell] = useState(null);
  useEffect(() => { setData(null); if (table) api.get(`/api/admin/db/${encodeURIComponent(table)}`).then(setData).catch((e) => toast(e.message)); }, [table]);
  const more = () => api.get(`/api/admin/db/${encodeURIComponent(table)}?offset=${data.rows.length}`).then((r) => setData({ ...r, rows: [...data.rows, ...r.rows] }));
  return (
    <div className="db">
      <div className="db-tables">
        {(tables || []).map((t) => (
          <button key={t.name} className={'db-t' + (t.name === table ? ' on' : '')} onClick={() => go(`/admin/browse/database/${t.name}`)}>
            <span>{t.name}</span><span className="muted small">{t.rows}</span>
          </button>
        ))}
      </div>
      <div className="db-main">
        {!table && <div className="empty">Pick a table. This view is read-only, and password hashes, session tokens, reset codes and calendar-link secrets are never sent.</div>}
        {data && <>
          <p className="muted small">{data.total} rows{data.hidden.length ? ` · hidden for safety: ${data.hidden.join(', ')}` : ''} · newest first · long text is cut at 300 characters (click a cell to see it)</p>
          <div className="table-wrap tall">
            <table className="table db-table">
              <thead><tr>{data.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
              <tbody>
                {data.rows.map((r, i) => (
                  <tr key={i} className="static">
                    {data.columns.map((c) => <td key={c} onClick={() => setCell({ c, v: r[c] })}>{r[c] === null ? <span className="muted">null</span> : String(r[c])}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data.rows.length < data.total && <p style={{ textAlign: 'center' }}><button className="btn" onClick={more}>Load more</button></p>}
        </>}
      </div>
      {cell && <Modal onClose={() => setCell(null)} wide><h3 className="viewer-title">{table}.{cell.c}</h3><pre className="viewer-body">{cell.v === null ? 'null' : String(cell.v)}</pre></Modal>}
    </div>
  );
}

/* ---------- news ---------- */
function NewsAdmin() {
  const [items, load] = useLoad('/api/admin/news');
  const [edit, setEdit] = useState(null); // null | {} (new) | item
  if (edit) return <NewsEditor item={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />;
  return (
    <>
      <div className="admin-bar"><span className="muted">Posts show for everyone under News in the sidebar, with a dot until they've read them.</span><span className="spacer" /><button className="btn primary" onClick={() => setEdit({})}>New post</button></div>
      {items && !items.length && <div className="empty">No news yet.</div>}
      {items && items.map((n) => (
        <div key={n.id} className="section card news-item">
          <div className="news-meta">
            {n.pinned ? <span className="tag-pill">Pinned</span> : null}
            <span className="muted small">{fmtWhen(n.created_at)}{n.author ? ` · ${n.author}` : ''}{n.updated_at !== n.created_at ? ' · edited' : ''}</span>
            <span className="spacer" />
            <button className="btn sm" onClick={() => setEdit(n)}>Edit</button>
            <ConfirmButton label="Delete" confirmLabel="Sure?" className="btn ghost sm danger" onConfirm={() => run(() => api.del(`/api/admin/news/${n.id}`), 'Deleted', load)} />
          </div>
          <h3 className="news-title">{n.title}</h3>
          {n.body && <RichDoc content={n.body} />}
        </div>
      ))}
    </>
  );
}
function NewsEditor({ item, onClose, onSaved }) {
  const [f, setF] = useState({ title: item.title || '', body: item.body || '', pinned: !!item.pinned });
  const [err, setErr] = useState('');
  const save = async (e) => {
    e.preventDefault();
    try {
      if (item.id) await api.patch(`/api/admin/news/${item.id}`, f); else await api.post('/api/admin/news', f);
      toast(item.id ? 'Saved' : 'Posted'); onSaved();
    } catch (x) { setErr(x.message); }
  };
  return (
    <form onSubmit={save} className="news-editor">
      <p className="small"><a href="#/admin/news" onClick={(e) => { e.preventDefault(); onClose(); }}>← Back to news</a></p>
      <input className="news-title-input" required maxLength={200} placeholder="Title" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
      <RichDoc editable content={item.body || ''} onChange={(body) => setF((x) => ({ ...x, body }))} placeholder='Write the post. Markdown works: "# " heading, "- " list, **bold**. Paste or drop images.' />
      <label className="check-row" style={{ marginTop: 16 }}><input type="checkbox" className="chk" checked={f.pinned} onChange={(e) => setF({ ...f, pinned: e.target.checked })} /> Pin to the top</label>
      <div className="error">{err}</div>
      <div className="modal-foot"><span className="spacer" /><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary">{item.id ? 'Save' : 'Post'}</button></div>
    </form>
  );
}

/* ---------- server settings and updates ---------- */
const UPDATE_CMD = 'cd ~/Kanso && git pull && npm install && npm run build && sudo systemctl restart kanso';
function ServerSettings() {
  const [cfg, setCfg] = useState(null);
  const [o, loadO] = useLoad('/api/admin/overview');
  const [u, setU] = useState(null);
  const [checking, setChecking] = useState(false);
  useEffect(() => { api.get('/api/admin/config').then(setCfg).catch((e) => toast(e.message)); api.get('/api/admin/update').then(setU).catch(() => {}); }, []);
  const save = async (key, value) => {
    try { setCfg(await api.patch('/api/admin/config', { key, value })); toast(value === null ? 'Using the .env value' : 'Saved'); if (key === 'UPDATE_CHECK') { setU(await api.get('/api/admin/update')); window.dispatchEvent(new Event('kanso-update-checked')); } loadO(); return true; }
    catch (e) { toast(e.message); return false; }
  };
  const checkNow = async () => {
    setChecking(true);
    try { const r = await api.post('/api/admin/update/check'); setU(r); window.dispatchEvent(new Event('kanso-update-checked')); toast(r.error ? "Couldn't check" : r.update ? `Kanso ${r.latest} is available` : "You're up to date"); } catch (e) { toast(e.message); }
    setChecking(false);
  };
  const setSignup = (v) => run(() => api.patch('/api/admin/settings', { signup: v }), 'Saved', loadO);
  const upd = cfg && cfg.find((c) => c.key === 'UPDATE_CHECK');
  return (
    <>
      <div className="section card">
        <div className="card-head"><h2>Updates</h2><span className="spacer" />
          {upd && <div className="seg">{[['true', 'On'], ['false', 'Off']].map(([k, l]) => <button key={k} className={(u?.enabled ? 'true' : 'false') === k ? 'on' : ''} onClick={() => save('UPDATE_CHECK', k)}>{l}</button>)}</div>}
        </div>
        {u && <>
          <div className="kv"><span>This server</span><span>Kanso {u.current}</span></div>
          <div className="kv"><span>Latest</span><span>{u.latest ? `Kanso ${u.latest}` : '—'}{u.latest && (u.update ? <span className="tag-pill new" style={{ marginLeft: 8 }}>Update available</span> : <span className="muted small" style={{ marginLeft: 8 }}>up to date</span>)}</span></div>
          <div className="kv"><span>Last checked</span><span>{u.checked_at ? fmtWhen(u.checked_at) : 'not yet'}{u.enabled ? ' · every 6 hours' : ' · automatic checks are off'}</span></div>
          {u.error && <div className="kv"><span>Problem</span><span className="error" style={{ margin: 0, minHeight: 0 }}>{u.error}</span></div>}
          <div className="kv"><span>Checks</span><span className="small mono-wrap"><code>{u.source}</code></span></div>
          <div className="btn-row" style={{ marginTop: 12 }}><button className="btn" disabled={checking} onClick={checkNow}>{checking ? 'Checking…' : 'Check now'}</button><a className="btn ghost" href={u.repo} target="_blank" rel="noopener noreferrer">Repository ↗</a></div>
          <p className="muted small" style={{ marginTop: 14 }}>To update, run this on the server (change the folder if yours is elsewhere):</p>
          <pre className="viewer-body" style={{ marginTop: 6 }}>{UPDATE_CMD}</pre>
        </>}
      </div>

      <div className="section card">
        <h2>Sign-ups</h2>
        {o && <div className="kv"><span>New accounts</span>
          <div className="seg">
            {[['default', `Use .env (${o.signupEnv ? 'open' : 'closed'})`], ['open', 'Open'], ['closed', 'Closed']].map(([k, l]) => (
              <button key={k} className={o.signupSetting === k ? 'on' : ''} onClick={() => setSignup(k)}>{l}</button>
            ))}
          </div>
        </div>}
      </div>

      <div className="section card">
        <h2>Server settings</h2>
        <p className="muted small">A value changed here overrides the same line in .env and takes effect right away. "Use .env" goes back to the file. Things like the port, the data folder and TRUST_PROXY can only be set in .env.</p>
        {cfg && cfg.filter((c) => c.key !== 'UPDATE_CHECK').map((c) => <ConfigRow key={c.key} c={c} onSave={save} />)}
      </div>
    </>
  );
}
function ConfigRow({ c, onSave }) {
  const [v, setV] = useState(c.secret ? '' : c.value);
  useEffect(() => { setV(c.secret ? '' : c.value); }, [c.value, c.secret, c.override]);
  const bool = c.key === 'SMTP_SECURE';
  const dirty = c.secret ? v !== '' : v !== c.value;
  return (
    <div className="cfg-row">
      <div className="cfg-label">
        <div className="cfg-title"><b>{c.label}</b><code className="cfg-key">{c.key}</code>{c.override ? <span className="tag-pill new">changed here</span> : <span className="tag-pill">{c.envSet ? 'from .env' : 'not set'}</span>}</div>
        {c.help && <div className="muted small">{c.help}</div>}
        {c.override && !c.secret && <div className="muted small">.env says: {c.env || '(nothing)'}</div>}
      </div>
      <form className="cfg-edit" onSubmit={async (e) => { e.preventDefault(); if (await onSave(c.key, v) && c.secret) setV(''); }}>
        {bool
          ? <div className="seg">{[['true', 'On'], ['false', 'Off']].map(([k, l]) => <button type="button" key={k} className={(c.value || 'false') === k ? 'on' : ''} onClick={() => onSave(c.key, k)}>{l}</button>)}</div>
          : <>
            <input className="input" type={c.secret ? 'password' : 'text'} autoComplete="off" value={v} placeholder={c.secret ? (c.set ? 'Set (type to replace)' : 'Not set') : ''} onChange={(e) => setV(e.target.value)} />
            <button className="btn" disabled={!dirty}>Save</button>
          </>}
        {c.override && <button type="button" className="btn ghost" onClick={() => onSave(c.key, null)}>Use .env</button>}
      </form>
    </div>
  );
}

/* ---------- activity log ---------- */
function Log() {
  const [rows] = useLoad('/api/admin/log');
  if (!rows) return null;
  if (!rows.length) return <div className="empty">Nothing yet. Every admin change shows up here.</div>;
  return (
    <div className="table-wrap">
      <table className="table">
        <thead><tr><th>When</th><th>Admin</th><th>Action</th><th>Account</th><th>Details</th></tr></thead>
        <tbody>
          {rows.map((l) => (
            <tr key={l.id} className={l.target_id ? '' : 'static'} onClick={() => l.target_id && go(`/admin/users/${l.target_id}`)}>
              <td className="muted">{fmtWhen(l.created_at)}</td><td>{l.admin_email}</td><td>{l.action}</td><td>{l.target_email || ''}</td><td className="muted">{l.detail}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
