const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

for (const file of ['ai-content.js', 'chatgpt-content.js']) {
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const start = source.indexOf("    if (msg.type === 'GET_ENTER_TARGET') {");
  const end = source.indexOf("    if (msg.type === 'ASK_CHATGPT'", start);
  assert(start >= 0 && end > start, `missing handler in ${file}`);
  const composer = { isConnected: true, value: 'quiz prompt', focus() {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 1, height: 1 }) };
  const context = {
    activeRequestId: 1, ownsActiveStream: false,
    pendingRequestState: { requestId: 1, composerText: 'quiz prompt', composer },
    activeComposer: composer,
    getComposer: () => composer, getComposerText: (c) => c.value,
    isVisible: () => true, isComposerEmpty: (c) => !c.value
  };
  vm.createContext(context);
  vm.runInContext(`function enter(msg, sendResponse) { ${source.slice(start, end)} }`, context);
  const target = (requestId = 1) => { let result; context.enter({ type: 'GET_ENTER_TARGET', requestId }, (r) => { result = r; }); return result; };
  assert.equal(target().ok, true, `${file}: unchanged prompt`);
  composer.value = 'edited by user';
  assert.equal(target().ok, false, `${file}: edited prompt`);
  composer.value = '';
  assert.equal(target().ok, false, `${file}: cleared prompt`);
  composer.value = 'quiz prompt';
  assert.equal(target(2).ok, false, `${file}: stale request`);
  context.pendingRequestState = null;
  assert.equal(target().ok, false, `${file}: missing request`);

  const unconfirmedStart = source.indexOf('        if (!didSend) {');
  const unconfirmedEnd = source.indexOf('        const answer = await waitForNewAnswer', unconfirmedStart);
  assert(unconfirmedStart >= 0 && unconfirmedEnd > unconfirmedStart);
  composer.value = '';
  context.makeError = (message, options) => Object.assign(new Error(message), options);
  vm.runInContext(`function afterSend(didSend) { ${source.slice(unconfirmedStart, unconfirmedEnd)} }`, context);
  assert.throws(() => context.afterSend(false), (error) => /check the AI chat/i.test(error.message) && !error.retryable,
    `${file}: an uncertain send must stop without an automatic retry`);
  assert.doesNotThrow(() => context.afterSend(true));
}
console.log('Enter draft safety: 14 checks passed');
