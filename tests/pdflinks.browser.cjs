// Optional Playwright test of the links in the PDF: the hand pointer, clicking references to a section, table,
// figure, equation and citation, the table of contents and a web address, the same after a zoom and a recompile and
// from the keyboard, what must keep working on top of a link (selecting text and double-click SyncTeX), and the Back
// button. Uses a temporary project.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { chromium } = require('playwright');

const SOURCE = String.raw`\documentclass{article}
\usepackage[hidelinks]{hyperref}
\begin{document}
\tableofcontents
\newpage
Start words Section \ref{sec:far} then Table \ref{tab:one} then Figure \ref{fig:one} then Equation \ref{eq:one} end words.

Knuth says so \cite{knuth} and see \url{https://example.org/page} there.

Another line without any links at all.
\newpage Filler page one.
\newpage Filler page two.
\newpage\section{Far away}\label{sec:far} The far section.
\newpage\vspace*{8cm}
\begin{table}[h]\centering\caption{Numbers here}\label{tab:one}\begin{tabular}{c}1\end{tabular}\end{table}
\newpage\vspace*{4cm}
\begin{figure}[h]\centering\rule{3cm}{3cm}\caption{Drawing here}\label{fig:one}\end{figure}
\newpage\begin{equation}a=b\label{eq:one}\end{equation} Equation text.
\newpage\begin{thebibliography}{9}\bibitem{knuth} Donald Knuth, The TeXbook.\end{thebibliography}
\end{document}
`;

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ote-pdflinks-'));
  fs.mkdirSync(path.join(root, 'build'));
  const typeset = source => {
    fs.writeFileSync(path.join(root, 'main.tex'), source);
    for (let n = 0; n < 3; n++) execFileSync('pdflatex', ['-interaction=nonstopmode', '-halt-on-error', '-synctex=1', '-output-directory=build', 'main.tex'], { cwd: root });
  };
  typeset(SOURCE);
  const port = process.env.LINKS_TEST_PORT || '9029', url = `http://127.0.0.1:${port}`;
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
    const context = await browser.newContext({ viewport: { width: 1400, height: 800 } }), page = await context.newPage();
    await context.route('https://example.org/**', route => route.fulfill({ body: 'example' }));   // no network
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const wait = async (predicate, arg, what) => {
      for (let n = 0; n < 200; n++) { if (await page.evaluate(predicate, arg)) return; await pause(); }
      throw new Error(`timed out: ${what || predicate}`);
    };
    // Where some words of a page are on the screen, once its text is there.
    const words = async (number, text) => {
      await wait(([number, text]) => [...document.querySelectorAll(`#pdf .page[data-page="${number}"] .textLayer span`)]
        .some(s => s.textContent.includes(text)), [number, text], `"${text}" on page ${number}`);
      return page.evaluate(([number, text]) => {
        const span = [...document.querySelectorAll(`#pdf .page[data-page="${number}"] .textLayer span`)].find(s => s.textContent.includes(text));
        const range = document.createRange(), at = span.firstChild.data.indexOf(text);
        range.setStart(span.firstChild, at); range.setEnd(span.firstChild, at + text.length);
        const r = range.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left, right: r.right };
      }, [number, text]);
    };
    // Scroll page 2, with the references, to the top, and find the nth of its links.
    const toStart = async (number = 2) => {
      await page.evaluate(() => document.querySelectorAll('#pdf .mark').forEach(m => m.remove()));   // of the last jump
      await page.evaluate(number => { document.querySelector('#pdfWrap').scrollTop = document.querySelector(`#pdf .page[data-page="${number}"]`).offsetTop - 12; }, number);
      await wait(number => document.querySelector(`#pdf .page[data-page="${number}"] .pdfLinks`), number, `the links of page ${number}`);
    };
    const link = (n, number = 2) => page.locator(`#pdf .page[data-page="${number}"] .pdfLinks a`).nth(n).evaluate(a => {
      const r = a.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left, right: r.right };
    });
    const cursor = async at => {
      await page.mouse.move(at.x, at.y);
      return page.evaluate(({ x, y }) => getComputedStyle(document.elementFromPoint(x, y)).cursor, at);
    };
    // The words are in the pane, in its upper part, and marked.
    const arrived = async (number, text) => {
      await wait(number => document.querySelector(`#pdf .page[data-page="${number}"] .mark`), number, `the mark at "${text}"`);
      const at = await words(number, text), pane = await page.locator('#pdfWrap').boundingBox();
      assert.ok(at.y > pane.y && at.y < pane.y + pane.height * .8, `${text}: ${JSON.stringify([at, pane])}`);
      assert.equal(await page.locator('#pageNum').inputValue(), String(number), text);
    };
    const scroll = () => page.locator('#pdfWrap').evaluate(w => w.scrollTop);
    const TARGETS = [[5, 'Far away'], [6, 'Numbers here'], [7, 'Drawing here'], [8, 'Equation text']];

    await page.goto(url);
    await wait(async () => (await import('/static/util.js')).state.current === 'main.tex', null, 'main.tex to open');
    await page.locator('#auto').uncheck();
    await wait(() => document.querySelector('#pageCount').textContent === '9', null, 'the PDF');
    await toStart();
    assert.equal(await page.locator('#pdf .page[data-page="2"] .pdfLinks a').count(), 6);

    // A hand and a tooltip on a link, the text cursor and the usual tooltip beside it.
    assert.equal(await cursor(await link(0)), 'pointer');
    assert.match(await page.locator('#pdfWrap').getAttribute('title'), /Go to this place/);
    assert.equal(await cursor(await words(2, 'Start words')), 'text');
    assert.match(await page.locator('#pdfWrap').getAttribute('title'), /Double-click/);
    assert.equal(await cursor(await link(5)), 'pointer');
    assert.match(await page.locator('#pdfWrap').getAttribute('title'), /https:\/\/example\.org\/page/);

    // Each reference goes to what it names, on pages not drawn yet too.
    const follow = async (n, [number, text]) => {
      await toStart();
      const at = await link(n); await page.mouse.click(at.x, at.y);
      await arrived(number, text);
    };
    for (const [n, target] of [...TARGETS, [9, 'Donald Knuth']].entries()) await follow(n, target);
    await toStart(1);
    const contents = await link(0, 1); await page.mouse.click(contents.x, contents.y);
    await arrived(5, 'Far away');

    // A web address opens in a tab of its own, which cannot reach back into the editor.
    await toStart();
    const web = await link(5);
    const [tab] = await Promise.all([context.waitForEvent('page'), page.mouse.click(web.x, web.y)]);
    await tab.waitForLoadState(); assert.equal(tab.url(), 'https://example.org/page');
    assert.equal(await tab.evaluate(() => window.opener), null);
    await tab.close();

    // Selecting text that starts on a link and passes over others selects it, and goes nowhere.
    await toStart();
    let before = await scroll();
    const from = await link(0), to = await link(2);
    await page.mouse.move(from.left + 1, from.y); await page.mouse.down();
    await page.mouse.move(from.x + 40, from.y, { steps: 4 }); await page.mouse.move(to.right - 1, to.y, { steps: 8 }); await page.mouse.up();
    assert.match(await page.evaluate(() => getSelection().toString()), /then Table.*then Figure/s);
    await page.waitForTimeout(200); assert.equal(await scroll(), before);
    await page.locator('#pdfComment').waitFor();   // and can be commented on

    // Double-click still goes to the source beside a link; on one, it follows the link and leaves the source alone.
    await page.evaluate(() => getSelection().removeAllRanges());
    let asked = 0; page.on('request', r => { if (r.url().includes('/api/synctex/edit')) asked++; });
    const plain = await words(2, 'without any'); await page.mouse.dblclick(plain.x, plain.y);
    await wait(async () => (await import('/static/editor.js')).cm.getCursor().line > 7, null, 'the source line');
    assert.equal(asked, 1);
    await toStart(); const twice = await link(1); await page.mouse.dblclick(twice.x, twice.y);
    await arrived(6, 'Numbers here'); await page.waitForTimeout(200); assert.equal(asked, 1);

    // Zoomed in, and with the keyboard.
    await page.evaluate(() => getSelection().removeAllRanges());
    for (let n = 0; n < 3; n++) await page.locator('#zoomIn').click();
    await page.waitForTimeout(400); await follow(1, TARGETS[1]);
    await page.locator('#zoomFit').click(); await page.waitForTimeout(400); await toStart();
    await page.locator('#pdf .page[data-page="2"] .pdfLinks a').nth(2).focus(); await page.keyboard.press('Enter');
    await arrived(...TARGETS[2]);

    // After a recompile the links are those of the new PDF: the section is a page further.
    typeset(SOURCE.replace('Filler page two.', 'Filler page two.\n\\newpage Filler page three.'));
    await wait(() => document.querySelector('#pageCount').textContent === '10', null, 'the new PDF');
    await follow(0, [6, 'Far away']);
    await follow(4, [10, 'Donald Knuth']);

    // Back: from one link after another, the last one first, to exactly where the reader was.
    const back = page.locator('#pdfBack'), near = async (top, what) => {
      for (let n = 0; n < 40 && Math.abs(await scroll() - top) > 2; n++) await pause();
      assert.ok(Math.abs(await scroll() - top) <= 2, `${what}: ${await scroll()} instead of ${top}`);
    };
    const click = async at => page.mouse.click(at.x, at.y);
    let steps = 0;   // the links followed so far
    while (await back.isVisible()) { await back.click(); assert.ok(++steps < 20, 'Back never ends'); }
    assert.ok(steps > 0);
    await toStart(1); await page.locator('#pdfWrap').evaluate(w => { w.scrollTop = 37; });
    await click(await link(0, 1)); await arrived(6, 'Far away'); await back.waitFor();
    await toStart(2); const second = await scroll();
    await click(await link(4)); await arrived(10, 'Donald Knuth');
    await back.click(); await near(second, 'back to the citation'); assert.ok(await back.isVisible());
    await back.click(); await near(37, 'back to the contents'); await back.waitFor({ state: 'hidden' });

    // The same place after a zoom and a recompile in between.
    await toStart(); await click(await link(4)); await arrived(10, 'Donald Knuth');
    await page.locator('#zoomIn').click(); await page.waitForTimeout(500);
    typeset(SOURCE);
    await wait(() => document.querySelector('#pageCount').textContent === '9', null, 'the shorter PDF');
    await back.click(); await page.waitForTimeout(200);
    const page2 = await page.locator('#pdf .page[data-page="2"]').evaluate(p => p.offsetTop - document.querySelector('#pdfWrap').scrollTop);
    assert.ok(Math.abs(page2 - 12) <= 3, `page 2 is ${page2} from the top`);
    await page.locator('#zoomFit').click(); await page.waitForTimeout(400);

    // The button goes away once the reader has scrolled back, and a double-click on it does not open the source.
    await toStart(); await click(await link(4)); await back.waitFor();
    await toStart(); await back.waitFor({ state: 'hidden' });
    await click(await link(4)); await back.waitFor(); asked = 0;
    await back.dblclick(); await near(await page.locator('#pdf .page[data-page="2"]').evaluate(p => p.offsetTop - 12), 'back by double-click');
    await page.waitForTimeout(200); assert.equal(asked, 0);

    // Pages far away lose their links with their image, and there is one set on a page at most.
    assert.ok(await page.evaluate(() => [...document.querySelectorAll('#pdf .page')].every(p => p.querySelectorAll('.pdfLinks').length <= 1)));
    before = await page.evaluate(() => [...document.querySelectorAll('.pdfLinks')].every(l => l.closest('.page').querySelector('canvas')));
    assert.ok(before);
    assert.deepEqual(errors, []);
    console.log('PDF link browser checks passed.');
  } catch (error) {
    console.error(output.split('\n').filter(line => !/"(GET|POST) /.test(line)).join('\n')); throw error;
  } finally {
    if (browser) await browser.close();
    server.kill(); await new Promise(resolve => server.exitCode === null ? server.once('exit', resolve) : resolve());
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
