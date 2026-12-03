import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/* Our own right-click menu. Items: { label, onClick, danger, disabled, confirm, items (submenu) } or 'sep'.
   Hold Shift while right-clicking to get the browser's own menu. */
let show = null;
export function openMenu(e, items) {
  if (e.shiftKey || !show) return;
  e.preventDefault(); e.stopPropagation();
  show({ x: e.clientX, y: e.clientY, items: typeof items === 'function' ? items() : items });
}

const isTextField = (el) => el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && /^(text|email|password|search|url|number|)$/i.test(el.type || '')));

function textItems(el) {
  const selected = el.selectionStart !== el.selectionEnd;
  const ro = el.readOnly || el.disabled;
  return [
    { label: 'Cut', disabled: !selected || ro, onClick: () => { el.focus(); document.execCommand('cut'); } },
    { label: 'Copy', disabled: !selected, onClick: () => { el.focus(); document.execCommand('copy'); } },
    { label: 'Paste', disabled: ro, onClick: async () => { try { const t = await navigator.clipboard.readText(); el.focus(); document.execCommand('insertText', false, t); } catch { /* clipboard blocked */ } } },
    'sep',
    { label: 'Select all', onClick: () => { el.focus(); el.select(); } },
  ];
}
const go = (h) => { location.hash = h; };
const genericItems = () => {
  const sel = window.getSelection()?.toString();
  return [
    ...(sel ? [{ label: 'Copy', onClick: () => document.execCommand('copy') }, 'sep'] : []),
    { label: 'Projects', onClick: () => go('#/') }, { label: 'Calendar', onClick: () => go('#/calendar') },
    { label: 'Notes', onClick: () => go('#/notes') }, { label: 'Settings', onClick: () => go('#/settings') },
    'sep', { label: 'Reload page', onClick: () => location.reload() },
  ];
};

export function ContextMenuHost() {
  const [m, setM] = useState(null);
  useEffect(() => {
    show = setM;
    const close = () => setM(null);
    const key = (e) => e.key === 'Escape' && close();
    // Anything that didn't open its own menu gets a sensible default instead of the browser's.
    const fallback = (e) => {
      if (e.defaultPrevented || e.shiftKey) return;
      const t = e.target;
      if (isTextField(t)) return openMenu(e, textItems(t));
      openMenu(e, genericItems);
    };
    document.addEventListener('contextmenu', fallback);
    document.addEventListener('keydown', key);
    window.addEventListener('blur', close); window.addEventListener('resize', close); window.addEventListener('scroll', close, true);
    return () => { show = null; document.removeEventListener('contextmenu', fallback); document.removeEventListener('keydown', key); window.removeEventListener('blur', close); window.removeEventListener('resize', close); window.removeEventListener('scroll', close, true); };
  }, []);
  if (!m) return null;
  return (
    <div className="ctx-overlay" onMouseDown={() => setM(null)} onContextMenu={(e) => { e.preventDefault(); setM(null); }}>
      <Menu x={m.x} y={m.y} items={m.items} close={() => setM(null)} />
    </div>
  );
}

function Menu({ x, y, items, close, sub }) {
  const ref = useRef(null);
  const [pos, setPos] = useState({ left: x, top: y });
  const [open, setOpen] = useState(null);
  const [armed, setArmed] = useState(null);
  useLayoutEffect(() => {
    const r = ref.current.getBoundingClientRect();
    let left = x, top = y;
    if (sub) { if (left + r.width > innerWidth - 8) left = sub.leftX - r.width; }
    else if (left + r.width > innerWidth - 8) left = Math.max(8, innerWidth - r.width - 8);
    if (top + r.height > innerHeight - 8) top = Math.max(8, innerHeight - r.height - 8);
    setPos({ left, top });
  }, [x, y, sub]);
  return (
    <div ref={ref} className="ctx" style={pos} role="menu" onMouseDown={(e) => { e.stopPropagation(); e.preventDefault(); }} onContextMenu={(e) => e.preventDefault()}>
      {items.map((it, i) => {
        if (it === 'sep') return <div key={i} className="ctx-sep" />;
        if (it.items) {
          return (
            <div key={i} className="ctx-sub" onMouseEnter={() => setOpen(i)} onMouseLeave={() => setOpen(null)}>
              <button className="ctx-item" disabled={it.disabled}>{it.label}<span className="ctx-arrow">›</span></button>
              {open === i && <SubMenu items={it.items} close={close} />}
            </div>
          );
        }
        return (
          <button key={i} className={'ctx-item' + (it.danger ? ' danger' : '')} disabled={it.disabled} role="menuitem"
            onMouseEnter={() => setOpen(null)}
            onClick={() => {
              if (it.confirm && armed !== i) { setArmed(i); return; }
              close(); it.onClick && it.onClick();
            }}>
            {it.confirm && armed === i ? 'Click again to confirm' : it.label}
          </button>
        );
      })}
    </div>
  );
}
function SubMenu({ items, close }) {
  const ref = useRef(null);
  const [flip, setFlip] = useState(false);
  useLayoutEffect(() => { const r = ref.current.getBoundingClientRect(); if (r.right > innerWidth - 8) setFlip(true); }, []);
  return (
    <div ref={ref} className={'ctx ctx-subpanel' + (flip ? ' flip' : '')} role="menu">
      {items.map((it, i) => it === 'sep' ? <div key={i} className="ctx-sep" /> : (
        <button key={i} className={'ctx-item' + (it.danger ? ' danger' : '')} disabled={it.disabled} onClick={() => { close(); it.onClick && it.onClick(); }}>{it.label}</button>
      ))}
    </div>
  );
}
