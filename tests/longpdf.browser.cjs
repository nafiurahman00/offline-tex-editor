// Optional Playwright test of a long PDF: only the pages near the view are drawn, pages far away are freed, and
// find, page numbers, a recompile and switching to the Separate view still work. Uses a temporary project.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { chromium } = require('playwright');

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ote-longpdf-'));
  const body = Array.from({ length: 30 }, (_, i) => `Page ${i + 1} text.${i === 24 ? ' The needle is here.' : ''}`);
  fs.writeFileSync(path.join(root, 'main.tex'),
    ['\\documentclass{article}', '\\begin{document}', body.join('\n\\newpage\n'), '\\end{document}'].join('\n'));
  fs.mkdirSync(path.join(root, 'build'));
  execFileSync('pdflatex', ['-interaction=nonstopmode', '-halt-on-error', '-synctex=1', '-output-directory=build', 'main.tex'],
    { cwd: root });
  const port = process.env.LONG_TEST_PORT || '9003', url = `http://127.0.0.1:${port}`;
  const server = spawn('python3', ['-m', 'offline_tex_editor', '--root', root, '--port', port, '--no-initial-compile', '--no-ai'],
    { cwd: path.resolve(__dirname, '..'), stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '', browser;
  server.stdout.on('data', data => { output += data; }); server.stderr.on('data', data => { output += data; });
  const pause = (ms = 50) => new Promise(resolve => setTimeout(resolve, ms));
  try {
    for (let n = 0; n < 200; n++) {
      try { if ((await fetch(url + '/api/files')).ok) break; } catch {}
      await pause();
    }
    browser = await chromium.launch({ headless: true,
      ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    const errors = [];
    let pdfLoads = 0;
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => { if (new URL(request.url()).pathname === '/pdf') pdfLoads++; });
    const wait = async (predicate, arg, what) => {
      for (let n = 0; n < 300; n++) { if (await page.evaluate(predicate, arg)) return; await pause(); }
      throw new Error(`timed out: ${what || predicate}`);
    };
    const settled = () => wait(async () => {
      const { app } = await import('/static/util.js');
      return !app.pdf.rendering && document.querySelector('#pdf .page canvas');
    }, null, 'the PDF to be shown');
    const drawn = () => page.locator('#pdf .page:has(canvas)').evaluateAll(es => es.map(e => +e.dataset.page));
    const scrollTo = top => page.evaluate(top => {
      const w = document.querySelector('#pdfWrap'); w.scrollTop = top === 'end' ? w.scrollHeight : top;
    }, top);

    await page.goto(url);
    await wait(async () => (await import('/static/util.js')).state.current === 'main.tex');
    await page.locator('#auto').uncheck();
    await settled(); await pause(600);
    // Loaded once: the resize observer firing at start-up does not load and draw the PDF again.
    assert.equal(pdfLoads, 1);
    assert.equal(await page.locator('#pdf .page').count(), 30);
    let pages = await drawn();
    assert.ok(pages.includes(1) && pages.every(n => n <= 6), `drawn at the top: ${pages}`);

    // Scrolled to the end, the last pages are drawn and the first ones freed.
    await scrollTo('end');
    await wait(() => document.querySelector('#pdf .page[data-page="30"] canvas'), null, 'the last page to be drawn');
    await pause(300);
    pages = await drawn();
    assert.ok(!pages.includes(1) && pages.length <= 12, `drawn at the end: ${pages}`);
    assert.equal(await page.locator('#pageNum').inputValue(), '30');

    // Find reaches a page that is not drawn yet, draws it and highlights the match.
    await scrollTo(0);
    await page.locator('#findBtn').click();
    await page.locator('#findInput').fill('needle');
    await wait(() => document.querySelector('#findCount').textContent === '1 of 1' &&
      !!document.querySelector('#pdf .page[data-page="25"] .hl.cur'), null, 'the match on page 25');

    // A recompile shows the new PDF at the same place, still drawing only the pages near the view.
    await page.locator('#findClose').click();
    const top = await page.evaluate(() => document.querySelector('#pdfWrap').scrollTop);
    await page.evaluate(async () => { const { app } = await import('/static/util.js'); await app.loadPdf(); });
    await settled(); await pause(300);
    assert.equal(pdfLoads, 2);
    assert.ok(Math.abs(await page.evaluate(() => document.querySelector('#pdfWrap').scrollTop) - top) < 2);
    pages = await drawn();
    assert.ok(pages.includes(25) && pages.every(n => n >= 20), `drawn after a recompile: ${pages}`);

    // Switching to the Separate view: no page in view is ever blank (the old images stand in, stretched, until
    // the pages are drawn at the new size), and the text layer comes back once the view is still.
    const blankInView = () => page.evaluate(() => {
      const w = document.querySelector('#pdfWrap').getBoundingClientRect();
      return [...document.querySelectorAll('#pdf .page')].filter(p => {
        const b = p.getBoundingClientRect(); return b.bottom > w.top && b.top < w.bottom && !p.querySelector('canvas');
      }).length;
    });
    const narrow = await page.locator('#pdf .page').first().evaluate(e => e.getBoundingClientRect().width);
    await page.locator('#viewMode').selectOption('separate'); await page.locator('#pdfViewTab').click();
    for (let n = 0; n < 30; n++) { assert.equal(await blankInView(), 0); await pause(40); }
    assert.ok(await page.locator('#pdf .page').first().evaluate(e => e.getBoundingClientRect().width) > narrow * 1.5);
    await wait(() => document.querySelector('#pdf .page[data-page="25"] .textLayer span'), null, 'the text layer');
    assert.deepEqual(errors, []);
    console.log('long PDF: lazy drawing, freeing, find, recompile and switching view work');
  } catch (error) {
    console.error(output);
    throw error;
  } finally {
    await browser?.close();
    server.kill();
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exit(1); });
