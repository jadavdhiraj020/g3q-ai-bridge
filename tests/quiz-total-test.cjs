const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium, findPlaywrightChromium } = require('./_playwright.cjs');

(async () => {
  const browser = await chromium.launch({ executablePath: findPlaywrightChromium() });
  try {
    const page = await browser.newPage({ viewport: { width: 360, height: 740 } });
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    page.setDefaultTimeout(4500);
    await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<main></main>' }));
    await page.goto('https://quiz.g3q.ai/practice-quiz');
    await page.evaluate(() => {
      window.questions = [];
      window.chrome.runtime = {
        id: 'test', onMessage: { addListener(fn) { window.receive = fn; } },
        sendMessage: async m => { if (m.type === 'NEW_QUESTION') questions.push(m.question); }
      };
      window.chrome.storage = { local: { get: (_, cb) => cb({ g3qBridgeSettings: { autoCopy: false } }) } };
      window.total = () => document.querySelector('#g3q-ai-bridge-widget')?.shadowRoot.getElementById('hudQuizTotal').textContent;
      window.question = (n, clock) => {
        document.querySelector('main').innerHTML = '<header data-quiz-header>Question ' + n + '/5' + clock + '</header>' +
          '<div data-quiz-question-card><h2>Question text ' + n + '?</h2><button>00:58</button><button>Other</button><button id="submit">Submit</button></div>';
      };
      question(1, '<span data-question-timer>00:00</span>');
    });
    for (const file of ['shared/parser.js', 'quiz-content.js']) await page.addScriptTag({ path: path.resolve(__dirname, '..', file) });
    const waitTotal = value => page.waitForFunction(expected => total() === expected, value);
    const next = async (n, clock) => {
      await page.evaluate(([n, clock]) => question(n, clock), [n, clock]);
      await page.waitForFunction(n => questions.at(-1)?.questionNumber?.current === n, n);
    };
    await waitTotal('Total ≈0s');
    assert.equal(await page.evaluate(() => questions[0].questionNumber.total), 5);
    let sum = 0;
    for (const [i, seconds] of [5, 8, 3, 4, 2].entries()) {
      if (i) await next(i + 1, '<span data-question-timer>00:00</span>');
      await page.evaluate(s => { document.querySelector('[data-question-timer]').textContent = '00:0' + s; }, seconds);
      sum += seconds;
      await waitTotal('Total ≈' + sum + 's');
      await page.evaluate(() => {
        document.querySelector('#submit').click();
        document.querySelector('[data-question-timer]').textContent = '00:59';
      });
      if (!i) await page.waitForTimeout(1200);
      assert.equal(await page.evaluate(() => total()), 'Total ≈' + sum + 's');
    }
    assert.equal(await page.evaluate(() => questions.length), 5);
    await page.evaluate(() => { document.querySelector('main').textContent = '5 Correct 0 Incorrect 23 sec Total Time'; });
    await waitTotal('Total 23s');
    await next(1, ' Total Time: 01:05');
    await waitTotal('Total 65s');
    await next(2, ' Total Time: 01:09');
    await waitTotal('Total 69s');
    await next(3, ' Time left: 00:30');
    await page.evaluate(() => { document.querySelector('header').textContent = 'Question 3/5 Time left: 00:27'; });
    await waitTotal('Total ≈72s');
    await next(4, '');
    await waitTotal('Total ≈73s');
    await page.evaluate(() => { document.querySelector('main').textContent = 'Score 5 Correct 0 Incorrect Total Time: 1 min 16 sec'; });
    await waitTotal('Total 76s');
    await next(1, '');
    await page.evaluate(() => { document.querySelector('main').textContent = 'Quiz Complete 4 Correct 1 Incorrect'; });
    await page.waitForTimeout(500);
    await page.evaluate(() => { document.querySelector('main').append(' Total Time: 00:19'); });
    await waitTotal('Total 19s');
    assert.deepEqual(errors, []);
    console.log('Passed quiz total, submit freeze, reset, countdown, fallback and final reconciliation');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
