export const MAX_IMG = 1.5 * 1024 * 1024;

export const loadImg = (url) => new Promise((res, rej) => {
  const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Could not load the image')); i.src = url;
});
const toBlob = (c, type, q) => new Promise((r) => c.toBlob(r, type, q));

// Shrink big photos in the browser first (max 1600px, WebP), so uploads stay small.
export async function prepareImage(file) {
  if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) throw new Error('Only PNG, JPEG, GIF or WebP images');
  if (file.type === 'image/gif') { if (file.size > MAX_IMG) throw new Error('That GIF is over 1.5 MB'); return file; }
  if (file.size <= 300 * 1024) return file;
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  return canvasToBlob(c);
}

// Smallest reasonable upload for a canvas: WebP, lowering quality and size until it fits.
export async function canvasToBlob(canvas) {
  let c = canvas;
  for (let attempt = 0; attempt < 4; attempt++) {
    for (const q of [0.9, 0.8, 0.65]) {
      const b = await toBlob(c, 'image/webp', q);
      if (b && b.type === 'image/webp' && b.size <= MAX_IMG) return b;
      if (b && b.type !== 'image/webp') { const j = await toBlob(c, 'image/jpeg', q); if (j && j.size <= MAX_IMG) return j; }
    }
    const n = document.createElement('canvas'); n.width = Math.round(c.width * 0.75); n.height = Math.round(c.height * 0.75);
    n.getContext('2d').drawImage(c, 0, 0, n.width, n.height); c = n;
  }
  throw new Error('That image is still too big after shrinking');
}

export async function uploadBlob(blob) {
  const res = await fetch('/api/images', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': blob.type }, body: blob });
  let data = null; try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok) throw new Error((data && data.error) || `Upload failed (${res.status})`);
  return data.url;
}
export const uploadImage = async (file) => uploadBlob(await prepareImage(file));

// Draw an image rotated by any angle (the canvas grows to hold the corners) and optionally flipped.
// Free-angle rotation leaves see-through corners. Cut away fully transparent margins so rotating back doesn't leave the picture small.
export function trimTransparent(src) {
  const w = src.naturalWidth || src.width, h = src.naturalHeight || src.height;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true }); ctx.drawImage(src, 0, 0);
  const d = ctx.getImageData(0, 0, w, h).data;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 12) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0 || (x0 === 0 && y0 === 0 && x1 === w - 1 && y1 === h - 1)) return c;
  const o = document.createElement('canvas'); o.width = x1 - x0 + 1; o.height = y1 - y0 + 1;
  o.getContext('2d').drawImage(c, x0, y0, o.width, o.height, 0, 0, o.width, o.height);
  return o;
}

export function drawTransformed(img, { angle = 0, flipH = false, flipV = false, maxDim = 1600 } = {}) {
  const rad = (angle * Math.PI) / 180, c = Math.abs(Math.cos(rad)), s = Math.abs(Math.sin(rad));
  const nw = img.naturalWidth || img.width, nh = img.naturalHeight || img.height;
  const W = nw * c + nh * s, H = nw * s + nh * c, k = Math.min(1, maxDim / Math.max(W, H));
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(W * k)); cv.height = Math.max(1, Math.round(H * k));
  const ctx = cv.getContext('2d');
  ctx.translate(cv.width / 2, cv.height / 2); ctx.rotate(rad); ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);
  ctx.drawImage(img, (-nw * k) / 2, (-nh * k) / 2, nw * k, nh * k);
  return cv;
}

// Bake a change into a new image file. The old one is cleaned up by the server after 24 hours (Ctrl+Z brings it back).
export async function bakeImage(url, opts, crop) {
  const img = trimTransparent(await loadImg(url));
  let cv = trimTransparent(drawTransformed(img, opts));
  if (crop) {
    const o = document.createElement('canvas');
    o.width = Math.max(1, Math.round(crop.w * cv.width)); o.height = Math.max(1, Math.round(crop.h * cv.height));
    o.getContext('2d').drawImage(cv, crop.x * cv.width, crop.y * cv.height, o.width, o.height, 0, 0, o.width, o.height);
    cv = trimTransparent(o);
  }
  return uploadBlob(await canvasToBlob(cv));
}

// Square, centred, 256px: for project icons.
export async function squareIcon(file) {
  if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) throw new Error('Only PNG, JPEG, GIF or WebP images');
  const bmp = await createImageBitmap(file);
  const side = Math.min(bmp.width, bmp.height);
  const c = document.createElement('canvas'); c.width = c.height = 256;
  c.getContext('2d').drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 256, 256);
  return uploadBlob(await canvasToBlob(c));
}
