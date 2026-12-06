// A preview of the math at the cursor, drawn under it by KaTeX (vendor/katex), which is loaded the first time it is
// needed. The project's own \newcommand and \DeclareMathOperator definitions are used.
import { $, el, app, state, store, api, debounce } from './util.js';
import { mathAt, katexSource, KATEX_OPTIONS } from './math.js';

const cm = app.cm;
const ERROR = KATEX_OPTIONS.errorColor;
let loading = null, macros = null, box = null, serial = 0;

function loadKatex() {
  loading ??= new Promise((resolve, reject) => {
    document.head.append(el('link', { rel: 'stylesheet', href: 'vendor/katex/katex.min.css' }));
    document.head.append(el('script', { src: 'vendor/katex/katex.min.js', onload: () => resolve(window.katex),
                                        onerror: () => { loading = null; reject(new Error('KaTeX did not load')); } }));
  });
  return loading;
}
async function loadMacros() {
  if (!macros) { const r = await api('/api/macros'); macros = r.ok ? r.macros : {}; }
  return macros;
}

function hide() { box?.remove(); box = null; }
const enabled = () => $('mathChk').checked && /\.(tex|ltx)$/i.test(state.current || '');

const update = debounce(async () => {
  const run = ++serial, doc = cm.getDoc(), text = doc.getValue();
  const m = enabled() ? mathAt(text, doc.indexFromPos(doc.getCursor())) : null;
  if (!m || !m.tex.trim()) return hide();
  let katex, defs;
  try { [katex, defs] = await Promise.all([loadKatex(), loadMacros()]); } catch { return hide(); }
  if (run !== serial || doc !== cm.getDoc() || doc.getValue() !== text) return;   // a newer update follows
  const out = el('div', { className: 'mathPreview', role: 'status',
                          title: 'Drawn by KaTeX: the compiled PDF may look different' });
  // A copy of the macros: \gdef in a formula would otherwise change them for the next one.
  try {
    katex.render(katexSource(m), out, { ...KATEX_OPTIONS, displayMode: m.display, macros: { ...defs } });
  } catch (e) {   // KaTeX throws only on its own bugs or a bad option; keep the editor going regardless
    out.replaceChildren(el('div', { className: 'mathErr' }, `Cannot preview: ${e.message}`));
  }
  // KaTeX draws a command it does not know in the error colour; a syntax error replaces the whole formula.
  const unknown = [...new Set([...out.querySelectorAll(`mstyle[mathcolor="${ERROR}"] mtext`)].map(e => e.textContent))];
  const err = out.querySelector('.katex-error')?.title.replace(/^KaTeX parse error: /, '');
  if (err) out.append(el('div', { className: 'mathErr' }, `Cannot preview: ${err}`));
  else if (unknown.length) out.append(el('div', { className: 'mathErr' },
    `Not known to the preview: ${unknown.join(', ')} (from a package, or not defined yet)`));
  hide();
  box = out;
  cm.addWidget(doc.posFromIndex(m.to), box, false);
}, 150);

cm.on('cursorActivity', update);
cm.on('swapDoc', hide);
$('mathChk').checked = store.get('mathPreview', true);
$('mathChk').onchange = () => { store.set('mathPreview', $('mathChk').checked); update(); };

// After a save: read the macros again, and redraw the formula at the cursor with them.
Object.assign(app, { refreshMacros: () => { macros = null; update(); } });
