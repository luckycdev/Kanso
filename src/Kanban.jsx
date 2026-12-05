import { useState } from 'react';

const sortItems = (items) => [...items].sort((a, b) => a.position - b.position || a.id - b.id);

// Returns items with `ids` placed (in order) in column `status`.
export function applyReorder(items, status, ids) {
  const pos = new Map(ids.map((id, i) => [id, i + 1]));
  return items.map((it) => (pos.has(it.id) ? { ...it, status, position: pos.get(it.id) } : it));
}

import { openMenu } from './ContextMenu.jsx';

export default function Kanban({ columns, items, renderCard, onOpen, onMove, onQuickAdd, menuFor, readOnly }) {
  const [dragId, setDragId] = useState(null);
  const [overCol, setOverCol] = useState(null);
  const [overCard, setOverCard] = useState(null); // { id, after }
  const [adding, setAdding] = useState(null);
  const [draft, setDraft] = useState('');

  const reset = () => { setDragId(null); setOverCol(null); setOverCard(null); };

  function drop(colId) {
    if (dragId == null) return reset();
    const ids = sortItems(items.filter((i) => i.status === colId && i.id !== dragId)).map((i) => i.id);
    let at = ids.length;
    if (overCard && overCard.id !== dragId) {
      const idx = ids.indexOf(overCard.id);
      if (idx >= 0) at = overCard.after ? idx + 1 : idx;
    }
    ids.splice(at, 0, dragId);
    onMove(dragId, colId, ids);
    reset();
  }

  async function submitQuick(e, colId) {
    if (e.key === 'Escape') { setAdding(null); setDraft(''); }
    if (e.key === 'Enter' && draft.trim()) {
      const t = draft.trim(); setDraft('');
      await onQuickAdd(colId, t);
    }
  }

  return (
    <div className="kanban">
      {columns.map((col) => {
        const list = sortItems(items.filter((i) => i.status === col.id));
        return (
          <section
            key={col.id}
            className={'col s-' + col.id + (overCol === col.id && dragId != null ? ' over' : '')}
            onDragOver={(e) => { if (dragId == null) return; e.preventDefault(); setOverCol(col.id); }}
            onDrop={(e) => { e.preventDefault(); drop(col.id); }}
          >
            <div className="col-head">
              <span className="dot" /><h2>{col.label}</h2><span className="count">{list.length}</span>
              {!readOnly && <button className="col-add" title={`Add to ${col.label}`} onClick={() => { setAdding(col.id); setDraft(''); }}>+</button>}
            </div>
            {adding === col.id && (
              <input className="quick" autoFocus placeholder="Title, then Enter" value={draft} maxLength={200}
                onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => submitQuick(e, col.id)}
                onBlur={() => { if (!draft.trim()) setAdding(null); }} />
            )}
            {list.map((it) => (
              <div
                key={it.id}
                className={'card' + (dragId === it.id ? ' drag' : '') + (overCard && overCard.id === it.id && !overCard.after && dragId !== it.id ? ' drop-before' : '')}
                draggable={!readOnly}
                onDragStart={(e) => { setDragId(it.id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(it.id)); }}
                onDragEnd={reset}
                onDragOver={(e) => {
                  if (dragId == null) return;
                  const r = e.currentTarget.getBoundingClientRect();
                  setOverCard({ id: it.id, after: e.clientY > r.top + r.height / 2 });
                }}
                onClick={() => onOpen(it)}
                onContextMenu={menuFor ? (e) => openMenu(e, () => menuFor(it)) : undefined}
                tabIndex={0}
                onKeyDown={(e) => e.key === 'Enter' && onOpen(it)}
              >
                {renderCard(it)}
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}
