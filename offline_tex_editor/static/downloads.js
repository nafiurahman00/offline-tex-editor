// Sidebar downloads: the last compiled PDF, saved sources, or sources with the compiled bibliography.
import { $, el, app, state, project } from './util.js';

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
