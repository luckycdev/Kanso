import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { Modal, Field, Select, ConfirmButton, ColorPick, TimeField, toast, useReorder } from './ui.jsx';
import { openMenu } from './ContextMenu.jsx';
import { squareIcon } from './imageTools.js';
import Kanban, { applyReorder } from './Kanban.jsx';
import {
  ISSUE_TYPES, ISSUE_COLUMNS, IDEA_COLUMNS, LEVELS, PROJECT_COLORS,
  newIssueUrl, repoLabel, repoSite, go, todayStr, relDate, setPageName,
} from './util.js';

const typeLabel = (id) => ISSUE_TYPES.find((t) => t.id === id)?.label || id;
const levelLabel = (id) => LEVELS.find((l) => l.id === id)?.label || id;

/* ======================= project list ======================= */
export function ProjectsPage() {
  const [projects, setProjects] = useState(null);
  const [creating, setCreating] = useState(false);
  const load = useCallback(() => api.get('/api/projects').then(setProjects), []);
  useEffect(() => { load(); }, [load]);
  const reorderProps = useReorder((projects || []).map((p) => p.id), (ids) => {
    setProjects((c) => ids.map((id) => c.find((p) => p.id === id)));
    api.post('/api/projects/reorder', { ids }).catch((e) => toast(e.message));
  }, 'x');

  return (
    <div className="page">
      <div className="page-head">
        <h1>Projects</h1><div className="spacer" />
        <a className="btn ghost" href="#/trash">Recently deleted</a>
        <button className="btn primary" onClick={() => setCreating(true)}>New project</button>
      </div>
      {projects && projects.length === 0 && (
        <div className="empty">Nothing here yet.<br />Create a project to start a board or an ideas list.</div>
      )}
      <div className="proj-list">
        {(projects || []).map((p) => (
          <a key={p.id} className="proj" href={`#/p/${p.id}/board`} style={{ '--pc': p.color }} {...reorderProps(p.id)}
            onContextMenu={(e) => openMenu(e, [
              { label: 'Open board', onClick: () => go(`/p/${p.id}/board`) }, { label: 'Open ideas', onClick: () => go(`/p/${p.id}/ideas`) }, { label: 'Project settings…', onClick: () => go(`/p/${p.id}/board?settings=1`) },
              ...(p.github_repo ? [{ label: `Open on ${repoSite(p.github_repo)}`, onClick: () => window.open(p.github_repo, '_blank', 'noopener,noreferrer') }] : []),
              'sep', { label: 'New project', onClick: () => setCreating(true) },
            ])}>
            <ProjBadge p={p} />
            <div style={{ minWidth: 0 }}>
              <span className="proj-name">{p.name}</span>
              <div className="proj-meta">{p.open_issues} open {p.open_issues === 1 ? 'issue' : 'issues'} · {p.open_ideas} {p.open_ideas === 1 ? 'idea' : 'ideas'}</div>
            </div>
          </a>
        ))}
        {projects && projects.length > 0 && <a className="proj proj-new" onClick={() => setCreating(true)}>+ New project</a>}
      </div>
      {creating && <ProjectModal onClose={() => setCreating(false)} onSaved={(p) => { setCreating(false); go(`/p/${p.id}/board`); }} />}
    </div>
  );
}

export function ProjBadge({ p, style }) {
  return <span className={'proj-badge' + (p.icon ? ' has-icon' : '')} style={style}>{p.icon ? <img src={p.icon} alt="" draggable={false} /> : (p.name.trim()[0] || '?').toUpperCase()}</span>;
}

