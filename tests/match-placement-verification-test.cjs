const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { chromium, findPlaywrightChromium } = require('./_playwright.cjs');
const source = fs.readFileSync(path.join(__dirname, '../background.js'), 'utf8');
const start = source.indexOf('function inspectMatchPlacement(');
const end = source.indexOf('\nfunction getReorderIds(', start);
assert(start >= 0 && end > start, 'missing match placement verifier');

async function rejectsWrongPlacementBeforeSubmit() {
  const startApply = source.indexOf('async function applyParsedAnswer(');
  const endApply = source.indexOf('\nconst hostPermCache', startApply);
  assert(startApply >= 0 && endApply > startApply);
  const clicks = [];
  const question = { signature: 'q1', type: 'Match', rows: ['First'] };
  const context = {
    settings: { enabled: true, autoSubmit: true, autoNext: true, delaySec: 0 },
    debuggerCanceled: false, autoRunId: 1, isAutoMode: () => true,
    lastQuestionByTab: new Map([[1, question]]), submittedQuestionByTab: new Map(),
    Date, Set, Map, getMatchStepState() {}, inspectMatchPlacement() {},
    execInTab: async (_tab, fn) => fn.name === 'getMatchStepState'
      ? { opt: { isSelected: true }, drop: { x: 10, y: 20, inView: true, remainingDrops: 1 } }
      : fn.name === 'inspectMatchPlacement' ? 'mismatch' : null,
    cdpClick: async (_tab, x, y) => clicks.push([x, y]),
    ensureDebugger: async () => {},
    createTabWatch: () => ({ promise: Promise.resolve({ state: 'ready' }), cancel() {} }),
    watchInTab: async () => true, emitStatus: async () => {}
  };
  vm.createContext(context);
  vm.runInContext(source.slice(startApply, endApply), context);
  await assert.rejects(context.applyParsedAnswer(1, question, {
    type: 'match', pairs: [{ rowIndex: 0, rowText: 'First', optionText: 'One' }]
  }, Date.now(), true, 1), /Match placement.*changed/);
  assert.deepEqual(clicks, [[10, 20]], 'a mismatch must stop before Submit');
}

(async () => {
  const browser = await chromium.launch({ executablePath: findPlaywrightChromium() });
  try {
    const page = await browser.newPage();
    await page.setContent('<div data-quiz-question-card><div class="row"><span>First</span><button class="drop-slot">One</button></div><div class="row"><span>Second</span><button class="drop-slot">Two</button></div><button id="unrelated">Other</button></div>');
    await page.addScriptTag({ content: source.slice(start, end) + '\nwindow.checkPlacement = inspectMatchPlacement;' });
    const points = await page.locator('.drop-slot').evaluateAll(nodes => nodes.map(node => { const r = node.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }));
    assert.equal(await page.evaluate(p => window.checkPlacement(p.x, p.y, 'First', 'One'), points[0]), 'verified');
    assert.equal(await page.evaluate(p => window.checkPlacement(p.x, p.y, 'Second', 'One', ['One', 'Two']), points[1]), 'mismatch');
    assert.equal(await page.evaluate(p => window.checkPlacement(p.x, p.y, 'First', 'One'), points[1]), 'unknown');
    await page.locator('.drop-slot').nth(0).evaluate(node => node.className = 'unrecognized');
    assert.equal(await page.evaluate(p => window.checkPlacement(p.x, p.y, 'First', 'One'), points[0]), 'unknown');
    await rejectsWrongPlacementBeforeSubmit();
    console.log('Match placement verification: 5 passed');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
