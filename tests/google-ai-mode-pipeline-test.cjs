const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const event = { addListener() {} };

function makeWorker({ enabled = false, permOk = true, existingTab = null, mode = 'auto-chatgpt', provider = 'google-ai' } = {}) {
  const created = [];
  const savedSettings = { enabled, mode, provider, aiProvider: provider, secondaryProvider: 'none', customAiUrl: '' };
  const chrome = {
    runtime: { id: 'test', onMessage: event },
    debugger: { onDetach: event },
    commands: { onCommand: event },
    storage: {
      local: {
        get: (_, cb) => queueMicrotask(() => cb({ g3qBridgeSettings: savedSettings })),
        set: (obj, cb) => queueMicrotask(() => { if (cb) cb(); })
      }
    },
    tabs: {
      onUpdated: event,
      onActivated: event,
      onRemoved: event,
      create: async (opts) => {
        const tab = { id: 200 + created.length, url: opts.url, active: opts.active };
        created.push(opts);
        return tab;
      },
      reload: async () => {}
    }
  };
  const ctx = vm.createContext({ chrome, URL, URLSearchParams, console, setTimeout, clearTimeout });
  ctx.self = ctx;
  ctx.importScripts = (...files) => files.forEach((file) => {
    vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), ctx, { filename: file });
  });
  ctx.importScripts('shared/providers.js', 'background.js');
  ctx.hasHostPermissionForProvider = async () => permOk;
  ctx.findAiTab = async () => existingTab;
  ctx.setLastAiTabId = () => {};
  return { ctx, created };
}

(async () => {
  // 1. withAiTabLock: strict FIFO per tabId, parallel across different tabIds
  {
    const { ctx } = makeWorker({ enabled: true });
    let activeSame = 0;
    let maxSame = 0;
    const order = [];
    const delay = (ms) => new Promise((r) => setTimeout(r, ms));

    await Promise.all([
      ctx.withAiTabLock(10, async () => {
        activeSame++; maxSame = Math.max(maxSame, activeSame);
        order.push('start-1');
        await delay(25);
        order.push('end-1');
        activeSame--;
      }),
      ctx.withAiTabLock(10, async () => {
        activeSame++; maxSame = Math.max(maxSame, activeSame);
        order.push('start-2');
        await delay(10);
        order.push('end-2');
        activeSame--;
      }),
      ctx.withAiTabLock(10, async () => {
        activeSame++; maxSame = Math.max(maxSame, activeSame);
        order.push('start-3');
        order.push('end-3');
        activeSame--;
      })
    ]);
    assert.equal(maxSame, 1, 'same-tab AI lock must never overlap');
    assert.deepEqual(order, ['start-1', 'end-1', 'start-2', 'end-2', 'start-3', 'end-3']);

    // Different tabs must run concurrently
    let activeDiff = 0;
    let maxDiff = 0;
    await Promise.all([
      ctx.withAiTabLock(11, async () => {
        activeDiff++; maxDiff = Math.max(maxDiff, activeDiff);
        await delay(30);
        activeDiff--;
      }),
      ctx.withAiTabLock(12, async () => {
        activeDiff++; maxDiff = Math.max(maxDiff, activeDiff);
        await delay(30);
        activeDiff--;
      })
    ]);
    assert.equal(maxDiff, 2, 'different AI tabs should run in parallel');
  }

  // 2. prewarmAiTab allowWhenDisabled option
  {
    const defaultOff = makeWorker({ enabled: false, provider: 'google-ai', mode: 'auto-chatgpt' });
    const resDefault = await defaultOff.ctx.prewarmAiTab('google-ai', '');
    assert.equal(defaultOff.created.length, 0, 'default prewarmAiTab must skip when disabled');
    assert.equal(resDefault.reason, 'disabled');

    const allowedOff = makeWorker({ enabled: false, provider: 'google-ai', mode: 'auto-chatgpt' });
    const resAllowed = await allowedOff.ctx.prewarmAiTab('google-ai', '', { allowWhenDisabled: true });
    assert.equal(resAllowed.action, 'created', 'allowWhenDisabled should open Google AI Mode tab');
    assert.equal(allowedOff.created.length, 1);
    assert.match(allowedOff.created[0].url, /google\.com\/search/);
    assert.equal(allowedOff.created[0].active, false);
  }

  // 3. Google AI Mode code-block done signal check without weakening stale/turn guards
  {
    const aiContent = fs.readFileSync(path.join(root, 'ai-content.js'), 'utf8');
    assert.match(aiContent, /(?:function\s+hasGoogleCodeBlockDoneSignal\s*\(|const\s+hasGoogleCodeBlockDoneSignal\s*=)/, 'ai-content.js must define hasGoogleCodeBlockDoneSignal');
    assert.match(aiContent, /use(?:\\s\+|\s+)code(?:\\s\+|\s+)with(?:\\s\+|\s+)caution/i, 'done signal should detect Google AI Mode code-block footer');
    assert.match(aiContent, /Copy/i, 'done signal should detect Copy button');
    assert.match(aiContent, /isStaleText/, 'isStaleText guard must remain intact');
    assert.match(aiContent, /isDifferentTurn/, 'isDifferentTurn guard must remain intact');
  }

  console.log('Google AI Mode pipeline: 3 checks passed');
})().catch((err) => { console.error(err); process.exitCode = 1; });
