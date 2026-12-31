const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const event = { addListener() {} };
const calls = [], stops = [], fills = [], timers = new Set();
const chrome = {
  runtime: { id: 'test', onMessage: event },
  debugger: { onDetach: event }, commands: { onCommand: event },
  storage: { local: { get: (_, cb) => cb({ g3qBridgeSettings: {
    enabled: true, provider: 'chatgpt', secondaryProvider: 'google-ai'
  } }) } },
  tabs: {
    onUpdated: event, onRemoved: event, onActivated: event,
    sendMessage: async (id, msg) => { if (msg.type === 'STOP_CHATGPT') stops.push({ id, ...msg }); }
  }
};
const worker = vm.createContext({
  chrome, URL, URLSearchParams, console,
  setTimeout(fn, ms) { const timer = { fn, ms }; timers.add(timer); return timer; },
  clearTimeout(timer) { timers.delete(timer); }
});
worker.self = worker;
worker.importScripts = (...files) => files.forEach(file =>
  vm.runInContext(fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8'), worker, { filename: file }));
worker.importScripts('background.js');
worker.hasHostPermissionForProvider = async () => true;
worker.ensureRoleAiTab = async role => ({ id: role === 'primary' ? 10 : 20 });
worker.askAiTab = (_, __, stopped, provider, url, opts) =>
  new Promise((resolve, reject) => calls.push({ resolve, reject, stopped, opts }));
worker.applyParsedAnswer = async (_, q, parsed, started, auto, run, aiMs, state) =>
  fills.push([parsed.optionText, state.reviewDisagreement]);

const tick = () => new Promise(resolve => setImmediate(resolve));
let seq = 0;
function start(fast) {
  assert.equal(timers.size, 0);
  assert.equal(vm.runInContext('stopWaiters.size', worker), 0);
  fills.length = calls.length = stops.length = 0;
  vm.runInContext('settings', worker).fastDual = fast;
  const q = { type: 'Multiple choice', signature: String(++seq), prompt: 'Capital?',
    question: 'Capital?', options: ['Delhi', 'Surat', 'Mumbai'] };
  vm.runInContext('lastQuestionByTab', worker).set(1, q);
  return worker.handleAutoQuestion(1, q);
}

(async () => {
  for (const fast of [true, false]) {
    const run = start(fast);
    await tick();
    assert.equal(calls.length, 2);
    calls[1].resolve('Delhi');
    await tick();
    assert.equal(timers.size, 1);
    const [timer] = timers;
    assert.equal(timer.ms, fast ? 350 : 6500);
    timer.fn();
    await run;
    assert.deepEqual(fills, [['Delhi', false]]);
    assert.equal(stops.length, 1);
    assert.equal(stops[0].id, 10);
    assert.ok(stops[0].pairToken);
    assert.equal(stops[0].pairToken, calls[0].opts.pairToken);
    calls[0].resolve('Surat');
    await tick();
    assert.equal(fills.length, 1, 'late answer cannot fill again');
  }

  let run = start(true);
  await tick();
  calls[1].resolve('Delhi');
  calls[0].resolve('Delhi');
  await run;
  assert.equal(calls.length, 2);
  assert.deepEqual(fills, [['Delhi', false]]);
  assert.equal(stops.length, 0);

  run = start(true);
  await tick();
  vm.runInContext('lastQuestionByTab', worker).set(1, { signature: 'different' });
  calls[0].resolve('Delhi');
  await run;
  assert.equal(fills.length, 0, 'changed question cannot receive an old reply');
  calls[1].resolve('Surat');
  await tick();
  assert.equal(fills.length, 0);

  run = start(true);
  await tick();
  calls[0].resolve('Delhi\nSurat');
  await tick();
  assert.equal(timers.size, 0, 'conflicting labels cannot start the grace period');
  calls[1].resolve('Mumbai');
  await run;
  assert.deepEqual(fills, [['Mumbai', false]]);

  for (const tie of ['Delhi', 'Mumbai', null]) {
    run = start(false);
    await tick();
    calls[0].resolve('Delhi');
    calls[1].resolve('Surat');
    await tick();
    assert.equal(calls.length, 3);
    if (tie) calls[2].resolve(tie);
    else calls[2].reject(new Error('Temporary failure'));
    await run;
    assert.deepEqual(fills, [[tie || 'Delhi', tie !== 'Delhi']]);
  }

  run = start(true);
  await tick();
  calls[0].resolve('Delhi');
  await tick();
  worker.cancelRuns();
  await run;
  assert.equal(fills.length, 0);
  assert.equal(timers.size, 0);
  assert.equal(vm.runInContext('stopWaiters.size', worker), 0);
  console.log('Dual provider grace periods, delayed replies, conflicts and cancellation passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
process.on('beforeExit', () => assert.equal(vm.runInContext('busy', worker), false, 'run stalled'));
