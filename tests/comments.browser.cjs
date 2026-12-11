// Optional Playwright test of review comments. All edits use a temporary project.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright');

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ote-comments-'));
  fs.cpSync(path.resolve(__dirname, '..', 'example'), root, { recursive: true });
  const port = process.env.COMMENTS_TEST_PORT || '9003', url = `http://127.0.0.1:${port}`;
  const server = spawn('python3', ['-m', 'offline_tex_editor', '--root', root, '--port', port, '--no-initial-compile', '--no-ai'],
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
    // The page's Content-Security-Policy forbids eval, so each step is its own function.
    const select = text => page.evaluate(async text => {
      const { cm } = await import('/static/editor.js'), i = cm.getValue().indexOf(text);
      cm.focus(); cm.setSelection(cm.posFromIndex(i), cm.posFromIndex(i + text.length)); return i;
    }, text);
    const insert = (text, index) => page.evaluate(async ([text, index]) => {
      const { cm } = await import('/static/editor.js'); cm.replaceRange(text, cm.posFromIndex(index));
    }, [text, index]);
    const cursorAt = text => page.evaluate(async text => {
      const { cm } = await import('/static/editor.js'); cm.focus(); cm.setCursor(cm.posFromIndex(Math.max(0, cm.getValue().indexOf(text))));
    }, text);
    const selection = () => page.evaluate(async () => (await import('/static/editor.js')).cm.getSelection());
    const underlined = () => page.evaluate(() => [...document.querySelectorAll('.CodeMirror .cm-review')].map(s => s.textContent).join('|'));
    const cards = () => page.evaluate(() => [...document.querySelectorAll('#reviewList .rvThread')].map(c => c.innerText));
    const threadDirs = () => fs.existsSync(path.join(root, '.comments')) ? fs.readdirSync(path.join(root, '.comments')) : [];
    await page.goto(url);
    await wait(async () => (await import('/static/util.js')).state.current === 'main.tex');
    await page.locator('#auto').uncheck();

    // Empty at first; the name goes with every comment.
    await page.locator('#sideTabs [data-tab="review"]').click();
    await wait(() => /No comments yet/.test(document.querySelector('#reviewList').textContent));
    await page.getByLabel('Your name').fill('Ada');

    // Select text, Ctrl+Alt+M, write, Ctrl+Enter.
    await select('Gaussian integral');
    await page.keyboard.press('Control+Alt+m');
    await wait(() => !document.querySelector('#reviewDraft').hidden && document.activeElement?.id === 'reviewText');
    assert.match(await page.locator('#reviewDraft blockquote').textContent(), /^Gaussian integral$/);
    await page.keyboard.type('Name the integral it is?');
    await page.keyboard.press('Control+Enter');
    await wait(() => document.querySelectorAll('#reviewList .rvThread').length === 1);
    assert.equal(await underlined(), 'Gaussian integral');
    assert.match((await cards())[0], /main\.tex:19[\s\S]*Gaussian integral[\s\S]*Ada[\s\S]*Name the integral it is\?/);
    assert.equal(await page.locator('#reviewBadge').textContent(), '1');
    const [thread] = threadDirs();
    assert.match(thread, /^\d{8}-[0-9a-f]{8}$/);
    const files = () => fs.readdirSync(path.join(root, '.comments', thread)).sort();
    assert.equal(files().length, 2);   // thread.json and the comment

    // A reply.
    await page.locator('#reviewList textarea[aria-label="Reply"]').fill('The Gaussian, yes.');
    await page.locator('#reviewList button', { hasText: 'Reply' }).click();
    await wait(() => /The Gaussian, yes\./.test(document.querySelector('#reviewList').textContent));
    assert.equal(files().length, 3);

    // Edits move the underline; text changed inside the comment is saved as the thread's new place.
    await insert('% Two new lines\n% above it\n', 0);
    const at = await select('integral, which');
    await insert('-type', at - ' '.length);   // inside "Gaussian integral"
    await cursorAt('% Two');
    assert.equal(await underlined(), 'Gaussian-type integral');
    await wait(() => /main\.tex:21/.test(document.querySelector('#reviewList .rvThread').textContent));   // before saving
    await page.evaluate(async () => (await import('/static/util.js')).app.save('main.tex', { compile: false }));
    for (let n = 0; n < 100 && files().length < 4; n++) await pause();
    assert.equal(files().length, 4);   // the anchor update
    await wait(() => /main\.tex:21/.test(document.querySelector('#reviewList .rvThread').textContent));

    // The cursor in commented text shows its thread.
    await wait(() => !document.querySelector('#reviewList .rvThread').classList.contains('on'));   // cursor at the top
    await cursorAt('type integral');
    await wait(() => document.querySelector('#reviewList .rvThread').classList.contains('on') &&
                     !!document.querySelector('.CodeMirror .cm-review-on'));

    // Resolve: no underline, and only under Resolved; then reopen.
    await page.locator('#reviewList button', { hasText: 'Resolve' }).click();
    await wait(() => !document.querySelector('#reviewList .rvThread'));
    assert.equal(await underlined(), '');
    assert.equal(await page.locator('#reviewBadge').textContent(), '');
    await page.getByLabel('Show').selectOption('resolved');
    await wait(() => /Resolved by Ada/.test(document.querySelector('#reviewList').textContent));
    await page.locator('#reviewList button', { hasText: 'Reopen' }).click();
    await page.getByLabel('Show').selectOption('open');
    await wait(() => document.querySelectorAll('#reviewList .rvThread').length === 1);
    assert.equal(await underlined(), 'Gaussian-type integral');

    // A teammate's comment arrives as files (a WebDAV sync or a git pull), on a file that is not open.
    const other = path.join(root, '.comments', '20261212-0123abcd');
    fs.mkdirSync(other);
    fs.writeFileSync(path.join(other, 'thread.json'), JSON.stringify({ v: 1, file: 'sections/introduction.tex', origin: 'source',
      anchor: { quote: 'small project', prefix: 'This is a ', suffix: ' for trying the editor.', line: 3 } }));
    fs.writeFileSync(path.join(other, '20261212T090000000Z-0a0a.json'), JSON.stringify({ type: 'comment', author: 'Grace',
      time: '2026-12-12T09:00:00+00:00', text: 'Small is fine.' }));
    await page.evaluate(async () => (await import('/static/util.js')).app.filesChanged());
    await wait(() => /sections\/introduction\.tex:3[\s\S]*Small is fine\./.test(document.querySelector('#reviewList').textContent));
    await page.locator('#reviewList .rvWhere', { hasText: 'sections/introduction.tex' }).click();
    await wait(async () => (await import('/static/util.js')).state.current === 'sections/introduction.tex');
    assert.equal(await underlined(), 'small project');
    assert.equal(await selection(), 'small project');

    // A file changed on disk is loaded again, with its underlines.
    const intro = path.join(root, 'sections', 'introduction.tex');
    fs.writeFileSync(intro, '% Changed elsewhere\n' + fs.readFileSync(intro, 'utf8'));
    await page.evaluate(async () => (await import('/static/util.js')).app.reloadFromDisk('sections/introduction.tex'));
    await wait(() => document.querySelector('.CodeMirror .cm-review')?.textContent === 'small project');

    // A page that shows another project does not write into this one.
    await page.evaluate(async () => { (await import('/static/util.js')).project.root = '/another/project'; });
    await page.locator('#reviewList textarea[aria-label="Reply"]').first().fill('Lost?');
    await page.locator('#reviewList button', { hasText: 'Reply' }).first().click();
    await wait(() => /shows another project/.test(document.querySelector('#reviewList').textContent));
    assert.ok(!JSON.stringify(fs.readdirSync(path.join(root, '.comments'), { recursive: true })).includes('Lost'));
    await page.reload();
    await wait(async () => (await import('/static/util.js')).state.current);

    // Delete a comment, then a whole thread; deleted files are in the trash.
    await page.locator('#sideTabs [data-tab="review"]').click();
    await wait(() => document.querySelectorAll('#reviewList .rvThread').length === 2);
    assert.equal(await page.getByLabel('Your name').inputValue(), 'Ada');   // kept in this browser
    const ours = page.locator('#reviewList .rvThread', { hasText: 'Name the integral' });
    await ours.locator('.rvComment', { hasText: 'The Gaussian, yes.' }).locator('button').click();
    await ours.locator('.rvComment', { hasText: 'The Gaussian, yes.' }).locator('button').click();   // confirm
    await wait(() => !/The Gaussian, yes\./.test(document.querySelector('#reviewList').textContent));
    await page.locator('#reviewList .rvThread', { hasText: 'Small is fine.' }).locator('button', { hasText: 'Delete' }).click();
    await page.locator('#reviewList .rvThread', { hasText: 'Small is fine.' }).locator('button', { hasText: 'Delete?' }).click();
    await wait(() => document.querySelectorAll('#reviewList .rvThread').length === 1);
    assert.deepEqual(threadDirs(), [thread]);
    assert.ok(fs.readdirSync(path.join(root, 'build', '.editor-trash'), { recursive: true }).some(f => String(f).endsWith('thread.json')));
    // nothing of it is in the file list
    assert.equal(await page.locator('#files [data-dir^=".comments"], #files [data-path^=".comments"]').count(), 0);
    assert.deepEqual(errors, []); assert.deepEqual(external, []);
    console.log('Browser passed: comment on a selection with Ctrl+Alt+M, reply, underline following edits and the anchor saved, cursor showing its thread, resolve/reopen/filter, a teammate\'s comment arriving as files, reload from disk, another project\'s page refused, delete to the trash, nothing in the file list.');
  } finally {
    if (browser) await browser.close();
    if (server.exitCode === null && server.signalCode === null) {
      const stopped = new Promise(resolve => server.once('close', resolve)); server.kill('SIGINT'); await stopped;
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
