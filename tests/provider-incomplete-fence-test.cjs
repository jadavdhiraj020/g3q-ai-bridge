const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../ai-content.js'), 'utf8');
const start = source.indexOf('  const waitForNewAnswer =');
const end = source.indexOf('\n  chrome.runtime.onMessage.addListener', start);
assert(start >= 0 && end > start);
const waiter = source.slice(start, end);

async function run(explicitComplete) {
  let now = 0;
  const text = () => explicitComplete || now < 300 ? '```\nPar' : '```\nParis\n```';
  const message = { get textContent() { return text(); }, childElementCount: 0, closest: () => null };
  const context = {
    Date: { now: () => now }, location: { href: 'https://example.com/chat', pathname: '/chat' },
    getAdapter: () => ({ name: 'AI', fallbackStableMs: 160 }), getHostKind: () => 'generic',
    getConversationKey: () => null, checkNotCancelled: () => {}, getStopButton: () => null,
    createDomWake: () => ({ wait: async (ms) => { now += ms; }, disconnect: () => {} }),
    document: { querySelector: () => null }, detectErrorBanner: () => null,
    getAssistantMessages: () => [message], getMessageIdentity: () => ({}),
    isDifferentTurn: () => true, isDifferentId: () => false, getUserMessages: () => [],
    isTurnStillStreaming: () => false, extractAnswerFromMessage: () => ({ text: text(), fromCodeBlock: false }),
    normCompact: (v) => v, FAILURE_TURN_STATES: new Set(), NON_RETRYABLE_ERR_RE: /never/,
    isPlaceholderOnly: () => false, hasClosedFencedCodeBlock: (s) => (s.match(/```/g) || []).length >= 2 && (s.match(/```/g) || []).length % 2 === 0,
    hasUnclosedCodeFence: (s) => (s.match(/```/g) || []).length % 2 === 1,
    hasExplicitCompleteState: () => explicitComplete
  };
  vm.createContext(context);
  vm.runInContext(`${waiter}\nthis.waitForAnswer = waitForNewAnswer;`, context);
  const result = await context.waitForAnswer({ beforeUrl: context.location.href, beforeCount: 0, beforeUserCount: 0 }, 1, 1000);
  return { result, elapsed: now };
}

async function runChatGpt(explicitComplete) {
  const chatSource = fs.readFileSync(path.join(__dirname, '../chatgpt-content.js'), 'utf8');
  const first = chatSource.indexOf('  const waitForNewAnswer =');
  const last = chatSource.indexOf('\n  chrome.runtime.onMessage.addListener', first);
  assert(first >= 0 && last > first);
  let now = 0;
  const text = () => explicitComplete || now < 300 ? '```\nPar' : '```\nParis\n```';
  const message = { get textContent() { return text(); }, childElementCount: 0, querySelectorAll: () => [], querySelector: () => null };
  const context = {
    Date: { now: () => now }, document: { body: {} },
    createWakeObserver: () => ({ wait: async (ms) => { now += ms; }, disconnect: () => {} }),
    checkNotCancelled: () => {}, isConversationNavigated: () => false, getStopButton: () => null,
    detectErrorBanner: () => null, getAssistantMessages: () => [message], getUserMessages: () => [],
    getMessageIdentity: () => ({}), isDifferentTurn: () => true,
    getTurnState: () => explicitComplete ? 'complete' : '', isTurnStillStreaming: () => false,
    extractAnswerFromMessage: () => ({ text: text(), fromCodeBlock: false }),
    FAILURE_TURN_STATES: new Set(), isPlaceholderOnly: () => false,
    hasClosedFencedCodeBlock: (s) => (s.match(/```/g) || []).length >= 2 && (s.match(/```/g) || []).length % 2 === 0,
    hasUnclosedCodeFence: (s) => (s.match(/```/g) || []).length % 2 === 1
  };
  vm.createContext(context);
  vm.runInContext(`${chatSource.slice(first, last)}\nthis.waitForAnswer = waitForNewAnswer;`, context);
  const result = await context.waitForAnswer({ beforeCount: 0, beforeUserCount: 0 }, 1, 1000);
  return { result, elapsed: now };
}

(async () => {
  const delayed = await run(false);
  assert.equal(delayed.result, '```\nParis\n```');
  assert(delayed.elapsed >= 300, 'the adapter must wait through the incomplete fence');
  const completed = await run(true);
  assert.equal(completed.result, '```\nPar', 'explicit completion permits a malformed but final fence');
  const delayedChat = await runChatGpt(false);
  assert.equal(delayedChat.result, '```\nParis\n```');
  assert(delayedChat.elapsed >= 300, 'ChatGPT must wait through the incomplete fence');
  const completedChat = await runChatGpt(true);
  assert.equal(completedChat.result, '```\nPar', 'ChatGPT explicit completion permits a malformed final fence');
  console.log('Incomplete provider fence: 4 passed');
})().catch((err) => { console.error(err); process.exitCode = 1; });
