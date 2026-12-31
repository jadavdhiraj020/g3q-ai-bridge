const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { chromium, findPlaywrightChromium } = require('./_playwright.cjs');
const source = fs.readFileSync(path.join(__dirname,'../background.js'),'utf8');
const watch = vm.runInNewContext('(' + source.slice(source.indexOf('function watchQuizCondition('),
  source.indexOf('function createTabWatch(')).trim() + ')');

(async () => {
  const browser = await chromium.launch({ executablePath: findPlaywrightChromium(), headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent('<div data-quiz-question-card><button>View Result</button></div>');
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    });
    const result = page.evaluate(`(${watch.toString()})("next", 10, 1500, 1)`);
    await page.waitForFunction(() => window.__g3qWaiters?.next);
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: false });
      document.dispatchEvent(new Event('visibilitychange'));
      document.body.insertAdjacentHTML('beforeend',
        '<div role="dialog" style="margin-top:200px">Correct Answer: False<button>View Result</button></div>');
    });
    const action = await result;
    assert(action.y > 200, 'the card button behind the feedback dialog must not win');
    assert.equal(action.label, 'View Result');
    assert.equal(await page.evaluate(() => !!window.__g3qWaiters.next), false);
    console.log('Hidden quiz recovery and modal result targeting passed');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
