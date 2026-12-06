// Sidebar downloads: the last compiled PDF, saved sources, or sources with the compiled bibliography.
import { $, el, app, state, project, api, store, pkey } from './util.js';

const buttons = ['downloadPdfBtn', 'downloadSourcesBtn', 'downloadSubmissionBtn'].map($);

async function download(kind) {
  const note = $('downloadNote'), pdf = kind === 'pdf';
  const say = (text, error = false) => { note.textContent = text; note.classList.toggle('err', error); };
  buttons.forEach(b => { b.disabled = true; });
  say(pdf ? 'Downloading…' : 'Saving open files…');
  try {
    if (!pdf && !(await app.saveAll())) {
      say('Not downloaded: an open file could not be saved.', true);
      return;
    }
    const r = await fetch(pdf ? '/pdf' : `/api/export?kind=${kind}`);
    if (!r.ok) {
      say(`Not downloaded: ${(await r.json().catch(() => ({}))).error || r.status}`, true);
      return;
    }
    const folder = project.root.split(/[\\/]/).filter(Boolean).pop() || 'project';
    const job = state.settings?.job || project.main.split('/').pop().replace(/\.tex$/i, '');
    const name = pdf ? `${job}.pdf` : `${folder}-${kind}.zip`;
    const url = URL.createObjectURL(await r.blob());
    el('a', { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    const warning = r.headers.get('X-Export-Note');
    say(warning ? decodeURIComponent(warning) : `Downloaded ${name}.`);
  } catch {
    say('Not downloaded: the editor server is not reachable.', true);
  } finally {
    buttons.forEach(b => { b.disabled = false; });
  }
}

$('downloadPdfBtn').onclick = () => download('pdf');
$('downloadSourcesBtn').onclick = () => download('sources');
$('downloadSubmissionBtn').onclick = () => download('submission');

// ---------- before you submit ----------
// Checks of the last compile, the PDF and the saved sources. Each finding links to its place in the sources.
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function report(groups) {
  $('checkOut').replaceChildren(...groups.map(([title, items]) => el('div', { className: 'checkGroup' }, el('b', {}, title),
    el('ul', {}, ...items.map(([level, text, places = []]) => el('li', { className: level }, text,
      ...places.slice(0, 8).map(p => el('button', { className: 'link', title: p.text || '',
        onclick: () => app.openFile(p.file, p.line, { flash: true }) }, `${p.file}:${p.line}`)),
      places.length > 8 ? el('span', { className: 'muted' }, ` and ${places.length - 8} more`) : null))))));
}

async function runCheck() {
  const out = $('checkOut'), limit = parseInt($('pageLimit').value, 10) || 0, blind = $('blindChk').checked;
  $('checkBtn').disabled = true; out.textContent = 'Checking…';
  try {
    const [r, pdf] = await Promise.all([api('/api/check'), app.pdfFacts().catch(() => null)]);
    if (!r.ok) { out.textContent = r.error || 'The check failed.'; return; }
    const compile = !r.compiled ? [['err', 'Not compiled yet: recompile, then check again.']]
      : [r.errors ? ['err', `${plural(r.errors, 'error')} in the last compile; see Logs.`] : ['ok', 'Compiled without errors.'],
         ...(r.stale ? [['warn', 'Files were saved after the last compile: recompile to check the current version.']] : [])];
    const refs = [];
    if (r.undefined_refs.length) refs.push(['err', `Undefined \\ref labels: ${r.undefined_refs.join(', ')}`]);
    if (r.undefined_cites.length) refs.push(['err', `Citations not found in the bibliography: ${r.undefined_cites.join(', ')}`]);
    if (!refs.length && r.compiled) refs.push(['ok', 'Every reference and citation was found.']);
    // Venues count pages differently (appendices, references, cover pages), so the page limit is for checking by hand.
    const pages = [];
    if (pdf) {
      const body = pdf.refsPage || pdf.pages;
      pages.push(['info', pdf.refsPage ? `${plural(pdf.pages, 'page')}; the references seem to start on page ${pdf.refsPage}.`
                                       : `${plural(pdf.pages, 'page')} (no References heading found).`]);
      if (limit && body > limit + 1) pages.push(['review', `Check: the text seems to run to page ${body}, and the limit you set is ${limit}.`]);
      else if (limit && body === limit + 1 && pdf.refsPage) pages.push(['review', `Check: the references start on page ${body}, which is fine if the text before them ends on page ${limit}.`]);
      else if (limit && body > limit) pages.push(['review', `Check: ${plural(body, 'page')}, and the limit you set is ${limit}.`]);
      else if (limit) pages.push(['info', `Within the limit of ${plural(limit, 'page')} you set, as far as the References heading shows.`]);
    } else pages.push(['warn', 'No PDF to check yet.']);
    const layout = r.overfull.length
      ? [['warn', `${plural(r.overfull.length, 'line')} stick${r.overfull.length === 1 ? 's' : ''} out into the margin; the widest by ${r.overfull[0].pt.toFixed(1)}pt:`,
          r.overfull.filter(o => !o.external).map(o => ({ ...o, text: `${o.pt.toFixed(1)}pt too wide` }))]]
      : r.compiled ? [['ok', 'No lines stick out into the margin.']] : [];
    const notes = r.todo.length ? [['warn', `${plural(r.todo.length, 'note')} left in the text (TODO, \\todo, …):`, r.todo]]
                                : [['ok', 'No TODO notes left in the text.']];
    const groups = [['Compile', compile], ['References', refs], ['Page limit (to check by hand)', pages], ['Layout', layout], ['Notes', notes]];
    if (blind) {
      const acmAnon = r.doc_class === 'acmart' && r.anonymous;   // acmart's anonymous option hides acks itself
      const acks = r.acks.filter(a => !(acmAnon && /begin/.test(a.text)));
      // Venues' anonymity rules differ, so each of these is something to look at, not a rule that was broken.
      const anon = [];
      if (pdf?.author) anon.push(['review', `Check: the PDF's properties name an author: ${pdf.author}. Clear pdfauthor in \\hypersetup, or use the class's anonymous option.`]);
      if (r.doc_class === 'acmart' && !r.anonymous) anon.push(['review', 'Check: acmart hides the authors with its anonymous option: \\documentclass[sigconf,review,anonymous]{acmart}.']);
      if (acks.length) anon.push(['review', 'Check: acknowledgements are usually left out of an anonymous submission:', acks]);
      if (r.self_cite.length) anon.push(['review', 'Check: wording that cites your own work as yours (in the third person it does not name you):', r.self_cite]);
      if (r.link.length) anon.push(['review', 'Check: links that may name you (an anonymized copy, such as anonymous.4open.science, does not):', r.link]);
      if (!anon.length) anon.push(['info', 'Nothing found that gives the authors away. The author list and the text itself are not checked: read the first page.']);
      groups.push(['Double-blind review (to check by hand)', anon]);
    }
    report(groups.filter(([, items]) => items.length));
    out.prepend(el('p', { className: 'note' }, 'Hints, not rules: venues and layouts differ, so look at each finding yourself. '
      + 'Nothing here stops a download.'));
  } finally { $('checkBtn').disabled = false; }
}

// Kept per project, so read when the panel opens: the project is not known yet when this module loads.
function restoreCheck() {
  $('pageLimit').value = store.get(pkey('pageLimit'), '') || '';
  $('blindChk').checked = store.get(pkey('blind'), false);
}
new MutationObserver(() => { if (!$('downloadPane').hidden) restoreCheck(); })
  .observe($('downloadPane'), { attributes: true, attributeFilter: ['hidden'] });
$('pageLimit').onchange = () => store.set(pkey('pageLimit'), parseInt($('pageLimit').value, 10) || null);
$('blindChk').onchange = () => store.set(pkey('blind'), $('blindChk').checked);
$('checkBtn').onclick = runCheck;
