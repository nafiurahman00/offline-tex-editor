// Optional Playwright + Chromium + pdflatex check against a disposable project.
// NODE_PATH=/path/to/node_modules CHROMIUM_PATH=/path/to/chromium node tests/downloads.browser.cjs
// Set DOWNLOAD_TEST_GRAMMAR=1 to check downloads with the optional grammar companion enabled.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { chromium } = require('playwright');

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ote-downloads-'));
  const grammar = process.env.DOWNLOAD_TEST_GRAMMAR === '1';
  const source = '\\documentclass{article}\n\\begin{document}They is ready.\\end{document}\n';
  fs.writeFileSync(path.join(root, 'main.tex'), source);
  fs.mkdirSync(path.join(root, 'build'));
  execFileSync('pdflatex', ['-interaction=nonstopmode', '-halt-on-error', '-jobname=paper', '-output-directory=build', 'main.tex'], { cwd: root });
  fs.writeFileSync(path.join(root, 'build/paper.bbl'), 'Compiled bibliography');
  fs.writeFileSync(path.join(root, 'refs.bib'), '@book{sample,title={Sample}}');
  fs.writeFileSync(path.join(root, 'custom.sty'), '% Custom style');
  fs.writeFileSync(path.join(root, '.env'), 'EXCLUDED');
  const pdfPath = path.join(root, 'build/paper.pdf'), pdfBytes = fs.readFileSync(pdfPath);
  const port = process.env.DOWNLOAD_TEST_PORT || '8991', url = `http://127.0.0.1:${port}`;
  const server = spawn('python3', ['-m', 'offline_tex_editor', '--root', root, '--jobname', 'paper',
    '--port', port, '--no-initial-compile', ...(grammar ? ['--grammar'] : [])],
    { cwd: path.resolve(__dirname, '..'), stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '', browser;
  server.stdout.on('data', data => { output += data; }); server.stderr.on('data', data => { output += data; });
  try {
    let ready = false;
    for (let n = 0; n < 200; n++) {
      try {
        const r = await fetch(url + '/api/files');
        if (r.ok && (await r.json()).root === fs.realpathSync(root)) { ready = true; break; }
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    assert.ok(ready, output);
    browser = await chromium.launch({ headless: true,
      ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } }), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    // Poll through evaluate, like the other browser suites, without unsafe-eval under the page's CSP.
    const wait = async (fn, arg) => {
      for (let n = 0; n < 200; n++) {
        if (await page.evaluate(fn, arg)) return;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      throw new Error(`Timed out: ${fn}`);
    };
    await page.goto(url);
    await wait(async () => {
      const { state } = await import('/static/util.js');
      return state.current === 'main.tex' && state.settings?.job === 'paper';
    });
    await page.locator('#auto').uncheck();
    if (grammar) {
      await page.getByRole('tab', { name: 'Grammar', exact: true }).click();
      await wait(() => document.querySelectorAll('.grammar-issue').length > 0);
      assert.match(await page.locator('.grammar-issues').textContent(), /are/);
    }
    await page.getByRole('tab', { name: 'Download', exact: true }).click();
    assert.equal(await page.locator('#downloadPane').isVisible(), true);
    assert.equal(await page.locator('#filesPane').isVisible(), false);
    assert.equal(await page.locator('[data-tab="download"] use').getAttribute('href'), '#i-download');
    const download = async id => {
      const pending = page.waitForEvent('download');
      await page.locator('#' + id).click();
      const file = await pending;
      await wait(() => !document.querySelector('#downloadSourcesBtn').disabled);
      return file;
    };
    const unzip = async file => JSON.parse(execFileSync('python3', ['-c',
      'import json,sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); print(json.dumps({n:z.read(n).decode() for n in z.namelist()}))',
      await file.path()], { encoding: 'utf8' }));

    const pdf = await download('downloadPdfBtn');
    assert.equal(pdf.suggestedFilename(), 'paper.pdf');
    assert.deepEqual(fs.readFileSync(await pdf.path()), pdfBytes);
    fs.unlinkSync(pdfPath);
    await page.locator('#downloadPdfBtn').click();
    await wait(() => document.querySelector('#downloadNote').textContent.includes('compile first'));
    fs.writeFileSync(pdfPath, pdfBytes);

    await page.evaluate(async () => {
      const { cm } = await import('/static/editor.js'); cm.setValue(cm.getValue() + '% Saved by ZIP download\n');
    });
    const sources = await download('downloadSourcesBtn');
    assert.equal(sources.suggestedFilename(), path.basename(root) + '-sources.zip');
    const files = await unzip(sources);
    assert.deepEqual(Object.keys(files).sort(), ['custom.sty', 'main.tex', 'refs.bib']);
    assert.match(files['main.tex'], /Saved by ZIP download/);
    assert.equal(fs.readFileSync(path.join(root, 'main.tex'), 'utf8'), files['main.tex']);

    const submission = await download('downloadSubmissionBtn');
    assert.equal(submission.suggestedFilename(), path.basename(root) + '-submission.zip');
    assert.deepEqual(await unzip(submission), { ...files, 'main.bbl': 'Compiled bibliography' });
    assert.match(await page.locator('#downloadNote').textContent(), /may be out of date/);
    fs.unlinkSync(path.join(root, 'build/paper.bbl'));
    await download('downloadSubmissionBtn');
    assert.match(await page.locator('#downloadNote').textContent(), /no .bbl/);

    // Refused saves and network failures leave the controls usable and report the reason.
    await page.route('**/api/file', route => route.request().method() === 'POST'
      ? route.fulfill({ status: 403, contentType: 'application/json', body: '{"error":"Save refused"}' }) : route.continue());
    await page.evaluate(async () => (await import('/static/editor.js')).cm.setValue('Unsaved edit'));
    let exports = 0;
    page.on('request', r => { if (r.url().includes('/api/export')) exports++; });
    await page.locator('#downloadSourcesBtn').click();
    await wait(() => document.querySelector('#downloadNote').textContent.includes('could not be saved'));
    assert.equal(exports, 0);
    await page.unroute('**/api/file');
    await page.route('**/api/export?*', route => route.abort());
    await page.locator('#downloadSourcesBtn').click();
    await wait(() => document.querySelector('#downloadNote').textContent.includes('not reachable'));
    assert.equal(await page.locator('#downloadSubmissionBtn').isEnabled(), true);
    await page.unroute('**/api/export?*');
    assert.deepEqual(errors, []);
    if (process.env.DOWNLOAD_TEST_SCREENSHOT) await page.screenshot({ path: process.env.DOWNLOAD_TEST_SCREENSHOT });
    console.log(`Sidebar PDF, source ZIP, submission ZIP, saved edits, and download errors${grammar ? ' with grammar enabled' : ''}: passed`);
  } finally {
    if (browser) await browser.close();
    server.kill('SIGTERM');
    await new Promise(resolve => server.exitCode !== null ? resolve() : server.once('exit', resolve));
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
