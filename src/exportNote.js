// Turns a note into a downloadable file. Everything happens in the browser.
const IMG = /\/api\/images\/([0-9a-f-]{36})/g;

function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
const safeName = (t) => (t || 'Untitled').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Untitled';
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

async function dataUri(url) {
  const r = await fetch(url, { credentials: 'same-origin' });
  if (!r.ok) throw new Error('image');
  const b = await r.blob();
  return new Promise((res) => { const f = new FileReader(); f.onload = () => res(f.result); f.readAsDataURL(b); });
}
async function inlineImagesInText(text) {
  const ids = [...new Set([...text.matchAll(IMG)].map((m) => m[1]))];
  for (const id of ids) {
    let uri = ''; try { uri = await dataUri(`/api/images/${id}`); } catch { /* leave as is */ }
    if (uri) text = text.split(`/api/images/${id}`).join(uri);
  }
  return text;
}

// Only a few safe things survive into exported HTML.
async function cleanHtml(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script,style,iframe,object,embed,link,meta,form').forEach((n) => n.remove());
  for (const el of doc.body.querySelectorAll('*')) {
    for (const a of [...el.attributes]) {
      const n = a.name.toLowerCase();
      if (n.startsWith('on')) el.removeAttribute(a.name);
      else if (n === 'style' && !(/^(color|background-color):\s*#[0-9a-fA-F]{6}[;\s]*$/.test(a.value) || (el.tagName === 'IMG' && /^[a-z0-9:;.\s%-]*$/i.test(a.value)))) el.removeAttribute('style');
    }
    if (el.tagName === 'A' && !/^(https?:|mailto:)/i.test(el.getAttribute('href') || '')) el.removeAttribute('href');
  }
  for (const img of doc.body.querySelectorAll('img')) {
    const m = /^\/api\/images\/[0-9a-f-]{36}$/.exec(img.getAttribute('src') || '');
    if (!m) { img.remove(); continue; }
    try { img.setAttribute('src', await dataUri(img.getAttribute('src'))); } catch { img.remove(); }
  }
  return doc.body.innerHTML;
}

const PAGE_CSS = `body{font:16px/1.7 -apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;max-width:720px;margin:40px auto;padding:0 24px;color:#222}
h1,h2,h3{line-height:1.25;margin:1.5em 0 .5em}h1{font-size:2em}h2{font-size:1.5em}h3{font-size:1.2em}
img{max-width:100%;height:auto;border-radius:8px}blockquote{border-left:3px solid #ccc;margin-left:0;padding-left:16px;color:#555}
code{background:#f0eee9;padding:2px 5px;border-radius:4px;font-family:Consolas,Menlo,monospace;font-size:.9em}pre{background:#f0eee9;padding:14px;border-radius:8px;overflow:auto}pre code{background:none;padding:0}
mark{color:inherit;border-radius:3px;padding:0 2px}ul[data-type=taskList]{list-style:none;padding-left:4px}ul[data-type=taskList] li{display:flex;gap:8px}ul[data-type=taskList] li>label{flex:none}ul[data-type=taskList] p{margin:0}
ul[data-style=dash]{list-style-type:"– "}ul:not([data-style=dash]):not([data-type=taskList]){list-style-type:disc}ul:not([data-style=dash]) ul:not([data-style=dash]){list-style-type:circle}ul:not([data-style=dash]) ul:not([data-style=dash]) ul:not([data-style=dash]){list-style-type:square}
ol[data-style=alpha]{list-style-type:upper-alpha}ol[data-style=alpha] ol[data-style=alpha]{list-style-type:lower-alpha}ol[data-style=alpha] ol[data-style=alpha] ol[data-style=alpha]{list-style-type:upper-alpha}
hr{border:0;border-top:1px solid #ccc;margin:2em 0}@media print{body{margin:0;max-width:none}}`;
const pageHtml = (title, body) => `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${PAGE_CSS}</style></head><body><h1>${esc(title)}</h1>${body}</body></html>`;

function htmlToText(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const out = [];
  const inline = (n) => (n.nodeType === 3 ? n.textContent : n.nodeName === 'BR' ? '\n' : n.nodeName === 'IMG' ? '[image]' : [...n.childNodes].map(inline).join(''));
  const alpha = (i, depth) => { const c = String.fromCharCode(97 + (i % 26)); return depth % 2 ? c : c.toUpperCase(); };
  (function walk(nodes, depth) {
    for (const n of nodes) {
      if (n.nodeType !== 1) continue;
      const t = n.nodeName;
      if (t === 'UL' || t === 'OL') {
        const kind = t === 'OL' ? (n.getAttribute('data-style') === 'alpha' ? 'alpha' : 'num') : n.getAttribute('data-type') === 'taskList' ? 'task' : n.getAttribute('data-style') === 'dash' ? 'dash' : 'dot';
        const start = Number(n.getAttribute('start')) || 1;
        [...n.children].forEach((li, i) => {
          const pad = '  '.repeat(depth);
          const mark = kind === 'num' ? `${start + i}. ` : kind === 'alpha' ? `${alpha(i, depth)}. ` : kind === 'dash' ? '- ' : kind === 'task' ? (li.getAttribute('data-checked') === 'true' ? '[x] ' : '[ ] ') : ['• ', '◦ ', '▪ '][depth % 3];
          const own = [...li.childNodes].filter((c) => !/^(UL|OL)$/.test(c.nodeName) && !(c.nodeName === 'LABEL'));
          out.push(pad + mark + own.map(inline).join('').trim());
          walk([...li.children].filter((c) => /^(UL|OL)$/.test(c.nodeName)), depth + 1);
        });
        if (!depth) out.push('');
      } else if (t === 'HR') out.push('----------', '');
      else if (t === 'IMG') out.push('[image]', '');
      else if (t === 'BLOCKQUOTE') { out.push(inline(n).trim().split('\n').map((l) => '> ' + l).join('\n'), ''); }
      else { out.push(inline(n).trimEnd(), ''); }
    }
  })(doc.body.children, 0);
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

// Stored markdown uses {c:#hex}…{/c} for color, {h:#hex}…{/h} for highlight, {u}…{/u} for underline and "1)" for letter lists.
// Make it plain, portable markdown.
function portableMarkdown(md) {
  md = md.replace(/\{c:(#[0-9a-fA-F]{6})\}([\s\S]*?)\{\/c\}/g, '<span style="color:$1">$2</span>')
    .replace(/\{h:(#[0-9a-fA-F]{6})\}([\s\S]*?)\{\/h\}/g, '<mark style="background:$1">$2</mark>')
    .replace(/\{u\}([\s\S]*?)\{\/u\}/g, '<u>$1</u>');
  return md.replace(/^(\s*)(\d+)\) /gm, (_m, sp, n) => {
    const depth = Math.floor(sp.length / 3), c = String.fromCharCode(96 + (((+n - 1) % 26) + 1));
    return `${sp}${depth % 2 ? c : c.toUpperCase()}. `;
  });
}

async function pngOf(url) {
  const img = new Image();
  await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
  const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
  c.getContext('2d').drawImage(img, 0, 0);
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  return { data: new Uint8Array(await blob.arrayBuffer()), w: c.width, h: c.height };
}

async function buildDocx(title, html) {
  const D = await import('docx');
  const dom = new DOMParser().parseFromString(html, 'text/html');
  const hex = (v) => (/^#[0-9a-fA-F]{6}$/.test(v || '') ? v.slice(1).toUpperCase() : undefined);
  let instance = 0;

  async function inline(node, fmt = {}) {
    const runs = [];
    for (const n of node.childNodes) {
      if (n.nodeType === 3) { if (n.textContent) runs.push(new D.TextRun({ text: n.textContent, ...fmt })); continue; }
      if (n.nodeType !== 1) continue;
      const t = n.nodeName; let f = { ...fmt };
      if (t === 'BR') { runs.push(new D.TextRun({ break: 1 })); continue; }
      if (t === 'IMG') { const p = await imagePara(n).catch(() => null); if (p) runs.push(new D.TextRun({ text: '[image]' })); continue; }
      if (t === 'STRONG' || t === 'B') f.bold = true;
      if (t === 'EM' || t === 'I') f.italics = true;
      if (t === 'S' || t === 'DEL') f.strike = true;
      if (t === 'U') f.underline = {};
      if (t === 'CODE') { f.font = 'Consolas'; f.shading = { type: 'clear', fill: 'EEEBE4' }; }
      if (n.getAttribute('data-color')) f.color = hex(n.getAttribute('data-color'));
      if (n.getAttribute('data-hl')) f.shading = { type: 'clear', fill: hex(n.getAttribute('data-hl')) };
      if (t === 'A' && /^(https?:|mailto:)/i.test(n.getAttribute('href') || '')) {
        runs.push(new D.ExternalHyperlink({ link: n.getAttribute('href'), children: await inline(n, { ...f, color: '0563C1', underline: {} }) }));
      } else runs.push(...(await inline(n, f)));
    }
    return runs;
  }
  async function imagePara(img) {
    const { data, w, h } = await pngOf(img.getAttribute('src'));
    const k = Math.min(1, 560 / w);
    return new D.Paragraph({ children: [new D.ImageRun({ type: 'png', data, transformation: { width: Math.round(w * k), height: Math.round(h * k) } })], spacing: { after: 160 } });
  }

  const out = [new D.Paragraph({ heading: D.HeadingLevel.TITLE, children: [new D.TextRun({ text: title })] })];
  async function blocks(nodes, ctx = {}) {
    for (const n of nodes) {
      if (n.nodeType !== 1) continue;
      const t = n.nodeName;
      const indent = ctx.quote ? { left: 720 } : undefined;
      const border = ctx.quote ? { left: { style: 'single', size: 12, color: 'BBBBBB', space: 8 } } : undefined;
      if (/^H[1-3]$/.test(t)) out.push(new D.Paragraph({ heading: [D.HeadingLevel.HEADING_1, D.HeadingLevel.HEADING_2, D.HeadingLevel.HEADING_3][+t[1] - 1], children: await inline(n), spacing: { before: 240, after: 100 } }));
      else if (t === 'P') out.push(new D.Paragraph({ children: await inline(n), indent, border, spacing: { after: 140 } }));
      else if (t === 'UL' || t === 'OL') await list(n, 0, null);
      else if (t === 'BLOCKQUOTE') await blocks(n.children, { quote: true });
      else if (t === 'PRE') for (const line of n.textContent.replace(/\n$/, '').split('\n')) out.push(new D.Paragraph({ children: [new D.TextRun({ text: line || ' ', font: 'Consolas', size: 20 })], shading: { type: 'clear', fill: 'EEEBE4' } }));
      else if (t === 'HR') out.push(new D.Paragraph({ border: { bottom: { style: 'single', size: 6, color: 'BBBBBB', space: 1 } }, spacing: { after: 160 } }));
      else if (t === 'IMG') { try { out.push(await imagePara(n)); } catch { /* skip */ } }
    }
  }
  async function list(ul, level, inst) {
    const task = ul.getAttribute('data-type') === 'taskList';
    const kind = ul.nodeName === 'OL' ? (ul.getAttribute('data-style') === 'alpha' ? 'alpha' : 'num') : task ? 'task' : ul.getAttribute('data-style') === 'dash' ? 'dash' : 'dot';
    if (inst == null) inst = ++instance;
    for (const li of ul.children) {
      const own = [...li.childNodes].filter((c) => !/^(UL|OL)$/.test(c.nodeName) && c.nodeName !== 'LABEL');
      const holder = dom.createElement('div'); own.forEach((c) => holder.appendChild(c.cloneNode(true)));
      const paras = [...holder.children].filter((c) => c.nodeName === 'P');
      const first = paras[0] ? await inline(paras[0]) : await inline(holder);
      const props = { children: first, spacing: { after: 60 } };
      if (kind === 'num' || kind === 'alpha') props.numbering = { reference: kind, level: Math.min(level, 5), instance: inst };
      else if (kind === 'dot') props.numbering = { reference: 'dot', level: Math.min(level, 5) };
      else if (kind === 'dash') props.numbering = { reference: 'dash', level: Math.min(level, 5) };
      else { props.indent = { left: 360 * (level + 1) }; props.children = [new D.TextRun({ text: li.getAttribute('data-checked') === 'true' ? '☑ ' : '☐ ' }), ...first]; }
      out.push(new D.Paragraph(props));
      for (const extra of paras.slice(1)) out.push(new D.Paragraph({ children: await inline(extra), indent: { left: 360 * (level + 2) }, spacing: { after: 60 } }));
      for (const sub of li.children) if (/^(UL|OL)$/.test(sub.nodeName)) await list(sub, level + 1, sub.nodeName === 'OL' ? null : inst);
    }
  }
  await blocks(dom.body.children);

  const lv = (fmt, texts) => Array.from({ length: 6 }, (_, i) => ({ level: i, format: fmt(i), text: texts(i), alignment: D.AlignmentType.START, style: { paragraph: { indent: { left: 720 * (i + 1), hanging: 360 } } } }));
  const doc = new D.Document({
    creator: 'Kanso', title,
    numbering: { config: [
      { reference: 'num', levels: lv(() => D.LevelFormat.DECIMAL, (i) => `%${i + 1}.`) },
      { reference: 'alpha', levels: lv((i) => (i % 2 ? D.LevelFormat.LOWER_LETTER : D.LevelFormat.UPPER_LETTER), (i) => `%${i + 1}.`) },
      { reference: 'dot', levels: lv(() => D.LevelFormat.BULLET, (i) => ['●', '○', '■'][i % 3]) },
      { reference: 'dash', levels: lv(() => D.LevelFormat.BULLET, () => '–') },
    ] },
    sections: [{ children: out }],
  });
  return D.Packer.toBlob(doc);
}

function printHtml(html) {
  const f = document.createElement('iframe');
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  f.srcdoc = html;
  f.onload = () => {
    const w = f.contentWindow;
    setTimeout(() => { w.focus(); w.print(); setTimeout(() => f.remove(), 60000); }, 250);
  };
  document.body.appendChild(f);
}

export async function exportNote(editor, title, format) {
  const name = safeName(title);
  const html = editor.getHTML();
  if (format === 'md') {
    const md = await inlineImagesInText(portableMarkdown(editor.storage.markdown.getMarkdown().replace(/\\\[\\\[([\s\S]*?)\\\]\\\]/g, '[[$1]]')));
    return download(new Blob([`# ${title}\n\n${md}`], { type: 'text/markdown;charset=utf-8' }), `${name}.md`);
  }
  if (format === 'txt') return download(new Blob([`${title}\n\n${htmlToText(html)}`], { type: 'text/plain;charset=utf-8' }), `${name}.txt`);
  const clean = await cleanHtml(html);
  if (format === 'html') return download(new Blob([pageHtml(title, clean)], { type: 'text/html;charset=utf-8' }), `${name}.html`);
  if (format === 'pdf') return printHtml(pageHtml(title, clean));
  if (format === 'docx') return download(await buildDocx(title, clean), `${name}.docx`);
}
