// Optional Playwright test of pasting copied tables as a tabular. All edits use a temporary project.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright');

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ote-pastetable-'));
  const source = ['\\documentclass{article}', '\\begin{document}', 'Results:', '', 'More text.', '\\end{document}', ''].join('\n');
  fs.writeFileSync(path.join(root, 'main.tex'), source);
  const port = process.env.TABLE_TEST_PORT || '8997', url = `http://127.0.0.1:${port}`;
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
    page.on('request', request => { if (!request.url().startsWith(url)) external.push(request.url()); });
    const wait = async (predicate, arg) => {
      for (let n = 0; n < 400; n++) { if (await page.evaluate(predicate, arg)) return; await pause(); }
      throw new Error(`Timed out: ${predicate}`);
    };
    const value = () => page.evaluate(async () => (await import('/static/editor.js')).cm.getValue());
    const paste = (text, html, line = 3) => page.evaluate(async ([text, html, line]) => {
      const { cm } = await import('/static/editor.js');
      cm.focus(); cm.setCursor({ line, ch: 0 });
      const data = new DataTransfer();
      data.setData('text/plain', text); if (html) data.setData('text/html', html);
      cm.getInputField().dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    }, [text, html, line]);
    const undo = () => page.evaluate(async () => (await import('/static/editor.js')).cm.undo());
    await page.goto(url);
    await wait(async () => (await import('/static/util.js')).state.current === 'main.tex');

    // A range copied from a spreadsheet: tab-separated text plus the same cells as an HTML table.
    const sheet = 'Model\tAccuracy\tNote\r\nBase & co\t0.91\t\r\nOurs_v2\t95%\tCafé — 𝔼[X]\r\n';
    const html = '<table><tr><td>Model</td><td>Accuracy</td><td>Note</td></tr><tr><td>Base &amp; co</td><td>0.91</td><td></td></tr>' +
                 '<tr><td>Ours_v2</td><td>95%</td><td>Café — 𝔼[X]</td></tr></table>';
    await paste(sheet, html);
    assert.ok((await value()).includes(['\\begin{tabular}{lrl}', '\\hline', 'Model & Accuracy & Note \\\\', '\\hline',
      'Base \\& co & 0.91 &  \\\\', 'Ours\\_v2 & 95\\% & Café — 𝔼[X] \\\\', '\\hline', '\\end{tabular}'].join('\n')), await value());
    await wait(() => /pasted a table of 3 rows and 3 columns/.test(document.querySelector('#status').textContent));
    await undo();
    assert.ok((await value()).includes('Model\tAccuracy\tNote\nBase & co\t0.91\t\nOurs_v2\t95%\tCafé — 𝔼[X]\n'));
    await undo();
    assert.equal(await value(), source);

    // Merged cells, rows of different lengths, text without a table, or several tables: pasted as plain text.
    const plain = [
      ['a\t\tb\nc\td\te', '<table><tr><td colspan="2">a</td><td>b</td></tr><tr><td>c</td><td>d</td><td>e</td></tr></table>'],
      ['a\tb\nc\td', '<table><tr><td rowspan="2">a</td><td>b</td></tr><tr><td>d</td></tr></table>'],
      ['a\tb\nc', '<table><tr><td>a</td><td>b</td></tr><tr><td>c</td></tr></table>'],
      ['for x in y:\tpass\nz\tw', null],
      ['a\tb\nc\td', '<table><tr><td>a</td><td>b</td></tr></table><table><tr><td>c</td><td>d</td></tr></table>'],
    ];
    for (const [text, markup] of plain) {
      await paste(text, markup);
      const v = await value();
      assert.ok(v.includes(text.replace(/\r/g, '')) && !v.includes('tabular'), `${JSON.stringify(text)} was converted`);
      await undo();
      assert.equal(await value(), source);
    }

    // The copied HTML is only read: its scripts do not run and its pictures and styles do not load.
    await paste('a\tb\nc\td', '<html><head><link rel="stylesheet" href="https://example.org/x.css"><script>window.pasted = 1</script>' +
      '</head><body><img src="https://example.org/x.png" onerror="window.pasted = 2"><table><tr><td>a</td><td>b</td></tr>' +
      '<tr><td>c</td><td>d</td></tr></table></body></html>');
    assert.ok((await value()).includes('\\begin{tabular}{ll}'));
    await pause(); await pause();
    assert.equal(await page.evaluate(() => window.pasted), undefined);
    assert.deepEqual(external, []);
    await undo(); await undo();

    // A pasted table compiles (with characters pdfLaTeX has: it has no 𝔼).
    await paste(sheet.replace('𝔼[X]', 'déjà vu'), html.replace('𝔼[X]', 'déjà vu'));
    await page.evaluate(async () => (await import('/static/util.js')).app.save('main.tex'));
    await wait(() => /compiled|error/.test(document.querySelector('#status').textContent));
    assert.match(await page.locator('#status').textContent(), /compiled/);
    assert.ok(fs.readFileSync(path.join(root, 'main.tex'), 'utf8').includes('Ours\\_v2 & 95\\% & Café — déjà vu \\\\'));
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
    console.log('Browser passed: spreadsheet table pasted as tabular (escaping, empty cells, Unicode), undo to plain text, merged/irregular/multiple tables and code pasted as text, copied HTML not run or loaded, pasted table compiles.');
  } finally {
    if (browser) await browser.close();
    if (server.exitCode === null && server.signalCode === null) {
      const stopped = new Promise(resolve => server.once('close', resolve)); server.kill('SIGINT'); await stopped;
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
