import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useEditor, EditorContent, BubbleMenu } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Link from '@tiptap/extension-link';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Placeholder from '@tiptap/extension-placeholder';
import { SafeImage } from './ImageNode.jsx';
import { openMenu } from './ContextMenu.jsx';
import { uploadImage } from './imageTools.js';
import { Extension, Mark, wrappingInputRule } from '@tiptap/core';
import BulletList from '@tiptap/extension-bullet-list';
import OrderedList from '@tiptap/extension-ordered-list';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { Markdown } from 'tiptap-markdown';
import { api } from './api.js';
import { ConfirmButton, Select, toast, useReorder } from './ui.jsx';
import { go, setPageName } from './util.js';
import { exportNote } from './exportNote.js';

const fmtDate = (iso) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
const snippet = (c) => c.replace(/!\[[^\]]*\]\([^)]*\)/g, '[image]').replace(/\{\/?[ch](?::#[0-9a-fA-F]{6})?\}/g, '').replace(/[#>*_`\[\]\\+-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);
// The markdown serializer escapes brackets; keep [[wiki links]] readable in the stored text.
// Checklist items are stored with "+" so a checklist right after a "-" list stays its own list
// (with the same marker, markdown merges them and the checklist came back with an empty box on top).
const plusTasks = (md) => (md || '').replace(/^([ \t]*)[-*+] \[([ xX])\] /gm, '$1+ [$2] ');
const tightTasks = (md) => plusTasks(md).replace(/(^[ \t]*\+ \[[ xX]\] [^\n]*)\n\n(?=[ \t]*\+ \[[ xX]\] )/gm, '$1\n');
const unescapeWiki = (md) => tightTasks(md).replace(/\\\[\\\[([\s\S]*?)\\\]\\\]/g, (_m, inner) => `[[${inner.replace(/\\([_*~`\\])/g, '$1')}]]`);

/* Put an uploaded image where the cursor was when you pasted (or where you dropped it). The spot is
   remembered before the upload starts and mapped through any edits made while it uploads. On an empty
   line or at the very start of one the image floats left so text wraps beside it; anywhere else it
   sits inline, right at the cursor. */
async function insertUploaded(editor, file, at) {
  const startPos = at ?? editor.state.selection.from;
  const track = { pos: startPos };
  const onTr = ({ transaction }) => { if (transaction.docChanged) track.pos = transaction.mapping.map(track.pos); };
  editor.on('transaction', onTr);
  try {
    const url = await uploadImage(file);
    const pos = Math.min(track.pos, editor.state.doc.content.size);
    const $p = editor.state.doc.resolve(pos);
    const align = $p.parentOffset === 0 ? 'left' : 'inline';
    editor.chain().focus().insertContentAt(pos, { type: 'image', attrs: { src: url, align } }).run();
  } finally { editor.off('transaction', onTr); }
}
const dropPos = (view, ev) => view.posAtCoords({ left: ev.clientX, top: ev.clientY })?.pos;

/* Lists. "* " makes dots (disc, circle, square, repeating), "- " makes hyphens at every level,
   "a. " makes letters (A, then a, then A...). Stored as markdown: "*" dots, "-" hyphens, "1)" letters. */
const Bullets = BulletList.extend({
  addAttributes() {
    return { dash: { default: false, parseHTML: (el) => el.getAttribute('data-style') === 'dash', renderHTML: (a) => (a.dash ? { 'data-style': 'dash' } : {}) } };
  },
  addInputRules() {
    return [
      wrappingInputRule({ find: /^\s*([*+])\s$/, type: this.type, joinPredicate: (_m, node) => !node.attrs.dash }),
      wrappingInputRule({ find: /^\s*(-)\s$/, type: this.type, getAttributes: () => ({ dash: true }), joinPredicate: (_m, node) => !!node.attrs.dash }),
    ];
  },
  addStorage() {
    return {
      markdown: {
        serialize(state, node) { state.renderList(node, '  ', () => (node.attrs.dash ? '-' : '*') + ' '); },
        parse: {
          setup(md) {
            md.core.ruler.push('kanso_lists', (s) => {
              for (const t of s.tokens) {
                if (t.type === 'bullet_list_open') t.attrSet('data-style', t.markup === '-' ? 'dash' : 'dot');
                if (t.type === 'ordered_list_open' && t.markup === ')') t.attrSet('data-style', 'alpha');
              }
            });
          },
        },
      },
    };
  },
});
const Ordered = OrderedList.extend({
  addAttributes() {
    return { ...this.parent?.(), alpha: { default: false, parseHTML: (el) => el.getAttribute('data-style') === 'alpha', renderHTML: (a) => (a.alpha ? { 'data-style': 'alpha' } : {}) } };
  },
  addInputRules() {
    return [
      wrappingInputRule({ find: /^(\d+)\.\s$/, type: this.type, getAttributes: (m) => ({ start: +m[1] }), joinPredicate: (m, node) => !node.attrs.alpha && node.childCount + node.attrs.start === +m[1] }),
      wrappingInputRule({ find: /^\s*[aA]\.\s$/, type: this.type, getAttributes: () => ({ alpha: true }), joinPredicate: (_m, node) => !!node.attrs.alpha }),
    ];
  },
  addStorage() {
    return {
      markdown: {
        serialize(state, node) {
          const start = node.attrs.start || 1, maxW = String(start + node.childCount - 1).length, space = state.repeat(' ', maxW + 2);
          state.renderList(node, space, (i) => { const n = String(start + i); return state.repeat(' ', maxW - n.length) + n + (node.attrs.alpha ? ') ' : '. '); });
        },
        parse: {},
      },
    };
  },
});

// Indenting a list item makes a fresh nested list. Keep its style the same as the list around it.
const ListInherit = Extension.create({
  name: 'listInherit',
  addProseMirrorPlugins() {
    return [new Plugin({
      key: new PluginKey('listInherit'),
      appendTransaction(trs, _old, state) {
        if (!trs.some((t) => t.docChanged)) return null;
        const tr = state.tr; let changed = false;
        state.doc.descendants((node, pos) => {
          const key = node.type.name === 'bulletList' ? 'dash' : node.type.name === 'orderedList' ? 'alpha' : null;
          if (!key) return;
          const $p = state.doc.resolve(pos);
          for (let d = $p.depth; d > 0; d--) {
            const a = $p.node(d);
            if (a.type === node.type) {
              if (!!a.attrs[key] !== !!node.attrs[key]) { tr.setNodeMarkup(pos, undefined, { ...node.attrs, [key]: a.attrs[key] }); changed = true; }
              break;
            }
          }
        });
        return changed ? tr : null;
      },
    })];
  },
});

/* Text color and highlight. Colors must be plain #rrggbb so nothing else can sneak in.
   Stored as {c:#hex}text{/c} and {h:#hex}text{/h}. */
const hexOk = (v) => /^#[0-9a-fA-F]{6}$/.test(v || '');
function colorMark(name, tag, attr, styleOf, key) {
  return Mark.create({
    name,
    addAttributes() {
      return { color: { default: null, parseHTML: (el) => (hexOk(el.getAttribute(attr)) ? el.getAttribute(attr) : null), renderHTML: (a) => (hexOk(a.color) ? { [attr]: a.color, style: styleOf(a.color) } : {}) } };
    },
    parseHTML() { return [{ tag: `${tag}[${attr}]`, getAttrs: (el) => (hexOk(el.getAttribute(attr)) ? null : false) }]; },
    renderHTML({ HTMLAttributes }) { return [tag, HTMLAttributes, 0]; },
    addStorage() {
      return {
        markdown: {
          serialize: { open: (_s, mark) => `{${key}:${mark.attrs.color}}`, close: `{/${key}}`, mixable: true, expelEnclosingWhitespace: true },
          parse: {
            setup(md) {
              md.inline.ruler.before('emphasis', 'kanso_' + key, (state, silent) => {
                const pos = state.pos, src = state.src;
                if (src.charCodeAt(pos) !== 0x7b) return false;
                const m = new RegExp(`^\\{${key}:(#[0-9a-fA-F]{6})\\}`).exec(src.slice(pos, pos + 12));
                if (!m) return false;
                const close = `{/${key}}`, end = src.indexOf(close, pos + m[0].length);
                if (end < 0) return false;
                if (!silent) {
                  const o = state.push('html_inline', '', 0); o.content = `<${tag} ${attr}="${m[1]}">`;
                  const oldMax = state.posMax; state.pos = pos + m[0].length; state.posMax = end;
                  state.md.inline.tokenize(state);
                  state.posMax = oldMax;
                  const c = state.push('html_inline', '', 0); c.content = `</${tag}>`;
                }
                state.pos = end + close.length;
                return true;
              });
            },
          },
        },
      };
    },
  });
}
const TextColor = colorMark('textColor', 'span', 'data-color', (c) => `color:${c}`, 'c');
const Highlight = colorMark('highlight', 'mark', 'data-hl', (c) => `background-color:${c}`, 'h');
// Underline: markdown has none, so it is stored as {u}…{/u} (like the color marks). Ctrl/Cmd+U.
const Underline = Mark.create({
  name: 'underline',
  parseHTML() { return [{ tag: 'u' }, { style: 'text-decoration', getAttrs: (v) => (/underline/.test(v) ? null : false) }]; },
  renderHTML() { return ['u', 0]; },
  addCommands() { return { toggleUnderline: () => ({ commands }) => commands.toggleMark(this.name) }; },
  addKeyboardShortcuts() { return { 'Mod-u': () => this.editor.commands.toggleUnderline(), 'Mod-U': () => this.editor.commands.toggleUnderline() }; },
  addStorage() {
    return {
      markdown: {
        serialize: { open: '{u}', close: '{/u}', mixable: true, expelEnclosingWhitespace: true },
        parse: {
          setup(md) {
            md.inline.ruler.before('emphasis', 'kanso_u', (state, silent) => {
              const pos = state.pos, src = state.src;
              if (!src.startsWith('{u}', pos)) return false;
              const end = src.indexOf('{/u}', pos + 3);
              if (end < 0) return false;
              if (!silent) {
                state.push('html_inline', '', 0).content = '<u>';
                const oldMax = state.posMax; state.pos = pos + 3; state.posMax = end;
                state.md.inline.tokenize(state);
                state.posMax = oldMax;
                state.push('html_inline', '', 0).content = '</u>';
              }
              state.pos = end + 4;
              return true;
            });
          },
        },
      },
    };
  },
});
// Extra strikethrough shortcut (Ctrl+Shift+S is taken by some browsers, e.g. Firefox screenshots).
const StrikeKeys = Extension.create({
  name: 'strikeKeys',
  addKeyboardShortcuts() { return { 'Mod-Shift-x': () => this.editor.commands.toggleStrike(), 'Mod-Shift-X': () => this.editor.commands.toggleStrike() }; },
});
const TEXT_COLORS = ['#d9573f', '#d9822b', '#b8962e', '#3f9f6b', '#3f86c9', '#8a63c9', '#c75b8f', '#8a857c'];
const HL_COLORS = ['#ffe58a', '#f9c9a0', '#f6c4d4', '#cbe8c8', '#bcd8f5', '#dccbf2', '#d9d5cc'];

