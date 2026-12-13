// The PDF preview: rendering with a text layer, find in PDF, SyncTeX both ways, page number, zoom, splitters.
import * as pdfjsLib from '../vendor/pdfjs/pdf.min.mjs';
import { $, el, app, state, store, api, setStatus, debounce } from './util.js';
import { normalize, indexText, findAll, matchSpans } from './textindex.js';
import { pageLines, referencesPage } from './submitcheck.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
// isEvalSupported: false keeps pdf.js from compiling fonts to code, a defence against malicious PDFs (such as one
// pulled in by \includegraphics). The page's Content-Security-Policy forbids eval anyway.
const OPEN = { isEvalSupported: false };

const pdf = { mtime: null, rendering: false, failures: 0 };
app.pdf = pdf;
// Zoom is relative to the pane's width: 1 fits the page width.
const MIN_ZOOM = 0.25, MAX_ZOOM = 4;
const STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];
// Zoomed in this far, only the pages near the view stay drawn, and a page's canvas has at most this many pixels
// (as in pdf.js's own viewer); a long paper at 400% would otherwise hold gigabytes of canvases.
const HEAVY_ZOOM = 1.5, MAX_CANVAS_PIXELS = 16777216;
const clampZoom = z => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number.isFinite(z) ? z : 1));
let zoom = clampZoom(store.get('zoom', 1.0));

// The PDF on screen: pages, their elements and scales, and per page the draw promise, the indexed text and the
// text layer's spans. A recompile builds a new view, so work for an old one checks `v === view` and stops.
let view = null;
let loading = null, renderedWidth = 0, pendingAnchor = null;
function newView(doc, pages, els, scales, zoomLevel) {
  const v = { doc, pages, els, scales, zoom: zoomLevel, drawn: new Map(), gen: [], text: new Map(), textReady: [],
              textDivs: [], painted: [] };
  v.draw = i => { if (!v.drawn.has(i)) v.drawn.set(i, drawPage(v, i).catch(() => {})); return v.drawn.get(i); };
  return v;
}

async function drawPage(v, i) {
  const page = v.pages[i], scale = v.scales[i], vp = page.getViewport({ scale }), gen = v.gen[i];
  const dpr = Math.min(window.devicePixelRatio || 1, Math.sqrt(MAX_CANVAS_PIXELS / (vp.width * vp.height)));
  const c = el('canvas');
  c.width = vp.width * dpr; c.height = vp.height * dpr; c.style.width = vp.width + 'px'; c.style.height = vp.height + 'px';
  await page.render({ canvasContext: c.getContext('2d'), viewport: page.getViewport({ scale: scale * dpr }) }).promise;
  // Text layer: transparent text over the image, so the PDF's text can be selected, copied and searched.
  const t = await pageText(v, i), tl = el('div', { className: 'textLayer' });
  tl.style.setProperty('--scale-factor', scale);
  const layer = new pdfjsLib.TextLayer({ textContentSource: t.content, container: tl, viewport: vp });
  await layer.render();
  if (v.gen[i] !== gen) return;   // freed meanwhile (scrolled far away while zoomed in)
  v.els[i].replaceChildren(c, tl, ...v.els[i].querySelectorAll('.mark'));
  v.textDivs[i] = layer.textDivs;   // textDivs[k] is the span for t.content.items[k]
  paintFind(v, i);
}

function pageText(v, i) {
  if (!v.text.has(i)) v.text.set(i, v.pages[i].getTextContent().then(content => {
    const t = { content, ...indexText(content.items) }; v.textReady[i] = t; return t;
  }));
  return v.text.get(i);
}

// Load the compiled PDF (again) and show it.
export function loadPdf() { return render(true); }

// Show the PDF at the current width and zoom. Unless fresh, the document already loaded is laid out again, which
// is what zooming and resizing need. anchor: the spot to keep in place (see anchorAt).
function render(fresh, anchor) {
  const width = $('pdfWrap').clientWidth, renderZoom = zoom;
  if (anchor) pendingAnchor = anchor;
  if ($('pdfPane').hidden || width <= 28) return Promise.resolve();
  if (loading) return loading;
  const keep = pendingAnchor; pendingAnchor = null;
  loading = renderPdf(width, renderZoom, fresh || !view ? null : view.doc, keep).finally(() => {
    loading = null; pdf.rendering = false;
    if (!$('pdfPane').hidden && (width !== $('pdfWrap').clientWidth || renderZoom !== zoom || pendingAnchor)) render(false);
  });
  return loading;
}

