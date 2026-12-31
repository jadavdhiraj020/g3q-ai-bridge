const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../background.js'), 'utf8');
function functionSource(name, nextName) {
  const start = source.indexOf(`async function ${name}(`);
  const end = source.indexOf(`\nasync function ${nextName}(`, start);
  assert(start >= 0 && end > start, `missing ${name}`);
  return source.slice(start, end);
}

async function testInput(functionName, nextName, args) {
  const commands = [];
  const questions = new Map([[7, { signature: 'q1' }]]);
  const context = {
    debuggerCanceled: false, activeInputRun: 1, autoRunId: 1,
    activeRunTabId: 7, activeRunSig: 'q1', lastQuestionByTab: questions,
    attachedTabs: new Set(), sleep: async () => {}, safeReleaseMouse: () => {},
    ensureDebugger: async () => {},
    chrome: { debugger: { sendCommand: async (_target, _method, event) => {
      commands.push(event.type);
      if (event.type === 'mouseMoved') questions.set(7, { signature: 'q2' });
    } } }
  };
  vm.createContext(context);
  const cdpStart = source.indexOf('async function sendCdpCommand(');
  const cdpEnd = source.indexOf('\nfunction safeReleaseMouse(', cdpStart);
  assert(cdpStart >= 0 && cdpEnd > cdpStart);
  vm.runInContext(source.slice(cdpStart, cdpEnd), context);
  vm.runInContext(functionSource(functionName, nextName), context);
  try { await context[functionName](7, ...args); } catch (error) {
    assert.match(String(error.message), /cancel|question|stale/i);
  }
  assert(!commands.includes('mousePressed'), `${functionName} pressed after the question changed`);
}

async function testUncertainSubmit() {
  const status = [];
  let runs = 0;
  const context = {
    stateReady: Promise.resolve(), resolveQuizTabId: async () => 7,
    isAutoMode: () => true, autoRunId: 1, debuggerCanceled: false,
    cancelRuns() { context.autoRunId++; },
    lastHandledByTab: new Map(), pendingByTab: new Map(), busy: false,
    getCurrentQuestionWithInject: async () => ({ question: { signature: 'q1' } }),
    submittedQuestionByTab: new Map([[7, 'q1']]),
    emitStatus: async (value) => status.push(value),
    handleAutoQuestion: async () => { runs++; }
  };
  vm.createContext(context);
  const start = source.indexOf('async function handleRetryCurrentQuestion(');
  const end = source.indexOf('\nchrome.runtime.onMessage.addListener', start);
  assert(start >= 0 && end > start);
  vm.runInContext(source.slice(start, end), context);
  const result = await context.handleRetryCurrentQuestion(7);
  assert.equal(result.ok, false);
  assert.match(result.error, /already.*submitted/i);
  assert.equal(runs, 0, 'retry must not restart work for an uncertain submission');
  assert.equal(status[0].step, 'error');
}

(async () => {
  await testInput('cdpClick', 'cdpEnter', [10, 10]);
  await testInput('cdpDrag', 'execInTab', [10, 10, 20, 20]);
  await testUncertainSubmit();
  console.log('Input cancellation and submission retry: 3 passed');
})().catch((error) => { console.error(error); process.exitCode = 1; });
