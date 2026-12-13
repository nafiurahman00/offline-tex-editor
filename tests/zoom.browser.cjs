// Optional Playwright test of zooming the PDF: buttons, keys, Ctrl+scroll, a real touchpad pinch and a two-finger
// touch pinch (through Chrome's own input), none of which may zoom the whole page. Uses a temporary project.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { chromium } = require('playwright');

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ote-zoom-'));
  const body = Array.from({ length: 8 }, (_, i) => `Page ${i + 1} text.${i === 6 ? ' The needle is here.' : ''}`);
  fs.writeFileSync(path.join(root, 'main.tex'),
    ['\\documentclass{article}', '\\begin{document}', body.join('\n\\newpage\n'), '\\end{document}'].join('\n'));
  fs.mkdirSync(path.join(root, 'build'));
  execFileSync('pdflatex', ['-interaction=nonstopmode', '-halt-on-error', '-synctex=1', '-output-directory=build', 'main.tex'],
    { cwd: root });
  const port = process.env.ZOOM_TEST_PORT || '9023', url = `http://127.0.0.1:${port}`;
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
    const context = await browser.newContext({ viewport: { width: 1400, height: 900 }, hasTouch: true });
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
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
      return !app.pdf.rendering && document.querySelector('#pdf .page canvas') && !document.querySelector('#pdf').style.transform;
    }, null, 'the PDF to be laid out');
    const label = () => page.locator('#zoomFit').textContent();
    const firstWidth = () => page.locator('#pdf .page').first().evaluate(e => e.getBoundingClientRect().width);
    // Where a point of the pane is on the PDF: page number and fractions of the page's size.
    const spotAt = (x, y) => page.evaluate(([x, y]) => {
      for (const e of document.querySelectorAll('#pdf .page')) {
        const r = e.getBoundingClientRect();
        if (y >= r.top && y <= r.bottom) return { page: +e.dataset.page, fx: (x - r.left) / r.width, fy: (y - r.top) / r.height };
      }
      return null;
    }, [x, y]);
    const pageScale = () => page.evaluate(() => [window.visualViewport.scale, window.devicePixelRatio, window.innerWidth]);

    await page.goto(url);
    await wait(async () => (await import('/static/util.js')).state.current === 'main.tex');
    await page.locator('#auto').uncheck();
    await settled(); await pause(400); await settled();
    const unzoomed = await pageScale(), fit = await firstWidth(), loads = pdfLoads;
    assert.equal(await label(), '100%');
    const box = await page.locator('#pdfWrap').boundingBox();

    // Buttons: 100% -> 110% -> 125%, without downloading the PDF again.
    await page.locator('#zoomIn').click(); await page.locator('#zoomIn').click();
    assert.equal(await label(), '125%');
    await settled();
    assert.ok(Math.abs(await firstWidth() / fit - 1.25) < 0.02, `width ${await firstWidth()} vs ${fit}`);
    await page.locator('#zoomOut').click(); await settled();
    assert.equal(await label(), '110%');
    await page.locator('#zoomFit').click(); await settled();
    assert.equal(await label(), '100%');
    assert.ok(Math.abs(await firstWidth() - fit) < 1);
    assert.equal(pdfLoads, loads, 'zooming downloaded the PDF again');

    // Ctrl+scroll over the PDF zooms the PDF around the pointer, not the page.
    const x = box.x + box.width * 0.3, y = box.y + box.height * 0.4;
    await page.mouse.move(x, y);
    const before = await spotAt(x, y);
    await page.keyboard.down('Control');
    for (let i = 0; i < 3; i++) await page.mouse.wheel(0, -100);
    await page.keyboard.up('Control');
    await settled();
    assert.deepEqual(await pageScale(), unzoomed);
    assert.equal(await label(), '212%');   // three wheel steps of e^0.25
    const after = await spotAt(x, y);
    assert.equal(after.page, before.page);
    assert.ok(Math.abs(after.fx - before.fx) < 0.01 && Math.abs(after.fy - before.fy) < 0.01, JSON.stringify([before, after]));

    // Zoomed wider than the pane, the page can still be scrolled to its left edge.
    await page.evaluate(() => { document.querySelector('#pdfWrap').scrollLeft = 0; });
    const left = await page.evaluate(() => [...document.querySelectorAll('#pdf .page')].map(e => e.getBoundingClientRect().left)[0]
      - document.querySelector('#pdfWrap').getBoundingClientRect().left);
    assert.ok(left >= 0, `page cut off on the left by ${-left}px`);

    // Zoomed in, only the pages near the view keep their canvases.
    await page.evaluate(() => { document.querySelector('#pdfWrap').scrollTop = 0; });
    await pause(300);
    let drawn = await page.locator('#pdf .page:has(canvas)').evaluateAll(es => es.map(e => +e.dataset.page));
    assert.ok(!drawn.includes(8), `drawn: ${drawn}`);
    await page.evaluate(() => { const w = document.querySelector('#pdfWrap'); w.scrollTop = w.scrollHeight; });
    await wait(() => document.querySelector('#pdf .page[data-page="8"] canvas'), null, 'the last page to be drawn');
    drawn = await page.locator('#pdf .page:has(canvas)').evaluateAll(es => es.map(e => +e.dataset.page));
    assert.ok(!drawn.includes(1), `drawn: ${drawn}`);

    // Find in the PDF still highlights after zooming, and the zoom is remembered after a reload.
    await page.keyboard.press('Control+0'); await settled();   // the pointer is over the PDF
    assert.equal(await label(), '100%');
    await page.locator('#findBtn').click();
    await page.locator('#findInput').fill('needle');
    await page.locator('#pdf .hl.cur').waitFor();
    await page.keyboard.press('Escape');

    // A real touchpad pinch (Chrome turns it into Ctrl+wheel events).
    await cdp.send('Input.synthesizePinchGesture', { x: Math.round(x), y: Math.round(y), scaleFactor: 1.6, relativeSpeed: 400,
                                                      gestureSourceType: 'mouse' });
    await settled();
    assert.deepEqual(await pageScale(), unzoomed);
    const pinched = parseInt(await label(), 10);
    assert.ok(pinched > 130 && pinched < 190, `pinched to ${pinched}%`);

    // Two fingers on a touch screen, moving apart.
    await page.mouse.move(x, y);   // back over the PDF (the Find button is outside it)
    await page.keyboard.press('Control+0'); await settled();
    assert.equal(await label(), '100%');
    const touch = (type, d) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [
      { x: x - d, y, id: 1 }, { x: x + d, y, id: 2 }] });
    await touch('touchStart', 40);
    for (let d = 45; d <= 80; d += 5) await touch('touchMove', d);
    await touch('touchEnd', 80);
    await settled();
    assert.deepEqual(await pageScale(), unzoomed);
    assert.equal(await label(), '200%');

    // Ctrl/Cmd+= in the editor, with the pointer away from the PDF, is left to the browser.
    const editor = await page.locator('.CodeMirror').boundingBox();
    await page.mouse.move(editor.x + 50, editor.y + 50);
    await page.locator('.CodeMirror').click();
    const leftAlone = await page.evaluate(() => {
      const ev = new KeyboardEvent('keydown', { key: '=', ctrlKey: true, bubbles: true, cancelable: true });
      document.activeElement.dispatchEvent(ev);
      return !ev.defaultPrevented;
    });
    assert.ok(leftAlone);
    assert.equal(await label(), '200%');

    // A recompile while zoomed in keeps the zoom and the place in the PDF.
    await page.evaluate(() => { const w = document.querySelector('#pdfWrap'); w.scrollTop = 900; w.scrollLeft = 120; });
    const place = await page.evaluate(() => [document.querySelector('#pdfWrap').scrollTop, document.querySelector('#pdfWrap').scrollLeft]);
    const loadsBefore = pdfLoads;
    await page.locator('#compileBtn').click();
    for (let n = 0; n < 300 && pdfLoads === loadsBefore; n++) await pause();
    assert.ok(pdfLoads > loadsBefore, 'the recompiled PDF was not loaded');
    await settled(); await pause(300);
    assert.equal(await label(), '200%');
    const placeAfter = await page.evaluate(() => [document.querySelector('#pdfWrap').scrollTop, document.querySelector('#pdfWrap').scrollLeft]);
    assert.ok(Math.abs(placeAfter[0] - place[0]) < 2 && Math.abs(placeAfter[1] - place[1]) < 2, JSON.stringify([place, placeAfter]));

    await page.reload();
    await wait(async () => (await import('/static/util.js')).state.current === 'main.tex');
    await settled();
    assert.equal(await label(), '200%');
    assert.deepEqual(errors, []);
    console.log('zoom browser test passed: buttons, keys, Ctrl+scroll, touchpad pinch, touch pinch, lazy pages');
  } finally {
    if (browser) await browser.close();
    server.kill();
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
