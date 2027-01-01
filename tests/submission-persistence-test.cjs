const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname, '../background.js'), 'utf8');
const start = source.indexOf('async function applyParsedAnswer(');
const end = source.indexOf('\nconst hostPermCache', start);
assert(start >= 0 && end > start);

async function scenario(mode, expectedError) {
  const clicks = [];
  let settle;
  let signalWrite;
  const writeStarted = new Promise(resolve => { signalWrite = resolve; });
  const question = { signature: 'q1', pageId: 10, questionNumber: { current: 1 } };
  const live = { question: { ...question } };
  const context = {
    chrome: {
      tabs: { sendMessage: async () => live },
      storage: { session: { set: () => {
        signalWrite();
        return new Promise((resolve, reject) => {
          settle = mode === 'fail' ? () => reject(new Error('storage failed')) : resolve;
        });
      } } }
    },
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
  // The worker still has the original question until the new page reports in.
  if (mode === 'reload') live.question.pageId = 20;
  if (mode === 'moved') live.submitMoved = true;
  settle();
  if (expectedError) await assert.rejects(running, expectedError);
  else await running;
  assert.deepEqual(clicks, expectedError ? [1] : [1, 2]);
  assert.equal(context.submittedQuestionByTab.get(1), question.signature);
}
(async () => {
  await scenario('normal');
  await scenario('fail', /storage failed/);
  await scenario('reload', /Quiz changed/);
  await scenario('moved', /Submit button moved/);
  console.log('Submission persistence: 4 passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
