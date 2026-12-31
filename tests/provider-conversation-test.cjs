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
    detectErrorBanner: () => null, getAssistantMessages: () => [],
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
