import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { fmtTime } from './util.js';

export function Modal({ onClose, wide, className = '', children }) {
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [onClose]);
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={'modal' + (wide ? ' wide' : '') + (className ? ' ' + className : '')} role="dialog" aria-modal="true">{children}</div>
    </div>
  );
}

export function Field({ label, children }) {
  return <div className="field"><label>{label}</label>{children}</div>;
}

/* Our own dropdown (the browser's list can't be styled). Same props as before: value, onChange(id as string), options [{id,label}]. */
export function Select({ value, onChange, options: allOptions, className = '', style, 'aria-label': aria, disabled, search }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [hi, setHi] = useState(0);
  const [pos, setPos] = useState(null);
  const btn = useRef(null);
  const list = useRef(null);
  const qq = q.trim().toLowerCase().replace(/[\s_]+/g, ' ');
  const options = search && qq ? allOptions.filter((o) => String(o.label).toLowerCase().replace(/[\s_]+/g, ' ').includes(qq)) : allOptions;
  const sel = options.findIndex((o) => String(o.id) === String(value));
  const cur = allOptions.find((o) => String(o.id) === String(value));
  const close = () => setOpen(false);
  const choose = (o) => { close(); btn.current?.focus(); if (String(o.id) !== String(value)) onChange(String(o.id)); };
  const show = () => {
    if (disabled) return;
    const r = btn.current.getBoundingClientRect();
    const maxH = 300, below = innerHeight - r.bottom - 12, up = below < Math.min(maxH, allOptions.length * 38 + 12) && r.top > below;
    setPos({ left: r.left, minWidth: r.width, ...(up ? { bottom: innerHeight - r.top + 6, maxHeight: Math.min(maxH, r.top - 12) } : { top: r.bottom + 6, maxHeight: Math.min(maxH, below) }) });
    setQ(''); setHi(Math.max(0, allOptions.findIndex((o) => String(o.id) === String(value)))); setOpen(true);
  };
  useEffect(() => {
    if (!open) return;
    const away = (e) => { if (!list.current?.contains(e.target) && !btn.current?.contains(e.target)) close(); };
    const esc = () => close();
    document.addEventListener('mousedown', away); window.addEventListener('resize', esc); window.addEventListener('blur', esc);
    document.addEventListener('scroll', (e) => { if (!list.current?.contains(e.target)) close(); }, true);
    return () => { document.removeEventListener('mousedown', away); window.removeEventListener('resize', esc); window.removeEventListener('blur', esc); };
  }, [open]);
  useEffect(() => { if (open) list.current?.querySelector('.dd-item.hi')?.scrollIntoView({ block: 'nearest' }); }, [open, hi, q]);
  useEffect(() => { setHi(0); }, [q]);
  const key = (e) => {
    if (!open) { if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); show(); } return; }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setHi((h) => Math.min(options.length - 1, h + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setHi((h) => Math.max(0, h - 1)); }
    else if (e.key === 'Enter' || (e.key === ' ' && !search)) { e.preventDefault(); options[hi] && choose(options[hi]); }
    else if (e.key === 'Tab') close();
    else if (e.key.length === 1 && !search) { const i = options.findIndex((o) => String(o.label).toLowerCase().startsWith(e.key.toLowerCase())); if (i >= 0) setHi(i); }
  };
  return (
    <>
      <button type="button" ref={btn} className={'select ' + className} style={style} disabled={disabled} aria-label={aria} aria-haspopup="listbox" aria-expanded={open}
        onClick={() => (open ? close() : show())} onKeyDown={key}><span>{cur ? cur.label : ''}</span></button>
      {open && pos && createPortal(
        <div ref={list} className="dd" role="listbox" style={pos} onMouseDown={(e) => { if (e.target.tagName !== 'INPUT') e.preventDefault(); }}>
          {search && <input className="dd-search" autoFocus placeholder="Type to search…" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={key} />}
          {search && !options.length && <div className="dd-empty">No matches</div>}
          {options.map((o, i) => (
            <div key={o.id} role="option" aria-selected={i === sel} className={'dd-item' + (i === hi ? ' hi' : '') + (i === sel ? ' on' : '')}
              onMouseEnter={() => setHi(i)} onClick={() => choose(o)}>{o.label}</div>
          ))}
        </div>, document.body)}
    </>
  );
}

