const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const parserSrc = read('shared/parser.js');
const providersSrc = read('shared/providers.js');
const bgSrc = read('background.js');
const aiContentSrc = read('ai-content.js');
const chatgptContentSrc = read('chatgpt-content.js');

function loadParserAndProviders() {
  const ctx = { self: {}, URL, URLSearchParams, console, setTimeout, clearTimeout };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(providersSrc, ctx, { filename: 'shared/providers.js' });
  vm.runInContext(parserSrc, ctx, { filename: 'shared/parser.js' });
  return { P: ctx.self.G3QBridgeParser, PR: ctx.self.G3QProviders };
}

function makeWorker(savedOverrides = {}) {
  let onUpdatedListener = null;
  const event = { addListener() {} };
  const tabsById = new Map();
  const created = [];
  const savedSettings = {
    enabled: true,
    mode: 'auto-chatgpt',
    provider: 'gemini',
    aiProvider: 'gemini',
    secondaryProvider: 'none',
    secondaryCustomAiUrl: '',
    customAiUrl: '',
    ...savedOverrides
  };
  const chrome = {
    runtime: { id: 'test', onMessage: event },
    debugger: { onDetach: event },
    commands: { onCommand: event },
    storage: {
      local: {
        get: (_, cb) => queueMicrotask(() => cb({ g3qBridgeSettings: savedSettings })),
        set: (_obj, cb) => queueMicrotask(() => { if (cb) cb(); })
      }
    },
    tabs: {
      onUpdated: { addListener(fn) { onUpdatedListener = fn; } },
      onActivated: event,
      onRemoved: event,
      create: async (opts) => {
        const tab = { id: 100 + created.length, url: opts.url, active: opts.active, status: 'complete', discarded: false };
        created.push(opts);
        tabsById.set(tab.id, tab);
        return tab;
      },
      get: async (id) => tabsById.get(id) || { id, url: 'https://gemini.google.com/app', status: 'complete', discarded: false },
      reload: async () => {},
      sendMessage: async () => ({ ok: true })
    }
  };
  const ctx = vm.createContext({ chrome, URL, URLSearchParams, console, setTimeout, clearTimeout });
  ctx.self = ctx;
  ctx.globalThis = ctx;
  ctx.importScripts = (...files) => files.forEach((file) => {
    vm.runInContext(read(file), ctx, { filename: file });
  });
  ctx.importScripts('shared/providers.js', 'shared/parser.js', 'background.js');
  return { ctx, chrome, tabsById, created, getOnUpdated: () => onUpdatedListener };
}

