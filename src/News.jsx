import { useEffect, useState } from 'react';
import { api } from './api.js';
import { LinkText, toast } from './ui.jsx';
import { fmtDate } from './util.js';

export default function NewsPage() {
  const [data, setData] = useState(null);
  useEffect(() => {
    api.get('/api/news').then((d) => {
      setData(d);
      api.post('/api/news/seen').then(() => window.dispatchEvent(new Event('kanso-news-seen'))).catch(() => {});
    }).catch((e) => toast(e.message));
  }, []);
  if (!data) return null;
  const seen = data.seen_at || '';
  return (
    <div className="page narrow">
      <div className="page-head"><h1>News</h1></div>
      {!data.items.length && <div className="empty">No news yet.</div>}
      {data.items.map((n) => (
        <article key={n.id} className="section card news-item">
          <div className="news-meta">
            {n.pinned ? <span className="tag-pill">Pinned</span> : null}
            {n.created_at > seen && <span className="tag-pill new">New</span>}
            <span className="muted small">{fmtDate(n.created_at)}{n.updated_at !== n.created_at ? ' · edited' : ''}</span>
          </div>
          <h3 className="news-title">{n.title}</h3>
          {n.body && <div className="news-body"><LinkText text={n.body} /></div>}
        </article>
      ))}
    </div>
  );
}