// Two-step destructive button: first click arms it, second click confirms.
export function ConfirmButton({ label, confirmLabel = 'Click again to confirm', onConfirm, className = 'btn ghost danger' }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => { if (!armed) return; const t = setTimeout(() => setArmed(false), 3500); return () => clearTimeout(t); }, [armed]);
  return (
    <button type="button" className={className + ' confirm-btn'} onClick={() => (armed ? onConfirm() : setArmed(true))}>
      {/* both labels take up space, so the button keeps its size and place when it switches */}
      <span className="cb-labels"><span className={armed ? 'off' : ''}>{label}</span><span className={armed ? '' : 'off'}>{confirmLabel}</span></span>
    </button>
  );
}

export const toast = (msg) => window.dispatchEvent(new CustomEvent('kanso-toast', { detail: msg }));
/* Notices: the same pill as a toast, but they stay until closed with ×, e.g. "can't reach the server"
   or "a Kanso update is available". notice({ id, text, action? }) shows or replaces one; clearNotice(id) removes it. */
export const notice = (n) => window.dispatchEvent(new CustomEvent('kanso-notice', { detail: n }));
export const clearNotice = (id) => window.dispatchEvent(new CustomEvent('kanso-notice-clear', { detail: id }));

export function Toaster() {
  const [msg, setMsg] = useState(null);
  const [out, setOut] = useState(false);
  const [notices, setNotices] = useState([]); // [{ id, text, action, onClose, out }]
  useEffect(() => {
    let t1, t2;
    const on = (e) => {
      setMsg(e.detail); setOut(false); clearTimeout(t1); clearTimeout(t2);
      t1 = setTimeout(() => { setOut(true); t2 = setTimeout(() => setMsg(null), 260); }, 2600);
    };
    const add = (e) => setNotices((l) => [...l.filter((n) => n.id !== e.detail.id), { ...e.detail, out: false }]);
    const clear = (e) => drop(e.detail, false);
    window.addEventListener('kanso-toast', on);
    window.addEventListener('kanso-notice', add);
    window.addEventListener('kanso-notice-clear', clear);
    return () => { window.removeEventListener('kanso-toast', on); window.removeEventListener('kanso-notice', add); window.removeEventListener('kanso-notice-clear', clear); clearTimeout(t1); clearTimeout(t2); };
  }, []);
  function drop(id, byUser) {
    setNotices((l) => {
      const n = l.find((x) => x.id === id);
      if (n && byUser && n.onClose) n.onClose();
      return l.map((x) => (x.id === id ? { ...x, out: true } : x));
    });
    setTimeout(() => setNotices((l) => l.filter((x) => x.id !== id || !x.out)), 260);
  }
  if (!msg && !notices.length) return null;
  return (
    <div className="toasts">
      {notices.map((n) => (
        <div key={n.id} className={'toast notice' + (n.out ? ' out' : '')} role="alert">
          <span>{n.text}</span>
          {n.action && <button type="button" className="notice-act" onClick={() => { n.action.onClick(); }}>{n.action.label}</button>}
          <button type="button" className="notice-x" aria-label="Close" title="Close" onClick={() => drop(n.id, true)}>×</button>
        </div>
      ))}
      {msg && <div className={'toast' + (out ? ' out' : '')} role="status">{msg}</div>}
    </div>
  );
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast('Copied'); }
  catch {
    const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast('Copied'); } catch { toast('Copy failed'); }
    ta.remove();
  }
}

