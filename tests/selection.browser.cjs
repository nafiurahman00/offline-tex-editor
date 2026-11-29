// Optional real-browser checks: NODE_PATH=/path/to/node_modules node tests/selection.browser.cjs
// Requires Playwright and Chromium. All edits and deletions use a temporary project.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { chromium } = require('playwright');

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ote-selection-'));
  for (const [name, text] of Object.entries({
    'main.tex': '\\documentclass{article}\\begin{document}Main.\\end{document}',
    'a.tex': 'A', 'b.tex': 'B', 'c.tex': 'C', 'notes.tex': 'Notes', 'fail.tex': 'Keep',
    'folder/inner.tex': 'Inner', 'folder/clean.tex': 'Clean',
    'batch/first.tex': 'First', 'batch/later.tex': 'Later', 'pending.tex': 'Pending',
  })) {
    const target = path.join(root, name);
    fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, text);
  }
  const port = process.env.SELECTION_TEST_PORT || '8987', url = `http://127.0.0.1:${port}`;
  const server = spawn('python3', ['-m', 'offline_tex_editor', '--root', root, '--port', port, '--no-initial-compile'],
    { cwd: process.env.SELECTION_TEST_REPO || path.resolve(__dirname, '..'), stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  server.stdout.on('data', chunk => { output += chunk; });
  server.stderr.on('data', chunk => { output += chunk; });
  let browser;
  const pause = () => new Promise(resolve => setTimeout(resolve, 50));
  try {
    let ready = false;
    for (let n = 0; n < 200; n++) {
      try {
        const response = await fetch(url + '/api/files');
        if (response.ok && path.resolve((await response.json()).root) === fs.realpathSync(root)) { ready = true; break; }
      } catch {}
      await pause();
    }
    assert.ok(ready, output);
    browser = await chromium.launch({ headless: true,
      ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
    const page = await browser.newPage(), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const wait = async (predicate, arg) => {
      for (let n = 0; n < 200; n++) { if (await page.evaluate(predicate, arg)) return; await pause(); }
      throw new Error(`Timed out: ${predicate}`);
    };
    await page.goto(url);
    await wait(async () => (await import('/static/util.js')).state.current === 'main.tex');
    await page.locator('#auto').uncheck();
    const row = name => page.locator(`#files [data-path="${name}"]`);
    const plain = async name => { await row(name).locator('.nm').click(); await wait(async p => (await import('/static/util.js')).state.current === p, name); };
    const ctrl = name => row(name).locator('.nm').click({ modifiers: ['Control'] });
    const selected = () => page.locator('#files .sel').evaluateAll(rows => rows.map(r => r.dataset.path || r.dataset.dir));
    const open = name => page.evaluate(async p => (await import('/static/util.js')).app.openFile(p), name);
    const edit = text => page.evaluate(async value => (await import('/static/editor.js')).cm.setValue(value), text);
    const value = () => page.evaluate(async () => (await import('/static/editor.js')).cm.getValue());
    const clear = () => page.locator('#selClear').click();
    const remove = async () => { await page.locator('#selDelete').click(); await page.locator('#selDelete').click(); };
    const done = () => wait(() => !document.querySelector('#selDelete').disabled && document.querySelector('#status').textContent.startsWith('Deleted'));

    // Repeated toggles must not reinsert the current file when only one row remains.
    await plain('a.tex'); await ctrl('b.tex'); await ctrl('a.tex'); await ctrl('b.tex');
    assert.equal(await page.locator('#selBar').isVisible(), false);
    await ctrl('c.tex');
    assert.equal(await page.locator('#selBar').isVisible(), false, 'Ctrl-click must preserve an explicitly cleared selection');
    await plain('a.tex'); await row('c.tex').locator('.nm').click({ modifiers: ['Shift'] });
    assert.deepEqual(await selected(), ['a.tex', 'b.tex', 'c.tex']);
    await page.locator('#filter').fill('b.tex');
    assert.equal(await page.locator('#selCount').textContent(), '3 selected');
    await page.locator('#filter').fill('');

    // A confirmation cannot carry over to a different set of files.
    await plain('a.tex'); await ctrl('b.tex'); await page.locator('#selDelete').click(); await ctrl('c.tex');
    await page.locator('#selDelete').click();
    assert.equal(fs.existsSync(path.join(root, 'a.tex')), true);
    assert.match(await page.locator('#selDelete').textContent(), /Delete 3\?/);
    await clear();

    // Modified clicks do not change the New file destination; folding keeps selections.
    await page.locator('#files [data-dir="folder"] .nm').click();
    await ctrl('b.tex'); await ctrl('c.tex');
    await page.locator('#newFileBtn').click();
    assert.equal(await page.locator('#fsInput').inputValue(), 'folder/');
    await page.locator('#fsInput').press('Escape');
    await page.locator('#files [data-dir="folder"] .nm').click();
    assert.equal(await page.locator('#selCount').textContent(), '3 selected');
    const renameFolder = async (from, to) => {
      const folder = page.locator(`#files [data-dir="${from}"]`);
      await folder.hover(); await folder.locator('[title="Rename or move"]').click();
      await page.locator('#fsInput').fill(to); await page.locator('#fsInput').press('Enter');
      await wait(p => !!document.querySelector(`#files [data-dir="${p}"]`), to);
    };
    await renameFolder('folder', 'moved');
    assert.ok((await selected()).includes('moved'));
    await renameFolder('moved', 'folder');
    await clear();

    // Download saves the open edit and includes just the selection.
    await plain('a.tex'); await edit('A saved change'); await ctrl('b.tex');
    let saveRelease, saving;
    const saveGate = new Promise(resolve => { saveRelease = resolve; });
    const saveRequested = new Promise(resolve => { saving = resolve; });
    await page.route('**/api/file', async route => {
      if (route.request().method() !== 'POST') return route.continue();
      saving(); await saveGate; await route.continue();
    });
    const downloadPromise = page.waitForEvent('download');
    await page.locator('#selDownload').click();
    await saveRequested;
    await plain('c.tex'); await ctrl('b.tex');
    saveRelease();
    const download = await downloadPromise;
    await page.unroute('**/api/file');
    const archive = await download.path();
    const zipped = JSON.parse(execFileSync('python3', ['-c',
      'import json,sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); print(json.dumps({n:z.read(n).decode() for n in z.namelist()}))', archive], { encoding: 'utf8' }));
    assert.deepEqual(zipped, { 'a.tex': 'A saved change', 'b.tex': 'B' });
    await page.route('**/api/export?*', route => route.abort());
    await page.locator('#selDownload').click();
    await wait(() => document.querySelector('#status').textContent.startsWith('not downloaded:'));
    await page.unroute('**/api/export?*');

    // Existing unsaved buffers and the main file stay; an individual failure does not stop other deletions.
    await open('notes.tex'); await edit('Unsaved notes');
    await open('folder/inner.tex'); await edit('Unsaved inner');
    await plain('a.tex'); await ctrl('notes.tex'); await ctrl('main.tex'); await ctrl('fail.tex');
    await page.locator('#files [data-dir="folder"] .nm').click({ modifiers: ['Control'] });
    await ctrl('folder/clean.tex');
    await page.route('**/api/fs/delete', route => route.request().postDataJSON().path === 'fail.tex'
      ? route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ error: 'test refusal' }) }) : route.continue());
    await remove(); await done();
    const status = await page.locator('#status').textContent();
    for (const fragment of ['kept main.tex', 'skipped notes.tex, folder', 'could not delete fail.tex']) assert.ok(status.includes(fragment), status);
    assert.equal(fs.existsSync(path.join(root, 'a.tex')), false);
    assert.equal(fs.existsSync(path.join(root, 'folder/clean.tex')), false);
    for (const name of ['main.tex', 'notes.tex', 'folder/inner.tex', 'fail.tex']) assert.ok(fs.existsSync(path.join(root, name)));
    await open('notes.tex'); assert.equal(await value(), 'Unsaved notes');
    await page.unroute('**/api/fs/delete');

    // Edit a later target while the first deletion's response is held.
    await open('batch/later.tex'); await plain('batch/first.tex'); await ctrl('batch/later.tex');
    let release, arrived;
    let gate = new Promise(resolve => { release = resolve; });
    let requested = new Promise(resolve => { arrived = resolve; });
    await page.route('**/api/fs/delete', async route => {
      const response = await route.fetch(); arrived(); await gate; await route.fulfill({ response });
    });
    await remove(); await requested; await open('batch/later.tex'); await edit('New unsaved later edit'); release(); await done();
    assert.equal(fs.readFileSync(path.join(root, 'batch/later.tex'), 'utf8'), 'Later');
    assert.equal(await value(), 'New unsaved later edit');
    assert.match(await page.locator('#status').textContent(), /skipped batch\/later\.tex/);
    await page.unroute('**/api/fs/delete');

    // If the active file is edited during its own request, its buffer survives and Save restores it.
    await plain('pending.tex'); await ctrl('c.tex');
    gate = new Promise(resolve => { release = resolve; });
    requested = new Promise(resolve => { arrived = resolve; });
    await page.route('**/api/fs/delete', async route => {
      if (route.request().postDataJSON().path !== 'pending.tex') return route.continue();
      const response = await route.fetch(); arrived(); await gate; await route.fulfill({ response });
    });
    await remove(); await requested; await edit('Written while delete was in flight'); release(); await done();
    assert.equal(await value(), 'Written while delete was in flight');
    assert.match(await page.locator('#status').textContent(), /unsaved edits kept open: pending\.tex/);
    assert.equal(fs.existsSync(path.join(root, 'pending.tex')), false);
    await page.evaluate(async () => (await import('/static/util.js')).app.save('pending.tex', { compile: false }));
    assert.equal(fs.readFileSync(path.join(root, 'pending.tex'), 'utf8'), 'Written while delete was in flight');
    await page.unroute('**/api/fs/delete');
    assert.deepEqual(errors, []);
    console.log('Browser passed: toggles, ranges, filters, folder destination, folding, renames, confirmation changes, ZIP contents and selection changes during saving, network errors, protected/unsaved files, partial failures, edits during deletion and buffer recovery.');
  } finally {
    if (browser) await browser.close();
    if (server.exitCode === null && server.signalCode === null) {
      const stopped = new Promise(resolve => server.once('close', resolve));
      server.kill('SIGINT'); await stopped;
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