// Pasted or typed HTML can only create http(s)/mailto links and images that came from our own uploads.
const SafeLink = Link.extend({
  parseHTML() { return [{ tag: 'a[href]', getAttrs: (el) => (/^(https?:|mailto:)/i.test(el.getAttribute('href') || '') ? null : false) }]; },
});
const LinkIcon = () => (
  <svg width="18" height="18" viewBox="0 0 1200 1200" fill="none" stroke="currentColor" strokeWidth="100" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ display: 'block' }}>
    <path d="M425 375 H325 A225 225 0 0 0 325 825 H425" /><path d="M775 375 H875 A225 225 0 0 1 875 825 H775" /><path d="M300 600 H900" />
  </svg>
);
const StrikeIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ display: 'block' }}>
    <path d="M17 7.5C16.4 5.6 14.5 4.5 12 4.5c-2.8 0-4.8 1.4-4.8 3.4 0 1.6 1.2 2.5 3 3" /><path d="M7 16.5c.6 1.9 2.5 3 5 3 3 0 5-1.4 5-3.5 0-1.1-.5-1.9-1.4-2.5" /><path d="M3 12h18" strokeWidth="2.8" />
  </svg>
);

/* [[Wiki links]]: highlighted while you type; Ctrl/Cmd+click opens (or creates) the note. */
const WikiLinks = Extension.create({
  name: 'wikiLinks',
  addOptions() { return { exists: () => true, open: () => {} }; },
  addProseMirrorPlugins() {
    const opts = this.options;
    return [new Plugin({
      key: new PluginKey('wikiLinks'),
      props: {
        decorations(state) {
          const decos = [];
          state.doc.descendants((node, pos) => {
            if (!node.isText) return;
            const re = /\[\[([^\[\]\n]+?)\]\]/g; let m;
            while ((m = re.exec(node.text))) {
              const target = m[1].split('|')[0].trim();
              decos.push(Decoration.inline(pos + m.index, pos + m.index + m[0].length, { class: 'wikilink' + (opts.exists(target) ? '' : ' missing'), 'data-wiki': target }));
            }
          });
          return DecorationSet.create(state.doc, decos);
        },
        handleClick(_view, _pos, event) {
          if (!(event.metaKey || event.ctrlKey)) return false;
          const w = event.target.closest && event.target.closest('[data-wiki]');
          if (w) { opts.open(w.getAttribute('data-wiki')); return true; }
          return false; // ordinary links: the browser decides (Ctrl+click, middle click ...)
        },
      },
    })];
  },
});