async function renderPdf(width, renderZoom, doc, anchor) {
  pdf.rendering = true;
  const wrap = $('pdfWrap'), old = view, keepTop = wrap.scrollTop / Math.max(1, wrap.scrollHeight), keepLeft = wrap.scrollLeft;
  try {
    if (!doc) {
      const res = await fetch('/pdf?t=' + Date.now());
      if (!res.ok) { pdf.rendering = false; if (res.status === 404 && !view) $('pdfEmpty').textContent = 'No PDF yet — press Recompile.'; return; }
      doc = await pdfjsLib.getDocument({ data: await res.arrayBuffer(), ...OPEN }).promise;
    }
    const same = doc === old?.doc;
    // The same document at another width or zoom: keep the spot at the top of the view where it is.
    if (same && !anchor) anchor = anchorAt(old, wrap.clientWidth / 2, 0);
    const box = $('pdf'), frag = document.createDocumentFragment(), els = [], scales = [];
    const pages = same ? old.pages : [];
    const avail = width - 28;
    // 1) lay out every page (cheap), 2) draw the pages near the old scroll position before swapping,
    // 3) swap, 4) draw the rest in the background (only the pages near the view when zoomed in).
    for (let i = 1; i <= doc.numPages; i++) {
      const page = same ? pages[i - 1] : await doc.getPage(i), base = page.getViewport({ scale: 1 });
      const scale = (avail / base.width) * renderZoom, vp = page.getViewport({ scale });
      const div = el('div', { className: 'page', dataset: { page: i } });
      div.style.width = vp.width + 'px'; div.style.height = vp.height + 'px';
      frag.appendChild(div); els.push(div); scales.push(scale); if (!same) pages.push(page);
    }
    const v = newView(doc, pages, els, scales, renderZoom);
    if (same) { v.text = old.text; v.textReady = old.textReady; }   // the text does not change with the zoom
    let first = 0;
    if (anchor) first = Math.min(anchor.page, pages.length - 1);
    else {
      const totalH = scales.reduce((a, s, i) => a + pages[i].getViewport({ scale: s }).height + 12, 12);
      let y = 12; const target = keepTop * totalH;
      for (let i = 0; i < pages.length; i++) { const h = pages[i].getViewport({ scale: scales[i] }).height + 12; if (y + h > target) { first = i; break; } y += h; }
    }
    const near = [first - 1, first, first + 1, first + 2].filter(i => i >= 0 && i < pages.length);
    for (const i of near) await v.draw(i);
    box.replaceChildren(frag); view = v;
    renderedWidth = width;
    previewZoom();
    if (anchor) placeAnchor(v, anchor); else { wrap.scrollTop = keepTop * wrap.scrollHeight; wrap.scrollLeft = keepLeft; }
    $('pageCount').textContent = doc.numPages; updatePageNum();
    if (!same) {
      const s = await api('/api/status'); pdf.mtime = s.pdf_mtime; pdf.failures = 0;
      old?.doc.destroy();   // free the previous document in the pdf.js worker
    }
    pdf.rendering = false;
    if (find.query) runFind(false);   // same search on the new PDF, without moving the view
    if (heavy(v)) drawNear(v);
    else for (let i = 0; i < pages.length; i++) if (view === v) await v.draw(i);
  } catch (e) {
    // A PDF being replaced at this moment can fail to parse; the next poll retries. Report repeated failures only.
    if (++pdf.failures >= 3) { console.error('PDF render failed', e); setStatus('PDF render failed: ' + e.message, 'err'); }
  }
  pdf.rendering = false;
}

// The main document changed: forget the old PDF.
export function resetPdf() {
  view?.doc.destroy(); view = null; pdf.mtime = null;
  $('pdf').replaceChildren(el('div', { id: 'pdfEmpty' }, 'No PDF yet.'));
  $('pageCount').textContent = '–'; $('pageNum').value = '–';
}

