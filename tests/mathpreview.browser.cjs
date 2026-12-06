// Optional Playwright test of the math preview at the cursor (KaTeX). All edits use a temporary project.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright');

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ote-mathpreview-'));
  const lines = ['\\documentclass{article}', '\\usepackage{amsmath,amssymb}', '\\input{macros}', '\\begin{document}',
    '\\begin{equation}', '  \\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi} \\label{eq:g}', '\\end{equation}',
    'Pick $\\hat x = \\argmax_{x \\in \\R} f(x)$ and $\\norm{x}$ here.',
    'Bomb $\\def\\boom{\\boom\\boom}\\boom$ and link $\\href{javascript:alert(1)}{x}$.',
    'Plain text.', '\\end{document}', ''];
  fs.writeFileSync(path.join(root, 'main.tex'), lines.join('\n'));
  fs.writeFileSync(path.join(root, 'macros.tex'), '\\newcommand{\\R}{\\mathbb{R}}\n\\DeclareMathOperator*{\\argmax}{arg\\,max}\n');
  const port = process.env.MATH_TEST_PORT || '8999', url = `http://127.0.0.1:${port}`;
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
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [], external = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => { if (/^https?:/.test(request.url()) && !request.url().startsWith(url)) external.push(request.url()); });
    const wait = async (predicate, arg) => {
      for (let n = 0; n < 200; n++) { if (await page.evaluate(predicate, arg)) return; await pause(); }
      throw new Error(`Timed out: ${predicate}`);
    };
    const at = (needle, offset = 0) => page.evaluate(async ([needle, offset]) => {
      const { cm } = await import('/static/editor.js');
      const line = cm.getValue().split('\n').findIndex(l => l.includes(needle));
      cm.focus(); cm.setCursor({ line, ch: cm.getLine(line).indexOf(needle) + offset });
    }, [needle, offset]);
    const preview = () => page.evaluate(() => {
      const box = document.querySelector('.mathPreview');
      return box && { text: box.textContent, title: box.title, display: !!box.querySelector('.katex-display'),
                      error: box.querySelector('.mathErr')?.textContent || '', links: box.querySelectorAll('a').length };
    });
    await page.goto(url);
    await wait(async () => (await import('/static/util.js')).state.current === 'main.tex');
    await page.locator('#auto').uncheck();

    // A displayed formula, drawn with KaTeX's own fonts from the editor (nothing from the network).
    await at('\\sqrt{\\pi}');
    await wait(() => !!document.querySelector('.mathPreview .katex'));
    let p = await preview();
    assert.ok(p.display && !p.error, JSON.stringify(p));
    assert.match(p.title, /compiled PDF may look different/);
    await page.evaluate(() => document.fonts.ready);
    assert.ok(await page.evaluate(() => document.fonts.check('16px KaTeX_Main')));

    // The project's own macros, from another file, are used.
    await at('\\argmax', 3);
    await wait(() => !!document.querySelector('.mathPreview') && !document.querySelector('.mathPreview .katex-display'));
    p = await preview();
    assert.ok(!p.error && /arg.max/.test(p.text) && p.text.includes('x∈R'), JSON.stringify(p));

    // An unknown command is named under the preview; defining it and saving makes the preview use it.
    await at('\\norm', 3);
    await wait(() => /Not known to the preview: \\norm/.test(document.querySelector('.mathPreview .mathErr')?.textContent || ''));
    await page.evaluate(async () => (await import('/static/util.js')).app.openFile('macros.tex'));
    await page.evaluate(async () => {
      const { cm } = await import('/static/editor.js');
      cm.replaceRange('\\newcommand{\\norm}[1]{\\left\\| #1 \\right\\|}\n', { line: cm.lineCount(), ch: 0 });
    });
    await page.evaluate(async () => (await import('/static/util.js')).app.save('macros.tex'));
    await page.evaluate(async () => (await import('/static/util.js')).app.openFile('main.tex'));
    await at('\\norm', 3);
    await wait(() => !!document.querySelector('.mathPreview .katex') && !document.querySelector('.mathPreview .mathErr'));

    // A macro that expands forever is stopped with a message, and the editor goes on working.
    await at('\\boom\\boom}', 2);
    await wait(() => /Cannot preview/.test(document.querySelector('.mathPreview .mathErr')?.textContent || ''));
    assert.match((await preview()).error, /expansion/i);
    const text = () => page.evaluate(async () => (await import('/static/editor.js')).cm.getValue());
    const before = await text();
    await page.keyboard.type('Q');
    assert.equal((await text()).length, before.length + 1);
    assert.ok((await text()).includes('\\bQoom\\boom}'));
    await page.keyboard.press('Backspace');
    assert.equal(await text(), before);

    // Untrusted: \href does not become a link.
    await at('\\href', 3);
    await wait(() => !!document.querySelector('.mathPreview .katex'));
    assert.equal((await preview()).links, 0);

    // Outside math, or switched off in ⚙, there is no preview.
    await at('Plain text');
    await wait(() => !document.querySelector('.mathPreview'));
    await at('\\sqrt{\\pi}');
    await wait(() => !!document.querySelector('.mathPreview'));
    await page.locator('#toolsBtn').click(); await page.getByLabel('Preview math at the cursor').uncheck();
    await page.keyboard.press('Escape');
    await wait(() => !document.querySelector('.mathPreview'));
    await page.locator('#toolsBtn').click(); await page.getByLabel('Preview math at the cursor').check();
    await page.keyboard.press('Escape');
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
    console.log('Browser passed: displayed and inline previews with local KaTeX fonts, project macros (also after a save), unknown commands named, runaway macro stopped with the editor usable, \\href not trusted, hidden outside math and when switched off.');
  } finally {
    if (browser) await browser.close();
    if (server.exitCode === null && server.signalCode === null) {
      const stopped = new Promise(resolve => server.once('close', resolve)); server.kill('SIGINT'); await stopped;
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