export default function NotesPage({ noteId }) {
  const [notes, setNotes] = useState(null);
  const [projects, setProjects] = useState([]);
  const [q, setQ] = useState('');
  const [pf, setPf] = useState(''); // project filter: '' all, 'none', or a project id

  useEffect(() => { api.get('/api/notes').then(setNotes); api.get('/api/projects').then(setProjects); }, []);

  const create = useCallback(async (title = 'Untitled') => {
    const n = await api.post('/api/notes', { title, content: '' });
    setNotes((c) => [n, ...c]);
    go(`/notes/${n.id}`);
    return n;
  }, []);
  const patch = useCallback(async (id, p) => {
    const n = await api.patch(`/api/notes/${id}`, p);
    setNotes((c) => c.map((x) => (x.id === id ? n : x)));
    return n;
  }, []);
  const remove = async (id) => { await api.del(`/api/notes/${id}`); setNotes((c) => c.filter((x) => x.id !== id)); go('/notes'); toast('Moved to Recently deleted'); };
  const openTitle = useCallback(async (title) => {
    const hit = (notes || []).find((n) => n.title.trim().toLowerCase() === title.trim().toLowerCase());
    if (hit) go(`/notes/${hit.id}`); else await create(title.trim().slice(0, 200)).catch((e) => toast(e.message));
  }, [notes, create]);

  // shown order: pinned first, then the order you dragged them into
  const ordered = useMemo(() => [...(notes || [])].sort((a, b) => (b.pinned - a.pinned) || (a.sort_order - b.sort_order) || (b.id - a.id)), [notes]);
  const reorderProps = useReorder(ordered.map((n) => n.id), (ids) => {
    const pos = new Map(ids.map((id, i) => [id, i]));
    setNotes((c) => c.map((n) => ({ ...n, sort_order: pos.get(n.id) ?? n.sort_order })));
    api.post('/api/notes/reorder', { ids }).catch((e) => toast(e.message));
  });
  const curTitle = (notes || []).find((n) => n.id === noteId)?.title || '';
  useEffect(() => { setPageName(curTitle); }, [curTitle]);
  if (!notes) return null;
  const s = q.trim().toLowerCase();
  const pname = (id) => projects.find((p) => p.id === id)?.name;
  const list = ordered.filter((n) => (!s || n.title.toLowerCase().includes(s) || n.content.toLowerCase().includes(s)) && (!pf || (pf === 'none' ? !n.project_id : n.project_id === Number(pf))));
  const noteMenu = (n) => [
    { label: 'Edit note', onClick: () => go(`/notes/${n.id}`) },
    { label: n.pinned ? 'Unpin' : 'Pin to top', onClick: () => patch(n.id, { pinned: !n.pinned }).catch((e) => toast(e.message)) },
    ...(n.project_id ? [{ label: `Show all in ${pname(n.project_id) || 'project'}`, onClick: () => setPf(String(n.project_id)) }] : []),
    'sep',
    { label: 'Delete note', danger: true, confirm: true, onClick: () => api.del(`/api/notes/${n.id}`).then(() => { setNotes((c) => c.filter((x) => x.id !== n.id)); if (n.id === noteId) go('/notes'); toast('Moved to Recently deleted'); }).catch((e) => toast(e.message)) },
  ];
  const current = notes.find((n) => n.id === noteId);

  return (
    <div className="page notes-page">
      <div className="notes">
        <aside className="note-list">
          <div className="note-list-head">
            <h1>Notes</h1><div className="spacer" />
            <button className="btn sm primary" onClick={() => create().catch((e) => toast(e.message))}>+ New</button>
          </div>
          <input className="input" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} />
          <Select value={pf} onChange={setPf} aria-label="Filter by project" style={{ marginTop: 8 }} options={[{ id: '', label: 'All notes' }, { id: 'none', label: 'No project' }, ...projects.map((p) => ({ id: p.id, label: p.name }))]} />
          <div className="note-scroll">
            {list.map((n) => (
              <button key={n.id} className={'note-item' + (n.id === noteId ? ' on' : '')} onClick={() => go(`/notes/${n.id}`)} onContextMenu={(e) => openMenu(e, () => noteMenu(n))} {...reorderProps(n.id)}>
                <b>{n.pinned ? '● ' : ''}{n.title}</b>
                <span>{n.project_id && pname(n.project_id) && <i className="tag link" role="button" title={`Show all notes in ${pname(n.project_id)}`} onClick={(e) => { e.stopPropagation(); setPf(String(n.project_id)); }}>{pname(n.project_id)}</i>}{n.issue_id && n.issue_number && <i className="tag">{n.project_id && pname(n.project_id) ? '' : `${n.issue_pname} `}#{n.issue_number}</i>}{fmtDate(n.updated_at)} · {snippet(n.content) || 'Empty'}</span>
              </button>
            ))}
            {list.length === 0 && <div className="muted small" style={{ padding: '12px 0' }}>{notes.length ? 'No matches' : 'No notes yet'}</div>}
          </div>
          <a className="trash-link" href="#/trash">Recently deleted</a>
        </aside>
        {current
          ? <NoteEditor key={current.id} note={current} notes={notes} projects={projects} onPatch={patch} onDelete={() => remove(current.id)} onOpenTitle={openTitle} onFilter={(id) => setPf(String(id))} />
          : <div className="note-empty"><b>{notes.length ? 'Pick a note' : 'Write your first note'}</b>or start a new one. Link notes together with [[double brackets]].</div>}
      </div>
    </div>
  );
}

