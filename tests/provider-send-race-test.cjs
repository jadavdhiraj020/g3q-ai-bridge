// Exercise the actual ASK handlers with a delayed Send control.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

async function check(file, action) {
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const start = source.indexOf("    if (msg.type === 'ASK_CHATGPT'");
  const end = source.indexOf("    if (msg.type === 'WAIT_CHATGPT", start);
  assert(start > 0 && end > start);
  const composer = { isConnected: true, value: '' };
  let clicks = 0;
  const location = new URL('https://claude.ai/chat/original');
  const chatGPT = file.startsWith('chatgpt');
  const ready = () => {
    if (action === 'edit') composer.value = 'private draft';
    if (action === 'switch') location.pathname = '/chat/other';
    return { click: () => clicks++ };
  };
  const context = {
    activeRequestId: 0, pendingRequestState: null, ownsActiveStream: false,
    location, getStopButton: () => null, checkNotCancelled: () => {},
    waitForComposer: async () => composer, getComposerScope: () => null,
    captureSnapshot: () => ({ beforeUrl: chatGPT ? location.pathname : location.href }),
    insertPromptText: async (el, text) => { el.value = text; return true; },
    getComposerText: el => el.value, normCompact: s => s.trim(), stripInvisible: s => String(s || ''),
    getHostKind: () => 'claude', getConversationKey: href => new URL(href).pathname,
    createDomWake: () => ({ disconnect() {} }), getSendButton: ready, waitForSendButton: ready,
    confirmSent: async () => true, waitForNewAnswer: async () => 'A',
    makeError: (message, options) => Object.assign(new Error(message), options)
  };
  vm.runInNewContext('function ask(msg, sendResponse) {' + source.slice(start, end) + '}', context);
  const result = await new Promise(resolve => context.ask({ type: 'ASK_CHATGPT', prompt: 'Quiz' }, resolve));
  assert.equal(clicks, action === 'unchanged' ? 1 : 0);
  if (action === 'unchanged') assert.equal(result.answer, 'A');
  else {
    assert.match(result.error, /changed before sending/);
    assert.equal(result.retryable, false);
  }
}

(async () => {
  for (const file of ['ai-content.js', 'chatgpt-content.js']) {
    for (const action of ['edit', 'switch', 'unchanged']) await check(file, action);
  }
  console.log('Provider send race checks passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
