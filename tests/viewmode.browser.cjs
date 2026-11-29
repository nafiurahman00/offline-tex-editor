// Optional Playwright test with a real three-page PDF. All edits use a temporary project.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { chromium } = require('playwright');

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ote-viewmode-'));
  const source = ['\\documentclass{article}', '\\begin{document}', 'First page for the view test.',
    ...Array.from({ length: 180 }, (_, n) => `% Source line ${n}`),
    '\\newpage', 'Second page needle.', '\\newpage', 'Third page.', '\\end{document}'].join('\n');
  fs.writeFileSync(path.join(root, 'main.tex'), source);
  fs.writeFileSync(path.join(root, 'other.tex'), 'Other source.');
  fs.mkdirSync(path.join(root, 'build'));
  execFileSync('pdflatex', ['-interaction=nonstopmode', '-halt-on-error', '-synctex=1', '-output-directory=build', 'main.tex'], { cwd: root });
  const port = process.env.VIEW_TEST_PORT || '8989', url = `http://127.0.0.1:${port}`;
  const server = spawn('python3', ['-m', 'offline_tex_editor', '--root', root, '--port', port, '--no-initial-compile'],
    { cwd: path.resolve(__dirname, '..'), stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '', browser;
  server.stdout.on('data', data => { output += data; }); server.stderr.on('data', data => { output += data; });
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
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } }), errors = [], external = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error' && message.text().includes('PDF render failed')) errors.push(message.text()); });
    page.on('request', request => { if (/^https?:/.test(request.url()) && !request.url().startsWith(url)) external.push(request.url()); });
    const wait = async (predicate, arg) => {
      for (let n = 0; n < 200; n++) { if (await page.evaluate(predicate, arg)) return; await pause(); }
      throw new Error(`Timed out: ${predicate}`);
    };
    const rendered = () => wait(async () => {
      const { app } = await import('/static/util.js');
      const canvas = document.querySelector('#pdf .page canvas');
      return !app.pdf.rendering && canvas && Math.abs(parseFloat(canvas.style.width) - (document.querySelector('#pdfWrap').clientWidth - 28)) < 2;
    });
    await page.goto(url);
    await wait(async () => (await import('/static/util.js')).state.current === 'main.tex');
    await page.locator('#auto').uncheck(); await rendered();
    assert.equal(await page.getByLabel('View', { exact: true }).inputValue(), 'split');
    assert.equal(await page.locator('#viewTabs').isVisible(), false);
    const editor = await page.locator('#editorWrap').boundingBox(), pdf = await page.locator('#pdfPane').boundingBox();
    assert.ok(pdf.x > editor.x + editor.width && Math.abs(pdf.y - editor.y) < 1);
    assert.equal(await page.locator('#pageCount').textContent(), '3');

    // Splitter sizes still apply inside the workspace.
    const divider = await page.locator('#split').boundingBox();
    await page.mouse.move(divider.x + 3, divider.y + 50); await page.mouse.down();
    await page.mouse.move(divider.x + 83, divider.y + 50); await page.mouse.up(); await rendered();
    assert.ok((await page.locator('#editorWrap').boundingBox()).width > editor.width + 50);

    await page.evaluate(async () => {
      const { cm } = await import('/static/editor.js');
      cm.replaceRange('\n% Unsaved edit', { line: cm.lastLine(), ch: cm.getLine(cm.lastLine()).length });
      cm.setCursor({ line: 150, ch: 4 }); cm.scrollIntoView({ line: 150, ch: 4 }, 100);
    });
    const before = await page.evaluate(async () => {
      const { cm } = await import('/static/editor.js'); return { text: cm.getValue(), cursor: cm.getCursor(), top: cm.getScrollInfo().top };
    });
    await page.getByLabel('View', { exact: true }).selectOption('separate');
    const editorTab = page.getByRole('tab', { name: 'Editor', exact: true }), pdfTab = page.getByRole('tab', { name: 'PDF', exact: true });
    assert.equal(await editorTab.getAttribute('aria-selected'), 'true');
    assert.equal(await page.locator('#pdfPane').isVisible(), false);
    assert.equal(await page.locator('#split').isVisible(), false);
    await pdfTab.click(); await rendered();
    assert.equal(await page.locator('#editorWrap').isVisible(), false);
    assert.ok((await page.locator('#pdfPane').boundingBox()).width > pdf.width + 100);
    await editorTab.click();
    const after = await page.evaluate(async () => {
      const { cm } = await import('/static/editor.js'); return { text: cm.getValue(), cursor: cm.getCursor(), top: cm.getScrollInfo().top };
    });
    assert.deepEqual(after, before);
    await editorTab.press('ArrowRight'); await rendered();
    assert.equal(await pdfTab.getAttribute('aria-selected'), 'true');
    await pdfTab.press('Home'); assert.equal(await editorTab.getAttribute('aria-selected'), 'true');

    // PDF find reveals its tab and scrolls to the matching page.
    await page.locator('#findBtn').click(); await page.locator('#findInput').fill('needle');
    await wait(() => document.querySelector('#findCount').textContent === '1 of 1');
    assert.equal(await pdfTab.getAttribute('aria-selected'), 'true');
    const pdfTop = await page.locator('#pdfWrap').evaluate(wrap => wrap.scrollTop);
    assert.ok(pdfTop > 100);
    await editorTab.click(); await pdfTab.click(); await rendered();
    assert.ok(Math.abs(await page.locator('#pdfWrap').evaluate(wrap => wrap.scrollTop) - pdfTop) < 3);
    await page.locator('#findClose').click();

    // Inverse and forward SyncTeX reveal the destination tab.
    const inverse = page.waitForResponse(response => response.url().includes('/api/synctex/edit?'));
    await page.locator('#pdf .page[data-page="2"] .textLayer span').filter({ hasText: 'Second page needle.' }).first().dblclick();
    assert.equal((await (await inverse).json()).path, 'main.tex');
    await wait(() => !document.querySelector('#editorWrap').hidden);
    await page.evaluate(async () => (await import('/static/editor.js')).cm.setCursor({ line: 2, ch: 1 }));
    const forward = page.waitForResponse(response => response.url().includes('/api/synctex/view?'));
    await page.locator('#syncBtn').click();
    assert.equal((await (await forward).json()).page, 1);
    assert.equal(await pdfTab.getAttribute('aria-selected'), 'true');
    await wait(() => !!document.querySelector('#pdf .mark'));

    await page.locator('#files .f[data-path="other.tex"] .nm').click();
    await wait(async () => (await import('/static/util.js')).state.current === 'other.tex');
    assert.equal(await editorTab.getAttribute('aria-selected'), 'true');
    await page.evaluate(async () => (await import('/static/util.js')).app.openFile('main.tex'));
    assert.equal(await page.evaluate(async () => (await import('/static/editor.js')).cm.getValue()), before.text);
    await pdfTab.click(); await page.locator('#changesBtn').click();
    await wait(() => !document.querySelector('#diffView').hidden && !document.querySelector('#editorWrap').hidden);
    await page.locator('#diffClose').click();

    // Save conflicts must reveal the source and the decision buttons.
    fs.writeFileSync(path.join(root, 'main.tex'), source + '\n% Changed on disk');
    await pdfTab.click(); await page.locator('#saveBtn').click();
    await wait(() => document.querySelector('#banner').classList.contains('show') && !document.querySelector('#editorWrap').hidden);
    await page.locator('#bannerA').click();
    await wait(() => !document.querySelector('#banner').classList.contains('show'));
    assert.equal(fs.readFileSync(path.join(root, 'main.tex'), 'utf8'), before.text);

    // Save before reload; mode and active PDF tab survive a fresh page load.
    await page.evaluate(async () => (await import('/static/util.js')).app.save('main.tex', { compile: false }));
    await pdfTab.click(); await rendered(); await page.reload(); await rendered();
    assert.equal(await page.getByLabel('View', { exact: true }).inputValue(), 'separate');
    assert.equal(await pdfTab.getAttribute('aria-selected'), 'true');
    assert.equal(await page.locator('#editorWrap').isVisible(), false);
    if (process.env.VIEW_SCREENSHOT) await page.screenshot({ path: process.env.VIEW_SCREENSHOT.replace(/\.png$/, '-separate.png') });

    // A cold start with the editor tab selected never renders a zero-width PDF.
    await editorTab.click(); await page.reload();
    await wait(async () => (await import('/static/util.js')).state.current === 'main.tex');
    assert.equal(await page.locator('#pdfPane').isVisible(), false);
    await page.locator('#findBtn').click(); await page.locator('#findInput').fill('needle');
    await rendered(); await wait(() => document.querySelector('#findCount').textContent === '1 of 1');
    await wait(() => document.querySelector('#pdfWrap').scrollTop > 100);
    await page.locator('#findClose').click();
    await page.getByLabel('View', { exact: true }).selectOption('split'); await rendered();
    assert.equal(await page.locator('#editorWrap').isVisible(), true);
    assert.equal(await page.locator('#pdfPane').isVisible(), true);
    assert.equal(await page.locator('#viewTabs').isVisible(), false);

    await page.setViewportSize({ width: 800, height: 900 });
    await page.getByLabel('View', { exact: true }).selectOption('separate'); await rendered();
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
    await editorTab.click(); assert.equal(await page.locator('#pdfPane').isVisible(), false);
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.getByLabel('View', { exact: true }).selectOption('split'); await rendered();

    // A render started at split width must refit after a tab switch while its response is delayed.
    let release, arrived, held = false;
    const gate = new Promise(resolve => { release = resolve; });
    const requested = new Promise(resolve => { arrived = resolve; });
    await page.route('**/pdf?*', async route => {
      if (held) return route.continue();
      held = true; arrived(); await gate; await route.continue();
    });
    await page.evaluate(async () => { const { app } = await import('/static/util.js'); void app.loadPdf(); });
    await requested;
    await page.getByLabel('View', { exact: true }).selectOption('separate');
    await editorTab.click(); await pdfTab.click(); release(); await rendered();
    await page.unroute('**/pdf?*');
    assert.equal(await page.locator('#pdfPane').isVisible(), true);
    await page.getByLabel('View', { exact: true }).selectOption('split'); await rendered();
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
    if (process.env.VIEW_SCREENSHOT) await page.screenshot({ path: process.env.VIEW_SCREENSHOT });
    console.log('Browser passed: split layout and resizing, Editor/PDF tabs and keyboard navigation, unsaved text/cursor/scroll, PDF find, forward/inverse SyncTeX, file/diff navigation, conflict prompts, persisted mode/tab, cold hidden-PDF startup, narrow viewport, tab switches during delayed PDF rendering.');
  } finally {
    if (browser) await browser.close();
    if (server.exitCode === null && server.signalCode === null) {
      const stopped = new Promise(resolve => server.once('close', resolve)); server.kill('SIGINT'); await stopped;
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