// First page of a PDF file, for the file preview.
export async function renderPdfPage(url) {
  const doc = await pdfjsLib.getDocument({ url, ...OPEN }).promise;
  try {
    const page = await doc.getPage(1), base = page.getViewport({ scale: 1 });
    const scale = Math.min(2, (Math.min(900, $('previewBody').clientWidth - 32)) / base.width), dpr = window.devicePixelRatio || 1;
    const vp = page.getViewport({ scale: scale * dpr }), c = el('canvas');
    c.width = vp.width; c.height = vp.height; c.style.width = vp.width / dpr + 'px';
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    return c;
  } finally { setTimeout(() => doc.destroy(), 0); }
}

// The compiled PDF's page count, where its references start, and the author in its metadata (for the checks before
// submitting), or null when there is no PDF.
export async function pdfFacts() {
  const res = await fetch('/pdf?t=' + Date.now());
  if (!res.ok) return null;
  const doc = await pdfjsLib.getDocument({ data: await res.arrayBuffer(), ...OPEN }).promise;
  try {
    const pages = [];
    for (let i = 1; i <= doc.numPages; i++) pages.push(pageLines((await (await doc.getPage(i)).getTextContent()).items));
    const { info, metadata } = await doc.getMetadata();
    const creator = metadata?.get('dc:creator');
    return { pages: doc.numPages, refsPage: referencesPage(pages),
             author: (info?.Author || (Array.isArray(creator) ? creator.join(', ') : creator) || '').trim() };
  } finally { doc.destroy(); }
}

// ---------- zoom ----------
// A spot in the PDF: page, where on it (fractions of its size), and where it is in the pane (cx, cy from the pane's
// top left corner). Laid out again at another zoom, the same spot is scrolled back to the same place in the pane.
function anchorAt(v, cx, cy) {
  if (!v || !v.els.length) return null;
  const wrap = $('pdfWrap'), x = wrap.scrollLeft + cx, y = wrap.scrollTop + cy;
  let i = v.els.findIndex(e => e.offsetTop + e.offsetHeight + 6 > y);
  if (i < 0) i = v.els.length - 1;
  const e = v.els[i];
  return { page: i, fx: (x - e.offsetLeft) / e.offsetWidth, fy: (y - e.offsetTop) / e.offsetHeight, cx, cy };
}
function placeAnchor(v, a) {
  const wrap = $('pdfWrap'), e = v.els[Math.min(a.page, v.els.length - 1)];
  if (!e) return;
  wrap.scrollTop = e.offsetTop + a.fy * e.offsetHeight - a.cy;
  wrap.scrollLeft = e.offsetLeft + a.fx * e.offsetWidth - a.cx;
}

const heavy = v => v.zoom > HEAVY_ZOOM;
// Draw the pages in view and next to it; zoomed in, forget the canvases of pages far away.
function drawNear(v) {
  if (v !== view || !v.els.length) return;
  const wrap = $('pdfWrap'), top = wrap.scrollTop, bottom = top + wrap.clientHeight;
  let a = v.els.findIndex(e => e.offsetTop + e.offsetHeight >= top);
  if (a < 0) a = v.els.length - 1;
  let b = a;
  while (b + 1 < v.els.length && v.els[b + 1].offsetTop <= bottom) b++;
  for (let i = Math.max(0, a - 1); i <= Math.min(v.els.length - 1, b + 1); i++) v.draw(i);
  if (heavy(v)) for (const i of [...v.drawn.keys()]) if (i < a - 3 || i > b + 3) freePage(v, i);
}
function freePage(v, i) {
  v.drawn.delete(i); v.gen[i] = (v.gen[i] || 0) + 1;
  v.els[i].querySelectorAll('canvas, .textLayer').forEach(e => e.remove());
  v.textDivs[i] = undefined; v.painted[i] = [];
}