async function testS1EarlySubmitRace() {
  const start = bgSrc.indexOf('async function applyParsedAnswer(');
  const end = bgSrc.indexOf('\nconst hostPermCache', start);
  assert(start >= 0 && end > start, 'missing applyParsedAnswer');

  const runCase = async (mode) => {
    const question = { signature: 's1-q', questionNumber: { current: 1 }, pageId: 10 };
    const clicks = [];
    const clickTimes = [];
    let execCalls = 0;
    let watchCancelled = 0;
    let sleepCalls = 0;
    let resolveWatch;
    const watchPromise = new Promise((res) => { resolveWatch = res; });
    const ctx = {
      chrome: { tabs: { sendMessage: async () => ({ question: { ...question } }) } },
      settings: { enabled: true, autoSubmit: true, autoNext: false, delaySec: 0 },
      debuggerCanceled: false, autoRunId: 1, isAutoMode: () => true,
      lastQuestionByTab: new Map([[1, question]]), submittedQuestionByTab: new Map(),
      hasSessionStorage: () => false, Date, Set, Map, setTimeout, clearTimeout,
      ensureDebugger: async () => {},
      recordQuestionDone: () => ({ fillMs: 0, lastTotalMs: 0, qDone: 1, avgMs: 0 }),
      execInTab: async () => {
        execCalls++;
        if (execCalls === 1) return { x: 1, y: 1, isSelected: false, submitState: 'disabled', didScroll: false };
        return { x: 1, y: 1, isSelected: false, submitState: 'disabled', obscured: false };
      },
      getOptionCoords: () => {}, cdpClick: async (_tab, x, y) => {
        clickTimes.push(Date.now());
        clicks.push([x, y]);
        if (clicks.length === 1) {
          setTimeout(() => resolveWatch({ state: 'ready', x: 2, y: 2, hasNext: true }), mode === 'fast' ? 10 : 220);
        }
      },
      createTabWatch: () => ({ promise: watchPromise, cancel() { watchCancelled++; } }),
      watchInTab: async () => ({ state: 'ready', x: 2, y: 2, hasNext: true }),
      emitStatus: async () => {}, sleep: async () => { sleepCalls++; }
    };
    vm.createContext(ctx);
    vm.runInContext(bgSrc.slice(start, end), ctx);
    const t0 = Date.now();
    await ctx.applyParsedAnswer(1, question, { type: 'pick', optionText: 'A' }, t0, true, 1);
    return { clicks, clickTimes, execCalls, watchCancelled, sleepCalls, elapsedMs: Date.now() - t0 };
  };

  const fast = await runCase('fast');
  assert.deepEqual(fast.clicks, [[1, 1], [2, 2]]);
  assert.equal(fast.execCalls, 1);
  assert.equal(fast.sleepCalls, 0);
  assert(fast.elapsedMs < 150, `S1 fast path too slow: ${fast.elapsedMs}ms`);

  const dropped = await runCase('dropped');
  assert.deepEqual(dropped.clicks, [[1, 1], [1, 1], [2, 2]]);
  assert.equal(dropped.execCalls, 2);
  assert.equal(dropped.watchCancelled, 0);
  const retryDelay = dropped.clickTimes[1] - dropped.clickTimes[0];
  assert(retryDelay >= 165, `S1 retried the click after only ${retryDelay}ms`);
  return { fastMs: fast.elapsedMs, droppedMs: dropped.elapsedMs };
}

function testS8ChatGptDetectErrorBanner() {
  const fnStart = chatgptContentSrc.indexOf('const detectErrorBanner =');
  const fnEnd = chatgptContentSrc.indexOf('\n  const getComposerText =', fnStart);
  assert(fnStart >= 0 && fnEnd > fnStart, 'missing chatgpt detectErrorBanner');
  let extractCalls = 0;
  const ctx = {
    getVisibleAlertTexts: () => [],
    ERROR_BANNER_RE: /rate limit/i,
    MESSAGE_ERROR_RE: /something went wrong/i,
    ALERT_BANNER_SEL: '[role="alert"]',
    isVisible: () => false,
    stripHeadingPrefix: (s) => s,
    extractAnswerFromMessage: () => { extractCalls++; return { text: 'Something went wrong' }; }
  };
  vm.createContext(ctx);
  const detectErrorBanner = vm.runInContext(chatgptContentSrc.slice(fnStart, fnEnd) + '\ndetectErrorBanner;', ctx);
  const fakeEl = { closest: () => null };
  assert.equal(detectErrorBanner(fakeEl, false, new Set(), ''), null);
  assert.equal(extractCalls, 0, 'explicit empty string must not re-walk DOM');
  assert.equal(detectErrorBanner(fakeEl, false, new Set(), 'Paris'), null);
  assert.equal(extractCalls, 0, 'explicit extracted text must not re-walk DOM');
  assert.equal(detectErrorBanner(fakeEl, false, new Set(), null), 'Something went wrong');
  assert.equal(extractCalls, 1, 'null extractedText falls back to DOM extraction once');
}