function ProjectModal({ project, onClose, onSaved, onDeleted }) {
  const [f, setF] = useState({
    name: project?.name || '', color: project?.color || PROJECT_COLORS[Math.floor(Math.random() * PROJECT_COLORS.length)],
    description: project?.description || '', github_repo: project?.github_repo || '', icon: project?.icon || null,
  });
  const [upBusy, setUpBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));

  async function save(e) {
    e.preventDefault(); setError('');
    try {
      const saved = project ? await api.patch(`/api/projects/${project.id}`, f) : await api.post('/api/projects', f);
      onSaved(saved);
    } catch (err) { setError(err.message); }
  }
  return (
    <Modal onClose={onClose}>
      <form onSubmit={save}>
        <h3 className="modal-title">{project ? 'Project settings' : 'New project'}</h3>
        <Field label="Name"><input className="input" autoFocus required maxLength={80} value={f.name} onChange={(e) => set('name', e.target.value)} /></Field>
        <Field label="Description"><textarea className="textarea" style={{ minHeight: 64 }} maxLength={2000} value={f.description} onChange={(e) => set('description', e.target.value)} /></Field>
        <Field label="Repository address (GitHub, GitLab, Gitea…)"><input className="input" type="url" placeholder="https://github.com/octocat/hello-world" value={f.github_repo || ''} onChange={(e) => set('github_repo', e.target.value)} /></Field>
        <Field label="Icon">
          <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
            <ProjBadge p={{ name: f.name, icon: f.icon }} style={{ '--pc': f.color }} />
            <label className="btn sm">{upBusy ? 'Uploading…' : f.icon ? 'Change image' : 'Use an image'}
              <input type="file" hidden accept="image/png,image/jpeg,image/gif,image/webp" disabled={upBusy} onChange={async (e) => { const file = e.target.files[0]; e.target.value = ''; if (!file) return; setUpBusy(true); try { set('icon', await squareIcon(file)); } catch (err) { setError(err.message); } setUpBusy(false); }} />
            </label>
            {f.icon && <button type="button" className="btn sm ghost" onClick={() => set('icon', null)}>Use the letter</button>}
          </div>
        </Field>
        <Field label="Color"><ColorPick colors={PROJECT_COLORS} value={f.color} onChange={(c) => set('color', c)} /></Field>
        <div className="error">{error}</div>
        <div className="modal-foot">
          <button className="btn primary">{project ? 'Save' : 'Create project'}</button>
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          <div className="spacer" />
          {project && <ConfirmButton label="Delete project" confirmLabel="Move it to Recently deleted?" onConfirm={async () => { await api.del(`/api/projects/${project.id}`); toast('Moved to Recently deleted. You can restore it for 90 days.'); onDeleted(); }} />}
        </div>
      </form>
    </Modal>
  );
}

