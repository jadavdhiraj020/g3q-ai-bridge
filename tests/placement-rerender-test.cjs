const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const { chromium, findPlaywrightChromium } = require('./_playwright.cjs');
const root = path.join(__dirname, '..');

(async () => {
  const browser = await chromium.launch({ executablePath: findPlaywrightChromium() });
  try {
    const page = await browser.newPage();
    await page.setContent(`<header>Question 1/5</header><div data-quiz-question-card>
      <h2>France <button class="blank-btn" data-blank="1">___ 1</button>
      UK <button class="blank-btn" data-blank="2">___ 2</button></h2>
      <button draggable="true">London</button><button draggable="true">Paris</button>
      <button style="position:absolute;left:15px;top:240px" id="submit">Submit</button></div>`);
    await page.evaluate(() => {
      window.chrome.runtime = { id: 'test', onMessage: { addListener(fn) { window.receive = fn; } }, sendMessage: async () => {} };
      window.chrome.storage = { local: { get: (_, cb) => cb({ g3qBridgeSettings: { autoCopy: false } }) } };
      window.filled = [];
      window.submits = 0;
      document.querySelector('#submit').onclick = () => submits++;
      for (const chip of document.querySelectorAll('[draggable]')) chip.onclick = () => {
        chip.classList.add('selected');
        // Move the sentence after selecting a chip. Cached blank coordinates are stale.
        document.querySelector('h2').style.paddingLeft = filled.length ? '10px' : '200px';
      };
      for (const slot of document.querySelectorAll('.blank-btn')) slot.onclick = () => {
        const chip = document.querySelector('.selected');
        filled.push([slot.dataset.blank, chip.textContent]);
        slot.textContent = chip.textContent;
        chip.remove();
      };
    });
    for (const file of ['shared/parser.js', 'quiz-content.js']) await page.addScriptTag({ path: path.join(root, file) });
    const send = msg => page.evaluate(message => new Promise(resolve => receive(message, { id: 'test' }, resolve)), msg);
    const { question } = await send({ type: 'GET_CURRENT_QUESTION' });
    assert.equal(question.type, 'Fill in the blank');
    const submit = await page.locator('#submit').evaluate(el => {
      const r = el.getBoundingClientRect();
      return { x: r.left + 5, y: r.top + 5, state: 'ready' };
    });
    const pauses = [];
    const worker = vm.createContext({
      sleepUntilCancelled: async ms => pauses.push(ms),
      settings: { enabled: true, autoSubmit: true }, debuggerCanceled: false, autoRunId: 1,
      isAutoMode: () => true, submittedQuestionByTab: new Map(), lastQuestionByTab: new Map([[1, question]]),
      chrome: { tabs: { sendMessage: (_, msg) => send(msg) }, storage: { session: {
        set: async () => page.locator('[data-blank="1"]').evaluate(el => { el.textContent = 'London'; })
      } } },
      hasSessionStorage: () => true, SESSION_KEY_SUBMISSIONS: 'guard', ensureDebugger: async () => {},
      cdpClick: async (_, x, y) => page.mouse.click(x, y),
      watchInTab: async () => 'filled',
      createTabWatch: () => ({ promise: Promise.resolve(submit), cancel() {} }),
      execInTab: async (_, fn, args) => {
        const handle = await page.evaluateHandle('(' + fn + ')');
        try { return await handle.evaluate((f, a) => f(...a), args); }
        finally { await handle.dispose(); }
      }
    });
    const source = fs.readFileSync(path.join(root, 'background.js'), 'utf8');
    vm.runInContext(source.slice(source.indexOf('function getFillStepState('), source.indexOf('function getReorderIds(')), worker);
    vm.runInContext(source.slice(source.indexOf('async function applyParsedAnswer('), source.indexOf('\nconst hostPermCache')), worker);
    const parsed = await page.evaluate(q => window.G3QBridgeParser.parseAnswer(q, '2:London\n1:Paris', { strictAuto: true }), question);
    await assert.rejects(worker.applyParsedAnswer(1, question, parsed, Date.now()), /placement changed before Submit/);
    assert.equal(pauses.length, 4, 'pause before selecting and placing each word');
    const added = pauses.reduce((total, ms) => total + ms, 0);
    assert.ok(added > 0 && added <= 1000.001, 'both blanks share one second');
    assert.deepEqual(await page.evaluate(() => filled), [['1', 'Paris'], ['2', 'London']]);
    assert.equal(await page.evaluate(() => submits), 0);
    await page.locator('h2').evaluate(el => {
      el.innerHTML = '<div><span>France</span><button class="drop-slot">Paris</button></div><div><span>UK</span><button class="drop-slot">London</button></div>';
    });
    const expectedPairs = [{ rowText: 'France', optionText: 'Paris' }, { rowText: 'UK', optionText: 'London' }];
    const verify = () => send({ type: 'GET_CURRENT_QUESTION', afterFill: true, submitPos: submit, expectedPairs });
    assert.equal((await verify()).unsafePlacement, false);
    await page.locator('.drop-slot').first().evaluate(el => { el.textContent = 'London'; });
    assert.equal((await verify()).unsafePlacement, true);
    console.log('Moving blank targets, rollback during storage, and Match rechecks passed');
  } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
