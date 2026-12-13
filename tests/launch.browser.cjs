// Optional Playwright test of using the editor without a terminal: the card that helps install TeX, the settings
// switches for shell escape and grammar checking, and the Quit buttons of the start page and the editor (which saves
// first). All edits use temporary folders.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { chromium } = require('playwright');

const repo = path.resolve(__dirname, '..');
const pause = (ms = 50) => new Promise(resolve => setTimeout(resolve, ms));
const python = execFileSync(process.platform === 'win32' ? 'where' : 'which', ['python3']).toString().split(/\r?\n/)[0];

async function start(port, args, env) {
  const url = `http://127.0.0.1:${port}`;
  const server = spawn(python, ['-m', 'offline_tex_editor', '--port', String(port), '--no-initial-compile', '--no-ai', ...args],
    { cwd: repo, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  server.stdout.on('data', data => { output += data; }); server.stderr.on('data', data => { output += data; });
  const exited = new Promise(resolve => server.once('exit', code => resolve(code)));
  for (let n = 0; n < 200; n++) {
    try { if ((await fetch(url + '/api/project/status')).ok) return { url, server, exited, output: () => output }; } catch {}
    await pause();
  }
  server.kill();
  throw new Error(`the editor did not start: ${output}`);
}

const within = (promise, ms, what) => Promise.race([promise, pause(ms).then(() => { throw new Error(`timed out: ${what}`); })]);

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ote-launch-'));
  const port = Number(process.env.LAUNCH_TEST_PORT || 9021);
  const errors = [], servers = [];
  let browser;
  try {
    browser = await chromium.launch({ headless: true,
      ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });

    // No TeX on this computer (an empty PATH, and a home with none in it): the start page explains how to get it.
    const home = path.join(tmp, 'home'), nothing = path.join(tmp, 'empty');
    fs.mkdirSync(home); fs.mkdirSync(nothing);
    const bare = await start(port, [], { PATH: nothing, HOME: home, XDG_DATA_HOME: path.join(home, 'data'), XDG_CONFIG_HOME: path.join(home, 'config') });
    servers.push(bare);
    let page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(bare.url);
    const card = page.locator('#texSetup');
    await card.waitFor({ state: 'visible' });
    const text = await card.innerText();
    assert.match(text, /Install TeX to compile your documents/);
    assert.match(text, /missing: latexmk, pdflatex, synctex/);
    assert.match(text, process.platform === 'darwin' ? /MacTeX/ : process.platform === 'win32' ? /MiKTeX/ : /sudo apt install/);
    await card.locator('button', { hasText: 'Check again' }).click();
    await page.waitForFunction(() => /Still not found/.test(document.querySelector('#texSetup').innerText));
    // TeX installed meanwhile, in one of its usual places (not on the PATH): Check again finds it
    const bin = path.join(home, '.TinyTeX', 'bin', 'x86_64-linux');
    fs.mkdirSync(bin, { recursive: true });
    for (const tool of ['latexmk', 'pdflatex', 'synctex']) fs.writeFileSync(path.join(bin, tool), '#!/bin/sh\n', { mode: 0o755 });
    if (process.platform === 'linux') {
      await card.locator('button', { hasText: 'Check again' }).click();
      await page.waitForFunction(() => /TeX is installed/.test(document.querySelector('#texSetup').innerText));
    }

    // Quit on the start page stops the server, and the page says so.
    await page.locator('#quitBtn').click();
    await page.waitForFunction(() => document.body.classList.contains('stopped'));
    assert.match(await page.locator('body').innerText(), /Offline TeX Editor has stopped[\s\S]*You can close this tab/);
    assert.equal(await within(bare.exited, 10000, 'the start page server to stop'), 0, bare.output());
    await page.close();

    // In the editor, with TeX: no card; Quit saves an unsaved edit first, then stops the server.
    const root = path.join(tmp, 'project'), data = path.join(tmp, 'data');
    fs.cpSync(path.join(repo, 'example'), root, { recursive: true });
    const editor = await start(port + 1, ['--root', root], { XDG_DATA_HOME: data, LOCALAPPDATA: data });
    servers.push(editor);
    page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(editor.url);
    await page.waitForFunction(async () => (await import('/static/util.js')).state.current === 'main.tex');
    await page.locator('#auto').uncheck();
    await pause(500);
    assert.ok(await page.locator('#texSetup').isHidden());

    // Shell escape for this project, after a warning; cancelling it leaves it off.
    const prefs = () => JSON.parse(fs.readFileSync(path.join(data, 'offline-tex-editor', 'preferences.json'), 'utf8'));
    await page.locator('#toolsBtn').click();
    await page.locator('#shellNote').filter({ hasText: 'Only for projects you trust' }).waitFor();
    page.once('dialog', dialog => dialog.dismiss());
    await page.locator('#shellChk').check({ force: true }).catch(() => {});
    await pause(300);
    assert.equal(await page.locator('#shellChk').isChecked(), false);
    page.once('dialog', dialog => { assert.match(dialog.message(), /run any program/); dialog.accept(); });
    await page.locator('#shellChk').check();
    await page.locator('#shellNote').filter({ hasText: 'This project can run programs' }).waitFor();
    assert.deepEqual(prefs().shell_escape_projects, [fs.realpathSync(root)]);
    await page.locator('#shellChk').uncheck();
    await page.locator('#shellNote').filter({ hasText: 'Only for projects you trust' }).waitFor();
    assert.deepEqual(prefs().shell_escape_projects, []);

    // Grammar checking, when the checker is installed (or checked out next to the editor): on without a restart,
    // and the Grammar panel after a reload.
    const grammar = (await (await fetch(editor.url + '/api/settings')).json()).grammar;
    if (grammar.available) {
      await page.locator('#grammarChk').check();
      await page.locator('#grammarNote').filter({ hasText: 'Reload the page to show the Grammar panel' }).waitFor();
      assert.equal(prefs().grammar, true);
      await Promise.all([page.waitForNavigation(), page.locator('#grammarNote button').click()]);
      await page.waitForFunction(async () => (await import('/static/util.js')).state.current === 'main.tex');
      await page.locator('#grammarTab').waitFor();
      await page.locator('#auto').uncheck();
      await page.locator('#toolsBtn').click();
      await page.locator('#grammarNote').filter({ hasText: 'Suggestions are in the Grammar panel' }).waitFor();
    } else {
      assert.ok(await page.locator('#grammarChk').isDisabled());
      assert.match(await page.locator('#grammarNote').innerText(), /README/);
    }
    await page.locator('#toolsBtn').click();
    await page.evaluate(async () => {
      const { cm } = await import('/static/editor.js');
      cm.focus(); cm.setCursor({ line: 0, ch: 0 }); cm.replaceSelection('% saved on quit\n');
    });
    await page.locator('#toolsBtn').click();
    await page.locator('#quitBtn').click();
    await page.waitForFunction(() => document.body.classList.contains('stopped'));
    assert.match(fs.readFileSync(path.join(root, 'main.tex'), 'utf8'), /^% saved on quit\n/);
    assert.equal(await within(editor.exited, 10000, 'the editor server to stop'), 0, editor.output());
    await pause(1500);   // the page's timers find no server now: that must not raise errors

    assert.deepEqual(errors, []);
    console.log('launch browser test passed');
  } finally {
    if (browser) await browser.close();
    for (const s of servers) s.server.kill();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