function CustomColor({ current, onPick }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const h = () => /^#[0-9a-f]{6}$/i.test(el.value) && onPick(el.value.toLowerCase());
    el.addEventListener('change', h); return () => el.removeEventListener('change', h);
  });
  return (
    <label className="sw custom" title="Pick any color">
      <input ref={ref} type="color" defaultValue={/^#[0-9a-f]{6}$/i.test(current || '') ? current : '#d9534f'} aria-label="Custom color" />
    </label>
  );
}

function Palette({ colors, current, onPick }) {
  return (
    <div className="pal" onMouseDown={(e) => e.preventDefault()}>
      {colors.map((c) => <button key={c} type="button" className={'sw' + (current === c ? ' on' : '')} style={{ background: c }} aria-label={c} onClick={() => onPick(c)} />)}
      <CustomColor current={current} onPick={onPick} />
      <button type="button" className="sw none" title="Remove" aria-label="Remove color" onClick={() => onPick(null)}>×</button>
    </div>
  );
}

function IssuePicker({ onPick }) {
  const [q, setQ] = useState('');
  const [items, setItems] = useState([]);
  const seq = useRef(0);
  useEffect(() => {
    const my = ++seq.current;
    const t = setTimeout(() => api.get(`/api/items?q=${encodeURIComponent(q)}`).then((r) => { if (my === seq.current) setItems(r.filter((i) => i.type === 'issue')); }).catch(() => {}), 150);
    return () => clearTimeout(t);
  }, [q]);
  return (
    <div className="picker">
      <input className="input" autoFocus placeholder="Search issues to link this note to…" value={q} onChange={(e) => setQ(e.target.value)} />
      {items.length > 0 && (
        <div className="picker-list" style={{ position: 'static', marginTop: 6 }}>
          {items.map((it) => (
            <button type="button" key={it.id} onClick={() => onPick(it)}>
              <span className="dot" style={{ background: it.color }} /><span className="key">{it.pname} #{it.number}</span><span>{it.title}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function NoteEditor({ note, notes, projects, onPatch, onDelete, onOpenTitle, onFilter }) {
  const [title, setTitle] = useState(note.title);
  const [pinned, setPinned] = useState(!!note.pinned);
  const [projectId, setProjectId] = useState(note.project_id);
  const [hint, setHint] = useState(false);
  const fileRef = useRef(null);
  const [status, setStatus] = useState('');
  const [words, setWords] = useState(0);
  const [chars, setChars] = useState({ all: 0, nospace: 0 });
  const [menu, setMenu] = useState(false);
  const [picking, setPicking] = useState(false);
  const [pal, setPal] = useState(null); // 'c' | 'h' | null
  const [exporting, setExporting] = useState(false);
  const pending = useRef(null);
  const timer = useRef(null);
  const patchRef = useRef(onPatch); patchRef.current = onPatch;
  const notesRef = useRef(notes); notesRef.current = notes;
  const openRef = useRef(onOpenTitle); openRef.current = onOpenTitle;

  const flush = useCallback(() => {
    clearTimeout(timer.current);
    const p = pending.current; if (!p) return;
    pending.current = null;
    patchRef.current(note.id, p).then(() => setStatus('Saved')).catch((e) => { setStatus('Not saved'); toast(e.message); });
  }, [note.id]);
  const save = useCallback((p) => {
    pending.current = { ...pending.current, ...p };
    setStatus('Saving…');
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, 600);
  }, [flush]);
  useEffect(() => () => flush(), [flush]);
  useEffect(() => {
    const onSave = () => { flush(); setStatus('Saved'); toast('Saved'); };
    window.addEventListener('kanso-save', onSave);
    return () => window.removeEventListener('kanso-save', onSave);
  }, [flush]);
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(false);
    const t = setTimeout(() => document.addEventListener('click', close), 0);
    return () => { clearTimeout(t); document.removeEventListener('click', close); };
  }, [menu]);
  useEffect(() => { window.addEventListener('beforeunload', flush); return () => window.removeEventListener('beforeunload', flush); }, [flush]);

  const count = (e) => {
    const t = e.getText({ blockSeparator: '\n' }).replace(/\n/g, ' ').trim();
    setWords(t ? t.split(/\s+/).length : 0);
    setChars({ all: [...t].length, nospace: [...t.replace(/\s/g, '')].length });
  };
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ heading: { levels: [1, 2, 3] }, bulletList: false, orderedList: false }),
      Bullets, Ordered, ListInherit, TextColor, Highlight, Underline, StrikeKeys,
      SafeLink.configure({ openOnClick: false, autolink: true, linkOnPaste: true, HTMLAttributes: { rel: 'noopener noreferrer', target: '_blank' } }),
      TaskList, TaskItem.configure({ nested: true }),
      SafeImage.configure({ allowBase64: false, inline: true }),
      Placeholder.configure({ placeholder: 'Start writing. Try "# " for a heading, "- " for a list, "[] " for a checklist.' }),
      Markdown.configure({ html: false, tightLists: true, bulletListMarker: '-', linkify: false, transformPastedText: true }),
      WikiLinks.configure({
        exists: (t) => notesRef.current.some((n) => n.title.trim().toLowerCase() === t.toLowerCase()),
        open: (t) => openRef.current(t),
      }),
    ],
    content: plusTasks(note.content),
    editorProps: {
      attributes: { class: 'prose', spellcheck: 'true' },
      handlePaste: (_v, ev) => {
        const files = [...(ev.clipboardData?.files || [])].filter((f) => f.type.startsWith('image/'));
        if (!files.length) return false;
        ev.preventDefault(); files.forEach((f) => addImageRef.current(f)); return true;
      },
      handleDrop: (view, ev) => {
        const files = [...(ev.dataTransfer?.files || [])].filter((f) => f.type.startsWith('image/'));
        if (!files.length) return false;
        ev.preventDefault(); const at = dropPos(view, ev); files.forEach((f) => addImageRef.current(f, at)); return true;
      },
    },
    onCreate: ({ editor: e }) => count(e),
    onUpdate: ({ editor: e }) => {
      count(e);
      save({ content: unescapeWiki(e.storage.markdown.getMarkdown()) });
    },
  });

  const addImageRef = useRef(() => {});
  addImageRef.current = async (file, at) => {
    if (!editor) return;
    setStatus('Uploading image…');
    try { await insertUploaded(editor, file, at); setStatus(''); } catch (e) { setStatus(''); toast(e.message); }
  };

  const backlinks = useMemo(() => {
    const t = title.trim().toLowerCase();
    if (!t) return [];
    return notes.filter((n) => n.id !== note.id && (n.content.toLowerCase().includes(`[[${t}]]`) || n.content.toLowerCase().includes(`[[${t}|`)));
  }, [notes, title, note.id]);

  const [linkTip, setLinkTip] = useState(null);
  const linkTipRef = useRef(null);
  linkTipRef.current = linkTip;
  // Ctrl/Cmd held over a link: make the editor read-only for that moment so the browser opens the link itself
  // (Ctrl+click and Ctrl+middle click then behave exactly like they do on any other site).
  useEffect(() => {
    if (!editor) return undefined;
    const dom = editor.view.dom;
    let ctrl = false, over = false, off = false, had = false;
    const sync = () => {
      const want = ctrl && over && editor.isEditable;
      if (want && !off) { had = editor.view.hasFocus(); dom.setAttribute('contenteditable', 'false'); off = true; }
      else if (!want && off) { dom.setAttribute('contenteditable', 'true'); off = false; if (had) editor.view.focus(); }
    };
    const key = (e) => { ctrl = e.ctrlKey || e.metaKey; sync(); };
    let tipT = null;
    const hideTip = () => { clearTimeout(tipT); tipT = null; setLinkTip(null); };
    const move = (e) => {
      const a = e.target.closest && e.target.closest('a[href]');
      over = !!a; ctrl = e.ctrlKey || e.metaKey; sync();
      if (!a) { if (tipT || linkTipRef.current) hideTip(); return; }
      if (linkTipRef.current && linkTipRef.current.el === a) return;
      clearTimeout(tipT);
      tipT = setTimeout(() => {
        const r = a.getBoundingClientRect();
        let text = a.getAttribute('href') || '';
        try { const u = new URL(text); text = u.protocol === 'mailto:' ? u.pathname : u.host.replace(/^www\./, ''); } catch { /* show as is */ }
        setLinkTip({ el: a, text, x: Math.max(8, Math.min(r.left, window.innerWidth - 280)), y: r.bottom + 6 });
      }, 350);
    };
    const leave = () => { over = false; sync(); hideTip(); };
    window.addEventListener('keydown', key); window.addEventListener('keyup', key); window.addEventListener('scroll', hideTip, true);
    dom.addEventListener('mouseover', move); dom.addEventListener('mousemove', move); dom.addEventListener('mouseleave', leave);
    return () => {
      window.removeEventListener('keydown', key); window.removeEventListener('keyup', key); window.removeEventListener('scroll', hideTip, true); clearTimeout(tipT);
      dom.removeEventListener('mouseover', move); dom.removeEventListener('mousemove', move); dom.removeEventListener('mouseleave', leave);
      if (off) dom.setAttribute('contenteditable', 'true');
    };
  }, [editor]);
  const [linkBar, setLinkBar] = useState(null);
  const setLink = () => {
    if (!editor) return;
    setPal && setPal(null);
    let x = 200, y = 200;
    try { const c = editor.view.coordsAtPos(editor.state.selection.from); x = c.left; y = c.bottom; } catch { /* keep default */ }
    setLinkBar({ value: editor.getAttributes('link').href || '', had: editor.isActive('link'), x: Math.max(12, Math.min(x, window.innerWidth - 452)), y: Math.min(y + 8, window.innerHeight - 70) });
  };
  const applyLink = (raw) => {
    let url = (raw || '').trim();
    const had = linkBar && linkBar.had;
    setLinkBar(null);
    if (!url) { if (had) editor.chain().focus().extendMarkRange('link').unsetLink().run(); else editor.commands.focus(); return; }
    if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) url = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(url) ? 'mailto:' + url : 'https://' + url;
    if (!/^(https?:|mailto:)/i.test(url)) { toast('Links must start with http(s):// or mailto:'); return; }
    if (editor.state.selection.empty && !editor.isActive('link')) editor.chain().focus().insertContent({ type: 'text', text: url.replace(/^mailto:/i, ''), marks: [{ type: 'link', attrs: { href: url } }] }).run();
    else editor.chain().focus().extendMarkRange('link').setLink({ href: url }).run();
  };
  useEffect(() => {
    const f = (e) => document.body.classList.toggle('mod-held', e.ctrlKey || e.metaKey);
    const off = () => document.body.classList.remove('mod-held');
    window.addEventListener('keydown', f); window.addEventListener('keyup', f); window.addEventListener('blur', off);
    return () => { window.removeEventListener('keydown', f); window.removeEventListener('keyup', f); window.removeEventListener('blur', off); off(); };
  }, []);
  const editorMenu = (e) => {
    const sel = !editor.state.selection.empty;
    const a = e.target.closest && e.target.closest('a[href]');
    const wiki = e.target.closest && e.target.closest('[data-wiki]');
    const run = (fn) => () => fn(editor.chain().focus()).run();
    return [
      ...(wiki ? [{ label: 'Open linked note', onClick: () => onOpenTitle(wiki.getAttribute('data-wiki')) }, 'sep'] : []),
      ...(a ? [{ label: 'Open link in new tab', onClick: () => window.open(a.href, '_blank', 'noopener,noreferrer') }, { label: 'Copy link address', onClick: () => navigator.clipboard?.writeText(a.href).catch(() => {}) }, { label: 'Remove link', onClick: run((c) => c.extendMarkRange('link').unsetLink()) }, 'sep'] : []),
      { label: 'Cut', disabled: !sel, onClick: () => { editor.view.focus(); document.execCommand('cut'); } },
      { label: 'Copy', disabled: !sel, onClick: () => { editor.view.focus(); document.execCommand('copy'); } },
      { label: 'Paste', onClick: async () => { try { const t = await navigator.clipboard.readText(); editor.chain().focus().insertContent(t.split('\n').length > 1 ? t.split('\n').map((l) => ({ type: 'paragraph', content: l ? [{ type: 'text', text: l }] : [] })) : t).run(); } catch { toast('Allow clipboard access, or press Ctrl+V'); } } },
      { label: 'Select all', onClick: run((c) => c.selectAll()) },
      'sep',
      { label: 'Format', items: [
        { label: 'Bold', onClick: run((c) => c.toggleBold()) }, { label: 'Italic', onClick: run((c) => c.toggleItalic()) },
        { label: 'Underline', onClick: run((c) => c.toggleUnderline()) }, { label: 'Strikethrough', onClick: run((c) => c.toggleStrike()) }, { label: 'Code', onClick: run((c) => c.toggleCode()) },
        { label: 'Highlight', onClick: run((c) => c.setMark('highlight', { color: HL_COLORS[0] })) }, { label: 'Clear highlight and color', onClick: run((c) => c.unsetMark('highlight').unsetMark('textColor')) },
      ] },
      { label: 'Turn into', items: [
        { label: 'Heading', onClick: run((c) => c.toggleHeading({ level: 1 })) }, { label: 'Subheading', onClick: run((c) => c.toggleHeading({ level: 2 })) },
        { label: 'Dot list', onClick: run((c) => c.toggleBulletList()) }, { label: 'Numbered list', onClick: run((c) => c.toggleOrderedList()) },
        { label: 'Checklist', onClick: run((c) => c.toggleTaskList()) }, { label: 'Quote', onClick: run((c) => c.toggleBlockquote()) },
      ] },
      { label: a ? 'Edit link…' : 'Add link…', onClick: setLink },
      { label: 'Add image…', onClick: () => fileRef.current.click() },
    ];
  };
  const B = ({ on, run, children, t }) => (
    <button type="button" className={on ? 'on' : ''} title={t} onMouseDown={(e) => e.preventDefault()} onClick={run}>{children}</button>
  );

  return (
    <div className="editor" onMouseDown={(e) => {
      // Clicking the empty space under the text puts the cursor at the very end of the note.
      if (!editor || e.button !== 0 || e.target.closest('.ProseMirror,input,button,textarea,select,a,label,.bubble,.pal,.linkbar,.img-bar,.dd')) return;
      const pm = editor.view.dom.getBoundingClientRect();
      if (e.clientY < pm.bottom - 4) return;
      e.preventDefault(); editor.chain().focus('end').run();
    }}>
      <div className="note-meta">
        <span title={`${chars.nospace} characters without spaces`}>{words} {words === 1 ? 'word' : 'words'} · {chars.all} characters{status ? ` · ${status}` : ''}</span>
        <Select value={projectId ?? ''} onChange={(x) => { const v = x ? Number(x) : null; setProjectId(v); save({ project_id: v }); }} aria-label="Project" options={[{ id: '', label: 'No project' }, ...projects.map((p) => ({ id: p.id, label: p.name }))]} />
        {projectId && <button className="btn ghost sm" title="Show every note in this project" onClick={() => onFilter(projectId)}>See all in {projects.find((p) => p.id === projectId)?.name || 'project'}</button>}
        <div className="spacer" />
        {editor && (
          <>
            <button className="btn ghost sm hist" title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!editor.can().undo()} onClick={() => editor.chain().focus().undo().run()}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 14 4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-3" /></svg>
            </button>
            <button className="btn ghost sm hist" title="Redo (Ctrl+Shift+Z)" aria-label="Redo" disabled={!editor.can().redo()} onClick={() => editor.chain().focus().redo().run()}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m15 14 5-5-5-5" /><path d="M20 9H10a6 6 0 0 0 0 12h3" /></svg>
            </button>
          </>
        )}
        <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden onChange={(e) => { const f = e.target.files[0]; e.target.value = ''; if (f) addImageRef.current(f); }} />
        {!note.issue_id && <button className="btn ghost sm" onClick={() => setPicking((v) => !v)}>Link to issue</button>}
        <button className="btn ghost sm" onClick={() => fileRef.current.click()}>Add image</button>
        <div className="menu-wrap">
          <button className="btn ghost sm" onClick={(e) => { e.stopPropagation(); setMenu((v) => !v); }} disabled={exporting}>{exporting ? 'Exporting…' : 'Export'}</button>
          {menu && (
            <div className="menu" onClick={(e) => e.stopPropagation()}>
              {[['md', 'Markdown (.md)'], ['docx', 'Word (.docx)'], ['pdf', 'PDF (print dialog)'], ['html', 'Web page (.html)'], ['txt', 'Plain text (.txt)']].map(([f, l]) => (
                <button key={f} onClick={async () => { setMenu(false); setExporting(true); try { await exportNote(editor, title.trim() || 'Untitled', f); } catch (e) { toast('Export failed: ' + e.message); } setExporting(false); }}>{l}</button>
              ))}
            </div>
          )}
        </div>
        <button className="btn ghost sm" onClick={() => { setPinned(!pinned); save({ pinned: !pinned }); }}>{pinned ? 'Unpin' : 'Pin'}</button>
        <ConfirmButton label="Delete" className="btn ghost sm danger" onConfirm={onDelete} />
      </div>
      {note.issue_id && note.issue_project && (
        <div className="note-issue">
          <a onClick={() => go(`/p/${note.issue_project}/board?issue=${note.issue_id}`)}><span className="key">{note.issue_pname} #{note.issue_number}</span> {note.issue_title}</a>
          <button className="btn ghost sm" style={{ padding: '0 8px' }} title="Unlink from issue" onClick={() => onPatch(note.id, { issue_id: null }).catch((e) => toast(e.message))}>×</button>
        </div>
      )}
      {picking && !note.issue_id && (
        <div style={{ marginBottom: 20, maxWidth: 420 }}>
          <IssuePicker onPick={(it) => { setPicking(false); setProjectId(it.project_id); onPatch(note.id, { issue_id: it.id, project_id: it.project_id }).catch((e) => toast(e.message)); }} />
        </div>
      )}
      {linkTip && !linkBar && <div className="linktip" style={{ left: linkTip.x, top: linkTip.y }}>{linkTip.text}</div>}
      {linkBar && (
        <form className="linkbar" style={{ left: linkBar.x, top: linkBar.y }} onSubmit={(e) => { e.preventDefault(); applyLink(linkBar.value); }}>
          <LinkIcon />
          <input autoFocus value={linkBar.value} placeholder="Paste or type a link address" onChange={(e) => setLinkBar({ ...linkBar, value: e.target.value })} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); setLinkBar(null); editor.commands.focus(); } }} />
          <button className="btn sm" type="submit">{linkBar.had ? 'Update' : 'Add'}</button>
          {linkBar.had && <button className="btn ghost sm" type="button" onClick={() => applyLink('')}>Remove</button>}
          <button className="btn ghost sm" type="button" onClick={() => { setLinkBar(null); editor.commands.focus(); }}>Cancel</button>
        </form>
      )}
      <input className="note-title" value={title} maxLength={200} placeholder="Untitled"
        onChange={(e) => { setTitle(e.target.value); if (e.target.value.trim()) save({ title: e.target.value }); }}
        onKeyDown={(e) => { if (e.key === 'Enter' && editor) { e.preventDefault(); editor.view.focus(); editor.commands.setTextSelection(1); } }} />
      {editor && (
        <BubbleMenu editor={editor} shouldShow={({ state, view }) => !state.selection.empty && !state.selection.node && (view.hasFocus() || !!document.activeElement?.closest?.('.bubble'))} tippyOptions={{ duration: 100, maxWidth: 'none' }} className="bubble">
          <B t="Bold (Ctrl+B)" on={editor.isActive('bold')} run={() => editor.chain().focus().toggleBold().run()}><b>B</b></B>
          <B t="Italic (Ctrl+I)" on={editor.isActive('italic')} run={() => editor.chain().focus().toggleItalic().run()}><i>I</i></B>
          <B t="Underline (Ctrl+U)" on={editor.isActive('underline')} run={() => editor.chain().focus().toggleUnderline().run()}><u>U</u></B>
          <B t="Strikethrough (Ctrl+Shift+X)" on={editor.isActive('strike')} run={() => editor.chain().focus().toggleStrike().run()}><StrikeIcon /></B>
          <B t="Code" on={editor.isActive('code')} run={() => editor.chain().focus().toggleCode().run()}>{'</>'}</B>
          <B t="Link" on={editor.isActive('link')} run={setLink}><LinkIcon /></B>
          <span className="pal-wrap">
            <B t="Text color" on={pal === 'c' || editor.isActive('textColor')} run={() => setPal(pal === 'c' ? null : 'c')}><span style={{ color: editor.getAttributes('textColor').color || 'currentColor', fontWeight: 700, borderBottom: '2px solid currentColor', lineHeight: 1 }}>A</span></B>
            {pal === 'c' && <Palette colors={TEXT_COLORS} current={editor.getAttributes('textColor').color} onPick={(c) => { c ? editor.chain().focus().setMark('textColor', { color: c }).run() : editor.chain().focus().unsetMark('textColor').run(); setPal(null); }} />}
          </span>
          <span className="pal-wrap">
            <B t="Highlight" on={pal === 'h' || editor.isActive('highlight')} run={() => setPal(pal === 'h' ? null : 'h')}><span style={{ background: editor.getAttributes('highlight').color || '#ffe58a', color: '#222', padding: '0 4px', borderRadius: 3, fontWeight: 700 }}>H</span></B>
            {pal === 'h' && <Palette colors={HL_COLORS} current={editor.getAttributes('highlight').color} onPick={(c) => { c ? editor.chain().focus().setMark('highlight', { color: c }).run() : editor.chain().focus().unsetMark('highlight').run(); setPal(null); }} />}
          </span>
          <span className="sep" />
          <B t="Heading" on={editor.isActive('heading', { level: 1 })} run={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}>H1</B>
          <B t="Subheading" on={editor.isActive('heading', { level: 2 })} run={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}>H2</B>
          <B t="Dot list (*)" on={editor.isActive('bulletList') && !editor.getAttributes('bulletList').dash} run={() => editor.chain().focus().toggleBulletList().run()}>•</B>
          <B t="Hyphen list (-)" on={editor.isActive('bulletList') && !!editor.getAttributes('bulletList').dash} run={() => (editor.isActive('bulletList') ? editor.chain().focus().updateAttributes('bulletList', { dash: !editor.getAttributes('bulletList').dash }) : editor.chain().focus().toggleBulletList().updateAttributes('bulletList', { dash: true })).run()}>–</B>
          <B t="Numbered list" on={editor.isActive('orderedList') && !editor.getAttributes('orderedList').alpha} run={() => editor.chain().focus().toggleOrderedList().run()}>1.</B>
          <B t="Lettered list (a.)" on={editor.isActive('orderedList') && !!editor.getAttributes('orderedList').alpha} run={() => (editor.isActive('orderedList') ? editor.chain().focus().updateAttributes('orderedList', { alpha: !editor.getAttributes('orderedList').alpha }) : editor.chain().focus().toggleOrderedList().updateAttributes('orderedList', { alpha: true })).run()}>a.</B>
          <B t="Checklist" on={editor.isActive('taskList')} run={() => editor.chain().focus().toggleTaskList().run()}>☐</B>
          <B t="Quote" on={editor.isActive('blockquote')} run={() => editor.chain().focus().toggleBlockquote().run()}>❝</B>
        </BubbleMenu>
      )}
      <div className={hint ? 'drop-hint' : ''} onContextMenu={(e) => openMenu(e, () => editorMenu(e))} onDragOver={(e) => { if ([...e.dataTransfer.types].includes('Files')) setHint(true); }} onDragLeave={() => setHint(false)} onDrop={() => setHint(false)}><EditorContent editor={editor} /></div>
      {backlinks.length > 0 && (
        <div className="backlinks">
          <h2 style={{ marginBottom: 10 }}>Linked from</h2>
          {backlinks.map((b) => <a key={b.id} onClick={() => go(`/notes/${b.id}`)}>{b.title}</a>)}
        </div>
      )}
    </div>
  );
}

