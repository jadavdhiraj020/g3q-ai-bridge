const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium, findPlaywrightChromium } = require('./_playwright.cjs');

(async () => {
  const browser = await chromium.launch({ executablePath: findPlaywrightChromium() });
  try {
    const page = await browser.newPage();
    await page.evaluate(() => {
      const settings = { provider: 'chatgpt', mode: 'auto-chatgpt', enabled: false, autoSubmit: false, autoNext: true };
      window.toggles = [];
      window.restarts = 0;
      window.chrome = {
        runtime: { id: 'test', sendMessage(msg, cb) {
          if (msg.type === 'GET_STATE' && !window.toggles.length) {
            cb({ settings: { ...settings }, aiProvider: 'chatgpt', aiTabOpen: false });
          } else if (msg.type === 'UPDATE_SETTINGS') {
            Object.assign(settings, msg.patch);
            window.saved = { ...settings };
            cb({ ok: true, settings: { ...settings } });
          } else if (msg.type === 'SET_ENABLED') {
            window.toggles.push(msg.enabled);
            cb({ ok: true, settings: { ...settings, enabled: msg.enabled } });
          } else if (msg.type === 'RESTART_AUTO') {
            window.restarts++;
            cb({ ok: true, settings: { ...settings, enabled: true } });
          }
        } },
        storage: { onChanged: { addListener(fn) { window.change = fn; } } }
      };
      window.pushSettings = patch => window.change({ g3qBridgeSettings: { newValue: { ...settings, ...patch } } }, 'local');
    });
    const root = path.resolve(__dirname, '..');
    await page.setContent(require('node:fs').readFileSync(path.join(root, 'popup.html'), 'utf8'));
    await page.addScriptTag({ path: path.join(root, 'shared/providers.js') });
    await page.addScriptTag({ path: path.join(root, 'popup.js') });
    const startBtn = page.locator('#startBtn');
    const stopBtn = page.locator('#stopBtn');
    const restartBtn = page.locator('#restartBtn');
    assert.equal(await page.locator('#copyBtn').count(), 0);
    assert.equal(await page.locator('#fillBtn').count(), 0);
    assert.equal(await page.locator('#moreOptions').count(), 0);
    assert.equal(await page.locator('#automationSummary').count(), 0);
    assert(await startBtn.isEnabled());
    assert(await stopBtn.isDisabled());
    assert(await restartBtn.isEnabled());
    const mode = page.locator('#afterFill');
    assert.equal(await mode.inputValue(), 'review');
    for (const [value, submit, next] of [['submit', true, false], ['next', true, true], ['review', false, false]]) {
      await mode.selectOption(value);
      assert.deepEqual(await page.evaluate(() => [saved.autoSubmit, saved.autoNext]), [submit, next]);
    }
    await page.locator('#autoCopy').uncheck();
    assert.equal(await page.evaluate(() => saved.autoCopy), false);
    await startBtn.click();
    assert(await mode.isDisabled());
    assert(await startBtn.isDisabled());
    assert(await stopBtn.isEnabled());
    assert(await restartBtn.isEnabled());
    await restartBtn.click();
    assert.equal(await page.evaluate(() => window.restarts), 1);
    await stopBtn.click();
    assert.deepEqual(await page.evaluate(() => window.toggles), [true, false]);
    assert(await startBtn.isEnabled());
    assert(await stopBtn.isDisabled());
    await page.evaluate(() => window.pushSettings({ mode: 'clipboard-only', provider: 'clipboard' }));
    assert(await startBtn.isDisabled());
    assert(await stopBtn.isDisabled());
    assert(await restartBtn.isDisabled());
    await page.evaluate(() => change({ g3qBridgeStatus: { newValue: {
      step: 'error', manualReview: true, text: 'Check submission', error: 'Check the quiz result'
    } } }, 'session'));
    assert(await page.isHidden('#retryBtn'));
    assert(await page.isVisible('#liveErrText'));
    await page.evaluate(() => change({ g3qBridgeStatus: { newValue: {
      step: 'error', manualReview: false, error: 'AI is unavailable'
    } } }, 'session'));
    assert.equal(await page.locator('#retryBtn').count(), 0);
    console.log('PASS: popup controls, all three submission modes and clipboard preference');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
