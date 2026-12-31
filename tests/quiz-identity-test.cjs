const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium, findPlaywrightChromium } = require('./_playwright.cjs');

(async () => {
  const browser = await chromium.launch({ executablePath: findPlaywrightChromium() });
  try {
    const page = await browser.newPage();
    await page.setContent('<header>Question 1/5</header><div data-quiz-question-card><h2>Capital?</h2><button>Delhi</button><button>Long answer sharing a prefix A</button><button>Submit</button></div>');
    await page.evaluate(() => {
      window.questions = [];
      window.chrome = {
        runtime: {
          id: 'test', onMessage: { addListener() {} },
          sendMessage: async msg => { if (msg.type === 'NEW_QUESTION') questions.push(msg.question); }
        },
        storage: { local: { get: (_, cb) => cb({ g3qBridgeSettings: { autoCopy: false } }) } }
      };
    });
    for (const file of ['shared/parser.js', 'quiz-content.js']) {
      await page.addScriptTag({ path: path.resolve(__dirname, '..', file) });
    }
    await page.waitForFunction(() => questions.length === 1);
    await page.evaluate(() => {
      document.querySelectorAll('button')[1].textContent = 'Long answer sharing a prefix B';
    });
    await page.waitForFunction(() => questions.length === 2);
    await page.evaluate(() => {
      const card = document.querySelector('[data-quiz-question-card]');
      const copy = card.cloneNode(true);
      copy.querySelector('button').textContent = 'Mumbai';
      card.replaceWith(copy);
    });
    await page.waitForFunction(() => questions.length === 3);
    const signatures = await page.evaluate(() => questions.map(q => q.signature));
    assert.equal(new Set(signatures).size, 3);
    console.log('Reused counter with changed choice labels passed');
  } finally {
    await browser.close();
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
