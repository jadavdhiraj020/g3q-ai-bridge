const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const event = { addListener() {} };

function makeWorker({ permOk = true, existingTab = null, mode = 'auto-chatgpt', provider = 'chatgpt', pinned = false } = {}) {
  const created = [];
  const reloaded = [];
  let savedSettings = { enabled: true, mode, provider, aiProvider: provider, secondaryProvider: 'none', customAiUrl: '' };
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
        const tab = { id: 100 + created.length, url: opts.url, active: opts.active };
        created.push(opts);
        return tab;
      },
      reload: async (id) => { reloaded.push(id); }
    }
  };
  const ctx = vm.createContext({ chrome, URL, URLSearchParams, console, setTimeout, clearTimeout });
  ctx.self = ctx;
  ctx.importScripts = (...files) => files.forEach((file) => {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), ctx, { filename: file });
  });
  ctx.importScripts('shared/providers.js', 'background.js');
  ctx.hasHostPermissionForProvider = async () => permOk;
  ctx.findAiTab = async () => existingTab;
  ctx.setLastAiTabId = () => {};
  if (pinned) vm.runInContext(`selectedTabs.set('${provider}', 999);`, ctx);
  return { ctx, created, reloaded };
}

(async () => {
  // 1. Opens selected AI tab in background when Auto starts and none exists
  {
    const { ctx, created } = makeWorker({ provider: 'gemini' });
    const [r1, r2] = await Promise.all([ctx.prewarmAiTab(), ctx.prewarmAiTab()]);
    assert.equal(r1.action, 'created');
    assert.equal(r2.action, 'created', 'single-flight guard shares the same promise');
    assert.equal(created.length, 1, 'must not create duplicate AI tabs on rapid Start clicks');
    assert.equal(created[0].active, false, 'AI tab must open in the background');
    assert.match(created[0].url, /gemini\.google\.com/);
  }

  // 2. Wakes a discarded AI tab instead of creating a new one
  {
    const { ctx, created, reloaded } = makeWorker({ existingTab: { id: 42, discarded: true } });
    const res = await ctx.prewarmAiTab();
    assert.equal(res.action, 'woke');
    assert.equal(created.length, 0);
    assert.deepEqual(reloaded, [42]);
  }

  // 3. Reuses an already-open healthy AI tab
  {
    const { ctx, created, reloaded } = makeWorker({ existingTab: { id: 7, discarded: false } });
    const res = await ctx.prewarmAiTab();
    assert.equal(res.action, 'reused');
    assert.equal(created.length, 0);
    assert.equal(reloaded.length, 0);
  }

  // 4. Skips when permission missing, clipboard mode, or user pinned an unavailable tab
  {
    const noPerm = makeWorker({ permOk: false });
    assert.equal((await noPerm.ctx.prewarmAiTab()).reason, 'no-permission');
    assert.equal(noPerm.created.length, 0);

    const clip = makeWorker({ mode: 'clipboard-only', provider: 'clipboard' });
    assert.equal((await clip.ctx.prewarmAiTab()).reason, 'disabled');
    assert.equal(clip.created.length, 0);

    const pinned = makeWorker({ pinned: true });
    assert.equal((await pinned.ctx.prewarmAiTab()).reason, 'pinned-missing');
    assert.equal(pinned.created.length, 0);
  }

  console.log('Pre-warm AI tab: 4 checks passed');
})().catch((err) => { console.error(err); process.exitCode = 1; });
