const fs = require('fs');
const vm = require('vm');
const assert = require('assert');
const source = fs.readFileSync(require('path').join(__dirname, '../background.js'), 'utf8');
const start = source.indexOf('async function applyParsedAnswer(');
const end = source.indexOf('\nconst hostPermCache', start);
assert(start >= 0 && end > start);

async function run(changeQuestion, reloadAt = 0, changedPrompt = false) {
  const question = { signature: 'q1', questionNumber: { current: 1 } };
  const clicks = [];
  let reads = 0;
  question.pageId = 10;
  const lastQuestionByTab = new Map([[1, question]]);
  const ctx = {
    chrome: { tabs: { sendMessage: async () => ({
      question: { ...question, prompt: changedPrompt ? 'Different options' : question.prompt, pageId: ++reads === reloadAt ? 20 : 10 }
    }) } },
    settings: { enabled: true, autoSubmit: true, autoNext: true, delaySec: 0 },
    debuggerCanceled: false, autoRunId: 1, isAutoMode: () => true,
    lastQuestionByTab, submittedQuestionByTab: new Map(), hasSessionStorage: () => false, Date, Set, Map,
    execInTab: async () => {
      if (changeQuestion) lastQuestionByTab.set(1, { signature: 'q2' });
      return { x: 1, y: 1, isSelected: false, submitState: 'ready' };
    },
    getOptionCoords: () => {}, ensureDebugger: async () => {}, cdpClick: async (_tab, x, y) => clicks.push([x, y]),
    watchInTab: async (_tab, mode) => mode === 'submit' ? { state: 'ready', x: 2, y: 2, hasNext: true } : null,
    emitStatus: async () => {}, sleep: async () => {}
  };
  vm.createContext(ctx);
  vm.runInContext(source.slice(start, end), ctx);
  try {
    await ctx.applyParsedAnswer(1, question, { type: 'pick', optionText: 'A' }, Date.now(), true, 1);
    assert(changeQuestion, 'expected timeout waiting for Next');
  } catch (error) {
    assert((reloadAt || changedPrompt) ? /Quiz changed/.test(error.message) : !changeQuestion && /Timed out waiting for Next/.test(error.message), error.stack);
  }
  return clicks;
}

(async () => {
  assert.deepStrictEqual(await run(true), [], 'a changed question must not be clicked');
  assert.deepStrictEqual(await run(false), [[1, 1], [2, 2]], 'slow Next must not cause a second submit');
  assert.deepStrictEqual(await run(false, 1), [], 'reload before filling');
  assert.deepStrictEqual(await run(false, 2), [[1, 1]], 'reload before submitting');
  assert.deepStrictEqual(await run(false, 0, true), [], 'changed prompt with a matching signature');
  console.log('Submit safety: 5 passed');
})().catch((error) => { console.error(error); process.exitCode = 1; });