// While a pinch or Ctrl+scroll goes on, the pages are scaled at once (blurry for a moment) around the pointer; a
// short pause after the last step lays them out again, sharp, with the spot under the pointer kept in place.
const gesture = { target: null, anchor: null, timer: 0 };
function previewZoom() {
  const box = $('pdf');
  if (gesture.target === null || !view) { box.style.transform = ''; return; }
  box.style.transform = gesture.target === view.zoom ? '' : `scale(${gesture.target / view.zoom})`;
}
function zoomBy(factor, cx, cy, delay = 180) {
  if (!view || $('pdfPane').hidden) return;
  if (gesture.target === null) {
    const wrap = $('pdfWrap');
    gesture.target = zoom; gesture.anchor = anchorAt(view, cx, cy);
    $('pdf').style.transformOrigin = `${wrap.scrollLeft + cx}px ${wrap.scrollTop + cy}px`;
  }
  gesture.target = clampZoom(gesture.target * factor);
  previewZoom(); showZoom(gesture.target);
  clearTimeout(gesture.timer);
  gesture.timer = setTimeout(() => {
    const { target, anchor } = gesture;
    gesture.target = null;
    setZoom(target, anchor);
  }, delay);
}
function setZoom(z, anchor) {
  zoom = clampZoom(z); store.set('zoom', zoom); showZoom(zoom);
  if (zoom === view?.zoom) { previewZoom(); return; }
  render(false, anchor);
}
function showZoom(z) {
  $('zoomFit').textContent = Math.round(z * 100) + '%';
  $('zoomOut').disabled = z <= MIN_ZOOM; $('zoomIn').disabled = z >= MAX_ZOOM;
}
showZoom(zoom);
// Buttons and keys go from step to step (…, 90%, 100%, 110%, 125%, …), around the middle of the pane.
function zoomStep(up) {
  app.showPdf();
  const z = gesture.target ?? zoom;
  const next = up ? (STEPS.find(s => s > z * 1.01) ?? MAX_ZOOM) : ([...STEPS].reverse().find(s => s < z / 1.01) ?? MIN_ZOOM);
  const wrap = $('pdfWrap');
  if (view) zoomBy(next / z, wrap.clientWidth / 2, wrap.clientHeight / 2, 120); else setZoom(next);
}
function zoomToFit() {
  app.showPdf();
  const wrap = $('pdfWrap');
  if (view) zoomBy(1 / (gesture.target ?? zoom), wrap.clientWidth / 2, wrap.clientHeight / 2, 0); else setZoom(1);
}
$('zoomIn').onclick = () => zoomStep(true);
$('zoomOut').onclick = () => zoomStep(false);
$('zoomFit').onclick = zoomToFit;

// Pinching a touchpad arrives as a wheel event with ctrlKey set (Chrome, Edge, Firefox), as does Ctrl+scroll: zoom
// the PDF, not the whole page. A pinch sends many small steps, a mouse wheel few large ones (limited per step).
const pane = $('pdfPane'), wrapEl = $('pdfWrap');
const inPane = (x, y) => { const r = wrapEl.getBoundingClientRect(); return [Math.min(Math.max(x - r.left, 0), r.width), Math.min(Math.max(y - r.top, 0), r.height)]; };
pane.addEventListener('wheel', e => {
  if (!e.ctrlKey && !e.metaKey) return;
  e.preventDefault();
  const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
  zoomBy(Math.exp(-Math.max(-25, Math.min(25, dy)) / 100), ...inPane(e.clientX, e.clientY));
}, { passive: false });
// Safari sends its own gesture events for a touchpad pinch.
let gestureScale = 1;
pane.addEventListener('gesturestart', e => { e.preventDefault(); gestureScale = 1; });
pane.addEventListener('gesturechange', e => {
  e.preventDefault();
  zoomBy(e.scale / gestureScale, ...inPane(e.clientX, e.clientY)); gestureScale = e.scale;
});
pane.addEventListener('gestureend', e => e.preventDefault());
// Two fingers on a touch screen. One finger still scrolls as usual.
let pinchDist = 0;
const fingers = t => [Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY),
                      (t[0].clientX + t[1].clientX) / 2, (t[0].clientY + t[1].clientY) / 2];
wrapEl.addEventListener('touchstart', e => { pinchDist = e.touches.length === 2 ? fingers(e.touches)[0] : 0; }, { passive: true });
wrapEl.addEventListener('touchmove', e => {
  if (e.touches.length !== 2 || !pinchDist) return;
  e.preventDefault();
  const [d, x, y] = fingers(e.touches);
  if (d > 0) zoomBy(d / pinchDist, ...inPane(x, y));
  pinchDist = d;
}, { passive: false });
wrapEl.addEventListener('touchend', e => { if (e.touches.length < 2) pinchDist = 0; });

