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
    const summary = page.locator('#automationSummary');
    const toggle = page.locator('#toggleAuto');
    assert.match(await summary.textContent(), /submit manually/);
    assert(await page.isDisabled('#autoNext'));
    assert(!await page.isChecked('#autoNext'));
    await page.evaluate(() => window.pushSettings({ autoSubmit: true }));
    assert.match(await summary.textContent(), /advance automatically/);
    assert(await page.isChecked('#autoNext'));
    await page.evaluate(() => window.pushSettings({ autoSubmit: true, autoNext: false }));
    assert.match(await summary.textContent(), /Next manually/);
    await toggle.click();
    assert.equal(await toggle.textContent(), 'Restart Auto');
    await toggle.click();
    assert.deepEqual(await page.evaluate(() => window.toggles), [true]);
    assert.equal(await page.evaluate(() => window.restarts), 1);
    await page.evaluate(() => window.pushSettings({ mode: 'clipboard-only', provider: 'clipboard' }));
    assert(await toggle.isHidden());
    assert(await page.isVisible('#fillBtn'));
    await page.evaluate(() => change({ g3qBridgeStatus: { newValue: {
      step: 'error', manualReview: true, text: 'Check submission', error: 'Check the quiz result'
    } } }, 'session'));
    assert(await page.isHidden('#retryBtn'));
    assert(await page.isVisible('#liveErrText'));
    await page.evaluate(() => change({ g3qBridgeStatus: { newValue: {
      step: 'error', manualReview: false, error: 'AI is unavailable'
    } } }, 'session'));
    assert.equal(await page.locator('#retryBtn').count(), 0);
    console.log('PASS: automation summary, unpinned start, immediate restart and manual clipboard');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
