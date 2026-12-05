import { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';
import { ConfirmButton, toast } from './ui.jsx';
import { daysSince, fmtBytes, go, setPageName } from './util.js';

export default function TrashPage() {
  const [t, setT] = useState(null);
  const load = useCallback(() => api.get('/api/trash').then(setT).catch((e) => toast(e.message)), []);
  useEffect(() => { load(); setPageName('Recently deleted'); }, [load]);
  const act = async (fn, msg) => { try { await fn(); toast(msg); load(); } catch (e) { toast(e.message); } };
  if (!t) return null;
  const left = (iso) => { const d = t.days - daysSince(iso); return d <= 1 ? 'removed within a day' : `removed in ${d} days`; };
  const empty = !t.notes.length && !t.projects.length;
  return (
    <div className="page narrow">
      <div className="page-head">
        <h1>Recently deleted</h1>
        <span className="spacer" />
        {!empty && <ConfirmButton label="Delete all forever" confirmLabel="Delete everything here forever?" onConfirm={() => act(() => api.del('/api/trash'), 'Deleted forever')} />}
      </div>
      <p className="muted small trash-info">
        Deleted notes and projects stay here for {t.days} days, then they're removed for good. Restoring brings back everything that was linked to them.
        {' '}Using {fmtBytes(t.bytes)} of {fmtBytes(t.maxBytes)}; when it's full the oldest items are removed first.
      </p>
      {empty && <div className="empty">Nothing here.</div>}
      {t.projects.length > 0 && (
        <div className="section">
          <h2 className="trash-h">Projects</h2>
          {t.projects.map((p) => (
            <div key={p.id} className="trash-row">
              <span className="dot" style={{ background: p.color }} />
              <div className="trash-main">
                <div className="trash-title">{p.name}</div>
                <div className="muted small">{p.issues} issues · {p.ideas} ideas{p.notes ? ` · ${p.notes} notes tagged` : ''} · deleted {daysSince(p.deleted_at) === 0 ? 'today' : `${daysSince(p.deleted_at)} days ago`}, {left(p.deleted_at)}</div>
              </div>
              <button className="btn sm" onClick={() => act(() => api.post(`/api/trash/projects/${p.id}/restore`), 'Project restored')}>Restore</button>
              <ConfirmButton label="Delete forever" confirmLabel="Sure?" className="btn ghost sm danger" onConfirm={() => act(() => api.del(`/api/trash/projects/${p.id}`), 'Deleted forever')} />
            </div>
          ))}
        </div>
      )}
      {t.notes.length > 0 && (
        <div className="section">
          <h2 className="trash-h">Notes</h2>
          {t.notes.map((n) => (
            <div key={n.id} className="trash-row">
              <div className="trash-main">
                <div className="trash-title">{n.title}</div>
                <div className="muted small">{n.project_name ? `${n.project_name} · ` : ''}deleted {daysSince(n.deleted_at) === 0 ? 'today' : `${daysSince(n.deleted_at)} days ago`}, {left(n.deleted_at)}</div>
              </div>
              <button className="btn sm" onClick={() => act(async () => { await api.post(`/api/trash/notes/${n.id}/restore`); }, 'Note restored')}>Restore</button>
              <ConfirmButton label="Delete forever" confirmLabel="Sure?" className="btn ghost sm danger" onConfirm={() => act(() => api.del(`/api/trash/notes/${n.id}`), 'Deleted forever')} />
            </div>
          ))}
        </div>
      )}
      <p className="small"><a href="#/notes" onClick={(e) => { e.preventDefault(); go('/notes'); }}>Back to notes</a></p>
    </div>
  );
}