// Ctrl/Cmd with = (or +), - and 0 zoom the PDF when it is what you are looking at: the pointer is over it, the
// focus is in it, the last click was in it (and not in the editor since), or the editor is not shown. Otherwise the
// browser zooms the page as usual.
let overPdf = false, clickedPdf = false;
pane.addEventListener('pointerenter', () => { overPdf = true; });
pane.addEventListener('pointerleave', () => { overPdf = false; });
document.addEventListener('pointerdown', e => { clickedPdf = pane.contains(e.target); }, true);
const pdfInView = () => overPdf || pane.contains(document.activeElement) || $('editorWrap').hidden
  || (clickedPdf && !app.cm.getWrapperElement().contains(document.activeElement));
document.addEventListener('keydown', e => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || pane.hidden || !$('diffView').hidden || !$('preview').hidden) return;
  if (!pdfInView()) return;
  if (e.key === '=' || e.key === '+') zoomStep(true);
  else if (e.key === '-' || e.key === '_') zoomStep(false);
  else if (e.key === '0') zoomToFit();
  else return;
  e.preventDefault();
}, true);

const refitPdf = debounce(() => {
  if (pdf.rendering) refitPdf(); else render(false);
}, 300);
window.addEventListener('resize', refitPdf);
new ResizeObserver(refitPdf).observe($('pdfWrap'));

async function ensurePdf() {
  if (!view || pdf.rendering || renderedWidth !== $('pdfWrap').clientWidth) await render(!view);
  // A tab/size change may have happened during an earlier render.
  if (view && renderedWidth !== $('pdfWrap').clientWidth) await render(false);
}

// ---------- page number ----------
const pageEls = () => view ? view.els : [];
function updatePageNum() {
  const els = pageEls();
  if (!els.length || document.activeElement === $('pageNum')) return;
  const wrap = $('pdfWrap'), mid = wrap.scrollTop + wrap.clientHeight / 2;
  let cur = 1;
  for (let i = 0; i < els.length; i++) { if (els[i].offsetTop <= mid) cur = i + 1; else break; }
  $('pageNum').value = cur;
}
let pageT; $('pdfWrap').addEventListener('scroll', () => { if (!pageT) pageT = requestAnimationFrame(() => { pageT = 0; updatePageNum(); if (view && heavy(view)) drawNear(view); }); });
$('pageNum').addEventListener('keydown', async ev => {
  if (ev.key === 'Enter') {
    const requestedPage = parseInt($('pageNum').value, 10);
    app.showPdf();
    await ensurePdf();
    const n = requestedPage, els = pageEls();
    if (n >= 1 && n <= els.length) $('pdfWrap').scrollTop = els[n - 1].offsetTop - 12;
    $('pageNum').blur();
  } else if (ev.key === 'Escape') $('pageNum').blur();
});
$('pageNum').addEventListener('focus', () => $('pageNum').select());
$('pageNum').addEventListener('blur', updatePageNum);

// ---------- SyncTeX: PDF -> source (double-click), source -> PDF (button / Ctrl+J) ----------
$('pdf').addEventListener('dblclick', async ev => {
  const div = ev.target.closest('.page'); if (!div || !view) return;
  window.getSelection().removeAllRanges();   // the double-click also selected a word in the text layer
  const i = +div.dataset.page, rect = div.getBoundingClientRect(), s = view.scales[i - 1];
  const x = (ev.clientX - rect.left) / s, y = (ev.clientY - rect.top) / s;
  const r = await api(`/api/synctex/edit?page=${i}&x=${x.toFixed(1)}&y=${y.toFixed(1)}`);
  if (r.ok && r.path) app.openFile(r.path, r.line, { flash: true }); else setStatus(r.error || 'no source for that spot', 'err');
});
export async function syncToPdf() {
  if (!state.current) return;
  app.showPdf();
  await ensurePdf();
  if (!view) return setStatus('no PDF location (compile first?)', 'err');
  const line = app.cm.getCursor().line + 1;
  const r = await api(`/api/synctex/view?path=${encodeURIComponent(state.current)}&line=${line}`);
  if (!r.ok) return setStatus(r.error || 'no PDF location (compile first?)', 'err');
  const div = view.els[r.page - 1]; if (!div) return;
  const y = r.y * view.scales[r.page - 1];
  $('pdfWrap').scrollTop = div.offsetTop + y - $('pdfWrap').clientHeight / 3;
  const m = el('div', { className: 'mark' }); m.style.top = (y - 14) + 'px'; div.appendChild(m);
  setTimeout(() => { m.style.opacity = 0; }, 900); setTimeout(() => m.remove(), 2200);
}
$('syncBtn').onclick = syncToPdf;

