// Optional Playwright test of a long PDF: only the pages near the view are drawn, pages far away are freed, cancelled
// and failed pages recover, and find, page numbers, a recompile, switching to the Separate view, a compile while
// the PDF is hidden, and a search or a jump to the next match during a reload still work. Uses a temporary project.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { chromium } = require('playwright');

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ote-longpdf-'));
  const body = Array.from({ length: 30 }, (_, i) =>
    `Page ${i + 1} text.${i === 24 ? ' The needle is here.' : ''}${i === 0 || i === 24 ? ' A marker is here.' : ''}`);
  fs.writeFileSync(path.join(root, 'main.tex'),
    ['\\documentclass{article}', '\\begin{document}', body.join('\n\\newpage\n'), '\\end{document}'].join('\n'));
  fs.mkdirSync(path.join(root, 'build'));
  execFileSync('pdflatex', ['-interaction=nonstopmode', '-halt-on-error', '-synctex=1', '-output-directory=build', 'main.tex'],
    { cwd: root });
  const port = process.env.LONG_TEST_PORT || '9025', url = `http://127.0.0.1:${port}`;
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

    // Something else on a page (like a comment marker) survives the page being freed and drawn again, and a page
    // whose drawing was cancelled because it scrolled away first is drawn when it comes back.
    const pageTop = n => page.evaluate(n => document.querySelector(`#pdf .page[data-page="${n}"]`).offsetTop, n);
    const hasCanvas = n => page.evaluate(n => !!document.querySelector(`#pdf .page[data-page="${n}"] canvas`), n);
    await page.evaluate(() => document.querySelector('#pdf .page[data-page="28"]').append(
      Object.assign(document.createElement('div'), { className: 'testOverlay' })));
    await page.evaluate(async ([ten, twenty]) => {
      const w = document.querySelector('#pdfWrap');
      w.scrollTop = ten; await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      w.scrollTop = twenty;   // page 10 was being drawn, most likely
    }, [await pageTop(10), await pageTop(20)]);
    await pause(300);
    assert.ok(!(await hasCanvas(28)), 'page 28 was not freed');
    await scrollTo(await pageTop(10));
    await wait(() => document.querySelector('#pdf .page[data-page="10"] canvas'), null, 'page 10 to be drawn again');
    await scrollTo('end');
    await wait(() => document.querySelector('#pdf .page[data-page="28"] canvas'), null, 'page 28 to be drawn again');
    assert.equal(await page.locator('#pdf .page[data-page="28"] .testOverlay').count(), 1);

    // A page pdf.js cannot draw says so, on the page and in the status bar, instead of staying blank; it is drawn
    // again when it comes back into view.
    await scrollTo(0); await pause(300);
    await page.evaluate(() => {
      const fill = CanvasRenderingContext2D.prototype.fillRect;
      CanvasRenderingContext2D.prototype.fillRect = function () {
        CanvasRenderingContext2D.prototype.fillRect = fill; throw new Error('test failure');
      };
    });
    await scrollTo(await pageTop(15));
    await wait(() => document.querySelector('#pdf .pageError')?.textContent.includes('test failure'), null, 'the error');
    const failed = +(await page.locator('#pdf .pageError').evaluate(e => e.closest('.page').dataset.page));
    assert.match(await page.locator('#status').textContent(), new RegExp(`page ${failed} could not be drawn: test failure`));
    assert.ok(!(await hasCanvas(failed)));
    await scrollTo('end'); await pause(300);
    await scrollTo(await pageTop(failed));
    await wait(n => document.querySelector(`#pdf .page[data-page="${n}"] canvas`), failed, 'the failed page to be drawn');
    assert.equal(await page.locator('#pdf .pageError').count(), 0);

    // Find reaches a page that is not drawn yet, draws it and highlights the match.
    await scrollTo(0);
    await page.locator('#findBtn').click();
    await page.locator('#findInput').fill('needle');
    await wait(() => document.querySelector('#findCount').textContent === '1 of 1' &&
      !!document.querySelector('#pdf .page[data-page="25"] .hl.cur'), null, 'the match on page 25');

    // Going to that match again from the top: page 25 is far from the view until the jump scrolls there, and must
    // not be freed meanwhile when something else draws or scrolls near the top. Its drawing is held open for that.
    await scrollTo(0);
    await wait(() => !document.querySelector('#pdf .page[data-page="25"] canvas'), null, 'page 25 to be freed');
    await page.evaluate(async bytes => {
      const pdfjs = await import('/vendor/pdfjs/pdf.min.mjs');   // the module the editor uses
      const doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false }).promise;
      const proto = Object.getPrototypeOf(await doc.getPage(1)), render = proto.render;
      await doc.destroy();
      window.release25 = null;
      proto.render = function (params) {
        const task = render.call(this, params);
        if (this.pageNumber !== 25) return task;
        proto.render = render;
        const held = new Promise(resolve => { window.release25 = resolve; }), done = task.promise;
        Object.defineProperty(task, 'promise', { value: done.then(result => held.then(() => result)) });
        return task;
      };
    }, [...fs.readFileSync(path.join(root, 'build', 'main.pdf'))]);
    await page.locator('#findInput').press('Enter');
    await wait(() => !!window.release25, null, 'page 25 to be drawing');
    await scrollTo(40); await pause(300);   // the view moves, pages far from it are freed and near ones drawn
    await page.evaluate(() => window.release25());
    await wait(() => !!document.querySelector('#pdf .page[data-page="25"] .hl.cur') &&
      document.querySelector('#pageNum').value === '25', null, 'the jump to page 25');
    assert.equal(await page.locator('#findCount').textContent(), '1 of 1');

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

    // A compile while the Editor tab is shown (Separate view), then the PDF tab opened just after a status poll, so
    // not the poll but opening the tab has to load the new PDF. slow: the new PDF arrives 700 ms late, and act (a
    // search) happens meanwhile; the check comes once it is shown.
    let slowed = 0;
    const slowPdf = async route => { slowed++; await pause(700); await route.continue(); };
    const hiddenCompile = async (from, to) => {
      await page.locator('#editorViewTab').click();
      await page.evaluate(async ([from, to]) => {
        const { app } = await import('/static/util.js'); app.cm.setValue(app.cm.getValue().replace(from, to));
      }, [from, to]);
      const compiled = page.waitForResponse(r => new URL(r.url()).pathname === '/api/compile');
      await page.locator('#compileBtn').click();
      assert.ok((await compiled).ok());
      await wait(() => !document.querySelector('#compileBtn').disabled, null, 'the compile to end');
      await page.waitForResponse(r => new URL(r.url()).pathname === '/api/status');
      await pause(20);
    };
    const showSlowly = async act => {
      slowed = 0; await page.route(u => u.pathname === '/pdf', slowPdf);
      await page.locator('#pdfViewTab').click();
      await act();
      for (let n = 0; n < 100 && !slowed; n++) await pause();
      await wait(async () => !(await import('/static/util.js')).app.pdf.rendering, null, 'the new PDF');
      await page.unroute(u => u.pathname === '/pdf', slowPdf);
      assert.equal(slowed, 1);
    };
    // At match `count` on page n, highlighted, and still there a moment later.
    const isAt = ([n, count]) => document.querySelector('#findCount').textContent === count &&
      document.querySelector('#pageNum').value === String(n) && !!document.querySelector(`#pdf .page[data-page="${n}"] .hl.cur`);
    const at = async (n, count, what) => {
      await wait(isAt, [n, count], what); await pause(500); assert.ok(await page.evaluate(isAt, [n, count]), what);
    };

    // Adding a page: Find searches the new PDF, without waiting for the next poll.
    await page.evaluate(() => { document.querySelector('#findInput').value = ''; });
    await hiddenCompile('\\end{document}', '\\newpage\nPage 31 has the haystack.\n\\end{document}');
    await page.locator('#pdfViewTab').click();
    await page.locator('#findBtn').click();
    await page.locator('#findInput').fill('haystack');
    await wait(() => document.querySelector('#findCount').textContent !== '', null, 'the search');
    assert.equal(await page.locator('#findCount').textContent(), '1 of 1');
    await at(31, '1 of 1', 'the jump to page 31');
    assert.equal(await page.locator('#pageCount').textContent(), '31');

    // A new query entered while the new PDF loads still goes to its match: the search the reload starts again for
    // the old query does the jump instead of dropping it.
    await page.locator('#findInput').fill('Page 1 text');
    await at(1, '1 of 1', 'the match on page 1');
    await hiddenCompile('Page 30 text.', 'Page 30 text, changed.');
    await showSlowly(async () => { await page.locator('#findInput').fill('needle'); await page.locator('#findInput').press('Enter'); });
    await at(25, '1 of 1', 'the jump to page 25 after the reload');

    // Next and previous match, same query, while the new PDF loads: it opens at the match the view went to, with
    // that match selected, not where the view was when loading started.
    await scrollTo(0);
    await page.locator('#findInput').fill('marker');
    await at(1, '1 of 2', 'the first marker');
    await hiddenCompile('Page 30 text, changed.', 'Page 30 text, changed again.');
    await showSlowly(() => page.locator('#findInput').press('Enter'));
    await at(25, '2 of 2', 'the next marker after the reload');
    await hiddenCompile('Page 30 text, changed again.', 'Page 30 text, changed once more.');
    await showSlowly(() => page.locator('#findInput').press('Shift+Enter'));
    await at(1, '1 of 2', 'the previous marker after the reload');

    // A reload with the same search open and no jump leaves the view where it is.
    await scrollTo(await pageTop(10)); await pause(300);
    const at10 = await page.evaluate(() => document.querySelector('#pdfWrap').scrollTop);
    await page.evaluate(async () => { const { app } = await import('/static/util.js'); await app.loadPdf(); });
    await settled(); await pause(500);
    assert.ok(Math.abs(await page.evaluate(() => document.querySelector('#pdfWrap').scrollTop) - at10) < 2);
    assert.equal(await page.locator('#pageNum').inputValue(), '10');
    assert.equal(await page.locator('#findCount').textContent(), '1 of 2');
    assert.deepEqual(errors, []);
    console.log('long PDF: lazy drawing, freeing, cancelling, failures, find, recompile, switching view, a hidden compile and searching during a reload work');
  } catch (error) {
    console.error(output);
    throw error;
  } finally {
    await browser?.close();
    server.kill();
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exit(1); });
