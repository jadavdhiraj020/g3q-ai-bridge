const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname, '../background.js'), 'utf8');
const start = source.indexOf('async function sendToAiTabWithFallback(');
const end = source.indexOf('\nasync function askAiTab(', start);
assert(start >= 0 && end > start);
let sends = 0;
const context = {
  settings: { customAiUrl: '' },
  getProviderInfo: () => ({ useLegacyChatGptScript: true }),
  chrome: { tabs: { sendMessage: async () => { sends++; throw new Error('The message port closed before a response was received'); } } }
};
vm.createContext(context);
vm.runInContext(source.slice(start, end), context);
context.sendToAiTabWithFallback(1, 'question', false, () => false, 'chatgpt')
  .then(() => { throw new Error('expected an uncertain delivery error'); })
  .catch((err) => {
    assert.match(err.message, /Check the AI chat/);
    assert.equal(err.retryable, false);
    assert.equal(sends, 1);
    console.log('Transport safety: 1 passed');
  }).catch((err) => { console.error(err); process.exitCode = 1; });
