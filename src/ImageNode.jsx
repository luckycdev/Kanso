import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Image from '@tiptap/extension-image';
import { NodeViewWrapper, ReactNodeViewRenderer } from '@tiptap/react';
import { bakeImage, drawTransformed, loadImg, trimTransparent } from './imageTools.js';
import { openMenu } from './ContextMenu.jsx';
import { toast } from './ui.jsx';

const UUID_SRC = /^\/api\/images\/[0-9a-f-]{36}(#.*)?$/;
const ALIGNS = ['inline', 'left', 'center', 'right'];

/* Images live inside the text (like Google Docs), so you can type left and right of them.
   Size and alignment are stored in the markdown as a fragment: ![](/api/images/<uuid>#w=320&a=left) */
export const SafeImage = Image.extend({
  inline: true,
  group: 'inline',
  draggable: true,
  addAttributes() {
    return {
      src: { default: null }, alt: { default: null }, title: { default: null },
      width: { default: null }, align: { default: 'inline' },
    };
  },
  parseHTML() {
    return [{
      tag: 'img[src^="/api/images/"]',
      getAttrs: (el) => {
        const raw = el.getAttribute('src') || '';
        if (!UUID_SRC.test(raw)) return false;
        const [src, frag = ''] = raw.split('#');
        const p = new URLSearchParams(frag);
        const w = parseInt(p.get('w'), 10), a = p.get('a');
        return { src, alt: el.getAttribute('alt'), width: w > 0 && w < 5000 ? w : null, align: ALIGNS.includes(a) ? a : 'inline' };
      },
    }];
  },
  renderHTML({ node }) {
    const { src, alt, width, align } = node.attrs;
    const style = [width ? `width:${width}px` : '', align === 'left' ? 'float:left;margin:0 14px 8px 0' : align === 'right' ? 'float:right;margin:0 0 8px 14px' : align === 'center' ? 'display:block;margin:8px auto' : ''].filter(Boolean).join(';');
    return ['img', { src, alt: alt || null, ...(style ? { style } : {}) }];
  },
  addStorage() {
    return {
      markdown: {
        serialize(state, node) {
          const { src, alt, width, align } = node.attrs;
          const p = [];
          if (width) p.push(`w=${Math.round(width)}`);
          if (align && align !== 'inline') p.push(`a=${align}`);
          state.write(`![${state.esc(alt || '')}](${src}${p.length ? '#' + p.join('&') : ''})`);
        },
        parse: {},
      },
    };
  },
  addNodeView() { return ReactNodeViewRenderer(ImageView, { stopEvent: ({ event }) => !!(event.target.closest && event.target.closest('.h, .img-bar')) }); },
});

function ImageView({ node, updateAttributes: rawUpdate, deleteNode, selected, editor, getPos }) {
  const { src, width, align, alt } = node.attrs;
  const imgRef = useRef(null);
  const [live, setLive] = useState(null); // width while dragging a handle
  const [editing, setEditing] = useState(false);
  const w = live ?? width;
  // Changing attributes replaces the node, which drops the selection; put it back so the toolbar stays.
  const updateAttributes = (a) => { rawUpdate(a); setTimeout(() => { try { editor.commands.setNodeSelection(getPos()); } catch { /* gone */ } }, 0); };

  const startResize = (e, west) => {
    e.preventDefault(); e.stopPropagation();
    const x0 = e.clientX, w0 = imgRef.current.offsetWidth;
    const max = Math.max(80, (imgRef.current.closest('.prose')?.clientWidth || 800));
    let last = w0;
    const move = (ev) => { last = Math.round(Math.min(max, Math.max(40, w0 + (west ? x0 - ev.clientX : ev.clientX - x0)))); setLive(last); };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); setLive(null); updateAttributes({ width: last }); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };
  const select = () => { try { editor.commands.setNodeSelection(getPos()); } catch { /* gone */ } };
  const size = (px) => updateAttributes({ width: px });
  const menu = (e) => {
    select();
    openMenu(e, [
      { label: 'Edit image (crop, rotate)…', onClick: () => setEditing(true) },
      { label: 'Size', items: [{ label: 'Small', onClick: () => size(160) }, { label: 'Medium', onClick: () => size(320) }, { label: 'Large', onClick: () => size(560) }, { label: 'Original size', onClick: () => size(null) }] },
      { label: 'Wrap text', items: [{ label: 'In line with text', onClick: () => updateAttributes({ align: 'inline' }) }, { label: 'Left, text on the right', onClick: () => updateAttributes({ align: 'left' }) }, { label: 'Centered', onClick: () => updateAttributes({ align: 'center' }) }, { label: 'Right, text on the left', onClick: () => updateAttributes({ align: 'right' }) }] },
      'sep',
      { label: 'Copy image address', onClick: () => navigator.clipboard?.writeText(location.origin + src).catch(() => {}) },
      { label: 'Delete image', danger: true, onClick: () => deleteNode() },
    ]);
  };

  return (
    <NodeViewWrapper as="span" className={`img-wrap a-${align}${selected ? ' sel' : ''}`} onContextMenu={menu}>
      <img ref={imgRef} src={src} alt={alt || ''} data-drag-handle draggable={false} style={w ? { width: w } : undefined} onClick={select} />
      {selected && (
        <>
          {['nw', 'ne', 'sw', 'se'].map((c) => <i key={c} className={`h h-${c}`} onPointerDown={(e) => startResize(e, c.endsWith('w'))} />)}
          <span className="img-bar" contentEditable={false} onMouseDown={(e) => e.preventDefault()}>
            {[['S', 160], ['M', 320], ['L', 560], ['Full', null]].map(([l, px]) => <button key={l} type="button" title={px ? `${px}px wide` : 'Original size'} onClick={() => size(px)}>{l}</button>)}
            <span className="sep" />
            {[['inline', 'In line with text', '▭'], ['left', 'Float left (text wraps on the right)', '◧'], ['center', 'Centered', '▣'], ['right', 'Float right (text wraps on the left)', '◨']].map(([a, t, g]) => <button key={a} type="button" title={t} className={align === a ? 'on' : ''} onClick={() => updateAttributes({ align: a })}>{g}</button>)}
            <span className="sep" />
            <button type="button" onClick={() => setEditing(true)}>Edit</button>
            <button type="button" title="Delete image" className="danger" onClick={() => deleteNode()}>✕</button>
          </span>
        </>
      )}
      {editing && createPortal(<ImageEditor src={src} onClose={() => setEditing(false)} onDone={(url) => { updateAttributes({ src: url }); setEditing(false); }} />, document.body)}
    </NodeViewWrapper>
  );
}

