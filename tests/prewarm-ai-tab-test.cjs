const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

const event = { addListener() {} };

function makeWorker({ permOk = true, existingTab = null, mode = 'auto-chatgpt', provider = 'chatgpt', secondaryProvider = 'none', pinned = false, withPrimeApis = false } = {}) {
  const created = [];
  const reloaded = [];
  const primed = [];
  const ensureCalls = [];
  const tabsById = new Map();
  let savedSettings = { enabled: true, mode, provider, aiProvider: provider, secondaryProvider, secondaryCustomAiUrl: '', customAiUrl: '' };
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
        const tab = { id: 100 + created.length, url: opts.url, active: opts.active, status: 'complete', discarded: false };
        created.push(opts);
        tabsById.set(tab.id, tab);
        return tab;
      },
      reload: async (id) => { reloaded.push(id); },
      ...(withPrimeApis ? {
        get: async (id) => tabsById.get(id) || { id, url: 'https://gemini.google.com/app', status: 'complete', discarded: false },
        sendMessage: async () => ({ ok: true })
      } : {})
    }
  };
  const ctx = vm.createContext({ chrome, URL, URLSearchParams, console, setTimeout, clearTimeout });
  ctx.self = ctx;
  if (withPrimeApis) {
    ctx.G3QBridgeParser = { buildMasterPrompt: () => 'MASTER' };
  }
  ctx.importScripts = (...files) => files.forEach((file) => {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), ctx, { filename: file });
  });
  ctx.importScripts('shared/providers.js', 'background.js');
  ctx.hasHostPermissionForProvider = async () => permOk;
  ctx.findAiTab = async () => existingTab;
  ctx.setLastAiTabId = () => {};
  if (withPrimeApis) {
    ctx.waitForTabComplete = async () => true;
    ctx.primeAiTabIfNeeded = async (tab, info) => { primed.push({ tabId: tab.id, provider: info.id }); return true; };
    const origEnsure = ctx.ensureRoleAiTab;
    ctx.ensureRoleAiTab = async (role, provId, customUrl, exclude, ...rest) => {
      ensureCalls.push({ role, provId, exclude: exclude ? [...exclude] : null });
      if (role === 'secondary') {
        const url = provId === 'chatgpt' ? 'https://chatgpt.com/' : provId === 'deepseek' ? 'https://chat.deepseek.com/' : 'https://gemini.google.com/app';
        const tab = { id: 200 + ensureCalls.length, url, active: false, status: 'complete', discarded: false };
        tabsById.set(tab.id, tab);
        return tab;
      }
      return origEnsure(role, provId, customUrl, exclude, ...rest);
    };
  }
  if (pinned) vm.runInContext(`selectedTabs.set('${provider}', 999);`, ctx);
  return { ctx, created, reloaded, primed, ensureCalls };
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

  // 5. Dual-AI prewarms and primes non-ChatGPT secondary tab
  {
    const { ctx, primed, ensureCalls } = makeWorker({ provider: 'gemini', secondaryProvider: 'deepseek', withPrimeApis: true });
    vm.runInContext(`settings.secondaryProvider = 'deepseek';`, ctx);
    await ctx.prewarmAiTab();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(ensureCalls.length, 1);
    assert.equal(ensureCalls[0].role, 'secondary');
    assert.equal(ensureCalls[0].provId, 'deepseek');
    assert.deepEqual(ensureCalls[0].exclude, [100], 'secondary excludes newly created primary tabId');
    assert(primed.some((p) => p.provider === 'gemini' && p.tabId === 100), 'primary primed');
    assert(primed.some((p) => p.provider === 'deepseek' && p.tabId === 201), 'secondary non-ChatGPT primed');
  }

  // 6. Dual-AI skips background prime for ChatGPT secondary tab
  {
    const { ctx, primed, ensureCalls } = makeWorker({ provider: 'gemini', secondaryProvider: 'chatgpt', withPrimeApis: true });
    vm.runInContext(`settings.secondaryProvider = 'chatgpt';`, ctx);
    await ctx.prewarmAiTab();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(ensureCalls.length, 1);
    assert.equal(ensureCalls[0].provId, 'chatgpt');
    assert(!primed.some((p) => p.provider === 'chatgpt'), 'ChatGPT secondary must skip background prime');
  }

  // 7. Dual-AI same-provider excludes primary tabId to prevent collision
  {
    const { ctx, primed, ensureCalls } = makeWorker({ provider: 'gemini', secondaryProvider: 'gemini', withPrimeApis: true });
    vm.runInContext(`settings.secondaryProvider = 'gemini';`, ctx);
    await ctx.prewarmAiTab();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(ensureCalls.length, 1);
    assert.deepEqual(ensureCalls[0].exclude, [100], 'same-provider secondary must exclude primary tab 100');
    assert(primed.some((p) => p.tabId === 100) && primed.some((p) => p.tabId === 201), 'both same-provider tabs primed');
  }

  console.log('Pre-warm AI tab: 7 checks passed');
})().catch((err) => { console.error(err); process.exitCode = 1; });
