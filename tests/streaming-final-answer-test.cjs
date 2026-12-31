const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

async function run(file, chatgpt) {
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const start = source.indexOf('  const waitForNewAnswer =');
  const end = source.indexOf('\n  chrome.runtime.onMessage.addListener', start);
  assert(start >= 0 && end > start);
  let now = 0;
  const text = () => now < 250 ? '```\nTrue\n```' : '```\nFalse\n```';
  const message = { get textContent() { return text(); }, childElementCount: 0, closest: () => null, querySelectorAll: () => [], querySelector: () => null };
  const wake = () => ({ wait: async ms => { now += ms; }, disconnect: () => {} });
  const context = {
    Date: { now: () => now }, location: { href: 'https://example.com/chat', pathname: '/chat' },
    document: { body: {}, querySelector: () => null },
    getAdapter: () => ({ name: 'AI', fallbackStableMs: 160 }), getHostKind: () => 'generic',
    getConversationKey: () => null, checkNotCancelled: () => {}, isConversationNavigated: () => false,
    getStopButton: () => now < 400 ? {} : null, createDomWake: wake, createWakeObserver: wake,
    detectErrorBanner: () => null, getAssistantMessages: () => [message], getUserMessages: () => [],
    getMessageIdentity: () => ({}), isDifferentTurn: () => true, isDifferentId: () => false,
    isTurnStillStreaming: () => now < 400, getTurnState: () => now < 400 ? 'streaming' : 'complete',
    extractAnswerFromMessage: () => ({ text: text(), fromCodeBlock: false }), normCompact: x => x,
    FAILURE_TURN_STATES: new Set(), NON_RETRYABLE_ERR_RE: /never/, isPlaceholderOnly: () => false,
    hasClosedFencedCodeBlock: () => true, hasUnclosedCodeFence: () => false,
    hasExplicitCompleteState: () => now >= 400
  };
  vm.createContext(context);
  vm.runInContext(source.slice(start, end) + '\nthis.waitForAnswer = waitForNewAnswer;', context);
  const answer = await context.waitForAnswer({ beforeUrl: context.location.href, beforeCount: 0, beforeUserCount: 0 }, 1, 1200);
  assert.equal(answer, '```\nFalse\n```', `${file} must not return the first closed block while streaming`);
  assert(now >= 400, `${file} returned before the stream ended`);
}
(async () => {
  await run('ai-content.js', false);
  await run('chatgpt-content.js', true);
  console.log('Streaming final answer: 2 passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
