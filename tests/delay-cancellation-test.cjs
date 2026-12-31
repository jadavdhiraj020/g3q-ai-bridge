const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../background.js'), 'utf8');
const start = source.indexOf('function sleepUntilCancelled(');
const end = source.indexOf('\nconst isQuizUrl', start);
assert(start >= 0 && end > start);
const context = { stopWaiters: new Set(), setTimeout, clearTimeout };
vm.createContext(context);
vm.runInContext(source.slice(start, end), context);

(async () => {
  const started = Date.now();
  const wait = context.sleepUntilCancelled(5000);
  assert.equal(context.stopWaiters.size, 1);
  for (const cancel of context.stopWaiters) cancel();
  await wait;
  assert(Date.now() - started < 1000, 'cancellation should release the delay promptly');
  assert.equal(context.stopWaiters.size, 0);
  await context.sleepUntilCancelled(5);
  assert.equal(context.stopWaiters.size, 0, 'completed delays must unregister');
  console.log('Delay cancellation: 2 passed');
})().catch((error) => { console.error(error); process.exitCode = 1; });