/* ======================= single project ======================= */
export function ProjectPage({ id, tab, query }) {
  const [project, setProject] = useState(null);
  const [items, setItems] = useState(null);
  const [modal, setModal] = useState(null); // { item?, status? }
  const [editing, setEditing] = useState(false);
  const [missing, setMissing] = useState(false);
  const kind = tab === 'ideas' ? 'idea' : 'issue';
  const base = kind === 'idea' ? `/api/projects/${id}/ideas` : `/api/projects/${id}/issues`;

  useEffect(() => { api.get(`/api/projects/${id}`).then(setProject).catch(() => setMissing(true)); }, [id]);
  useEffect(() => { if (project) setPageName(project.name); }, [project]);
  useEffect(() => {
    setItems(null);
    api.get(base).then(setItems).catch(() => setItems([]));
  }, [base]);

  // Deep links (#/p/1/board?settings=1 or ?issue=12) are handled once per visit, otherwise saving would just reopen the window.
  const handled = useRef(null);
  useEffect(() => {
    if (project && query.get('settings') && handled.current !== query) { handled.current = query; setEditing(true); history.replaceState(null, '', `#/p/${id}/${tab}`); }
  }, [project, query, id, tab]);

  // Deep link from the calendar: #/p/1/board?issue=12
  useEffect(() => {
    const want = query.get(kind);
    if (want && items && handled.current !== query) {
      handled.current = query;
      const it = items.find((x) => x.id === Number(want));
      if (it) setModal({ item: it });
      history.replaceState(null, '', `#/p/${id}/${tab}`);
    }
  }, [items, query, kind, id, tab]);

  async function move(itemId, status, ids) {
    const prev = items;
    setItems((cur) => applyReorder(cur, status, ids));
    try { await api.post(`${base}/reorder`, { status, ids }); } catch (e) { setItems(prev); toast(e.message); }
  }
  async function quickAdd(status, title) {
    try { const it = await api.post(base, { title, status }); setItems((c) => [...c, it]); } catch (e) { toast(e.message); }
  }
  const upsert = (it) => setItems((c) => (c.some((x) => x.id === it.id) ? c.map((x) => (x.id === it.id ? it : x)) : [...c, it]));

  if (missing) return <div className="page"><div className="empty">Project not found. <a href="#/">Back to projects</a></div></div>;
  if (!project) return null;
  const repoUrl = project.github_repo || null;

  return (
    <div className="page">
      <a className="crumb" href="#/">← Projects</a>
      <div className="page-head" style={{ marginBottom: 28 }}>
        <h1 style={{ display: 'flex', alignItems: 'center', gap: 14 }}><ProjBadge p={project} style={{ '--pc': project.color, width: 34, height: 34, borderRadius: 10, fontSize: 16 }} />{project.name}</h1>
        {repoUrl && <a className="muted small" href={repoUrl} target="_blank" rel="noopener noreferrer">{repoLabel(project.github_repo)} ↗</a>}
        <div className="spacer" />
        <button className="btn ghost" onClick={() => setEditing(true)}>Settings</button>
        <button className="btn primary" onClick={() => setModal({ status: kind === 'idea' ? 'idea' : 'backlog' })}>{kind === 'idea' ? 'New idea' : 'New issue'}</button>
      </div>
      {project.description && <p className="muted" style={{ marginTop: -12, marginBottom: 32, maxWidth: 640 }}>{project.description}</p>}
      <div className="tabs">
        <a href={`#/p/${id}/board`} className={tab === 'board' ? 'on' : ''}>Board</a>
        <a href={`#/p/${id}/ideas`} className={tab === 'ideas' ? 'on' : ''}>Ideas</a>
      </div>
      {items && (
        <Kanban
          columns={kind === 'idea' ? IDEA_COLUMNS : ISSUE_COLUMNS}
          items={items}
          onOpen={(it) => setModal({ item: it })}
          onMove={move}
          onQuickAdd={quickAdd}
          menuFor={(it) => [
            { label: kind === 'idea' ? 'Edit idea…' : 'Edit issue…', onClick: () => setModal({ item: it }) },
            { label: 'Move to', items: (kind === 'idea' ? IDEA_COLUMNS : ISSUE_COLUMNS).filter((c) => c.id !== it.status).map((c) => ({ label: c.label, onClick: () => move(it.id, c.id, [...items.filter((x) => x.status === c.id).sort((a, b) => a.position - b.position).map((x) => x.id), it.id]) })) },
            ...(it.github_url ? [{ label: 'Open linked issue', onClick: () => window.open(it.github_url, '_blank', 'noopener,noreferrer') }] : []),
            'sep',
            { label: 'Delete', danger: true, confirm: true, onClick: () => api.del(`/api/${kind === 'idea' ? 'ideas' : 'issues'}/${it.id}`).then(() => setItems((c) => c.filter((x) => x.id !== it.id))).catch((e) => toast(e.message)) },
          ]}
          renderCard={(it) => kind === 'idea' ? <IdeaCard it={it} /> : <IssueCard it={it} />}
        />
      )}
      {modal && (
        <ItemModal
          kind={kind} project={project} item={modal.item} defaultStatus={modal.status}
          onClose={() => setModal(null)}
          onSaved={(it) => { upsert(it); setModal(null); }}
          onDeleted={(delId) => { setItems((c) => c.filter((x) => x.id !== delId)); setModal(null); }}
          onPromoted={() => { setModal(null); toast('Moved to the board backlog'); api.get(base).then(setItems); }}
        />
      )}
      {editing && <ProjectModal project={project} onClose={() => setEditing(false)} onSaved={(p) => { setProject(p); setEditing(false); }} onDeleted={() => { setEditing(false); go('/'); }} />}
    </div>
  );
}

export function IssueCard({ it }) {
  const overdue = it.due_date && it.status !== 'done' && it.due_date < todayStr();
  return (
    <>
      <div className="card-top"><span className={'dot t-' + it.type} title={typeLabel(it.type)} /><span className="key">#{it.number}</span><span>{typeLabel(it.type)}</span></div>
      <p className="card-title">{it.title}</p>
      {(it.priority !== 'none' || it.due_date || it.github_url) && (
        <div className="card-foot">
          {it.priority !== 'none' && <span className={'lvl-' + it.priority}>{levelLabel(it.priority)}</span>}
          {it.due_date && <span className={overdue ? 'overdue' : ''}>{relDate(it.due_date)}</span>}
          {it.github_url && <span title="Linked issue">{repoSite(it.github_url)} ↗</span>}
        </div>
      )}
    </>
  );
}
export function IdeaCard({ it }) {
  return (
    <>
      <p className="card-title" style={{ marginTop: 0 }}>{it.title}</p>
      {(it.urgency !== 'none' || it.github_url) && (
        <div className="card-foot">
          {it.urgency !== 'none' && <span className={'lvl-' + it.urgency}>{levelLabel(it.urgency)}</span>}
          {it.github_url && <span>{repoSite(it.github_url)} ↗</span>}
        </div>
      )}
    </>
  );
}

