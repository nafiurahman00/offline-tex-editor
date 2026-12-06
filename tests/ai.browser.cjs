// Optional Playwright test: real editor and simulated local inference, without provider credentials.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright');

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ote-ai-'));
  const source = '\\documentclass{article}\n\\begin{document}\nA 😀 old sentence with \\cite{key}.\n\\end{document}\n';
  const replacement = 'A 😀 clearer sentence with \\cite{key}.';
  fs.writeFileSync(path.join(root, 'main.tex'), source);
  fs.writeFileSync(path.join(root, 'other.tex'), 'Other source.');
  const received = [], pending = [];
  let delayed = false, response = replacement;
  const model = http.createServer(async (req, res) => {
    let raw = ''; for await (const part of req) raw += part;
    received.push({ path: req.url, body: JSON.parse(raw) });
    const respond = () => {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ message: { content: response }, done: true }));
    };
    if (delayed) pending.push(respond); else respond();
  });
  await new Promise(resolve => model.listen(0, '127.0.0.1', resolve));
  const port = process.env.AI_TEST_PORT || '8993', url = `http://127.0.0.1:${port}`;
  const server = spawn('python3', ['-m', 'offline_tex_editor', '--root', root, '--port', port,
    '--no-initial-compile', '--ai', '--ai-config', path.join(root, 'private', 'ai.json')],
  { cwd: path.resolve(__dirname, '..'), stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '', browser;
  server.stdout.on('data', d => { output += d; }); server.stderr.on('data', d => { output += d; });
  const pause = () => new Promise(resolve => setTimeout(resolve, 50));
  try {
    let ready = false;
    for (let n = 0; n < 200; n++) {
      try { if ((await fetch(url + '/api/files')).ok) { ready = true; break; } } catch {}
      await pause();
    }
    assert.ok(ready, output);
    browser = await chromium.launch({ headless: true,
      ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
    const page = await browser.newPage({ bypassCSP: true, viewport: { width: 1440, height: 1000 } });
    const errors = [], external = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', r => { if (/^https?:/.test(r.url()) && !r.url().startsWith(url)) external.push(r.url()); });
    await page.goto(url);
    const cm = () => page.evaluate(async () => {
      const { app, state } = await import('/static/util.js');
      return { text: app.cm.getValue(), path: state.current };
    });
    await page.waitForFunction(async () => (await import('/static/util.js')).state.current === 'main.tex', null,
      { polling: 50 });
    await page.locator('#auto').uncheck();
    await page.getByRole('tab', { name: 'AI', exact: true }).click();
    await page.locator('#aiConfigure').click();
    await page.locator('#aiModel').fill('fake-model');
    await page.locator('#aiUrl').fill(`http://127.0.0.1:${model.address().port}`);
    await page.locator('#aiSave').click();
    await page.locator('#aiStatus').getByText('Connection saved.').waitFor();

    // Add and remove a second profile, including persistence across a browser reload.
    await page.locator('#aiNew').click();
    await page.locator('#aiName').fill('Second model');
    await page.locator('#aiModel').fill('another-model');
    await page.locator('#aiSave').click();
    await page.locator('#aiSettings').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('#aiProvider option').count(), 5);
    const addedId = await page.locator('#aiProvider').inputValue();
    await page.reload();
    await page.locator('#aiControls').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#aiProvider').inputValue(), addedId);
    await page.locator('#aiConfigure').click();
    assert.equal(await page.locator('#aiName').inputValue(), 'Second model');
    await page.locator('#aiDelete').click(); await page.locator('#aiDelete').click();
    await page.waitForFunction(() => document.querySelector('#aiProvider').options.length === 4, null, { polling: 50 });
    await page.locator('#aiProvider').selectOption('ollama');
    await page.locator('#auto').uncheck();

    // A rewrite needs a selection and does not send anything merely on opening the panel.
    assert.equal(received.length, 0);
    await page.locator('#aiGenerate').click();
    await page.waitForFunction(() => document.querySelector('#aiStatus').textContent.includes('Select the text'), null, { polling: 50 });
    assert.equal(received.length, 0);
    const select = () => page.evaluate(async () => {
      const { app } = await import('/static/util.js');
      app.cm.setSelection({ line: 2, ch: 0 }, { line: 2, ch: app.cm.getLine(2).length });
    });
    const generate = async () => {
      await page.locator('#aiGenerate').click();
      await page.locator('#aiReview').waitFor({ state: 'visible' });
    };
    await select(); await generate();
    assert.equal((await cm()).text, source);
    assert.equal(await page.locator('#aiOutput').inputValue(), replacement);
    assert.equal(await page.locator('#aiInlineReview').isVisible(), true);
    assert.equal(await page.locator('#editorWrap .ai-diff-removed').count(), 1);
    assert.deepEqual(await page.locator('#editorWrap .ai-diff-added').allTextContents(), ['clearer']);
    assert.equal(await page.locator('#editorWrap .ai-diff-removed').textContent(), 'old');
    assert.equal(await page.locator('#aiDiffCount').textContent(), '+1 −1');
    assert.equal(received[0].path, '/api/chat');
    const prompt = JSON.parse(received[0].body.messages[1].content);
    assert.equal(prompt.target, 'A 😀 old sentence with \\cite{key}.');
    assert.equal(prompt.file_context, '');
    assert.equal(prompt.compilation_diagnostics, undefined);
    await page.locator('#aiApply').click();
    assert.equal(await page.locator('#aiInlineReview').isVisible(), false);
    assert.equal(await page.locator('.ai-diff-added, .ai-diff-removed').count(), 0);
    assert.equal((await cm()).text, source.replace('A 😀 old sentence with \\cite{key}.', replacement));
    assert.equal(fs.readFileSync(path.join(root, 'main.tex'), 'utf8'), source);
    await page.evaluate(async () => (await import('/static/util.js')).app.cm.undo());
    assert.equal((await cm()).text, source);

    // Discarding leaves the source alone, and a newer edit makes the proposal inapplicable.
    await select(); await generate(); await page.locator('#aiDiscard').click();
    assert.equal((await cm()).text, source);
    assert.equal(await page.locator('.ai-diff-added, .ai-diff-removed').count(), 0);

    // Modify updates the diff, including HTML-looking text, without touching the source.
    await select(); await generate();
    await page.locator('#aiModify').click();
    const requestsBeforeModify = received.length;
    const modified = '<script>alert("literal text")</script> A revised sentence.';
    await page.locator('#aiOutput').fill(modified);
    assert.deepEqual(await page.locator('.ai-diff-added').allTextContents(), [
      '<script>alert("literal', 'text")</script>', 'A', 'revised', 'sentence',
    ]);
    assert.equal((await cm()).text, source);
    assert.equal(received.length, requestsBeforeModify);
    await page.locator('#aiPreviewChanges').click();
    assert.equal(await page.locator('#aiOutput').isVisible(), false);
    await page.locator('#aiApply').click();
    assert.equal((await cm()).text, source.replace('A 😀 old sentence with \\cite{key}.', modified));
    await page.evaluate(async () => (await import('/static/util.js')).app.cm.undo());
    assert.equal((await cm()).text, source);

    // Partial selections preview only the new text and replace only that selection.
    await page.evaluate(async () => {
      const { app } = await import('/static/util.js');
      const start = app.cm.getLine(2).indexOf('old');
      app.cm.setSelection({ line: 2, ch: start }, { line: 2, ch: start + 3 });
    });
    response = 'clearer'; await generate();
    assert.deepEqual(await page.locator('.ai-diff-added').allTextContents(), ['clearer']);
    await page.locator('#aiApply').click();
    assert.equal((await cm()).text, source.replace('old', 'clearer'));
    await page.evaluate(async () => (await import('/static/util.js')).app.cm.undo());
    response = replacement;

    // Whole-file edits retain context and position insertions at both document edges.
    await page.locator('#aiAction').selectOption('edit');
    await page.locator('#aiInstruction').fill('Improve this document.');
    for (const [suggestion, newText] of [
      ['% AI introduction\n' + source, ['% AI introduction\n']],
      [source + '% AI ending\n', ['% AI ending\n']],
      [source.replace('A 😀', 'New paragraph.\n\nA 😀'), ['New paragraph.\n\n']],
      [source.replace('article', 'report').replace('old sentence', 'new sentence'), ['report', 'new']],
      [source.slice(source.indexOf('\n') + 1), []],
    ]) {
      await page.evaluate(async () => (await import('/static/util.js')).app.cm.setCursor({ line: 0, ch: 0 }));
      response = suggestion; await generate();
      assert.equal((await cm()).text, source);
      assert.deepEqual(await page.locator('.ai-diff-added').allTextContents(), newText);
      await page.locator('#aiApply').click();
      assert.equal((await cm()).text, suggestion);
      await page.evaluate(async () => (await import('/static/util.js')).app.cm.undo());
      assert.equal((await cm()).text, source);
    }
    await page.locator('#aiAction').selectOption('rewrite');
    await page.locator('#aiInstruction').fill(''); response = replacement;

    // An unchanged suggestion disables Accept; an edited empty replacement can remove text.
    await select(); response = source.split('\n')[2]; await generate();
    assert.equal(await page.locator('#aiApply').isDisabled(), true);
    assert.equal(await page.locator('.ai-diff-added, .ai-diff-removed').count(), 0);
    await page.locator('#aiModify').click(); await page.locator('#aiOutput').fill('');
    assert.equal(await page.locator('#aiApply').isEnabled(), true);
    await page.locator('#aiApply').click();
    assert.equal((await cm()).text, source.replace(source.split('\n')[2], ''));
    await page.evaluate(async () => (await import('/static/util.js')).app.cm.undo());
    response = replacement;
    delayed = true;
    await select(); await page.locator('#aiGenerate').click();
    for (let n = 0; n < 100 && !pending.length; n++) await pause();
    assert.equal(pending.length, 1);
    await page.evaluate(async () => (await import('/static/util.js')).app.cm.replaceRange('% newer\n', { line: 0, ch: 0 }));
    pending.shift()(); delayed = false;
    await page.locator('#aiReview').waitFor({ state: 'visible' });
    assert.equal(await page.locator('#aiApply').isDisabled(), true);
    assert.equal(await page.locator('.ai-diff-added, .ai-diff-removed').count(), 0);
    await page.evaluate(async () => (await import('/static/util.js')).app.cm.undo());
    await page.locator('#aiDiscard').click();

    // Editing the source during review removes decorations; undo restores a valid review.
    await select(); await generate();
    await page.evaluate(async () => (await import('/static/util.js')).app.cm.replaceRange('% typing\n', { line: 0, ch: 0 }));
    assert.equal(await page.locator('#aiApply').isDisabled(), true);
    assert.equal(await page.locator('.ai-diff-added, .ai-diff-removed').count(), 0);
    await page.evaluate(async () => (await import('/static/util.js')).app.cm.undo());
    assert.equal(await page.locator('#aiApply').isEnabled(), true);
    assert.deepEqual(await page.locator('.ai-diff-added').allTextContents(), ['clearer']);
    await page.locator('#aiDiscard').click();

    // Switching documents cannot apply a proposal to the wrong file.
    await select(); await generate();
    await page.evaluate(async () => (await import('/static/util.js')).app.openFile('other.tex'));
    assert.equal(await page.locator('#aiApply').isDisabled(), true);
    assert.equal(await page.locator('#aiInlineReview').isVisible(), false);
    assert.equal(await page.locator('.ai-diff-added, .ai-diff-removed').count(), 0);
    await page.locator('#aiReveal').click();
    assert.equal(await page.locator('#aiApply').isEnabled(), true);
    assert.deepEqual(await page.locator('.ai-diff-added').allTextContents(), ['clearer']);
    await page.locator('#aiDiscard').click();

    await page.locator('#aiAction').selectOption('explain');
    await generate();
    assert.equal(await page.locator('#aiApply').isVisible(), false);
    assert.equal(await page.locator('#aiExplanation').textContent(), replacement);
    await page.locator('#aiDismiss').click();

    // Both errors and warnings have a one-click fix, with the selected diagnostic in the request.
    const requestsBeforeDiagnostics = received.length;
    await page.evaluate(async () => {
      const { app } = await import('/static/util.js');
      app.showResult({ success: false,
        errors: [{ file: 'main.tex', line: 3, message: 'Undefined control sequence.' }],
        warnings: [{ file: 'other.tex', line: 1, message: 'Reference `missing` undefined.',
          context: '\\ref{missing}', hint: 'Check the label name.' }] });
      await app.openFile('other.tex');
    });
    assert.equal(await page.getByRole('button', { name: 'Fix with AI', exact: true }).count(), 2);
    assert.equal(received.length, requestsBeforeDiagnostics);
    await page.locator('#log .item.e').getByRole('button', { name: 'Fix with AI' }).click();
    assert.equal(await page.locator('#aiAction').inputValue(), 'fix');
    await page.locator('#aiReview').waitFor({ state: 'visible' });
    assert.equal(received.length, requestsBeforeDiagnostics + 1);
    const fix = JSON.parse(received[received.length - 1].body.messages[1].content);
    assert.equal(fix.file, 'main.tex');
    assert.equal(fix.target, source);
    assert.ok(fix.compilation_diagnostics);
    assert.equal(fix.instruction, 'Fix this LaTeX error: Undefined control sequence.\nLocation: main.tex:3');
    await page.locator('#aiDiscard').click();

    await page.locator('#log .item.w').getByRole('button', { name: 'Fix with AI' }).click();
    await page.locator('#aiReview').waitFor({ state: 'visible' });
    assert.equal(received.length, requestsBeforeDiagnostics + 2);
    const warningFix = JSON.parse(received[received.length - 1].body.messages[1].content);
    assert.equal(warningFix.file, 'other.tex');
    assert.equal(warningFix.target, 'Other source.');
    assert.ok(warningFix.compilation_diagnostics);
    assert.equal(warningFix.instruction, 'Fix this LaTeX warning: Reference `missing` undefined.\nLocation: other.tex:1\nContext: \\ref{missing}\nHint: Check the label name.');
    assert.equal((await cm()).text, 'Other source.');
    await page.locator('#aiDiscard').click();

    // Warnings without a source location use the whole current unsaved file.
    await page.evaluate(async () => {
      const { app } = await import('/static/util.js');
      await app.openFile('main.tex');
      app.cm.replaceRange('% unsaved diagnostic fix\n', { line: 0, ch: 0 });
      app.cm.setSelection({ line: 1, ch: 0 }, { line: 1, ch: 4 });
      app.showResult({ success: true, seconds: 0, errors: [], warnings: [{ message: 'There were undefined references.' }] });
    });
    await page.locator('#log .item.w').getByRole('button', { name: 'Fix with AI' }).click();
    await page.locator('#aiReview').waitFor({ state: 'visible' });
    const globalFix = JSON.parse(received[received.length - 1].body.messages[1].content);
    assert.equal(globalFix.file, 'main.tex');
    assert.equal(globalFix.target, '% unsaved diagnostic fix\n' + source);
    assert.equal(globalFix.instruction, 'Fix this LaTeX warning: There were undefined references.');
    assert.equal((await cm()).text, '% unsaved diagnostic fix\n' + source);
    await page.locator('#aiDiscard').click();
    await page.evaluate(async () => (await import('/static/util.js')).app.cm.undo());

    // A cancelled HTTP response arriving late never becomes an applicable suggestion.
    delayed = true;
    await page.locator('#aiGenerate').click();
    for (let n = 0; n < 100 && !pending.length; n++) await pause();
    assert.equal(pending.length, 1);
    const activeRequests = received.length;
    await page.locator('#log .item.w').getByRole('button', { name: 'Fix with AI' }).click();
    assert.equal(received.length, activeRequests);
    assert.match(await page.locator('#aiStatus').textContent(), /already running/);
    await page.locator('#aiCancel').click();
    await page.waitForFunction(() => document.querySelector('#aiStatus').textContent === 'AI request cancelled.', null, { polling: 50 });
    pending.shift()(); delayed = false;
    await page.waitForTimeout(650);
    assert.equal(await page.locator('#aiReview').isVisible(), false);
    assert.equal((await cm()).text, source);
    assert.deepEqual(errors, []);
    assert.deepEqual(external, []);
    console.log('AI browser checks passed');
  } finally {
    for (const respond of pending) respond();
    if (browser) await browser.close();
    server.kill('SIGTERM');
    await new Promise(resolve => model.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
