const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { chromium, findPlaywrightChromium } = require('./_playwright.cjs');
const source = fs.readFileSync(path.join(__dirname, '../background.js'), 'utf8');
const start = source.indexOf('function captureBlankPlacement(');
const end = source.indexOf('\nfunction getReorderIds(', start);
assert(start >= 0 && end > start, 'missing blank placement verifier');

async function stopsBeforeSubmit() {
  const first = source.indexOf('async function applyParsedAnswer(');
  const last = source.indexOf('\nconst hostPermCache', first);
  const clicks = [];
  const question = { signature: 'q1', type: 'Fill in the blank', options: ['Paris', 'London'] };
  const context = {
    sleepUntilCancelled: async () => {},
    settings: { enabled: true, autoSubmit: true, autoNext: true, delaySec: 0 },
    debuggerCanceled: false, autoRunId: 1, isAutoMode: () => true,
    lastQuestionByTab: new Map([[1, question]]), submittedQuestionByTab: new Map(),
    Date, Set, Map, getFillStepState() {}, captureBlankPlacement() {}, inspectBlankPlacement() {},
    execInTab: async (_tab, fn) => fn.name === 'getFillStepState'
      ? { blankState: 'ready', opt: { isSelected: true }, blankPos: { x: 10, y: 20 } }
      : fn.name === 'captureBlankPlacement' ? { kind: 'ordinal', index: 0, count: 1 }
      : fn.name === 'inspectBlankPlacement' ? 'mismatch' : null,
    cdpClick: async (_tab, x, y) => clicks.push([x, y]),
    ensureDebugger: async () => {},
    createTabWatch: () => ({ promise: Promise.resolve({ state: 'ready' }), cancel() {} }),
    watchInTab: async () => 'filled', emitStatus: async () => {}
  };
  vm.createContext(context);
  vm.runInContext(source.slice(first, last), context);
  await assert.rejects(context.applyParsedAnswer(1, question, {
    type: 'fill', picks: [{ blankNumber: 1, optionText: 'Paris' }]
  }, Date.now(), true, 1), /Blank placement.*changed/);
  assert.deepEqual(clicks, [[10, 20]], 'a mismatch must stop before Submit');
}

(async () => {
  const browser = await chromium.launch({ executablePath: findPlaywrightChromium() });
  try {
    const page = await browser.newPage();
    await page.setContent('<div data-quiz-question-card><p>City <button class="blank-btn">___ 1</button> and <button class="blank-btn">___ 2</button></p></div>');
    await page.addScriptTag({ content: source.slice(start, end) + '\nwindow.captureBlank = captureBlankPlacement; window.inspectBlank = inspectBlankPlacement;' });
    const point = await page.locator('.blank-btn').first().evaluate(node => { const r = node.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    const identity = await page.evaluate(p => window.captureBlank(p.x, p.y, 1), point);
    assert.equal(identity.kind, 'ordinal');
    assert.equal((await page.evaluate(p => window.captureBlank(p.x, p.y, 2), point)).kind, 'wrong-target');
    await page.locator('.blank-btn').first().evaluate(node => node.textContent = 'London');
    assert.equal(await page.evaluate(id => window.inspectBlank(id, 'Paris', ['Paris', 'London']), identity), 'mismatch');
    await page.locator('.blank-btn').first().evaluate(node => node.textContent = 'Paris');
    assert.equal(await page.evaluate(id => window.inspectBlank(id, 'Paris', ['Paris', 'London']), identity), 'verified');
    await page.locator('.blank-btn').last().evaluate(node => node.remove());
    assert.equal(await page.evaluate(id => window.inspectBlank(id, 'Paris', ['Paris', 'London']), identity), 'unknown');
    await stopsBeforeSubmit();
    console.log('Blank placement verification: 6 passed');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