/* ======================= issue / idea modal ======================= */
function ItemModal({ kind, project, item, defaultStatus, onClose, onSaved, onDeleted, onPromoted }) {
  const isIssue = kind === 'issue';
  const [f, setF] = useState(() => ({
    title: item?.title || '', description: item?.description || '',
    status: item?.status || defaultStatus || (isIssue ? 'backlog' : 'idea'),
    type: item?.type || 'task',
    level: (isIssue ? item?.priority : item?.urgency) || 'none',
    due_date: item?.due_date || '', github_url: item?.github_url || '',
  }));
  const [error, setError] = useState('');
  const [sched, setSched] = useState({ date: todayStr(), time: '' });
  const [linked, setLinked] = useState([]);
  const [allNotes, setAllNotes] = useState(null); // opened by "Add existing note"
  const [nq, setNq] = useState('');
  const loadLinked = () => api.get(`/api/notes?issue_id=${item.id}`).then(setLinked).catch(() => {});
  useEffect(() => { if (item && isIssue) loadLinked(); }, [item, isIssue]); // eslint-disable-line
  const pickNote = async (n) => {
    try { await api.patch(`/api/notes/${n.id}`, { issue_id: item.id, project_id: project.id }); setAllNotes(null); setNq(''); toast(n.project_id === project.id ? 'Note added to this issue' : 'Note added to this issue and this project'); loadLinked(); }
    catch (err) { setError(err.message); }
  };
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const key = item && isIssue ? `#${item.number}` : '';

  const payload = () => isIssue
    ? { title: f.title, description: f.description, status: f.status, type: f.type, priority: f.level, due_date: f.due_date || null, github_url: f.github_url }
    : { title: f.title, description: f.description, status: f.status, urgency: f.level, github_url: f.github_url };

  async function save(e) {
    e.preventDefault(); setError('');
    try {
      const url = isIssue ? '/api/issues' : '/api/ideas';
      const saved = item ? await api.patch(`${url}/${item.id}`, payload())
        : await api.post(`/api/projects/${project.id}/${isIssue ? 'issues' : 'ideas'}`, payload());
      onSaved(saved);
    } catch (err) { setError(err.message); }
  }

  function openGithub() {
    if (!f.title.trim()) return setError('Add a title first');
    const meta = isIssue ? `${project.name}${key ? ' ' + key : ''} · ${typeLabel(f.type).toLowerCase()} · priority ${f.level}` : `${project.name} idea · urgency ${f.level}`;
    const body = `${f.description.trim()}${f.description.trim() ? '\n\n' : ''}---\n_From Kanso: ${meta}_`;
    const labels = isIssue ? ({ bug: 'bug', feature: 'enhancement', improvement: 'enhancement' }[f.type] || '') : '';
    window.open(newIssueUrl(project.github_repo, { title: f.title, body, labels }), '_blank', 'noopener,noreferrer');
    toast(`Opened ${repoSite(project.github_repo)}. Paste the new issue's address below to keep the link.`);
  }

  async function schedule() {
    try {
      await api.post('/api/events', { title: f.title, start_date: sched.date, start_time: sched.time || null, link_type: kind, link_id: item.id });
      toast(`Added to your calendar for ${relDate(sched.date)}`);
    } catch (err) { setError(err.message); }
  }

  async function newNote() {
    try {
      const n = await api.post('/api/notes', { title: `${key} ${f.title}`.trim().slice(0, 200), content: '', issue_id: item.id, project_id: project.id });
      go(`/notes/${n.id}`);
    } catch (err) { setError(err.message); }
  }
  const columns = isIssue ? ISSUE_COLUMNS : IDEA_COLUMNS;
  return (
    <Modal onClose={onClose} wide>
      <form onSubmit={save}>
        {key && <div className="muted small key" style={{ marginBottom: 10 }}>{key}</div>}
        <input className="title-input" autoFocus={!item} required maxLength={200} placeholder={isIssue ? 'Issue title' : 'Idea title'} value={f.title} onChange={(e) => set('title', e.target.value)} />
        <Field label="Description">
          <textarea className="textarea" maxLength={20000} placeholder="Add details…" value={f.description} onChange={(e) => set('description', e.target.value)} />
        </Field>
        <div className="row">
          {isIssue && <Field label="Type"><Select value={f.type} onChange={(v) => set('type', v)} options={ISSUE_TYPES} /></Field>}
          <Field label="Status"><Select value={f.status} onChange={(v) => set('status', v)} options={columns} /></Field>
          <Field label={isIssue ? 'Priority' : 'Urgency'}><Select value={f.level} onChange={(v) => set('level', v)} options={LEVELS} /></Field>
          {isIssue && <Field label="Due"><input className="input" type="date" value={f.due_date} onChange={(e) => set('due_date', e.target.value)} /></Field>}
        </div>
        <Field label="Issue link">
          <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
            <input className="input" type="url" placeholder="https://github.com/owner/repo/issues/12 (or GitLab, Gitea…)" value={f.github_url || ''} onChange={(e) => set('github_url', e.target.value)} />
            {f.github_url && /^https?:\/\//.test(f.github_url) && <a className="btn sm ghost" href={f.github_url} target="_blank" rel="noopener noreferrer">Open ↗</a>}
          </div>
        </Field>
        {item && isIssue && (
          <Field label="Notes for this issue">
            <div className="item-notes">
              {linked.map((n) => <a key={n.id} onClick={() => go(`/notes/${n.id}`)}>{n.title}<span>{new Date(n.updated_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span></a>)}
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button type="button" className="btn sm" onClick={newNote}>+ {linked.length ? 'New note' : 'Start a note'}</button>
                <button type="button" className="btn sm" onClick={() => (allNotes ? setAllNotes(null) : api.get('/api/notes?light').then(setAllNotes).catch((e) => setError(e.message)))}>Add existing note</button>
              </div>
              {allNotes && (
                <div className="picker" style={{ marginTop: 8 }}>
                  <input className="input" autoFocus placeholder="Search your notes…" value={nq} onChange={(e) => setNq(e.target.value)} />
                  <div className="picker-list" style={{ position: 'static', marginTop: 6 }}>
                    {allNotes.filter((n) => n.issue_id !== item.id && n.title.toLowerCase().includes(nq.trim().toLowerCase())).slice(0, 30).map((n) => (
                      <button type="button" key={n.id} onClick={() => pickNote(n)}><span>{n.title}</span>{n.project_id !== project.id && <span className="muted small">{n.project_id ? 'other project' : 'no project'}</span>}</button>
                    ))}
                    {allNotes.filter((n) => n.issue_id !== item.id).length === 0 && <div className="muted small" style={{ padding: 8 }}>No other notes yet</div>}
                  </div>
                </div>
              )}
            </div>
          </Field>
        )}
        {item && (
          <Field label="Put it on my calendar">
            <div style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
              <input className="input" type="date" style={{ width: 150 }} value={sched.date} onChange={(e) => setSched({ ...sched, date: e.target.value })} />
              <TimeField style={{ width: 130 }} value={sched.time} onChange={(v) => setSched({ ...sched, time: v })} />
              <button type="button" className="btn sm" onClick={schedule} disabled={!sched.date}>Add reminder</button>
            </div>
          </Field>
        )}
        <div className="error">{error}</div>
        <div className="modal-foot">
          <button className="btn primary">{item ? 'Save' : isIssue ? 'Create issue' : 'Create idea'}</button>
          <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
          {project.github_repo
            ? <button type="button" className="btn" onClick={openGithub}>Create issue on {repoSite(project.github_repo)} ↗</button>
            : <span className="muted small foot-hint">Add a repository address in project settings to create issues there</span>}
          {!isIssue && item && (
            <button type="button" className="btn" onClick={async () => { try { await api.post(`/api/ideas/${item.id}/promote`); onPromoted(); } catch (e) { setError(e.message); } }}>Move to board</button>
          )}
          <div className="spacer" />
          {item && <ConfirmButton label="Delete" onConfirm={async () => { try { await api.del(`/api/${isIssue ? 'issues' : 'ideas'}/${item.id}`); onDeleted(item.id); } catch (e) { setError(e.message); } }} />}
        </div>
      </form>
    </Modal>
  );
}
