const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname, '../background.js'), 'utf8');
const start = source.indexOf('async function applyParsedAnswer(');
const end = source.indexOf('\nconst hostPermCache', start);
assert(start >= 0 && end > start);

async function scenario(fail) {
  const clicks = [];
  let settle;
  let signalWrite;
  const writeStarted = new Promise(resolve => { signalWrite = resolve; });
  const question = { signature: 'q1', questionNumber: { current: 1 } };
  const context = {
    chrome: { storage: { session: { set: () => { signalWrite(); return new Promise((resolve, reject) => { settle = fail ? () => reject(new Error('storage failed')) : resolve; }); } } } },
    SESSION_KEY_SUBMISSIONS: 'guard', settings: { enabled: true, autoSubmit: true, autoNext: false, delaySec: 0 },
    debuggerCanceled: false, autoRunId: 1, isAutoMode: () => true,
    submittedQuestionByTab: new Map(), lastQuestionByTab: new Map([[1, question]]),
    hasSessionStorage: () => true, Date, Set, Map, Object,
    execInTab: async () => ({ x: 1, y: 1, isSelected: false, submitState: 'ready' }),
    getOptionCoords: () => {}, ensureDebugger: async () => {}, cdpClick: async (_tab, x) => { clicks.push(x); },
    watchInTab: async () => ({ state: 'ready', x: 2, y: 2, hasNext: true }),
    emitStatus: async () => {}, recordQuestionDone: () => ({}), sleep: async () => {}
  };
  vm.createContext(context);
  vm.runInContext(source.slice(start, end), context);
  const running = context.applyParsedAnswer(1, question, { type: 'pick', optionText: 'A' }, Date.now(), true, 1);
  await writeStarted;
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(clicks, [1], 'Submit must wait until the guard is stored');
  settle();
  if (fail) await assert.rejects(running, /storage failed/);
  else await running;
  assert.deepEqual(clicks, fail ? [1] : [1, 2]);
}
(async () => {
  await scenario(false);
  await scenario(true);
  console.log('Submission persistence: 2 passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
