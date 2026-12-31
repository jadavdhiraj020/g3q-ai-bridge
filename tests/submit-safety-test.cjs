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

async function runEarlySubmitCase(mode) {
  const question = { signature: 'q1', questionNumber: { current: 1 }, pageId: 10 };
  const clicks = [];
  let execCalls = 0;
  let watchCancelled = 0;
  let sleepCalls = 0;
  let resolveWatch = null;
  let rejectWatch = null;
  const watchPromise = new Promise((res, rej) => { resolveWatch = res; rejectWatch = rej; });
  const ctx = {
    chrome: { tabs: { sendMessage: async () => ({ question: { ...question } }) } },
    settings: { enabled: true, autoSubmit: true, autoNext: false, delaySec: 0 },
    debuggerCanceled: false, autoRunId: 1, isAutoMode: () => true,
    lastQuestionByTab: new Map([[1, question]]), submittedQuestionByTab: new Map(), hasSessionStorage: () => false,
    Date, Set, Map, setTimeout, clearTimeout,
    ensureDebugger: async () => {},
    recordQuestionDone: () => ({ fillMs: 0, lastTotalMs: 0, qDone: 1, avgMs: 0 }),
    execInTab: async () => {
      execCalls++;
      if (execCalls === 1) return { x: 1, y: 1, isSelected: false, submitState: 'disabled', didScroll: false };
      if (mode === 'dropped') return { x: 1, y: 1, isSelected: false, submitState: 'disabled', obscured: false };
      return { x: 1, y: 1, isSelected: true, submitState: 'ready', submitPos: { state: 'ready', x: 2, y: 2, hasNext: true } };
    },
    getOptionCoords: () => {}, cdpClick: async (_tab, x, y) => clicks.push([x, y]),
    createTabWatch: () => ({ promise: watchPromise, cancel() { watchCancelled++; } }),
    watchInTab: async () => ({ state: 'ready', x: 2, y: 2, hasNext: true }),
    emitStatus: async () => {}, sleep: async () => { sleepCalls++; }
  };
  if (mode === 'fast') {
    setTimeout(() => resolveWatch({ state: 'ready', x: 2, y: 2, hasNext: true }), 10);
  } else if (mode === 'dropped') {
    setTimeout(() => resolveWatch({ state: 'ready', x: 2, y: 2, hasNext: true }), 220);
  } else if (mode === 'reject') {
    setTimeout(() => rejectWatch(new Error('watch failed')), 5);
  }
  vm.createContext(ctx);
  vm.runInContext(source.slice(start, end), ctx);
  const t0 = Date.now();
  await ctx.applyParsedAnswer(1, question, { type: 'pick', optionText: 'A' }, t0, true, 1);
  return { clicks, execCalls, watchCancelled, sleepCalls, elapsedMs: Date.now() - t0 };
}

(async () => {
  assert.deepStrictEqual(await run(true), [], 'a changed question must not be clicked');
  assert.deepStrictEqual(await run(false), [[1, 1], [2, 2]], 'slow Next must not cause a second submit');
  assert.deepStrictEqual(await run(false, 1), [], 'reload before filling');
  assert.deepStrictEqual(await run(false, 2), [[1, 1]], 'reload before submitting');
  assert.deepStrictEqual(await run(false, 0, true), [], 'changed prompt with a matching signature');

  const fast = await runEarlySubmitCase('fast');
  assert.deepStrictEqual(fast.clicks, [[1, 1], [2, 2]], 'fast path clicks option then submit');
  assert.strictEqual(fast.execCalls, 1, 'fast path skips recheck execInTab');
  assert.strictEqual(fast.sleepCalls, 0, 'fast path skips 180ms sleep');
  assert(fast.elapsedMs < 150, `fast path should settle before 180ms, took ${fast.elapsedMs}ms`);

  const dropped = await runEarlySubmitCase('dropped');
  assert.deepStrictEqual(dropped.clicks, [[1, 1], [1, 1], [2, 2]], 'dropped click retries once then submits');
  assert.strictEqual(dropped.execCalls, 2, 'dropped click performs one recheck execInTab');
  assert.strictEqual(dropped.watchCancelled, 0, 'dropped click must not cancel preSubmitWatchHandle');
  assert(dropped.elapsedMs >= 165, `dropped click should wait ~180ms, took ${dropped.elapsedMs}ms`);

  const rejected = await runEarlySubmitCase('reject');
  assert.deepStrictEqual(rejected.clicks, [[1, 1], [2, 2]], 'rejected watch falls through cleanly');
  assert.strictEqual(rejected.execCalls, 2, 'rejected watch triggers recheck execInTab');

  console.log('Submit safety: 8 passed');
})().catch((error) => { console.error(error); process.exitCode = 1; });