// ---------- splitters ----------
(() => {
  const main = document.querySelector('main'), side = $('side'), sideSplit = $('sideSplit');
  const editor = $('editorWrap'), split = $('split');
  const minSide = 200, savedSide = store.get('sidebarWidth', 264);
  let preferredSide = Number.isFinite(savedSide) ? savedSide : 264;
  function setSideWidth(width) {
    const max = Math.max(minSide, Math.floor(main.clientWidth * .45));
    const clamped = Math.min(max, Math.max(minSide, Math.round(width)));
    main.style.setProperty('--side-width', `${clamped}px`);
    sideSplit.setAttribute('aria-valuemin', minSide);
    sideSplit.setAttribute('aria-valuemax', max);
    sideSplit.setAttribute('aria-valuenow', clamped);
    return clamped;
  }
  setSideWidth(preferredSide);
  window.addEventListener('resize', () => setSideWidth(preferredSide));

  function resizeSide(width) {
    preferredSide = setSideWidth(width);
    store.set('sidebarWidth', preferredSide);
  }
  function setEditorShare(value) {
    const share = Math.min(.8, Math.max(.2, value));
    main.style.setProperty('--editor-fr', `${share}fr`);
    main.style.setProperty('--pdf-fr', `${1 - share}fr`);
    return share;
  }
  const savedSplit = store.get('split', .5);
  setEditorShare(Number.isFinite(savedSplit) ? savedSplit : .5);

  let activePointer = null;
  function dragDivider(handle, resize) {
    let offset;
    handle.onpointerdown = e => {
      if (!e.isPrimary || e.button !== 0 || activePointer !== null) return;
      offset = e.clientX - handle.getBoundingClientRect().left;
      handle.setPointerCapture(e.pointerId);
      activePointer = e.pointerId;
      document.body.style.userSelect = 'none';
    };
    handle.onpointermove = e => {
      if (e.pointerId !== activePointer) return;
      resize(e.clientX - offset);
      app.cm.refresh();
    };
    handle.onlostpointercapture = e => {
      if (e.pointerId !== activePointer) return;
      activePointer = null;
      document.body.style.userSelect = '';
      refitPdf();
    };
  }
  dragDivider(sideSplit, x => resizeSide(x - main.getBoundingClientRect().left));
  dragDivider(split, x => {
    const left = editor.getBoundingClientRect().left;
    const available = main.getBoundingClientRect().right - left - split.offsetWidth;
    store.set('split', setEditorShare((x - left) / available));
  });
  sideSplit.onkeydown = e => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    resizeSide(side.getBoundingClientRect().width + (e.key === 'ArrowLeft' ? -16 : 16));
    app.cm.refresh();
    refitPdf();
  };
})();

// ---------- find in PDF ----------
const find = { query: '', matches: [], cur: -1, view: null, run: 0 };

