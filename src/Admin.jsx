import { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';
import { ConfirmButton, Field, LinkText, Modal, toast } from './ui.jsx';
import { ago, fmtBytes, fmtDate, fmtWhen, go, setPageName } from './util.js';

/* Admin area. The server refuses every /api/admin request from a non-admin, so this page is only a view;
   everything shown here is rendered as text (React escapes it), never as HTML. */
export default function AdminPage({ me, sub, id }) {
  const tab = ['users', 'news', 'log'].includes(sub) ? sub : 'overview';
  useEffect(() => { setPageName('Admin'); }, []);
  return (
    <div className="page admin">
      <div className="page-head">
        <h1>Admin</h1>
        <div className="seg">
          {[['overview', 'Overview'], ['users', 'Accounts'], ['news', 'News'], ['log', 'Activity']].map(([k, l]) => (
            <button key={k} className={tab === k ? 'on' : ''} onClick={() => go(k === 'overview' ? '/admin' : `/admin/${k}`)}>{l}</button>
          ))}
        </div>
      </div>
      {tab === 'overview' && <Overview />}
      {tab === 'users' && (id ? <UserDetail key={id} id={id} me={me} /> : <Users />)}
      {tab === 'news' && <NewsAdmin />}
      {tab === 'log' && <Log />}
    </div>
  );
}

function useLoad(url) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => api.get(url).then((d) => { setData(d); setErr(''); }).catch((e) => setErr(e.message)), [url]);
  useEffect(() => { load(); }, [load]);
  return [data, load, err];
}
const run = async (fn, msg, after) => { try { const r = await fn(); if (msg) toast(msg); if (after) after(r); return r; } catch (e) { toast(e.message); return null; } };

/* ---------- overview ---------- */
function Overview() {
  const [o, load, err] = useLoad('/api/admin/overview');
  if (err) return <div className="empty">{err}</div>;
  if (!o) return null;
  const stat = (label, v, hint) => <div className="stat"><div className="stat-v">{v}</div><div className="stat-l">{label}</div>{hint && <div className="muted small">{hint}</div>}</div>;
  const setSignup = (v) => run(() => api.patch('/api/admin/settings', { signup: v }), 'Saved', load);
  return (
    <>
      <div className="stats">
        {stat('Accounts', o.users, `${o.signups7d} new this week · limit ${o.maxUsers}`)}
        {stat('Active this week', o.active7d)}
        {stat('Admins', o.admins, o.disabled ? `${o.disabled} disabled accounts` : null)}
        {stat('Projects', o.projects, `${o.issues} issues · ${o.ideas} ideas`)}
        {stat('Notes', o.notes, `${o.trashed} items in Recently deleted`)}
        {stat('Calendar entries', o.events)}
        {stat('Images', o.images, fmtBytes(o.imageBytes))}
        {stat('Database', fmtBytes(o.dbBytes))}
      </div>
      <div className="section card">
        <h2>Site</h2>
        <div className="kv"><span>Sign-ups</span>
          <div className="seg">
            {[['default', `Use .env (${o.signupEnv ? 'open' : 'closed'})`], ['open', 'Open'], ['closed', 'Closed']].map(([k, l]) => (
              <button key={k} className={o.signupSetting === k ? 'on' : ''} onClick={() => setSignup(k)}>{l}</button>
            ))}
          </div>
        </div>
        <div className="kv"><span>Email</span><span>{o.mail ? 'Set up' : 'Not set up (reset links are shown to you and printed in the server log)'}</span></div>
        <div className="kv"><span>Admins from .env</span><span>{o.envAdmins.length ? o.envAdmins.join(', ') : 'none (ADMIN_EMAILS is empty)'}</span></div>
      </div>
      <div className="section card">
        <h2>Newest accounts</h2>
        {o.recent.map((u) => <div key={u.id} className="kv link" onClick={() => go(`/admin/users/${u.id}`)}><span>#{u.id} {u.email}</span><span className="muted">{fmtDate(u.created_at)}</span></div>)}
      </div>
    </>
  );
}

/* ---------- accounts ---------- */
function Users() {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState(null);
  const [adding, setAdding] = useState(false);
  const load = useCallback(() => api.get(`/api/admin/users?q=${encodeURIComponent(q)}`).then(setRows).catch((e) => toast(e.message)), [q]);
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load]);
  return (
    <>
      <div className="admin-bar">
        <input className="input" placeholder="Search by email or id" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 340 }} />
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
                  <td>{u.email} {u.is_admin ? <span className="tag-pill">Admin</span> : null} {u.disabled ? <span className="tag-pill danger">Disabled</span> : null}</td>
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

