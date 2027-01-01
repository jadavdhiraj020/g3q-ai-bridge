const assert = require('node:assert/strict');
const vm = require('node:vm');
const source = require('node:fs').readFileSync(require.resolve('../background.js'), 'utf8');
const start = source.indexOf('async function applyParsedAnswer(');
const end = source.indexOf('\nconst hostPermCache', start);
assert(start >= 0 && end > start);

async function run(mode, initial = 42) {
  const q = { signature: 'original', pageId: 1, questionNumber: { current: 10, total: 10 } };
  if (mode === 'earlier') q.questionNumber.current = 9;
  if (mode === 'unknown') q.questionNumber = null;
  let ms = 0;
  let reads = 0;
  const clicks = [];
  const seconds = () => initial + (mode === 'stalled' ? 0 : ms / 1000);
  const ctx = {
    Date: { now: () => ms },
    chrome: { tabs: { sendMessage: async (_, msg) => {
      if (msg.type === 'READ_FINAL_CLOCK') {
        reads++;
        return { seconds: mode === 'manual-submit' && ms ? null : seconds() };
      }
      return { question: { ...q, pageId: mode === 'reload' && ms ? 2 : 1 },
        finalSeconds: mode === 'reset' ? 0 : seconds() };
    } } },
    settings: { enabled: true, autoSubmit: mode !== 'review', autoNext: false, delaySec: mode === 'delay' ? 5 : 0 },
    debuggerCanceled: false, autoRunId: 1, isAutoMode: () => true,
    lastQuestionByTab: new Map([[1, q]]), submittedQuestionByTab: new Map(), hasSessionStorage: () => false,
    getOptionCoords() {}, ensureDebugger: async () => {}, emitStatus() {}, recordQuestionDone: () => ({}),
    execInTab: async () => ({ x: 1, y: 1, isSelected: false, submitState: 'ready' }),
    cdpClick: async (_, x) => clicks.push([x, ms]),
    watchInTab: async () => ({ state: 'ready', x: 2, y: 1, hasNext: true }),
    sleepUntilCancelled: async time => {
      ms += time;
      if (mode === 'stop') ctx.autoRunId++;
      if (mode === 'switch') ctx.lastQuestionByTab.set(1, { signature: 'next' });
      if (mode === 'disable') ctx.settings.autoSubmit = false;
    }
  };
  vm.runInNewContext(source.slice(start, end), ctx);
  const result = ctx.applyParsedAnswer(1, q, { type: 'pick', optionText: 'A' }, 0, mode !== 'clipboard', 1);
  const failures = { stalled: /timer did not reach/, reload: /Quiz changed/, reset: /timing changed/, 'manual-submit': /timer changed/ };
  if (failures[mode]) await assert.rejects(result, failures[mode]);
  else await result;
  assert.deepEqual(clicks[0], [1, 0], 'Fill immediately');
  if (['earlier', 'unknown', 'clipboard', 'review'].includes(mode)) assert.equal(reads, 0);
  if (['earlier', 'unknown', 'clipboard'].includes(mode)) assert.deepEqual(clicks.slice(1), [[2, 0]]);
  else if (mode === 'normal' || mode === 'delay') assert.deepEqual(clicks.slice(1), [[2, Math.max(0, 60000 - initial * 1000)]]);
  else assert.equal(clicks.length, 1, mode);
}
(async () => {
  for (const seconds of [0, 42, 50, 55, 59.5, 60, 70]) await run('normal', seconds);
  for (const mode of ['earlier', 'unknown', 'clipboard', 'review', 'delay', 'stop', 'switch', 'disable', 'manual-submit', 'stalled', 'reset', 'reload']) await run(mode);
  console.log('Final clock safety: 19 passed');
})().catch(err => { console.error(err); process.exitCode = 1; });
