const fs = require('fs');
const vm = require('vm');
const assert = require('assert');
const source = fs.readFileSync(require('path').join(__dirname, '../background.js'), 'utf8');
const start = source.indexOf('async function applyParsedAnswer(');
const end = source.indexOf('\nconst hostPermCache', start);
assert(start >= 0 && end > start);

async function run(changeQuestion) {
  const question = { signature: 'q1', questionNumber: { current: 1 } };
  const clicks = [];
  const lastQuestionByTab = new Map([[1, question]]);
  const ctx = {
    settings: { enabled: true, autoSubmit: true, autoNext: true, delaySec: 0 },
    debuggerCanceled: false, autoRunId: 1, isAutoMode: () => true,
    lastQuestionByTab, submittedQuestionByTab: new Map(), hasSessionStorage: () => false, Date, Set, Map,
    execInTab: async () => {
      if (changeQuestion) lastQuestionByTab.set(1, { signature: 'q2' });
      return { x: 1, y: 1, isSelected: false, submitState: 'ready' };
    },
    getOptionCoords: () => {}, cdpClick: async (_tab, x, y) => clicks.push([x, y]),
    watchInTab: async (_tab, mode) => mode === 'submit' ? { state: 'ready', x: 2, y: 2, hasNext: true } : null,
    emitStatus: async () => {}, sleep: async () => {}
  };
  vm.createContext(ctx);
  vm.runInContext(source.slice(start, end), ctx);
  try {
    await ctx.applyParsedAnswer(1, question, { type: 'pick', optionText: 'A' }, Date.now(), true, 1);
    assert(changeQuestion, 'expected timeout waiting for Next');
  } catch (error) {
    assert(!changeQuestion && /Timed out waiting for Next/.test(error.message), error.stack);
  }
  return clicks;
}

(async () => {
  assert.deepStrictEqual(await run(true), [], 'a changed question must not be clicked');
  assert.deepStrictEqual(await run(false), [[1, 1], [2, 2]], 'slow Next must not cause a second submit');
  console.log('Submit safety: 2 passed');
})().catch((error) => { console.error(error); process.exitCode = 1; });
