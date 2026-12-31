const assert = require('node:assert/strict');
const vm = require('node:vm');
const path = require('node:path');
const fs = require('node:fs');

let receive;
const event = { addListener() {} };
const chrome = {
  runtime: { id: 'test', onMessage: { addListener(fn) { receive = fn; } } },
  debugger: { onDetach: event }, commands: { onCommand: event },
  storage: { local: { get: (_, cb) => queueMicrotask(() => cb({ g3qBridgeSettings: { enabled: true } })) } },
  tabs: { onUpdated: event, onActivated: event, onRemoved: event }
};
const worker = vm.createContext({ chrome, URL, URLSearchParams, console, setTimeout, clearTimeout });
worker.self = worker;
worker.importScripts = (...files) => files.forEach(file => {
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), worker, { filename: file });
});
worker.importScripts('background.js');
const notify = (pageId, signature) => receive({ type: 'NEW_QUESTION', question: { pageId, signature } },
  { id: 'test', tab: { id: 1, url: 'https://quiz.g3q.ai/practice-quiz' } }, () => {});

(async () => {
  // Hold the worker busy so the latest page has to wait in the queue.
  vm.runInContext('busy = true', worker);
  notify(10, 'original');
  notify(20, 'latest');
  notify(10, 'late message');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(vm.runInContext('lastQuestionByTab.get(1).signature', worker), 'latest');
  assert.equal(vm.runInContext('pendingByTab.get(1).pageId', worker), 20);
  vm.runInContext("submittedQuestionByTab.set(1, 'latest')", worker);
  notify(10, 'stale');
  assert.equal(vm.runInContext('submittedQuestionByTab.get(1)', worker), 'latest');

  let sends = 0;
  worker.ensureDebugger = async () => {};
  chrome.tabs.sendMessage = async (_, msg) => {
    if (msg.type === 'GET_ENTER_TARGET') return { ok: false, error: 'Draft changed' };
    sends++;
    return { ok: false, needRealEnter: true, requestId: 1 };
  };
  const response = await worker.sendToAiTabWithFallback(2, 'question', false, () => false, 'chatgpt');
  assert.equal(response.retryable, false);
  assert.equal(sends, 1);
  // A transient composer failure keeps the prompt. Conflicting labels get
  // one clarification. Only the final unambiguous answer may reach the quiz.
  vm.runInContext('busy = false; pendingByTab.clear()', worker);
  const q = { signature: 'retry', type: 'Multiple choice', question: 'Capital?',
    options: ['Delhi', 'Surat'], prompt: 'Original question' };
  vm.runInContext('lastQuestionByTab', worker).set(3, q);
  const prompts = [], applied = [], retries = [];
  worker.emitStatus = s => { if (s.step === 'retrying') retries.push(s.text); };
  worker.askAiTab = async prompt => {
    prompts.push(prompt);
    if (prompts.length === 1) throw Object.assign(new Error('input box not found'), { retryable: true });
    if (prompts.length === 2) return 'Delhi\nSurat';
    return 'Delhi';
  };
  worker.applyParsedAnswer = async (_, question, parsed) => applied.push(parsed.optionText);
  await worker.handleAutoQuestion(3, q);
  assert.deepEqual(prompts.slice(0, 2), [q.prompt, q.prompt]);
  assert.match(prompts[2], /Conflicting answers/);
  assert.equal(prompts.length, 3);
  assert.deepEqual(applied, ['Delhi']);
  assert.match(retries[0], /Retry 1/);
  assert.match(retries[1], /Conflicting answers/);
  console.log('Recovered from transport and parsing failures with one fill');
  console.log('Stale page, submission guard and changed Enter draft passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