/* A note-style document outside of Notes: used for site news (edited on the Admin page) and for showing
   notes read-only on the Admin page. Same formatting and the same safety rules as notes (no raw HTML,
   only http(s)/mailto links, only images uploaded to this site). */
export function RichDoc({ content, editable = false, onChange, placeholder = 'Write something. Try "# " for a heading or "- " for a list.' }) {
  const [linkOpen, setLinkOpen] = useState(false);
  const [href, setHref] = useState('');
  const fileRef = useRef(null);
  const editor = useEditor({
    editable,
    extensions: [
      StarterKit.configure({ heading: { levels: [1, 2, 3] }, bulletList: false, orderedList: false }),
      Bullets, Ordered, ListInherit, TextColor, Highlight, Underline, StrikeKeys,
      SafeLink.configure({ openOnClick: false, autolink: true, linkOnPaste: true, HTMLAttributes: { rel: 'noopener noreferrer', target: '_blank' } }),
      TaskList, TaskItem.configure({ nested: true }),
      SafeImage.configure({ allowBase64: false, inline: true }),
      Placeholder.configure({ placeholder }),
      Markdown.configure({ html: false, tightLists: true, bulletListMarker: '-', linkify: false, transformPastedText: true }),
    ],
    content: plusTasks(content),
    editorProps: {
      attributes: { class: 'prose' + (editable ? '' : ' readonly') },
      handlePaste: (_v, ev) => {
        const files = [...(ev.clipboardData?.files || [])].filter((f) => f.type.startsWith('image/'));
        if (!files.length || !editable) return false;
        ev.preventDefault(); files.forEach((f) => addImage(f)); return true;
      },
      handleDrop: (view, ev) => {
        const files = [...(ev.dataTransfer?.files || [])].filter((f) => f.type.startsWith('image/'));
        if (!files.length || !editable) return false;
        ev.preventDefault(); const at = dropPos(view, ev); files.forEach((f) => addImage(f, at)); return true;
      },
    },
    onUpdate: ({ editor: e }) => onChange && onChange(tightTasks(e.storage.markdown.getMarkdown())),
  });
  // read-only views follow the content they are given
  useEffect(() => { if (editor && !editable && content !== undefined) editor.commands.setContent(plusTasks(content), false); }, [editor, editable, content]);
  async function addImage(file, at) {
    try { if (editor) await insertUploaded(editor, file, at); } catch (e) { toast(e.message); }
  }
  if (!editor) return null;
  if (!editable) return <EditorContent editor={editor} className="richdoc" />;
  const T = ({ t, on, run, children }) => <button type="button" title={t} className={on ? 'on' : ''} onMouseDown={(e) => e.preventDefault()} onClick={run}>{children}</button>;
  const c = () => editor.chain().focus();
  const applyLink = () => {
    let u = href.trim();
    if (u && !/^(https?:|mailto:)/i.test(u)) u = /@/.test(u) && !/\//.test(u) ? 'mailto:' + u : 'https://' + u;
    if (!u) c().extendMarkRange('link').unsetLink().run();
    else if (editor.state.selection.empty && !editor.isActive('link')) c().insertContent({ type: 'text', text: u.replace(/^mailto:/i, ''), marks: [{ type: 'link', attrs: { href: u } }] }).run();
    else c().extendMarkRange('link').setLink({ href: u }).run();
    setLinkOpen(false); setHref('');
  };
  return (
    <div className="richdoc editing">
      <div className="rd-bar">
        <T t="Heading 1" on={editor.isActive('heading', { level: 1 })} run={() => c().toggleHeading({ level: 1 }).run()}>H1</T>
        <T t="Heading 2" on={editor.isActive('heading', { level: 2 })} run={() => c().toggleHeading({ level: 2 }).run()}>H2</T>
        <span className="rd-sep" />
        <T t="Bold (Ctrl+B)" on={editor.isActive('bold')} run={() => c().toggleBold().run()}><b>B</b></T>
        <T t="Italic (Ctrl+I)" on={editor.isActive('italic')} run={() => c().toggleItalic().run()}><i>I</i></T>
        <T t="Underline (Ctrl+U)" on={editor.isActive('underline')} run={() => c().toggleUnderline().run()}><u>U</u></T>
        <T t="Strikethrough (Ctrl+Shift+X)" on={editor.isActive('strike')} run={() => c().toggleStrike().run()}><s>S</s></T>
        <span className="rd-sep" />
        <T t="Bullet list" on={editor.isActive('bulletList')} run={() => c().toggleBulletList().run()}>• List</T>
        <T t="Numbered list" on={editor.isActive('orderedList')} run={() => c().toggleOrderedList().run()}>1. List</T>
        <T t="Checklist" on={editor.isActive('taskList')} run={() => c().toggleTaskList().run()}>☑</T>
        <T t="Quote" on={editor.isActive('blockquote')} run={() => c().toggleBlockquote().run()}>❝</T>
        <T t="Divider" run={() => c().setHorizontalRule().run()}>―</T>
        <span className="rd-sep" />
        <T t="Link" on={editor.isActive('link') || linkOpen} run={() => { setHref(editor.getAttributes('link').href || ''); setLinkOpen((v) => !v); }}><LinkIcon /></T>
        <T t="Image" run={() => fileRef.current?.click()}>Image</T>
        <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) addImage(f); }} />
      </div>
      {linkOpen && (
        <div className="rd-link">
          <input className="input" autoFocus placeholder="Link address" value={href} onChange={(e) => setHref(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); applyLink(); } if (e.key === 'Escape') setLinkOpen(false); }} />
          <button type="button" className="btn sm" onClick={applyLink}>{href ? 'Apply' : 'Remove link'}</button>
        </div>
      )}
      <EditorContent editor={editor} />
    </div>
  );
}
