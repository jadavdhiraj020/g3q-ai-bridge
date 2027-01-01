// Isolate the visible, already settled drag path. No browser or network delays.
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');

async function measure(label, source) {
  let calls = 0;
  const items = ['b', 'a'].map((itemId, i) => ({
    offsetParent: true, closest: () => null, dataset: { itemId },
    getBoundingClientRect: () => ({ top: i * 50, bottom: i * 50 + 45, width: 100, left: 0 })
  }));
  const card = { offsetParent: true, closest: () => null, querySelectorAll: () => items };
  const context = vm.createContext({
    document: { hidden: false, querySelectorAll: () => [card], addEventListener() {}, removeEventListener() {} },
    performance, setTimeout, clearTimeout, Date,
    sameOrder: (a, b) => a.join() === b.join(),
    sleep: ms => new Promise(resolve => setTimeout(resolve, ms)),
    execInTab: async (id, fn, args) => { calls++; return fn(...args); }
  });
  for (const name of ['function getReorderIds(', 'async function waitReorderChange(']) {
    const start = source.indexOf(name);
    assert(start >= 0);
    vm.runInContext(source.slice(start, source.indexOf('\n}', start) + 2), context);
  }
  const start = performance.now();
  for (let n = 0; n < 20; n++) {
    const ids = await context.waitReorderChange(1, ['a', 'b'], 140, () => false);
    assert.equal(ids.join(), 'b,a');
  }
  console.log(label, { checks: 20, calls, elapsedMs: Math.round(performance.now() - start) });
}

(async () => {
  if (process.argv.includes('--baseline')) {
    await measure('d408e05', execFileSync('git', ['show', 'd408e05:background.js'], { cwd: __dirname, encoding: 'utf8' }));
  }
  await measure('Current', fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8'));
})().catch(error => { console.error(error); process.exitCode = 1; });