/* A time box that understands "18:00", "1800", "6pm", "6:30 pm" and shows the time the way your clock setting says. Value is "HH:MM". */
export function parseTime(str) {
  const t = String(str || '').trim().toLowerCase().replace(/\./g, '');
  if (!t) return '';
  let m = /^(\d{1,2}):(\d{2})\s*(a|p|am|pm)?$/.exec(t) || /^(\d{1,2})()\s*(a|p|am|pm)$/.exec(t) || /^(\d{1,2})()()$/.exec(t);
  let h, mi;
  if (m) { h = Number(m[1]); mi = Number(m[2] || 0); }
  else if ((m = /^(\d{3,4})\s*(a|p|am|pm)?$/.exec(t))) { const d = m[1].padStart(4, '0'); h = Number(d.slice(0, 2)); mi = Number(d.slice(2)); m = [null, null, null, m[2]]; }
  else return null;
  const ap = m[3];
  if (ap) { if (h < 1 || h > 12) return null; if (ap[0] === 'p' && h < 12) h += 12; if (ap[0] === 'a' && h === 12) h = 0; }
  if (h > 23 || mi > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`;
}
export function TimeField({ value, onChange, disabled, style, placeholder = 'e.g. 18:00 or 6pm' }) {
  const [text, setText] = useState(value ? fmtTime(value) : '');
  const [focus, setFocus] = useState(false);
  useEffect(() => { if (!focus) setText(value ? fmtTime(value) : ''); }, [value, focus]);
  const commit = () => {
    setFocus(false);
    const v = parseTime(text);
    if (v === null) { toast('Time not understood. Try 18:00 or 6pm'); setText(value ? fmtTime(value) : ''); return; }
    onChange(v); setText(v ? fmtTime(v) : '');
  };
  return <input className="input" style={style} disabled={disabled} placeholder={placeholder} value={text} onFocus={() => setFocus(true)}
    onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }} />;
}

/* Color swatches plus a rainbow swatch that opens a full color picker. */
export function ColorPick({ colors, value, onChange }) {
  const custom = value && !colors.includes(value);
  return (
    <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
      {colors.map((c) => (
        <button type="button" key={c} aria-label={c} onClick={() => onChange(c)}
          style={{ width: 22, height: 22, borderRadius: '50%', background: c, border: value === c ? '2px solid var(--fg)' : '2px solid transparent', outlineOffset: 2, cursor: 'pointer', padding: 0 }} />
      ))}
      <label className="sw-custom" title="Pick any color" style={custom ? { background: value, borderColor: 'var(--fg)' } : undefined}>
        <input type="color" value={/^#[0-9a-f]{6}$/i.test(value || '') ? value : '#7b8cde'} onChange={(e) => onChange(e.target.value.toLowerCase())} aria-label="Custom color" />
      </label>
    </div>
  );
}

/* Plain text with http(s) links made clickable. Rendered as React text nodes, never as HTML. */
const URL_RE = /(https?:\/\/[^\s<>"')\]]+)/g;
export function LinkText({ text }) {
  const parts = String(text || '').split(URL_RE);
  return parts.map((p, i) => (i % 2 ? <a key={i} href={p} target="_blank" rel="noopener noreferrer">{p}</a> : p));
}

/* Drag to reorder a list. ids: the full order; onReorder(newIds) is called after a drop.
   axis 'y' for lists, 'x' for grids (before/after is decided by the pointer's side of the target). */
export function useReorder(ids, onReorder, axis = 'y') {
  const [drag, setDrag] = useState(null);
  const [over, setOver] = useState(null); // { id, after }
  const reset = () => { setDrag(null); setOver(null); };
  const itemProps = (id) => ({
    draggable: true,
    onDragStart: (e) => { setDrag(id); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(id)); },
    onDragEnd: reset,
    onDragOver: (e) => {
      if (drag == null) return;
      e.preventDefault();
      const r = e.currentTarget.getBoundingClientRect();
      const after = axis === 'x' ? e.clientX > r.left + r.width / 2 : e.clientY > r.top + r.height / 2;
      if (!over || over.id !== id || over.after !== after) setOver({ id, after });
    },
    onDrop: (e) => {
      if (drag == null) return;
      e.preventDefault();
      const next = ids.filter((x) => x !== drag);
      let i = next.indexOf(id);
      if (i >= 0 && drag !== id) {
        if (over?.after) i++;
        next.splice(i, 0, drag);
        if (next.join() !== ids.join()) onReorder(next);
      }
      reset();
    },
    'data-drop': drag != null && drag !== id && over?.id === id ? (over.after ? 'after' : 'before') : undefined,
    'data-dragging': drag === id ? '' : undefined,
  });
  return itemProps;
}
