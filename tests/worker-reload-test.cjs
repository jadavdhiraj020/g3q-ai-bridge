const assert = require('node:assert/strict');
const vm = require('node:vm');
const path = require('node:path');
const fs = require('node:fs');

let receive;
let onUpdatedListener;
const event = { addListener() {} };
const chrome = {
  runtime: { id: 'test', onMessage: { addListener(fn) { receive = fn; } } },
  debugger: { onDetach: event }, commands: { onCommand: event },
  storage: { local: { get: (_, cb) => queueMicrotask(() => cb({ g3qBridgeSettings: { enabled: true, secondaryProvider: 'none' } })) } },
  tabs: { onUpdated: { addListener(fn) { onUpdatedListener = fn; } }, onActivated: event, onRemoved: event }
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

  // Same-question refresh while AI is still replying must reuse the in-flight request
  // and pass the refreshed pageId into applyParsedAnswer without re-asking.
  let resolveAsk;
  let askCalls = 0;
  let appliedPageId = null;
  let appliedAnswer = null;
  const qReload = {
    pageId: 10,
    signature: 'reload-sig',
    type: 'Multiple choice',
    question: 'Capital?',
    options: ['Delhi', 'Surat'],
    prompt: 'Capital of India?',
    itemIds: ['opt-1', 'opt-2']
  };
  worker.askAiTab = () => {
    askCalls++;
    return new Promise((resolve) => { resolveAsk = resolve; });
  };
  worker.applyParsedAnswer = async (_, question, parsed) => {
    appliedPageId = question.pageId;
    appliedAnswer = parsed.optionText;
  };
  worker.emitStatus = () => {};
  vm.runInContext('busy = false; pendingByTab.clear(); lastHandledByTab.clear(); submittedQuestionByTab.clear();', worker);
  vm.runInContext('lastQuestionByTab', worker).set(4, qReload);
  const runPromise = worker.handleAutoQuestion(4, qReload);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(askCalls, 1);
  // Refresh on the exact same question (pageId 10 -> 20)
  receive({
    type: 'NEW_QUESTION',
    question: { ...qReload, pageId: 20, itemIds: ['opt-1', 'opt-2'] }
  }, { id: 'test', tab: { id: 4, url: 'https://quiz.g3q.ai/live-quiz' } }, () => {});
  resolveAsk('Delhi');
  await runPromise;
  assert.equal(askCalls, 1, 'same-question reload must reuse the single in-flight AI request');
  assert.equal(appliedPageId, 20, 'applyParsedAnswer must receive the refreshed pageId');
  assert.equal(appliedAnswer, 'Delhi');

  // Changed prompt with the same signature must NOT reuse the old request.
  let resolveChangedAsk;
  let changedAskCalls = 0;
  let changedApplied = 0;
  worker.askAiTab = () => {
    changedAskCalls++;
    return new Promise((resolve) => { resolveChangedAsk = resolve; });
  };
  worker.applyParsedAnswer = async () => { changedApplied++; };
  const qBefore = { ...qReload, pageId: 30, signature: 'changed-sig', prompt: 'Original prompt' };
  vm.runInContext('lastHandledByTab.clear();', worker);
  vm.runInContext('lastQuestionByTab', worker).set(5, qBefore);
  const changedRun = worker.handleAutoQuestion(5, qBefore);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(changedAskCalls, 1);
  receive({
    type: 'NEW_QUESTION',
    question: { ...qBefore, pageId: 40, prompt: 'Different prompt' }
  }, { id: 'test', tab: { id: 5, url: 'https://quiz.g3q.ai/live-quiz' } }, () => {});
  resolveChangedAsk('Delhi');
  await changedRun;
  assert.equal(changedApplied, 0, 'changed prompt on reload must cancel the stale AI request');
  console.log('Same-question reload reuse and changed-prompt reload cancellation passed');

  // R3: Both content scripts use bitmask compareDocumentPosition (compound mask 20 works) and no global alerts in readRecoveredAnswer
  for (const file of ['ai-content.js', 'chatgpt-content.js']) {
    const src = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    const rStart = src.indexOf('const readRecoveredAnswer =');
    const rEnd = src.indexOf('chrome.runtime.onMessage.addListener', rStart);
    assert(rStart >= 0 && rEnd > rStart, `${file} missing readRecoveredAnswer`);
    const body = src.slice(rStart, rEnd);
    assert.match(body, /&\s*Node\.DOCUMENT_POSITION_FOLLOWING/, `${file} must use bitmask & for compareDocumentPosition`);
    assert(!/detectErrorBanner\(/.test(body), `${file} readRecoveredAnswer must not call global detectErrorBanner`);
    assert(!/detectDeepSeekInlineRateLimit\(/.test(body), `${file} readRecoveredAnswer must not call detectDeepSeekInlineRateLimit`);
  }

  // The reload fallback receives a message envelope, not a question.
  // A newer event, Stop, a failed load or an existing submission wins.
  const previous = { signature: 'resume-1', pageId: 40, prompt: 'Q1' };
  const fresh = { ...previous, pageId: 50, practiceQuiz: true };
  const resumed = [];
  const live = vm.runInContext('lastQuestionByTab', worker);
  const sent = vm.runInContext('submittedQuestionByTab', worker);
  live.set(12, previous);
  vm.runInContext("busy = false; settings.enabled = true; debuggerCanceled = false;", worker);
  const recover = () => worker.resumeQuizAfterReload(12, previous, vm.runInContext('autoRunId', worker), true);
  const originalWait = worker.waitForTabComplete;
  worker.handleAutoQuestion = async (id, question) => resumed.push(question);
  chrome.tabs.get = async id => ({ id, url: 'https://quiz.g3q.ai/practice-quiz', incognito: false, status: 'complete' });
  worker.waitForTabComplete = async () => false;
  chrome.tabs.sendMessage = async () => ({ question: fresh });
  await recover();
  worker.waitForTabComplete = async () => true;
  sent.set(12, previous.signature);
  await recover();
  sent.delete(12);
  chrome.tabs.sendMessage = async () => ({ question: { ...fresh, pageId: 30 } });
  await recover();
  chrome.tabs.sendMessage = async () => { worker.cancelRuns(); return { question: fresh }; };
  await recover();
  chrome.tabs.sendMessage = async () => { live.set(12, { ...fresh, pageId: 60 }); return { question: fresh }; };
  await recover();
  assert.equal(live.get(12).pageId, 60);
  assert.equal(resumed.length, 0);
  live.set(12, previous);
  chrome.tabs.sendMessage = async () => ({ question: fresh });
  await recover();
  assert.equal(resumed.length, 1);
  assert.equal(resumed[0], fresh);
  assert.equal(fresh.sharePractice, true);
  worker.waitForTabComplete = originalWait;
  console.log('Reload fallback envelope and stale response checks passed');

  // R4: restartAutoOnTab never erases submittedQuestionByTab when signature matches the live question
  const r4Q = { pageId: 50, signature: 'r4-sig', type: 'Multiple choice', question: 'Q?', options: ['A', 'B'] };
  let r4Handled = 0;
  const r4Statuses = [];
  let r4NextMode = 'null';
  worker.handleAutoQuestion = async () => { r4Handled++; };
  worker.emitStatus = async (s) => { r4Statuses.push(s); };
  worker.execInTab = async () => {
    if (r4NextMode === 'throw') throw new Error('exec fail');
    if (r4NextMode === 'null') return null;
    return { state: r4NextMode };
  };
  worker.getCurrentQuestionWithInject = async () => ({ question: r4Q });
  chrome.tabs.get = async (id) => ({ id, url: 'https://quiz.g3q.ai/live-quiz', status: 'complete', discarded: false });
  chrome.tabs.sendMessage = async (_id, msg) => {
    if (msg.type === 'GET_CURRENT_QUESTION') return { question: r4Q };
    return { ok: true };
  };
  vm.runInContext("busy = false; settings.enabled = true; settings.mode = 'auto-chatgpt'; submittedQuestionByTab.set(7, 'r4-sig');", worker);
  for (const mode of ['null', 'throw', 'advanced']) {
    r4NextMode = mode;
    r4Statuses.length = 0;
    const res = await worker.restartAutoOnTab(7);
    assert.equal(res.ok, false, `mode=${mode} must refuse restart`);
    assert.equal(vm.runInContext('submittedQuestionByTab.get(7)', worker), 'r4-sig', `mode=${mode} must keep submission lock`);
    assert.equal(r4Statuses.at(-1)?.text, 'Check submission');
  }
  r4NextMode = 'next';
  const skipRes = await worker.restartAutoOnTab(7);
  assert.equal(skipRes.skippedAlreadyAnswered, true);
  assert.equal(r4Handled, 0);
  // Different signature clears stale submission lock and runs
  vm.runInContext("submittedQuestionByTab.set(7, 'old-sig');", worker);
  await worker.restartAutoOnTab(7);
  assert.equal(vm.runInContext('submittedQuestionByTab.has(7)', worker), false);
  assert.equal(r4Handled, 1);

  // R5: tabs.onUpdated discarded cleans detachPromises, activeAiTabIds, and lastSecondaryTabIdByProvider (keeps submittedQuestionByTab)
  vm.runInContext(`
    detachPromises.set(88, Promise.resolve());
    activeAiTabIds.add(88);
    lastSecondaryTabIdByProvider.set('deepseek', 88);
    submittedQuestionByTab.set(88, 'keep-me');
  `, worker);
  onUpdatedListener(88, { discarded: true });
  assert.equal(vm.runInContext('detachPromises.has(88)', worker), false);
  assert.equal(vm.runInContext('activeAiTabIds.has(88)', worker), false);
  assert.equal(vm.runInContext("lastSecondaryTabIdByProvider.has('deepseek')", worker), false);
  assert.equal(vm.runInContext('submittedQuestionByTab.get(88)', worker), 'keep-me');

  // R6 & R7: recover() honors quietStatus and requires 2 consecutive matching failed reads
  const r6Statuses = [];
  worker.emitStatus = async (s) => { r6Statuses.push(s); };
  worker.sleepUntilCancelled = async () => {};
  vm.runInContext('activeRunTabId = 9; P.scoreTabForProvider = () => 100;', worker);
  chrome.tabs.get = async (id) => ({ id, url: 'https://chat.deepseek.com/', status: 'complete', discarded: false });
  let reads = [];
  chrome.tabs.sendMessage = async (_id, msg) => {
    if (msg.type === 'ASK_AI') throw new Error('message port closed');
    if (msg.type === 'READ_RECOVERED_ANSWER') return reads.shift();
    return { ok: true };
  };
  // Single transient failure followed by stable answer succeeds; quietStatus suppresses emitStatus
  reads = [
    { matched: true, failed: true, error: 'Transient error', rateLimited: false },
    { matched: true, answer: 'Recovered' },
    { matched: true, answer: 'Recovered' }
  ];
  const recOk = await worker.sendToAiTabWithFallback(42, 'q', false, () => false, 'deepseek', '', true, null, true);
  assert.equal(recOk.ok, true);
  assert.equal(recOk.answer, 'Recovered');
  assert.equal(r6Statuses.length, 0, 'quietStatus=true must suppress Reconnecting emitStatus');

  // Two consecutive matching failed reads throw immediately with rateLimited preserved; quietStatus=false emits status
  reads = [
    { matched: true, failed: true, error: 'Messages too frequent.', rateLimited: true },
    { matched: true, failed: true, error: 'Messages too frequent.', rateLimited: true }
  ];
  await assert.rejects(
    worker.sendToAiTabWithFallback(42, 'q', false, () => false, 'deepseek', '', true, null, false),
    (err) => err && err.awaitingReply === true && err.retryable === false && err.rateLimited === true && /Messages too frequent/.test(err.message)
  );
  assert.equal(r6Statuses.length, 1);
  assert.match(r6Statuses[0].text, /Reconnecting/);

  console.log('R3, R4, R5, R6, R7 reliability checks passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
