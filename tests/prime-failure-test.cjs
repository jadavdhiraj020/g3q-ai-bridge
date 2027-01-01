const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname, '../background.js'), 'utf8');
const start = source.indexOf('function getMasterPromptKey(');
const end = source.indexOf('\nasync function askAiTab(', start);
assert(start >= 0 && end > start);

async function run(reply) {
  const calls = [];
  const info = { id: 'google-ai', short: 'Google' };
  const tab = { id: 1, url: 'https://google.com/search?udm=50', status: 'complete' };
  const context = {
    URL, console, masterPromptSentByTab: new Map(), masterPromptPromises: new Map(),
    activeAiTabId: null, activeAiTabIds: new Set(), settings: { customAiUrl: '' },
    chrome: { tabs: { get: async () => tab } }, P: { scoreTabForProvider: () => 1 },
    getProviderInfo: () => info, hasHostPermissionForProvider: async () => true,
    findAiTab: async () => tab, emitStatus: () => {},
    self: { G3QBridgeParser: { buildMasterPrompt: () => 'Reply only: READY' } },
    sendToAiTabWithFallback: async (_id, prompt) => { calls.push(prompt); return reply; }
  };
  vm.createContext(context);
  vm.runInContext(source.slice(start, end), context);
  const askEnd = source.indexOf('\nasync function rememberTabChoice(', end);
  assert(askEnd > end);
  vm.runInContext(source.slice(end, askEnd), context);
  return { context, tab, info, calls, sent: context.masterPromptSentByTab };
}
(async () => {
  let test = await run({ ok: false, retryable: false, error: 'CAPTCHA required' });
  await assert.rejects(test.context.askAiTab('QUIZ QUESTION', false, null, 'google-ai', ''), error => /CAPTCHA/.test(error.message) && error.retryable === false);
  assert.deepEqual(test.calls, ['Reply only: READY'], 'a non-retryable priming failure must block the quiz question');
  assert.equal(test.sent.size, 0, 'failed priming must not be marked sent');
  test = await run({ ok: false, retryable: true, error: 'temporarily unavailable' });
  assert.equal(await test.context.primeAiTabIfNeeded(test.tab, test.info, ''), false);
  assert.equal(test.sent.size, 0);
  test = await run({ ok: true, answer: 'READY' });
  assert.equal(await test.context.primeAiTabIfNeeded(test.tab, test.info, ''), true);
  assert.equal(test.sent.size, 1);
  // Google AI Mode web-results fallback on Master Prompt must NOT mark primed
  // and must NOT loop re-sending Master Prompt on Q1.
  test = await run({ ok: false, retryable: true, error: 'Google AI returned web results without an answer.' });
  assert.equal(await test.context.primeAiTabIfNeeded(test.tab, test.info, ''), false);
  assert.equal(test.sent.size, 0, 'fallback priming must not be marked sent');
  await assert.rejects(test.context.askAiTab('Q1 QUESTION', false, null, 'google-ai', ''), /web results/i);
  assert.deepEqual(test.calls, ['Reply only: READY', 'Q1 QUESTION'], 'fallback priming must not loop on subsequent questions');
  test = await run({ok: true, answer: 'False'});
  test.info.id = 'chatgpt';
  test.tab.url = 'https://chatgpt.com/c/quiz';
  const opts = {question: {}, preferShortFollowUp: true};
  await test.context.primeAiTabIfNeeded(test.tab, test.info, '');
  await test.context.askAiTab('Full question', false, null, 'chatgpt', '', opts);
  assert.deepEqual(test.calls, ['Full question']);
  assert.equal(test.sent.size, 1);
  test = await run({ ok: true, answer: 'Mars' });
  const full = { prompt: 'Full quiz question' };
  const googleOpts = { question: full, preferShortFollowUp: true };
  await test.context.askAiTab(full.prompt, false, null, 'google-ai', '', googleOpts);
  assert.deepEqual(test.calls, [full.prompt], 'Google cold start should need one request');
  test = await run({ ok: false, retryable: false, error: 'CAPTCHA required' });
  const prime = test.context.primeAiTabIfNeeded(test.tab, test.info, '');
  const forced = { ...googleOpts, forcedTab: test.tab };
  const results = await Promise.allSettled([prime, test.context.askAiTab(full.prompt, false, null, 'google-ai', '', forced)]);
  assert(results.every(result => result.status === 'rejected' && /CAPTCHA/.test(result.reason.message)));
  assert.deepEqual(test.calls, ['Reply only: READY']);
  console.log('Master prompt and direct start: 7 passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