// Wrap this page's matches in highlight spans inside the text layer, after undoing the previous paint.
function paintFind(v, i) {
  const divs = v.textDivs[i], t = v.textReady[i]; if (!divs || !t) return;
  for (const k of v.painted[i] || []) divs[k].textContent = t.content.items[k].str;
  const ranges = new Map();
  if (find.view === v) find.matches.forEach((m, n) => {
    if (m.page !== i) return;
    for (const [k, [a, b]] of matchSpans(t.map, m.start, m.end)) { if (!ranges.has(k)) ranges.set(k, []); ranges.get(k).push([a, b, n === find.cur]); }
  });
  for (const [k, rs] of ranges) {
    const s = t.content.items[k].str, parts = []; let pos = 0;
    rs.sort((x, y) => x[0] - y[0]);
    for (const [a, b, cur] of rs) {
      if (a < pos) continue;
      if (a > pos) parts.push(document.createTextNode(s.slice(pos, a)));
      parts.push(el('span', { className: cur ? 'hl cur' : 'hl' }, s.slice(a, b))); pos = b;
    }
    if (pos < s.length) parts.push(document.createTextNode(s.slice(pos)));
    divs[k].replaceChildren(...parts);
  }
  v.painted[i] = [...ranges.keys()];
}
function showFindCount() {
  const n = find.matches.length, c = $('findCount');
  c.textContent = !find.query ? '' : n ? `${find.cur + 1} of ${n}` : 'No results';
  c.className = find.query && !n ? 'none' : '';
}
// Search every page. jump: the query changed, so select the first match from the visible page on and scroll to
// it; otherwise (a recompile) keep the current match number and leave the view where it is.
async function runFind(jump) {
  const v = view, q = normalize($('findInput').value).trim(), run = ++find.run, prev = find.cur;
  const prevView = find.view, prevPages = new Set(find.matches.map(m => m.page));
  const matches = [];
  if (v && q) for (let i = 0; i < v.pages.length; i++) {
    const t = await pageText(v, i);
    if (run !== find.run || v !== view) return;   // a newer search or a new PDF took over
    for (const m of findAll(t.text, q)) matches.push({ page: i, ...m });
  }
  Object.assign(find, { query: q, matches, view: v });
  const visible = (parseInt($('pageNum').value, 10) || 1) - 1;
  find.cur = !matches.length ? -1 : jump ? Math.max(0, matches.findIndex(m => m.page >= visible)) : Math.min(Math.max(prev, 0), matches.length - 1);
  if (prevView === v) prevPages.forEach(i => paintFind(v, i));   // clear the old highlights
  if (v) new Set(matches.map(m => m.page)).forEach(i => paintFind(v, i));
  showFindCount();
  if (jump && matches.length) gotoMatch(find.cur);
}
async function gotoMatch(n) {
  const v = find.view, total = find.matches.length; if (!v || v !== view || !total) return;
  const old = find.matches[find.cur]; find.cur = (n + total) % total;
  const m = find.matches[find.cur]; showFindCount();
  if (old && old.page !== m.page) paintFind(v, old.page);
  await v.draw(m.page); if (v !== view) return;
  paintFind(v, m.page);
  const e = v.els[m.page].querySelector('.hl.cur'), wrap = $('pdfWrap'); if (!e) return;
  const r = e.getBoundingClientRect(), w = wrap.getBoundingClientRect();
  if (r.top < w.top + 50 || r.bottom > w.bottom - 20) wrap.scrollTop += r.top - w.top - wrap.clientHeight / 3;
  if (r.left < w.left || r.right > w.right) wrap.scrollLeft += r.left - w.left - wrap.clientWidth / 3;
}
export async function openFind() {
  app.showPdf();
  $('pdfFind').hidden = false; $('findInput').focus(); $('findInput').select();
  await ensurePdf();
  if (!$('pdfPane').hidden && $('findInput').value.trim()) runFind(true);
}
function closeFind() {
  $('pdfFind').hidden = true; find.run++;
  const v = find.view, pages = new Set(find.matches.map(m => m.page));
  Object.assign(find, { query: '', matches: [], cur: -1 });
  if (v) pages.forEach(i => paintFind(v, i));
  showFindCount();
}
let findT;
$('findInput').addEventListener('input', () => { clearTimeout(findT); findT = setTimeout(() => runFind(true), 200); });
$('findInput').addEventListener('keydown', e => {
  if (e.key === 'Enter') {
    e.preventDefault(); clearTimeout(findT);
    if (normalize($('findInput').value).trim() !== find.query || find.view !== view) return runFind(true);
    gotoMatch(find.cur + (e.shiftKey ? -1 : 1));
  } else if (e.key === 'Escape') { e.preventDefault(); closeFind(); }
});
$('findNext').onclick = () => gotoMatch(find.cur + 1);
$('findPrev').onclick = () => gotoMatch(find.cur - 1);
$('findClose').onclick = closeFind;
$('findBtn').onclick = openFind;

Object.assign(app, { loadPdf, resetPdf, renderPdfPage, syncToPdf, openFind, refitPdf, pdfFacts });