function UserDetail({ id, me }) {
  const [d, load, err] = useLoad(`/api/admin/users/${id}`);
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [link, setLink] = useState('');
  const [viewNote, setViewNote] = useState(null);
  const [viewProject, setViewProject] = useState(null);
  const [evQ, setEvQ] = useState('');
  useEffect(() => { if (d) setEmail(d.user.email); }, [d]);
  if (err) return <div className="empty">{err} <a href="#/admin/users">Back to accounts</a></div>;
  if (!d) return null;
  const u = d.user, self = u.id === me.id, base = `/api/admin/users/${u.id}`;
  const patch = (body, msg) => run(() => api.patch(base, body), msg, load);
  const action = (a, msg) => run(() => api.post(`${base}/action`, { action: a }), msg, load);
  const item = (kind, itemId, op, msg) => run(() => api.post(`${base}/${kind}/${itemId}/${op}`), msg, load);
  const prefs = u.prefs || {};
  const cals = Object.fromEntries(d.calendars.map((c) => [c.id, c]));
  const events = d.events.filter((e) => !evQ || e.title.toLowerCase().includes(evQ.toLowerCase()));
  const live = (x) => !x.deleted_at;
  return (
    <>
      <p className="small"><a href="#/admin/users">← All accounts</a></p>
      <div className="user-head">
        <h2 className="user-email">{u.email}</h2>
        <span className="muted">#{u.id}</span>
        {u.is_admin ? <span className="tag-pill">Admin{u.env_admin ? ' (.env)' : ''}</span> : null}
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
        {d.projects.map((p) => (
          <div key={p.id} className={'admin-row' + (p.deleted_at ? ' gone' : '')}>
            <span className="dot" style={{ background: p.color }} />
            <button className="linkish" onClick={() => setViewProject(p.id)}>{p.name}</button>
            <span className="muted small">{p.issues} issues · {p.ideas} ideas{p.deleted_at ? ` · deleted ${ago(p.deleted_at)}` : ''}</span>
            <span className="spacer" />
            {p.deleted_at
              ? <><button className="btn sm" onClick={() => item('projects', p.id, 'restore', 'Restored')}>Restore</button><ConfirmButton label="Delete forever" confirmLabel="Sure?" className="btn ghost sm danger" onConfirm={() => item('projects', p.id, 'purge', 'Deleted forever')} /></>
              : <ConfirmButton label="Delete" confirmLabel="Move to Recently deleted?" className="btn ghost sm danger" onConfirm={() => item('projects', p.id, 'trash', 'Moved to Recently deleted')} />}
          </div>
        ))}
      </div>

      <div className="section card">
        <h2>Notes ({d.notes.length})</h2>
        {!d.notes.length && <p className="muted">None.</p>}
        {d.notes.map((n) => (
          <div key={n.id} className={'admin-row' + (n.deleted_at ? ' gone' : '')}>
            <button className="linkish" onClick={() => setViewNote(n.id)}>{n.pinned ? '📌 ' : ''}{n.title}</button>
            <span className="muted small">{fmtBytes(n.size)} · edited {ago(n.updated_at)}{n.deleted_at ? ` · deleted ${ago(n.deleted_at)}` : ''}</span>
            <span className="spacer" />
            {n.deleted_at
              ? <><button className="btn sm" onClick={() => item('notes', n.id, 'restore', 'Restored')}>Restore</button><ConfirmButton label="Delete forever" confirmLabel="Sure?" className="btn ghost sm danger" onConfirm={() => item('notes', n.id, 'purge', 'Deleted forever')} /></>
              : <ConfirmButton label="Delete" confirmLabel="Move to Recently deleted?" className="btn ghost sm danger" onConfirm={() => item('notes', n.id, 'trash', 'Moved to Recently deleted')} />}
          </div>
        ))}
      </div>

      <div className="section card">
        <div className="card-head"><h2>Calendar ({d.eventCount})</h2><span className="spacer" /><input className="input" style={{ maxWidth: 220 }} placeholder="Filter" value={evQ} onChange={(e) => setEvQ(e.target.value)} /></div>
        <p className="muted small">Calendars: {d.calendars.map((c) => c.name).join(', ') || 'none'}{d.eventCount > d.events.length ? ` · showing the first ${d.events.length}` : ''}</p>
        <div className="table-wrap tall">
          <table className="table">
            <thead><tr><th>Date</th><th>Time</th><th>Title</th><th>Repeats</th><th>Calendar</th></tr></thead>
            <tbody>
              {events.map((e) => (
                <tr key={e.id} className="static">
                  <td className="muted">{e.someday ? 'Someday' : e.start_date}</td>
                  <td className="muted">{e.start_time ? `${e.start_time}${e.end_time ? `–${e.end_time}` : ''}` : ''}</td>
                  <td>{e.starred ? '★ ' : ''}{e.hl ? <span className="dot" style={{ background: e.hl }} /> : null} {e.title}</td>
                  <td className="muted">{e.rec_freq === 'none' ? '' : e.rec_freq}</td>
                  <td className="muted">{cals[e.calendar_id]?.name || ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="admin-grid">
        <div className="section card">
          <h2>Signed-in devices</h2>
          {!d.sessions.length && <p className="muted">None.</p>}
          {d.sessions.map((s, i) => <div key={i} className="kv"><span>Signed in {fmtDate(s.created_at)}</span><span className="muted">active {ago(s.last_seen)}</span></div>)}
        </div>
        <div className="section card">
          <h2>Images ({d.images.length})</h2>
          {!d.images.length && <p className="muted">None.</p>}
          <div className="table-wrap short">
            {d.images.map((im) => <div key={im.uuid} className="kv"><span className="muted small">{im.mime.replace('image/', '')} · {fmtDate(im.created_at)}{im.orphaned_at ? ' · unused' : ''}</span><span>{fmtBytes(im.size)}</span></div>)}
          </div>
        </div>
      </div>

      <div className="section card danger-zone">
        <h2>Danger zone</h2>
        <p className="muted small">Clearing notes or projects moves them to Recently deleted, so they can still be restored for 90 days. Calendar entries and deleted accounts can't be brought back.</p>
        <div className="btn-row">
          <ConfirmButton label="Clear all notes" className="btn danger" onConfirm={() => action('clear-notes', 'Notes moved to Recently deleted')} />
          <ConfirmButton label="Clear all projects" className="btn danger" onConfirm={() => action('clear-projects', 'Projects moved to Recently deleted')} />
          <ConfirmButton label="Delete all calendar entries" className="btn danger" onConfirm={() => action('clear-calendar', 'Calendar cleared')} />
          <ConfirmButton label="Empty Recently deleted" className="btn danger" onConfirm={() => action('empty-trash', 'Emptied')} />
          {!self && !u.env_admin && <ConfirmButton label="Delete account" confirmLabel={`Delete ${u.email} and everything in it?`} className="btn danger" onConfirm={() => run(() => api.del(base), 'Account deleted', () => go('/admin/users'))} />}
        </div>
      </div>

      {viewNote && <NoteViewer url={`${base}/notes/${viewNote}`} onClose={() => setViewNote(null)} />}
      {viewProject && <ProjectViewer url={`${base}/projects/${viewProject}`} onClose={() => setViewProject(null)} />}
    </>
  );
}

function NoteViewer({ url, onClose }) {
  const [n] = useLoad(url);
  return (
    <Modal onClose={onClose} wide>
      {n && <>
        <h3 className="viewer-title">{n.title}</h3>
        <p className="muted small">Created {fmtWhen(n.created_at)} · edited {fmtWhen(n.updated_at)}{n.deleted_at ? ` · deleted ${fmtWhen(n.deleted_at)}` : ''}</p>
        <pre className="viewer-body">{n.content || '(empty)'}</pre>
      </>}
    </Modal>
  );
}
function ProjectViewer({ url, onClose }) {
  const [d] = useLoad(url);
  return (
    <Modal onClose={onClose} wide>
      {d && <>
        <h3 className="viewer-title">{d.project.name}</h3>
        {d.project.description && <p className="viewer-desc">{d.project.description}</p>}
        {d.project.github_repo && <p className="small muted">{d.project.github_repo}</p>}
        <h2 style={{ margin: '18px 0 8px' }}>Issues ({d.issues.length})</h2>
        {d.issues.map((i) => <div key={i.id} className="kv"><span>#{i.number} {i.title}</span><span className="muted small">{i.type} · {i.status.replace('_', ' ')} · {i.priority}</span></div>)}
        <h2 style={{ margin: '18px 0 8px' }}>Ideas ({d.ideas.length})</h2>
        {d.ideas.map((i) => <div key={i.id} className="kv"><span>{i.title}</span><span className="muted small">{i.status.replace('_', ' ')} · {i.urgency}</span></div>)}
      </>}
    </Modal>
  );
}

/* ---------- news ---------- */
function NewsAdmin() {
  const [items, load] = useLoad('/api/admin/news');
  const [edit, setEdit] = useState(null); // null | {} (new) | item
  return (
    <>
      <div className="admin-bar"><span className="muted">Posts show for everyone under News in the sidebar, with a dot until they've read them.</span><span className="spacer" /><button className="btn primary" onClick={() => setEdit({})}>New post</button></div>
      {items && !items.length && <div className="empty">No news yet.</div>}
      {items && items.map((n) => (
        <div key={n.id} className="section card news-item">
          <div className="news-meta">
            {n.pinned ? <span className="tag-pill">Pinned</span> : null}
            <span className="muted small">{fmtWhen(n.created_at)}{n.author ? ` · ${n.author}` : ''}</span>
            <span className="spacer" />
            <button className="btn sm" onClick={() => setEdit(n)}>Edit</button>
            <ConfirmButton label="Delete" confirmLabel="Sure?" className="btn ghost sm danger" onConfirm={() => run(() => api.del(`/api/admin/news/${n.id}`), 'Deleted', load)} />
          </div>
          <h3 className="news-title">{n.title}</h3>
          {n.body && <div className="news-body"><LinkText text={n.body} /></div>}
        </div>
      ))}
      {edit && <NewsEditor item={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); load(); }} />}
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
    <Modal onClose={onClose} wide>
      <form onSubmit={save}>
        <h2 style={{ marginBottom: 20 }}>{item.id ? 'Edit post' : 'New post'}</h2>
        <Field label="Title"><input className="input" required maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <Field label="Text (plain text, links become clickable)"><textarea className="textarea" style={{ minHeight: 180 }} maxLength={20000} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></Field>
        <label className="check-row"><input type="checkbox" className="chk" checked={f.pinned} onChange={(e) => setF({ ...f, pinned: e.target.checked })} /> Pin to the top</label>
        <div className="error">{err}</div>
        <div className="modal-foot"><span className="spacer" /><button type="button" className="btn ghost" onClick={onClose}>Cancel</button><button className="btn primary">{item.id ? 'Save' : 'Post'}</button></div>
      </form>
    </Modal>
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
