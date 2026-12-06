// Optional Playwright test of the checks before submitting, in the Download panel. All edits use a temporary project.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright');

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ote-submitcheck-'));
  const files = {
    'main.tex': ['\\documentclass{article}', '\\usepackage{hyperref}', '\\hypersetup{pdfauthor={Ada Lovelace}}',
      '\\begin{document}', '\\input{sections/intro}', 'See Section~\\ref{nowhere} and \\cite{ghost,knuth}.',
      '\\section*{Acknowledgments}', 'We thank the funders.', '\\newpage', '\\bibliographystyle{plain}',
      '\\bibliography{refs}', '\\end{document}'].join('\n'),
    'sections/intro.tex': 'In our previous work we built a tool (https://github.com/ada/engine).\n\\textbf{TODO} add numbers.\n\n' +
                          '\\noindent\\hbox to 1.2\\textwidth{Too wide}\n\n',
    'refs.bib': '@book{knuth, author={Donald E. Knuth}, title={The TeXbook}, publisher={Addison-Wesley}, year={1984}}\n',
  };
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text);
  }
  const port = process.env.CHECK_TEST_PORT || '9001', url = `http://127.0.0.1:${port}`;
  const server = spawn('python3', ['-m', 'offline_tex_editor', '--root', root, '--port', port],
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
    const page = await browser.newPage({ viewport: { width: 1440, height: 1100 }, acceptDownloads: true });
    const errors = [], external = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => { if (/^https?:/.test(request.url()) && !request.url().startsWith(url)) external.push(request.url()); });
    const wait = async (predicate, arg) => {
      for (let n = 0; n < 1200; n++) { if (await page.evaluate(predicate, arg)) return; await pause(); }
      throw new Error(`Timed out: ${predicate}`);
    };
    await page.goto(url);
    await wait(() => /compiled|error/.test(document.querySelector('#status').textContent));   // the initial compile
    await page.locator('#sideTabs [data-tab="download"]').click();
    await page.getByLabel('Page limit').fill('1'); await page.getByLabel('Page limit').dispatchEvent('change');
    await page.getByLabel('Double-blind review').check();
    await page.locator('#checkBtn').click();
    await wait(() => !!document.querySelector('.checkGroup'));
    const text = await page.locator('#checkOut').textContent();
    for (const expected of ['Hints, not rules', 'Nothing here stops a download', 'Compiled without errors',
      'Undefined \\ref labels: nowhere', 'Citations not found in the bibliography: ghost',
      'Page limit (to check by hand)', 'the references seem to start on page 2',
      'Check: the references start on page 2, which is fine if the text before them ends on page 1',
      'stick out into the margin', 'sections/intro.tex:4', 'left in the text', 'sections/intro.tex:2',
      'Double-blind review (to check by hand)', "Check: the PDF's properties name an author: Ada Lovelace",
      'Check: acknowledgements', 'main.tex:7', 'Check: wording that cites your own work', 'sections/intro.tex:1',
      'Check: links that may name you'])
      assert.ok(text.includes(expected), `missing "${expected}" in:\n${text}`);
    // Page-limit and double-blind findings are for review, not errors.
    const levels = await page.evaluate(() => [...document.querySelectorAll('.checkGroup')].map(g =>
      [g.querySelector('b').textContent, [...g.querySelectorAll('li')].map(li => li.className)]));
    for (const [title, classes] of levels) if (/to check by hand/.test(title)) assert.ok(!classes.includes('err'), title);

    // A finding opens its line.
    await page.locator('#checkOut button', { hasText: 'sections/intro.tex:4' }).click();
    await wait(async () => (await import('/static/util.js')).state.current === 'sections/intro.tex');
    assert.equal(await page.evaluate(async () => (await import('/static/editor.js')).cm.getCursor().line), 3);

    // The findings never stop a download.
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#downloadSubmissionBtn').click()]);
    assert.match(download.suggestedFilename(), /\.zip$/);

    // The page limit and the double-blind setting are kept for this project.
    await page.reload(); await page.locator('#sideTabs [data-tab="download"]').click();
    assert.equal(await page.getByLabel('Page limit').inputValue(), '1');
    assert.equal(await page.getByLabel('Double-blind review').isChecked(), true);
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
    console.log('Browser passed: compile, reference, page, layout, note and double-blind findings, page-limit and double-blind findings marked for review, findings open their line, downloads unaffected, settings kept per project.');
  } finally {
    if (browser) await browser.close();
    if (server.exitCode === null && server.signalCode === null) {
      const stopped = new Promise(resolve => server.once('close', resolve)); server.kill('SIGINT'); await stopped;
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