const ASPECTS = [['Free', null], ['1:1', 1], ['4:3', 4 / 3], ['3:2', 3 / 2], ['16:9', 16 / 9]];

/* Crop / rotate / flip. The result is baked into a NEW image file; the old one is removed by the server after 24 hours,
   so Ctrl+Z still brings it back. */
function ImageEditor({ src, onClose, onDone }) {
  const [img, setImg] = useState(null);
  const [angle, setAngle] = useState(0);
  const [flipH, setFlipH] = useState(false);
  const [flipV, setFlipV] = useState(false);
  const [aspect, setAspect] = useState(null);
  const [crop, setCrop] = useState({ x: 0, y: 0, w: 1, h: 1 });
  const [busy, setBusy] = useState(false);
  const cvRef = useRef(null);
  const boxRef = useRef(null);

  useEffect(() => { loadImg(src).then((i) => setImg(trimTransparent(i))).catch((e) => { toast(e.message); onClose(); }); }, [src]); // eslint-disable-line
  useEffect(() => {
    if (!img || !cvRef.current) return;
    const cv = drawTransformed(img, { angle, flipH, flipV, maxDim: 640 });
    const c = cvRef.current; c.width = cv.width; c.height = cv.height;
    const k = Math.min(1, 360 / cv.height, 640 / cv.width); c.style.width = `${Math.round(cv.width * k)}px`; c.style.height = `${Math.round(cv.height * k)}px`;
    c.getContext('2d').drawImage(cv, 0, 0);
  }, [img, angle, flipH, flipV]);
  useEffect(() => { setCrop({ x: 0, y: 0, w: 1, h: 1 }); }, [angle, flipH, flipV]);
  useEffect(() => {
    const k = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [onClose]);

  const applyAspect = (r) => {
    setAspect(r);
    if (!r || !cvRef.current) return;
    const W = cvRef.current.width, H = cvRef.current.height;
    let w = W, h = W / r; if (h > H) { h = H; w = H * r; }
    setCrop({ x: (W - w) / 2 / W, y: (H - h) / 2 / H, w: w / W, h: h / H });
  };

  const drag = (e, mode) => {
    e.preventDefault(); e.stopPropagation();
    const r = boxRef.current.getBoundingClientRect(), W = r.width, H = r.height;
    const start = { x: crop.x * W, y: crop.y * H, w: crop.w * W, h: crop.h * H };
    const x0 = e.clientX, y0 = e.clientY;
    const move = (ev) => {
      const dx = ev.clientX - x0, dy = ev.clientY - y0;
      let { x, y, w, h } = start;
      if (mode === 'move') { x = Math.min(W - w, Math.max(0, x + dx)); y = Math.min(H - h, Math.max(0, y + dy)); }
      else {
        const west = mode.includes('w'), north = mode.includes('n');
        const ox = west ? start.x + start.w : start.x, oy = north ? start.y + start.h : start.y; // fixed corner
        const px = Math.min(W, Math.max(0, (west ? start.x : start.x + start.w) + dx)), py = Math.min(H, Math.max(0, (north ? start.y : start.y + start.h) + dy));
        w = Math.max(20, Math.abs(px - ox)); h = Math.max(20, Math.abs(py - oy));
        if (aspect) {
          h = w / aspect;
          const maxH = north ? oy : H - oy, maxW = west ? ox : W - ox;
          if (h > maxH) { h = maxH; w = h * aspect; }
          if (w > maxW) { w = maxW; h = w / aspect; }
        }
        x = west ? ox - w : ox; y = north ? oy - h : oy;
      }
      setCrop({ x: x / W, y: y / H, w: w / W, h: h / H });
    };
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
    window.addEventListener('pointermove', move); window.addEventListener('pointerup', up);
  };

  const changed = angle !== 0 || flipH || flipV || crop.w < 0.999 || crop.h < 0.999 || crop.x > 0.001 || crop.y > 0.001;
  const save = async () => {
    setBusy(true);
    try { onDone(await bakeImage(src, { angle, flipH, flipV }, crop.w < 0.999 || crop.h < 0.999 ? crop : null)); }
    catch (e) { toast(e.message); setBusy(false); }
  };
  const rot = (d) => setAngle((a) => { let n = a + d; if (n > 180) n -= 360; if (n < -180) n += 360; return n; });

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal wide img-editor" onMouseDown={(e) => e.stopPropagation()} onContextMenu={(e) => e.stopPropagation()}>
        <h3 className="modal-title">Edit image</h3>
        <div className="ie-stage">
          {!img && <span className="muted">Loading…</span>}
          <div ref={boxRef} className="ie-box" style={{ display: img ? 'inline-block' : 'none' }}>
            <canvas ref={cvRef} />
            <div className="ie-shade" />
            <div className="ie-crop" style={{ left: `${crop.x * 100}%`, top: `${crop.y * 100}%`, width: `${crop.w * 100}%`, height: `${crop.h * 100}%` }} onPointerDown={(e) => drag(e, 'move')}>
              {['nw', 'ne', 'sw', 'se'].map((c) => <i key={c} className={`h h-${c}`} onPointerDown={(e) => drag(e, c)} />)}
            </div>
          </div>
        </div>
        <div className="ie-tools">
          <button className="btn sm" onClick={() => rot(-90)}>⟲ 90°</button>
          <button className="btn sm" onClick={() => rot(90)}>⟳ 90°</button>
          <button className="btn sm" onClick={() => setFlipH((v) => !v)}>Flip ↔</button>
          <button className="btn sm" onClick={() => setFlipV((v) => !v)}>Flip ↕</button>
          <label className="ie-angle">Angle <input type="range" min="-180" max="180" value={angle} onChange={(e) => setAngle(Number(e.target.value))} /> <span>{angle}°</span></label>
        </div>
        <div className="ie-tools">
          <span className="muted small">Crop shape</span>
          {ASPECTS.map(([l, r]) => <button key={l} className={'btn sm' + (aspect === r ? ' primary' : '')} onClick={() => applyAspect(r)}>{l}</button>)}
          <button className="btn sm ghost" onClick={() => { setAspect(null); setCrop({ x: 0, y: 0, w: 1, h: 1 }); setAngle(0); setFlipH(false); setFlipV(false); }}>Reset</button>
        </div>
        <p className="muted small" style={{ margin: '8px 0 0' }}>Saving swaps in an edited copy. The old picture is deleted from the server 24 hours after it is no longer used in any note (undo works until then).</p>
        <div className="modal-foot">
          <div className="spacer" />
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={!changed || busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </div>
  );
}
