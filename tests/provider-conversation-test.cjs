const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../ai-content.js'), 'utf8');
const helper = source.slice(source.indexOf('  const conversationPatterns ='), source.indexOf('  const captureSnapshot ='));
const waiter = source.slice(source.indexOf('  const waitForNewAnswer ='), source.indexOf('\n  chrome.runtime.onMessage.addListener', source.indexOf('  const waitForNewAnswer =')));
assert(helper.includes('getConversationKey') && waiter.includes('waitForNewAnswer'));

async function check(kind, before, locations, expected) {
  let count = 0;
  const location = { href: locations[0], pathname: new URL(locations[0]).pathname };
  const context = {
    URL, location, Date,
    getAdapter: () => ({ name: kind }), getHostKind: () => kind,
    createDomWake: () => ({ wait: async () => {
      count++;
      const next = locations[Math.min(count, locations.length - 1)];
      location.href = next;
      location.pathname = new URL(next).pathname;
    }, disconnect: () => {} }),
    checkNotCancelled: () => { if (count >= 2) throw new Error('test complete'); },
    getStopButton: () => null, document: { querySelector: () => null },
    detectErrorBanner: () => null, detectDeepSeekInlineRateLimit: () => null, getAssistantMessages: () => [],
    getMessageIdentity: () => null, isDifferentTurn: () => false,
    NON_RETRYABLE_ERR_RE: /never/
  };
  vm.createContext(context);
  vm.runInContext(`${helper}\n${waiter}\nthis.waitForAnswer = waitForNewAnswer;`, context);
  await assert.rejects(context.waitForAnswer({ beforeUrl: before, beforeCount: 0 }, 1), expected);
}

(async () => {
  for (const [kind, base, first, second] of [
    ['deepseek', 'https://chat.deepseek.com/', 'a/chat/s/one', 'a/chat/s/two'],
    ['claude', 'https://claude.ai/', 'chat/one', 'chat/two'],
    ['gemini', 'https://gemini.google.com/', 'app/one', 'app/two'],
    ['perplexity', 'https://www.perplexity.ai/', 'search/one', 'search/two']
  ]) {
    await check(kind, base + first, [base + first, base + second], /conversation changed/);
    await check(kind, base, [base + first, base + second], /conversation changed/);
    await check(kind, base, [base, base + first], /test complete/);
  }
  await check('google-ai', 'https://www.google.com/search?udm=50', ['https://www.google.com/search?udm=50', 'https://www.google.com/search?q=changed&udm=50'], /test complete/);
  console.log('Provider conversation checks passed');
})().catch((err) => { console.error(err); process.exitCode = 1; });

// A still-streaming reply gets one bounded extension, never a second send.
for (const file of ['ai-content.js', 'chatgpt-content.js']) {
  const src = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const start = src.indexOf('    let deadline =', src.indexOf('  const waitForNewAnswer ='));
  const end = src.indexOf('\n    };', start);
  assert(start > 0 && end > start);
  let now = 0;
  let active = false;
  const expired = vm.runInNewContext(src.slice(start, end + 7) + '\nexpired', {
    started: 0, timeoutMs: 45000, Date: { now: () => now }, getStopButton: () => active
  });
  now = 45000;
  assert.equal(expired(), true);
  active = true;
  assert.equal(expired(), false);
  now = 74999;
  assert.equal(expired(), false);
  now = 75000;
  assert.throws(expired, err => err.retryable === false && /still replying/.test(err.message));
}
