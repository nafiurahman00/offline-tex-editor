// Split workspace or Editor/PDF tabs. Keep the same live editor and PDF in either mode.
import { $, app, store } from './util.js';

let mode = store.get('viewMode', 'split') === 'separate' ? 'separate' : 'split';
let pane = store.get('viewPane', 'editor') === 'pdf' ? 'pdf' : 'editor';
let pdfScroll = { top: 0, left: 0 };
const tabs = [$('editorViewTab'), $('pdfViewTab')];

function applyLayout(refit = true) {
  const wrap = $('pdfWrap');
  if (!$('pdfPane').hidden) pdfScroll = { top: wrap.scrollTop, left: wrap.scrollLeft };
  $('workspace').dataset.view = mode;
  $('viewMode').value = mode;
  $('viewTabs').hidden = mode === 'split';
  $('split').hidden = mode === 'separate';
  for (const name of ['editor', 'pdf']) {
    const panel = $(name === 'editor' ? 'editorWrap' : 'pdfPane');
    const tab = $(name + 'ViewTab'), active = name === pane;
    panel.hidden = mode === 'separate' && !active;
    if (mode === 'separate') {
      panel.setAttribute('role', 'tabpanel'); panel.setAttribute('aria-labelledby', tab.id);
    } else {
      panel.removeAttribute('role'); panel.removeAttribute('aria-labelledby');
    }
    tab.setAttribute('aria-selected', active); tab.tabIndex = active ? 0 : -1;
  }
  if (!$('pdfPane').hidden) { wrap.scrollTop = pdfScroll.top; wrap.scrollLeft = pdfScroll.left; }
  if (!$('editorWrap').hidden) app.cm.refresh();
  if (refit && !$('pdfPane').hidden) app.refitPdf();
}

function showPane(name) {
  if (pane === name && (mode === 'split' || !$(name === 'editor' ? 'editorWrap' : 'pdfPane').hidden)) return;
  pane = name; store.set('viewPane', pane);
  if (mode === 'separate') applyLayout();
}

$('viewMode').onchange = () => {
  mode = $('viewMode').value === 'separate' ? 'separate' : 'split';
  store.set('viewMode', mode); applyLayout();
};
tabs.forEach((tab, index) => {
  tab.onclick = () => showPane(index === 0 ? 'editor' : 'pdf');
  tab.onkeydown = event => {
    const key = event.key;
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return;
    event.preventDefault();
    const target = key === 'Home' ? 0 : key === 'End' ? 1 : 1 - index;
    tabs[target].click(); tabs[target].focus();
  };
});

Object.assign(app, { showEditor: () => showPane('editor'), showPdf: () => showPane('pdf') });
applyLayout(false);
