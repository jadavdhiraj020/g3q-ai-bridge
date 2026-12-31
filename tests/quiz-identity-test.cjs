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
          id: 'test', onMessage: { addListener(fn) { window.receive = fn; } },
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
    const checks = await page.evaluate(() => {
      const [first, second, submit] = document.querySelectorAll('button');
      const rect = submit.getBoundingClientRect();
      const pos = { x: rect.left + 2, y: rect.top + 2 };
      function check(submitPos) {
        let blocked;
        receive({ type: 'GET_CURRENT_QUESTION', expectedChoice: 'Mumbai', submitPos },
          { id: 'test' }, reply => { blocked = Boolean(reply.unsafeSubmit || reply.unsafeChoice || reply.submitMoved); });
        return blocked;
      }
      first.classList.add('selected');
      const valid = check(pos);
      first.classList.remove('selected');
      second.setAttribute('aria-pressed', 'true');
      return [valid, check(pos), check({ x: 0, y: 0 })];
    });
    assert.deepEqual(checks, [false, true, true]);
    await page.evaluate(() => {
      document.querySelector('[data-quiz-question-card]').innerHTML =
        '<h2>Order these</h2><ul><li data-item-id="a">Alpha 2026.<em class="badge">1</em></li><li data-item-id="b">Beta<em class="badge">2</em></li></ul><button>Submit</button>';
    });
    await page.waitForFunction(() => questions.at(-1).type === 'Reorder');
    await page.evaluate(() => {
      const ul = document.querySelector('ul');
      ul.append(ul.firstElementChild);
      ul.querySelectorAll('em').forEach((badge, index) => { badge.textContent = index + 1; });
    });
    await page.waitForTimeout(100);
    assert.equal(await page.evaluate(() => questions.length), 4, 'drag keeps original identity');
    await page.evaluate(() => { document.querySelector('li').textContent = 'Gamma'; });
    await page.waitForFunction(() => questions.length === 5);
    await page.evaluate(() => {
      document.querySelector('ul').innerHTML =
        '<li data-item-id="v1"><span>Achieve the target of 4,500 trains by 2047.</span><em>1</em></li>' +
        '<li data-item-id="v2"><span>Plan to run 800 trains by 2030.</span><em>2</em></li>' +
        '<li data-item-id="v3"><span>Make fast travel easier across the country.</span><em>3</em></li>';
    });
    await page.waitForFunction(() => questions.at(-1).items?.length === 3);
    assert.deepEqual(await page.evaluate(() => questions.at(-1).items), [
      'Achieve the target of 4,500 trains by 2047.',
      'Plan to run 800 trains by 2030.',
      'Make fast travel easier across the country.'
    ]);
    console.log('Choice, selection, submit position and reorder identity passed');
  } finally {
    await browser.close();
  }
})().catch(err => { console.error(err); process.exitCode = 1; });
