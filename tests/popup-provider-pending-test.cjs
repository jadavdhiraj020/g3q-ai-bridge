const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { chromium, findPlaywrightChromium } = require('./_playwright.cjs');

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: findPlaywrightChromium() });
  try {
    const page = await browser.newPage();
    const root = path.resolve(__dirname, '..');
    await page.setContent(fs.readFileSync(path.join(root, 'popup.html'), 'utf8'));
    await page.evaluate(() => {
      window.requests = [];
      window.chrome = {
        runtime: { id: 'test', sendMessage: (msg, cb) => window.requests.push({ msg, cb }) },
        permissions: { contains: (_, cb) => cb(true), request: (_, cb) => cb(true) },
        storage: { onChanged: { addListener() {}, removeListener() {} } },
        tabs: { query() {}, sendMessage() {} }
      };
      window.reply = (type, response) => {
        const index = window.requests.findIndex(r => r.msg.type === type);
        if (index < 0) throw new Error(`No pending ${type}`);
        window.requests.splice(index, 1)[0].cb(response);
      };
    });
    await page.addScriptTag({ path: path.join(root, 'shared/providers.js') });
    await page.addScriptTag({ path: path.join(root, 'popup.js') });
    const settings = { enabled: false, provider: 'google-ai', mode: 'auto-chatgpt', autoCopy: true, autoSubmit: false, autoNext: false };
    const state = { settings, aiProvider: 'google-ai', aiTabOpen: true, aiPermissionGranted: true, status: { step: 'idle', text: 'Ready' } };
    assert.strictEqual(await page.locator('#startBtn').isDisabled(), true, 'Start is disabled before initial state');
    assert.strictEqual(await page.locator('#stopBtn').isDisabled(), true, 'Stop is disabled before initial state');
    assert.strictEqual(await page.locator('#restartBtn').isDisabled(), true, 'Restart is disabled before initial state');
    await page.evaluate(s => window.reply('GET_STATE', s), state);
    assert.strictEqual(await page.locator('#startBtn').isEnabled(), true);
    assert.strictEqual(await page.locator('#stopBtn').isDisabled(), true);
    assert.strictEqual(await page.locator('#restartBtn').isEnabled(), true);
    await page.selectOption('#provider', 'chatgpt');
    assert.strictEqual(await page.locator('#startBtn').isDisabled(), true, 'Start waits for provider save');
    assert.strictEqual(await page.locator('#restartBtn').isDisabled(), true, 'Restart waits for provider save');
    await page.evaluate(() => document.getElementById('startBtn').dispatchEvent(new Event('click')));
    assert.strictEqual(await page.evaluate(() => window.requests.some(r => r.msg.type === 'SET_ENABLED')), false);
    const nextSettings = { ...settings, provider: 'chatgpt' };
    await page.evaluate(s => window.reply('UPDATE_SETTINGS', { ok: true, settings: s }), nextSettings);
    assert.strictEqual(await page.locator('#startBtn').isDisabled(), true, 'Start waits for fresh tab state');
    await page.evaluate(s => window.reply('GET_STATE', s), { ...state, settings: nextSettings, aiProvider: 'chatgpt' });
    assert.strictEqual(await page.locator('#startBtn').isEnabled(), true);
    assert.strictEqual(await page.locator('#restartBtn').isEnabled(), true);
    console.log('PASS: Start and Restart wait for the selected provider and its current tab state');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