function testR3AndR7ReadRecoveredAnswer() {
  const NODE = { DOCUMENT_POSITION_DISCONNECTED: 1, DOCUMENT_POSITION_FOLLOWING: 4, DOCUMENT_POSITION_CONTAINED_BY: 16, DOCUMENT_POSITION_PRECEDING: 2 };
  const makeBubble = (text, posMask) => ({
    isConnected: true,
    innerText: text,
    textContent: text,
    compareDocumentPosition: () => posMask
  });
  const runContentRecover = (src, opts) => {
    const start = src.indexOf('const readRecoveredAnswer =');
    const end = src.indexOf('chrome.runtime.onMessage.addListener', start);
    assert(start >= 0 && end > start, 'missing readRecoveredAnswer');
    const body = src.slice(start, end);
    assert.match(body, /&\s*Node\.DOCUMENT_POSITION_FOLLOWING/, 'must use bitmask &');
    assert(!/detectErrorBanner\(/.test(body), 'must not call global detectErrorBanner');
    assert(!/detectDeepSeekInlineRateLimit\(/.test(body), 'must not call global detectDeepSeekInlineRateLimit');

    const ctx = {
      Node: NODE,
      FAILURE_TURN_STATES: new Set(['error', 'failed', 'stopped']),
      TERMINAL_TURN_STATES: new Set(['complete', 'error', 'failed', 'stopped']),
      ERROR_BANNER_RE: /something went wrong|rate limit|messages?\s+too\s+frequent/i,
      MESSAGE_ERROR_RE: /something went wrong|rate limit|too many requests/i,
      RATE_LIMIT_ERR_RE: /rate limit|messages?\s+too\s+frequent/i,
      DEEPSEEK_INLINE_RATE_LIMIT_RE: /messages?\s+too\s+frequent/i,
      QUOTA_BLOCK_RE: /quota exceeded|usage limit/i,
      ALERT_BANNER_SEL: '[role="alert"]',
      stripInvisible: (s) => String(s || ''),
      normCompact: (s) => String(s || '').replace(/\s+/g, ' ').trim(),
      stripHeadingPrefix: (s) => String(s || ''),
      isVisible: () => true,
      getHostKind: () => opts.hostKind || 'deepseek',
      getAdapter: () => ({ name: 'DeepSeek' }),
      getTurnState: () => opts.turnState || 'complete',
      isTurnStillStreaming: () => !!opts.streaming,
      isGoogleWebResultsFallback: () => false,
      hasUnclosedCodeFence: () => false,
      isPlaceholderOnly: () => false,
      extractAnswerFromMessage: () => ({ text: opts.replyText, fromCodeBlock: !!opts.fromCodeBlock }),
      getUserMessages: () => [opts.userEl],
      getAssistantMessages: () => [opts.replyEl],
      getVisibleAlertTexts: () => { throw new Error('global alerts must not be read in readRecoveredAnswer'); }
    };
    vm.createContext(ctx);
    const readRecoveredAnswer = vm.runInContext(body + '\nreadRecoveredAnswer;', ctx);
    return readRecoveredAnswer(opts.prompt);
  };

  for (const [label, src] of [['ai-content.js', aiContentSrc], ['chatgpt-content.js', chatgptContentSrc]]) {
    const prompt = 'Q?\nRequest ID (omit from answer): abc';
    for (const [position, quoted, expected] of [
      [NODE.DOCUMENT_POSITION_FOLLOWING, false, 'Paris'],
      [NODE.DOCUMENT_POSITION_FOLLOWING, true, ''],
      [NODE.DOCUMENT_POSITION_FOLLOWING | NODE.DOCUMENT_POSITION_CONTAINED_BY, false, ''],
      [NODE.DOCUMENT_POSITION_FOLLOWING | NODE.DOCUMENT_POSITION_DISCONNECTED, false, '']
    ]) {
      const result = runContentRecover(src, {
        prompt,
        userEl: { ...makeBubble(prompt, position), closest: () => null },
        replyEl: { isConnected: true, closest: sel => quoted && sel.includes('blockquote') ? {} : null },
        replyText: 'Paris',
        fromCodeBlock: true
      });
      assert.equal(result.matched, true);
      assert.equal(result.answer, expected, label + ' position=' + position + ' quoted=' + quoted);
    }

    // PRECEDING = 2 stays pending
    const preceding = runContentRecover(src, {
      prompt,
      userEl: { ...makeBubble(prompt, NODE.DOCUMENT_POSITION_PRECEDING), closest: () => null },
      replyEl: { isConnected: true, closest: () => null },
      replyText: 'Paris',
      fromCodeBlock: true
    });
    assert.equal(preceding.matched, true);
    assert.equal(preceding.answer, '');

    // Turn-scoped terminal failure returns failed: true (never reading global alerts)
    const failed = runContentRecover(src, {
      prompt,
      userEl: { ...makeBubble(prompt, NODE.DOCUMENT_POSITION_FOLLOWING), closest: () => null },
      replyEl: { isConnected: true, closest: () => null },
      turnState: 'complete',
      replyText: label === 'ai-content.js' ? 'Messages too frequent. Please try again later.' : 'Rate limit reached, please wait.',
      fromCodeBlock: false
    });
    assert.equal(failed.matched, true, `${label} terminal error matched`);
    assert.equal(failed.failed, true, `${label} terminal error failed flag`);
    assert.equal(failed.rateLimited, true, `${label} terminal error rateLimited`);
  }
}

(async () => {
  const { P, PR } = loadParserAndProviders();
  const bench = {};

  // --- 1. SPEED MATRIX ---
  const followFixtures = {
    tf: { type: 'True/False', question: 'Gujarat is a state in India.', options: ['True', 'False'] },
    mcq: { type: 'Multiple choice', question: 'Capital of Gujarat?', options: ['Gandhinagar', 'Surat', 'Rajkot', 'Source: [1]'] },
    fill: { type: 'Fill in the blank', question: '___1___ is the capital of ___2___.', expectedBlankCount: 2, options: ['Gandhinagar', 'Gujarat', 'https://example.org'] },
    match: { type: 'Match', question: 'Match the states to capitals.', rows: ['Gujarat', 'Maharashtra'], options: ['Gandhinagar', 'Mumbai'] },
    reorder: { type: 'Reorder', question: 'Arrange in ascending order.', items: ['10', '2', '30'], itemIds: ['id-10', 'id-2', 'id-30'] }
  };
  bench.followUpRatios = {};
  for (const [k, q] of Object.entries(followFixtures)) {
    const full = P.formatPrompt(q).length;
    const follow = P.formatFollowUpPrompt(q).length;
    const ratio = follow / full;
    assert(ratio < 0.72, `${k} follow-up ratio ${ratio.toFixed(3)} >= 0.72`);
    bench.followUpRatios[k] = `${follow}/${full} (${ratio.toFixed(3)}x)`;
  }

  const pipeRows = Array.from({ length: 8 }, (_, i) => `Long Item Label Number ${i + 1} | Part A`);
  const pipeOpts = Array.from({ length: 8 }, (_, i) => `Detailed Matching Value ${i + 1} | Extra | Info`);
  const pipeQ = { type: 'Match', question: 'Match items', rows: pipeRows, options: pipeOpts };
  const pipeReply = pipeRows.map((r, i) => `| ${i + 1} | ${r} | ${pipeOpts[i]} |`).join('\n');
  const tp0 = performance.now();
  let lastPipe = null;
  for (let i = 0; i < 200; i++) lastPipe = P.parseAnswer(pipeQ, pipeReply);
  const pipeMs = performance.now() - tp0;
  assert.deepEqual(Array.from(lastPipe.pairs, (p) => p.optionText), pipeOpts);
  assert(pipeMs < 5000, `pipe-table Match 200x8 too slow: ${pipeMs.toFixed(1)}ms`);
  bench.pipeMatch200x8Ms = Number(pipeMs.toFixed(2));

  const reQ = { type: 'Reorder', question: 'Sort ascending', items: Array.from({ length: 10 }, (_, i) => `Step ${i + 1}`), itemIds: Array.from({ length: 10 }, (_, i) => `s-${i + 1}`) };
  const reReply = '10 -> 9 -> 8 -> 7 -> 6 -> 5 -> 4 -> 3 -> 2 -> 1';
  const tr0 = performance.now();
  let lastRe = null;
  for (let i = 0; i < 500; i++) lastRe = P.parseAnswer(reQ, reReply);
  const reMs = performance.now() - tr0;
  assert.deepEqual(Array.from(lastRe.orderNumbers), [10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
  assert(reMs < 5000, `Reorder 500x10 too slow: ${reMs.toFixed(1)}ms`);
  bench.reorder500x10Ms = Number(reMs.toFixed(2));

  const s1 = await testS1EarlySubmitRace();
  bench.s1 = s1;

  // S3: Centralized Dual-AI collectAiReplies parses each reply exactly once (incl. parse error)
  {
    const { ctx } = makeWorker();
    let s3ParseCalls = 0;
    ctx.askAiTab = async (_p, _sf, _c, id) => (id === 'gemini' ? 'Gandhinagar' : 'BAD');
    ctx.G3QBridgeParser = {
      ...ctx.G3QBridgeParser,
      parseAnswer: (_q, v) => {
        s3ParseCalls++;
        if (v === 'BAD') throw new Error('bad');
        return { type: 'pick', optionIndex: 0, optionText: v };
      }
    };
    const replies = await ctx.collectAiReplies({
      question: followFixtures.mcq,
      prompt: 'q',
      stopFirst: false,
      fastDual: false,
      providers: [
        { id: 'gemini', url: '', tab: { id: 10 }, options: {} },
        { id: 'deepseek', url: '', tab: { id: 11 }, options: {} }
      ],
      cancelled: () => false,
      onFirst: () => {}
    });
    assert.equal(replies[0].parsed.optionText, 'Gandhinagar');
    assert.equal(replies[1].parseError.message, 'bad');
    assert.equal(s3ParseCalls, 2, 'S3 collectAiReplies must invoke parseAnswer once per reply');
  }

  testS8ChatGptDetectErrorBanner();

  // --- 2. ACCURACY MATRIX ---
  const abcd = { type: 'Multiple choice', options: ['Alpha', 'Beta', 'Gamma', 'Delta'] };
  for (const bad of ['C) Beta', '(A) Beta', 'B. Alpha', '3. Alpha', 'Option 2: Alpha', '[D] Alpha']) {
    assert.throws(() => P.parseAnswer(abcd, bad), (err) => err && err.conflicting === true, bad);
  }
  assert.equal(P.parseAnswer(abcd, '- 4. Delta').optionText, 'Delta');
  assert.equal(P.parseAnswer(abcd, 'Answer: B').optionText, 'Beta');
  assert.equal(P.parseAnswer({ type: 'Multiple choice', options: ['A) First', 'B) Second'] }, 'A) First').optionText, 'A) First');

  const tf = { type: 'True/False', options: ['True', 'False'] };
  assert.equal(P.parseAnswer(tf, 'False — the actual figure is 200.').optionText, 'False');
  assert.equal(P.parseAnswer(tf, 'True: launched in 2015.').optionText, 'True');
  assert.equal(P.parseAnswer(tf, 'The statement is not true.').optionText, 'False');
  assert.equal(P.parseAnswer(tf, 'The claim is not false.').optionText, 'True');
  for (const badTf of ['True, but actually false.', 'It is not true that the claim is false.', 'If it is not true, explain why.', 'Neither true nor false.', 'The statement is not true?']) {
    assert.throws(() => P.parseAnswer(tf, badTf), undefined, badTf);
  }

  // Prefix overlaps, duplicates, currency/commas/symbols
  assert.equal(P.parseAnswer({ type: 'Multiple choice', options: ['10', '100'] }, '10').optionText, '10');
  assert.equal(P.parseAnswer({ type: 'Multiple choice', options: ['Read', 'Read-only'] }, 'Read-only').optionText, 'Read-only');
  assert.equal(P.parseAnswer({ type: 'Multiple choice', options: ['1,27,500', '1,25,000'] }, '127500').optionText, '1,27,500');
  assert.equal(P.isSameParsedAnswer({ type: 'Multiple choice', options: ['$10', '₹10'] }, { optionText: '$10' }, { optionText: '₹10' }), false);
  assert.equal(P.isSameParsedAnswer({ type: 'Multiple choice', options: ['50%', '50'] }, { optionText: '50%' }, { optionText: '50' }), false);
  assert.equal(P.isSameParsedAnswer({ type: 'Multiple choice', options: ['x²', 'x³'] }, { optionText: 'x²' }, { optionText: 'x³' }), false);
  const fillDup = P.parseAnswer({ type: 'Fill in the blank', expectedBlankCount: 2, options: ['Same', 'Same'] }, 'Blank 1: Same\nBlank 2: Same');
  assert.deepEqual(Array.from(fillDup.picks, (p) => p.optionIndex), [0, 1]);

  // Match arrow / colon / pipe / A7 disjoint reverse vs overlap reject
  const geo = { type: 'Match', rows: ['Gujarat', 'Maharashtra'], options: ['Gandhinagar', 'Mumbai'] };
  assert.deepEqual(Array.from(P.parseAnswer(geo, 'Gujarat -> Gandhinagar\nMaharashtra -> Mumbai').pairs, (p) => p.optionText), ['Gandhinagar', 'Mumbai']);
  assert.deepEqual(Array.from(P.parseAnswer(geo, 'Gujarat: Gandhinagar\nMaharashtra: Mumbai').pairs, (p) => p.optionText), ['Gandhinagar', 'Mumbai']);
  assert.deepEqual(Array.from(P.parseAnswer(geo, 'Gandhinagar -> Gujarat\nMumbai -> Maharashtra').pairs, (p) => p.optionText), ['Gandhinagar', 'Mumbai']);
  assert.throws(() => P.parseAnswer({ type: 'Match', rows: ['A', 'B'], options: ['B', 'C'] }, 'B -> A\nC -> B'));

  // A6 Dual-AI optionIndex mismatch
  assert.equal(P.isSameParsedAnswer({ type: 'Multiple choice', options: ['10,000', '10000'] }, { optionIndex: 0, optionText: '10,000' }, { optionIndex: 1, optionText: '10000' }), false);
  assert.equal(P.isSameParsedAnswer({ type: 'Fill in the blank', options: ['10,000', '10000'], expectedBlankCount: 1 }, { picks: [{ blankNumber: 1, optionIndex: 0, optionText: '10,000' }] }, { picks: [{ blankNumber: 1, optionIndex: 1, optionText: '10000' }] }), false);
  assert.equal(P.isSameParsedAnswer({ type: 'Match', rows: ['R1'], options: ['A', 'a'] }, { pairs: [{ rowIndex: 0, rowText: 'R1', optionIndex: 0, optionText: 'A' }] }, { pairs: [{ rowIndex: 0, rowText: 'R1', optionIndex: 1, optionText: 'a' }] }), false);
  assert.equal(P.isSameParsedAnswer({ type: 'Match', rows: ['R1'], options: ['A', 'A'] }, { pairs: [{ rowIndex: 0, rowText: 'R1', optionIndex: 0, optionText: 'A' }] }, { pairs: [{ rowIndex: 0, rowText: 'R1', optionIndex: 1, optionText: 'A' }] }), true);

  // --- 3. RELIABILITY MATRIX ---
  const expectedProviders = {
    'google-ai': 'https://www.google.com/search?q=test&udm=50',
    chatgpt: 'https://chatgpt.com/',
    deepseek: 'https://chat.deepseek.com/',
    claude: 'https://claude.ai/new',
    gemini: 'https://gemini.google.com/app',
    perplexity: 'https://www.perplexity.ai/'
  };
  for (const [id, url] of Object.entries(expectedProviders)) {
    const info = PR.getProvider(id);
    assert(info && !info.isClipboard, `provider ${id} must be registered`);
    assert(PR.scoreTabForProvider(url, id) > 0, `provider ${id} must score ${url}`);
  }

  // S2 Dual-AI prewarmAiTab (secondary prime, ChatGPT skip, same-provider exclude)
  for (const [secId, expectSecPrime] of [['deepseek', true], ['chatgpt', false], ['gemini', true]]) {
    const { ctx, tabsById } = makeWorker({ provider: 'gemini', secondaryProvider: secId });
    const primed = [];
    const ensures = [];
    ctx.hasHostPermissionForProvider = async () => true;
    ctx.findAiTab = async () => null;
    ctx.setLastAiTabId = () => {};
    ctx.waitForTabComplete = async () => true;
    ctx.primeAiTabIfNeeded = async (tab, info) => { primed.push({ tabId: tab.id, id: info.id }); return true; };
    ctx.ensureRoleAiTab = async (role, provId, _url, exclude) => {
      ensures.push({ role, provId, exclude: exclude ? [...exclude] : null });
      const url = expectedProviders[provId];
      const tab = { id: 201, url, active: false, status: 'complete', discarded: false };
      tabsById.set(tab.id, tab);
      return tab;
    };
    vm.runInContext(`settings.secondaryProvider = '${secId}';`, ctx);
    await ctx.prewarmAiTab();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(ensures.length, 1);
    assert.deepEqual(ensures[0].exclude, [100], `S2 exclude failed for ${secId}`);
    assert.equal(primed.some((p) => p.tabId === 201), expectSecPrime, `S2 secondary prime mismatch for ${secId}`);
  }

  testR3AndR7ReadRecoveredAnswer();

  // R4, R5, R6, R7 (worker side)
  {
    const { ctx, chrome, getOnUpdated } = makeWorker();
    const r4Q = { pageId: 50, signature: 'r4-sig', type: 'Multiple choice', question: 'Q?', options: ['A', 'B'] };
    const statuses = [];
    ctx.emitStatus = async (s) => statuses.push(s);
    ctx.getCurrentQuestionWithInject = async () => ({ question: r4Q });
    ctx.execInTab = async () => null;
    chrome.tabs.get = async (id) => ({ id, url: 'https://quiz.g3q.ai/live-quiz', status: 'complete', discarded: false });
    chrome.tabs.sendMessage = async (_id, msg) => (msg.type === 'GET_CURRENT_QUESTION' ? { question: r4Q } : { ok: true });
    vm.runInContext("busy = false; settings.enabled = true; settings.mode = 'auto-chatgpt'; submittedQuestionByTab.set(7, 'r4-sig');", ctx);
    const blocked = await ctx.restartAutoOnTab(7);
    assert.equal(blocked.ok, false);
    assert.equal(vm.runInContext('submittedQuestionByTab.get(7)', ctx), 'r4-sig');
    assert.equal(statuses.at(-1)?.text, 'Check submission');

    // R5 discarded cleanup
    vm.runInContext("detachPromises.set(88, Promise.resolve()); activeAiTabIds.add(88); lastSecondaryTabIdByProvider.set('deepseek', 88); submittedQuestionByTab.set(88, 'keep');", ctx);
    getOnUpdated()(88, { discarded: true });
    assert.equal(vm.runInContext('detachPromises.has(88)', ctx), false);
    assert.equal(vm.runInContext('activeAiTabIds.has(88)', ctx), false);
    assert.equal(vm.runInContext("lastSecondaryTabIdByProvider.has('deepseek')", ctx), false);
    assert.equal(vm.runInContext('submittedQuestionByTab.get(88)', ctx), 'keep');

    // R6 quietStatus (9th param after pairToken 8th param) & R7 2-consecutive-read failure
    const r6Statuses = [];
    ctx.emitStatus = async (s) => r6Statuses.push(s);
    ctx.sleepUntilCancelled = async () => {};
    vm.runInContext('activeRunTabId = 9;', ctx);
    chrome.tabs.get = async (id) => ({ id, url: 'https://chat.deepseek.com/', status: 'complete', discarded: false });
    let reads = [
      { matched: true, failed: true, error: 'Transient', rateLimited: false },
      { matched: true, answer: 'OK' },
      { matched: true, answer: 'OK' }
    ];
    let sends = 0;
    chrome.tabs.sendMessage = async (_id, msg) => {
      if (msg.type === 'ASK_AI') { sends++; throw new Error('message port closed'); }
      if (msg.type === 'READ_RECOVERED_ANSWER') return reads.shift();
      return { ok: true };
    };
    const rec = await ctx.sendToAiTabWithFallback(42, 'q', false, () => false, 'deepseek', '', true, 'tok-1', true);
    assert.equal(sends, 1, 'recovery must not resend the prompt');
    assert.equal(rec.answer, 'OK');
    assert.equal(r6Statuses.length, 0);

    reads = [
      { matched: true, failed: true, error: 'Messages too frequent.', rateLimited: true },
      { matched: true, failed: true, error: 'Messages too frequent.', rateLimited: true }
    ];
    await assert.rejects(
      ctx.sendToAiTabWithFallback(42, 'q', false, () => false, 'deepseek', '', true, 'tok-2', false),
      (err) => err && err.awaitingReply && !err.retryable && err.rateLimited
    );
    assert.equal(sends, 2, 'failed recovery must not resend either');
    assert.equal(r6Statuses.length, 1);
    assert.match(r6Statuses[0].text, /Reconnecting/);
  }

  console.log('ENGLISH_FULL_RETEST: PASS', JSON.stringify(bench));
})().catch((err) => { console.error(err); process.exitCode = 1; });
