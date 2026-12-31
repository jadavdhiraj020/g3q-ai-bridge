const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { chromium, findPlaywrightChromium } = require('./_playwright.cjs');

const ROOT = path.resolve(__dirname, '..');
const PARSER_SRC = fs.readFileSync(path.join(ROOT, 'shared/parser.js'), 'utf8');
const PROVIDERS_SRC = fs.readFileSync(path.join(ROOT, 'shared/providers.js'), 'utf8');
const BG_SRC = fs.readFileSync(path.join(ROOT, 'background.js'), 'utf8');

function loadParser() {
  const ctx = vm.createContext({ console });
  ctx.self = ctx;
  vm.runInContext(PARSER_SRC, ctx, { filename: 'shared/parser.js' });
  return ctx.G3QBridgeParser;
}

function makeBgHarness({ aiResponder, initialPrimed = true }) {
  const sentPrompts = [];
  const emittedStatuses = [];
  const storageLocal = { g3qBridgeSettings: { enabled: true, mode: 'auto-chatgpt', provider: 'google-ai', autoSubmit: true, autoNext: true, delaySec: 0 } };
  const storageSession = {};
  const createdTabs = [];
  let appliedAnswers = [];
  let listeners = [];
  const tabObj = { id: 10, url: 'https://www.google.com/search?udm=50', status: 'complete', discarded: false };
  const quizTab = { id: 1, url: 'https://quiz.g3q.ai/practice-quiz', status: 'complete', discarded: false };
  const chrome = {
    runtime: {
      id: 'ext-test',
      onMessage: { addListener: (fn) => listeners.push(fn), removeListener: () => {} },
      onConnect: { addListener: () => {} },
      sendMessage: () => {}
    },
    commands: { onCommand: { addListener: () => {} } },
    permissions: {
      contains: (_, cb) => (cb ? cb(true) : Promise.resolve(true)),
      onAdded: { addListener: () => {} },
      onRemoved: { addListener: () => {} }
    },
    storage: {
      local: {
        get: (keys, cb) => {
          const out = Array.isArray(keys)
            ? Object.fromEntries(keys.map((k) => [k, storageLocal[k]]))
            : (typeof keys === 'string' ? { [keys]: storageLocal[keys] } : { ...storageLocal });
          if (cb) cb(out);
          return Promise.resolve(out);
        },
        set: (obj, cb) => { Object.assign(storageLocal, obj); if (cb) cb(); return Promise.resolve(); },
        remove: (k, cb) => { delete storageLocal[k]; if (cb) cb(); return Promise.resolve(); }
      },
      session: {
        get: (keys, cb) => {
          const out = Array.isArray(keys)
            ? Object.fromEntries(keys.map((k) => [k, storageSession[k]]))
            : { ...storageSession };
          if (cb) cb(out);
          return Promise.resolve(out);
        },
        set: (obj, cb) => { Object.assign(storageSession, obj); if (cb) cb(); return Promise.resolve(); }
      },
      onChanged: { addListener: () => {}, removeListener: () => {} }
    },
    tabs: {
      query: (q) => Promise.resolve(q?.url && String(q.url).includes('quiz.g3q.ai') ? [quizTab] : [tabObj]),
      get: (id) => Promise.resolve(id === 1 ? quizTab : tabObj),
      create: (opts) => { createdTabs.push(opts); return Promise.resolve({ id: 99, ...opts }); },
      sendMessage: async (tabId, msg) => {
        if (tabId === 10 && msg.type === 'SEND_PROMPT') {
          sentPrompts.push(msg.prompt);
          return aiResponder(msg.prompt, sentPrompts.length);
        }
        return { ok: true };
      },
      onRemoved: { addListener: () => {} },
      onUpdated: { addListener: () => {} },
      onActivated: { addListener: () => {} },
      onCreated: { addListener: () => {} },
      onReplaced: { addListener: () => {} }
    },
    debugger: {
      attach: async () => {},
      detach: async () => {},
      sendCommand: async () => ({}),
      onDetach: { addListener: () => {} }
    },
    scripting: { executeScript: async () => [{ result: null }] }
  };
  const ctx = vm.createContext({
    chrome, console, setTimeout, clearTimeout, setInterval, clearInterval,
    Date, Math, JSON, Map, Set, Promise, Array, Object, Number, String, Boolean, RegExp, Error, URL, URLSearchParams,
    importScripts: (...files) => {
      for (const f of files) {
        vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
      }
    }
  });
  ctx.self = ctx;
  vm.runInContext(BG_SRC, ctx, { filename: 'background.js' });
  const origEmit = ctx.emitStatus;
  ctx.emitStatus = async (patch, tid) => {
    emittedStatuses.push({ ...patch, tid });
    return origEmit(patch, tid);
  };
  ctx.applyParsedAnswer = async (tid, q, parsed) => {
    appliedAnswers.push({ tid, qType: q.type, parsed });
  };
  ctx.sendToAiTabWithFallback = async (tid, prompt, stopFirst, isCancelled) => {
    sentPrompts.push(prompt);
    return aiResponder(prompt, sentPrompts.length, isCancelled);
  };
  if (initialPrimed) {
    vm.runInContext(`masterPromptSentByTab.set(10, getMasterPromptKey(${JSON.stringify(tabObj.url)}));`, ctx);
  }
  const ready = () => vm.runInContext(`stateReady.then(() => { settings.enabled = true; settings.provider = 'google-ai'; settings.mode = 'auto-chatgpt'; })`, ctx);
  return { ctx, ready, sentPrompts, emittedStatuses, appliedAnswers, listeners, storageSession, createdTabs, quizTab };
}

(async () => {
  // --- PART 1: Parser prompt & comparison unit tests ---
  const P = loadParser();
  const mcq = { type: 'Multiple choice', question: 'Capital of Gujarat?', options: ['Gandhinagar', 'Surat', 'Rajkot', 'Source: [1]'] };
  const fill = {
    type: 'Fill in the blank',
    question: '___1___ is the capital of ___2___.',
    expectedBlankCount: 2,
    options: ['Gandhinagar', 'Gujarat', 'https://example.org']
  };
  const match = {
    type: 'Match',
    question: 'Match the states to capitals.',
    rows: ['Gujarat', 'Maharashtra'],
    options: ['Gandhinagar', 'Mumbai']
  };
  const reorder = {
    type: 'Reorder',
    question: 'Arrange in ascending order.',
    items: ['10', '2', '30'],
    itemIds: ['id-10', 'id-2', 'id-30']
  };
  const gujMcq = { type: 'Multiple choice', question: 'ગુજરાતની રાજધાની કઈ છે?', options: ['ગાંધીનગર', 'સુરત'] };

  for (const q of [mcq, fill, match, reorder, gujMcq]) {
    const full = P.formatPrompt(q);
    const follow = P.formatFollowUpPrompt(q);
    assert(follow.length < full.length * 0.72, `Follow-up not meaningfully shorter for ${q.type}: ${follow.length} vs ${full.length}`);
    assert(follow.includes('Format:'), `Missing Format in follow-up for ${q.type}`);
    assert(follow.includes(`Type: ${q.type}`), `Missing Type in follow-up for ${q.type}`);
    assert(follow.includes(q.question), `Missing question in follow-up for ${q.type}`);
    for (const o of (q.options || q.items || [])) assert(follow.includes(o), `Missing literal option "${o}" in follow-up`);
  }
  assert.match(P.formatFollowUpPrompt(gujMcq), /original script/i, 'Indic script rule preserved in follow-up');

  const pFill1 = P.parseAnswer(fill, '```text\nBlank 1: Gujarat\nBlank 2: Gandhinagar\n```');
  const pFill2 = P.parseAnswer(fill, '```text\nBlank 1: Gandhinagar\nBlank 2: Gujarat\n```');
  const vp = P.buildVerifyPrompt(fill, pFill1);
  assert(vp.includes('Candidate answer:'));
  assert(vp.includes('Blank 1: Gujarat'));
  assert(vp.includes('Blank 2: Gandhinagar'));
  assert.equal(P.isSameParsedAnswer(fill, pFill1, pFill1), true);
  assert.equal(P.isSameParsedAnswer(fill, pFill1, pFill2), false);

  const pOrd1 = P.parseAnswer(reorder, '```text\n1 -> 2 -> 3\n```');
  const pOrd2 = P.parseAnswer(reorder, '```text\n2 -> 1 -> 3\n```');
  assert(P.buildVerifyPrompt(reorder, pOrd1).includes('1 -> 2 -> 3'));
  assert.equal(P.isSameParsedAnswer(reorder, pOrd1, pOrd2), false);
  assert.equal(P.isSameParsedAnswer(reorder, pOrd1, pOrd1), true);
  console.log('PASS: parser follow-up prompts, verify prompts, and answer comparison');

  // --- PART 2: Worker simulations (short prompt, double-check correct/fallback/confirm/cancel, error shortcuts, score sync) ---
  {
    const h = makeBgHarness({
      initialPrimed: true,
      aiResponder: (prompt) => {
        if (/Quick double-check/i.test(prompt)) {
          return { ok: true, answer: '```text\nBlank 1: Gandhinagar\nBlank 2: Gujarat\n```' };
        }
        return { ok: true, answer: '```text\nGandhinagar\n```' };
      }
    });
    await h.ready();
    const qMcq = { ...mcq, signature: 'sig-mcq', prompt: P.formatPrompt(mcq), questionNumber: { current: 1, total: 5 } };
    vm.runInContext('lastQuestionByTab.set(1, __q);', Object.assign(h.ctx, { __q: qMcq }));
    const dbg = vm.runInContext('({ en: settings.enabled, auto: isAutoMode(), same: lastQuestionByTab.get(1) === __q, busy, dbg: debuggerCanceled })', h.ctx);
    await h.ctx.handleAutoQuestion(1, qMcq);
    assert.equal(h.sentPrompts.length, 1, `MCQ must remain single-pass, dbg=${JSON.stringify(dbg)} statuses=${JSON.stringify(h.emittedStatuses)}`);
    assert(h.sentPrompts[0].startsWith('New question only.'), 'Primed AI tab should receive shorter follow-up prompt');
    assert.equal(h.appliedAnswers.length, 1);

    const share = { type: 'Multiple choice', question: 'Private share in 2025-26?',
      options: ['15 percent', '24 percent', '30 percent'], signature: 'dated' };
    share.prompt = P.formatPrompt(share);
    const dated = makeBgHarness({
      initialPrimed: true,
      aiResponder: prompt => ({ok:true, answer: prompt.includes('Quick double-check') ? '24 percent' : '30 percent'})
    });
    await dated.ready();
    vm.runInContext('lastQuestionByTab.set(1, __q);', Object.assign(dated.ctx, { __q: share }));
    await dated.ctx.handleAutoQuestion(1, share);
    assert.equal(dated.appliedAnswers[0].parsed.optionText, '24 percent');
    dated.ctx.rememberPracticeKey(1, share, '(B) 24 percent');
    assert.equal(dated.ctx.readPracticeKey(1, share).optionIndex, 1);
    assert.equal(dated.ctx.readPracticeKey(2, share), null);
    assert.equal(dated.ctx.readPracticeKey(1, {...share, question: 'Private share in 2026-27?'}), null);
    assert.equal(dated.ctx.readPracticeKey(1, {...share, options: ['24 percent','30 percent']}), null);
    dated.ctx.rememberPracticeKey(1, share, '(A) 24 percent');
    assert.equal(dated.ctx.readPracticeKey(1, share), null, 'conflicting letter and text invalidate the key');

    const confirmed = P.parseAnswer(match, 'Gujarat -> Gandhinagar\nMaharashtra -> Mumbai');
    dated.ctx.rememberPracticeKey(1, match, '1 → A, 2 → B', confirmed);
    const swapped = {...match, rows:[...match.rows].reverse(), options:[...match.options].reverse()};
    const cached = dated.ctx.readPracticeKey(1, swapped);
    assert.equal(cached.pairs[0].optionText, 'Mumbai');
    assert.equal(cached.pairs[0].optionIndex, 0);
    assert.equal(cached.pairs[1].optionText, 'Gandhinagar');
    dated.ctx.rememberPracticeKey(1, match, '1 → B, 2 → A', confirmed);
    assert.equal(dated.ctx.readPracticeKey(1, match), null);
    const money = {type:'Fill in the blank', question:'___ 1 rupees by ___ 2', options:['10,000', 'May', 'June'], expectedBlankCount:2};
    const paid = P.parseAnswer(money, 'Blank 1: 10,000\nBlank 2: May');
    dated.ctx.rememberPracticeKey(1, money, '1. 10,000, 2. May', paid);
    assert.equal(dated.ctx.readPracticeKey(1, {...money, options:[...money.options].reverse()}).picks[0].optionIndex, 2);
    dated.ctx.rememberPracticeKey(1, money, '1. May, 2. 10,000', paid);
    assert.equal(dated.ctx.readPracticeKey(1, money), null);

    const claim = { type: 'True/False', question: 'The project will create over 10,000 jobs.',
      options: ['True', 'False'], signature: 'projection' };
    claim.prompt = P.formatPrompt(claim);
    const tf = makeBgHarness({
      initialPrimed: true,
      aiResponder: prompt => ({ok: true, answer: prompt.includes('Quick double-check') ? 'False' : 'True'})
    });
    await tf.ready();
    vm.runInContext('lastQuestionByTab.set(1, __q);', Object.assign(tf.ctx, { __q: claim }));
    await tf.ctx.handleAutoQuestion(1, claim);
    assert.equal(tf.sentPrompts.length, 2);
    assert(tf.sentPrompts.every(prompt => prompt.includes('announced figure')));
    assert.equal(tf.appliedAnswers[0].parsed.optionText, 'False');

    // Fill: Pass 1 swaps blanks, Pass 2 corrects them!
    const hFill = makeBgHarness({
      initialPrimed: true,
      aiResponder: (prompt) => {
        if (/Quick double-check/i.test(prompt)) {
          return { ok: true, answer: '```text\nBlank 1: Gandhinagar\nBlank 2: Gujarat\n```' };
        }
        return { ok: true, answer: '```text\nBlank 1: Gujarat\nBlank 2: Gandhinagar\n```' };
      }
    });
    await hFill.ready();
    const qFill = { ...fill, signature: 'sig-fill', prompt: P.formatPrompt(fill), questionNumber: { current: 2, total: 5 } };
    vm.runInContext('lastQuestionByTab.set(1, globalThis.__q);', Object.assign(hFill.ctx, { __q: qFill }));
    await hFill.ctx.handleAutoQuestion(1, qFill);
    assert.equal(hFill.sentPrompts.length, 2, 'Fill must run double-check pass');
    assert(hFill.emittedStatuses.some((s) => /Double-checking Fill in the blank/i.test(s.text || '')), 'HUD must show double-check status');
    assert.equal(hFill.appliedAnswers[0].parsed.picks[0].optionText, 'Gandhinagar', 'Corrected Pass 2 answer must be applied');
    assert.equal(hFill.appliedAnswers[0].parsed.picks[1].optionText, 'Gujarat');

    // Match: Pass 2 fails/returns garbage -> safely falls back to Pass 1 valid answer!
    const hMatch = makeBgHarness({
      initialPrimed: true,
      aiResponder: (prompt) => {
        if (/Quick double-check/i.test(prompt)) {
          return { ok: false, error: 'Temporary timeout', retryable: true };
        }
        return { ok: true, answer: '```text\nGujarat -> Gandhinagar\nMaharashtra -> Mumbai\n```' };
      }
    });
    await hMatch.ready();
    const qMatch = { ...match, signature: 'sig-match', prompt: P.formatPrompt(match), questionNumber: { current: 3, total: 5 } };
    vm.runInContext('lastQuestionByTab.set(1, globalThis.__q);', Object.assign(hMatch.ctx, { __q: qMatch }));
    await hMatch.ctx.handleAutoQuestion(1, qMatch);
    assert.equal(hMatch.sentPrompts.length, 2, 'Match attempts double-check pass');
    assert.equal(hMatch.appliedAnswers.length, 1, 'Pass 2 failure must fall back to Pass 1 answer');
    assert.equal(hMatch.appliedAnswers[0].parsed.pairs[0].optionText, 'Gandhinagar');

    // Reorder: Pass 2 cancelled via Stop -> does NOT apply answer!
    const hCancel = makeBgHarness({
      initialPrimed: true,
      aiResponder: (prompt) => {
        if (/Quick double-check/i.test(prompt)) {
          vm.runInContext('settings.enabled = false;', hCancel.ctx);
          return { ok: true, answer: '```text\n2 -> 1 -> 3\n```' };
        }
        return { ok: true, answer: '```text\n1 -> 2 -> 3\n```' };
      }
    });
    await hCancel.ready();
    const qOrd = { ...reorder, signature: 'sig-ord', prompt: P.formatPrompt(reorder), questionNumber: { current: 4, total: 5 } };
    vm.runInContext('lastQuestionByTab.set(1, globalThis.__q);', Object.assign(hCancel.ctx, { __q: qOrd }));
    await hCancel.ctx.handleAutoQuestion(1, qOrd);
    assert.equal(hCancel.appliedAnswers.length, 0, 'Stop during double-check must cancel filling');

    // QUIZ_SCORE_UPDATE updates background status + error strings use Alt+C!
    assert.match(h.ctx.toUserError(new Error('input box not found')), /Alt\+C/);
    assert.doesNotMatch(h.ctx.toUserError(new Error('input box not found')), /Alt\+Shift\+R/);
    h.listeners[0]({ type: 'QUIZ_SCORE_UPDATE', scoreCorrect: 7, scoreIncorrect: 2 }, { id: 'ext-test', tab: h.quizTab }, () => {});
    await new Promise((r) => setTimeout(r, 20));
    const st = vm.runInContext('lastStatusObj', h.ctx);
    assert.equal(st.scoreCorrect, 7);
    assert.equal(st.scoreIncorrect, 2);

    // Unprimed tab must send full formatPrompt (never short follow-up)
    const hUnprimed = makeBgHarness({
      initialPrimed: false,
      aiResponder: () => ({ ok: true, answer: '```text\nGandhinagar\n```' })
    });
    await hUnprimed.ready();
    vm.runInContext('lastQuestionByTab.set(1, globalThis.__q);', Object.assign(hUnprimed.ctx, { __q: qMcq }));
    await hUnprimed.ctx.handleAutoQuestion(1, qMcq);
    assert.match(hUnprimed.sentPrompts[0], /Reply only:\s*READY/i, 'Unprimed AI tab receives master prompt first');
    assert.equal(hUnprimed.sentPrompts[1], qMcq.prompt, 'Unprimed AI tab must receive full question prompt');
  }
  console.log('PASS: worker simulations (follow-up prompt, Fill correction, Match fallback, Reorder cancel, Alt+C errors, score sync)');

  // --- PART 3: Browser Playwright simulation (live score dedup/reset + draggable/clamped HUD + popup score chip) ---
  const b = await chromium.launch({ executablePath: findPlaywrightChromium() });
  try {
    const outDir = path.join(__dirname, 'artifacts');
    fs.mkdirSync(outDir, { recursive: true });
    const page = await b.newPage({ viewport: { width: 1280, height: 720 } });
    await page.setContent(`<!doctype html><html><body style="margin:0;background:#dbe4ee;font-family:system-ui,sans-serif;height:100vh;">
      <header style="display:flex;justify-content:center;padding:18px;">
        <div data-question-progress id="qCounter" style="background:#fff;padding:10px 26px;border-radius:999px;font-weight:700;">Question 1/10</div>
      </header>
      <div data-quiz-question-card style="max-width:620px;margin:40px auto;background:#fff;padding:28px;border-radius:18px;">
        <p id="qStem">Capital of Gujarat?</p>
        <button type="button">Gandhinagar</button>
        <button type="button">Surat</button>
      </div>
      <div id="modal"></div>
    </body></html>`);
    await page.evaluate(() => {
      window.scoreMsgs = [];
      window.saved = {};
      window.msgListeners = [];
      window.chrome = {
        runtime: {
          id: 'test',
          onMessage: { addListener: (fn) => window.msgListeners.push(fn), removeListener: () => {} },
          sendMessage: (msg, cb) => {
            if (msg.type === 'QUIZ_SCORE_UPDATE') window.scoreMsgs.push(msg);
            if (cb) cb({ ok: true });
          },
          connect: () => ({ onMessage: { addListener: () => {} }, onDisconnect: { addListener: () => {} }, postMessage: () => {}, disconnect: () => {} })
        },
        storage: {
          local: {
            get: (_, cb) => cb({ g3qBridgeSettings: { enabled: true, mode: 'auto-chatgpt', provider: 'google-ai' }, g3qHudCollapsed: false }),
            set: (obj) => Object.assign(window.saved, obj),
            remove: (k) => delete window.saved[k]
          }
        }
      };
    });
    await page.addScriptTag({ path: path.join(ROOT, 'shared/parser.js') });
    await page.addScriptTag({ path: path.join(ROOT, 'quiz-content.js') });
    await page.waitForTimeout(200);

    // Initially hidden score chip
    assert.equal(await page.evaluate(() => document.getElementById('g3q-ai-bridge-widget').shadowRoot.getElementById('hudScore').textContent), '');

    // Q1 Correct + 3 noisy DOM mutations -> must count ONCE!
    await page.evaluate(() => {
      document.getElementById('modal').innerHTML = '<div>Correct Answer: Gandhinagar</div><div>Correct Answer!</div><button>Next Question</button>';
    });
    await page.waitForTimeout(150);
    await page.evaluate(() => {
      const m = document.getElementById('modal');
      m.appendChild(document.createElement('span')).textContent = 'noise 1';
      m.appendChild(document.createElement('span')).textContent = 'noise 2';
    });
    await page.waitForTimeout(150);
    assert.equal(await page.evaluate(() => document.getElementById('g3q-ai-bridge-widget').shadowRoot.getElementById('hudScore').textContent), '✓ 1 · ✗ 0');

    // Q2 Incorrect -> ✓ 1 · ✗ 1
    await page.evaluate(() => {
      document.getElementById('qCounter').textContent = 'Question 2/10';
      document.getElementById('qStem').textContent = 'Capital of Maharashtra?';
      document.getElementById('modal').innerHTML = '<div>Correct Answer: Mumbai</div><div>Incorrect Answer!</div><button>Next Question</button>';
    });
    await page.waitForTimeout(200);
    assert.equal(await page.evaluate(() => document.getElementById('g3q-ai-bridge-widget').shadowRoot.getElementById('hudScore').textContent), '✓ 1 · ✗ 1');

    // Test dragging header smoothly + persistence + viewport clamping!
    const boxBefore = await page.evaluate(() => document.getElementById('g3q-ai-bridge-widget').getBoundingClientRect().toJSON());
    const startX = boxBefore.left + 80;
    const startY = boxBefore.top + 18;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX - 240, startY + 80, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(100);
    const afterDrag = await page.evaluate(() => ({
      rect: document.getElementById('g3q-ai-bridge-widget').getBoundingClientRect().toJSON(),
      saved: window.saved.g3qHudPos,
      collapsed: document.getElementById('g3q-ai-bridge-widget').shadowRoot.querySelector('.hud').dataset.collapsed
    }));
    assert(afterDrag.rect.left < boxBefore.left - 200, 'HUD must move left on drag');
    assert(afterDrag.rect.top > boxBefore.top + 60, 'HUD must move down on drag');
    assert.equal(afterDrag.collapsed, 'false', 'Dragging must NOT trigger collapse click');
    assert(afterDrag.saved && Number.isFinite(afterDrag.saved.left), 'Drag position must persist to storage');

    // Drag way off-screen right/bottom -> must clamp inside viewport!
    await page.mouse.move(afterDrag.rect.left + 80, afterDrag.rect.top + 18);
    await page.mouse.down();
    await page.mouse.move(2500, 1500, { steps: 5 });
    await page.mouse.up();
    await page.waitForTimeout(100);
    const clamped = await page.evaluate(() => {
      const r = document.getElementById('g3q-ai-bridge-widget').getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, vw: window.innerWidth, vh: window.innerHeight };
    });
    assert(clamped.right <= clamped.vw - 7 && clamped.bottom <= clamped.vh - 7, `HUD escaped viewport: ${JSON.stringify(clamped)}`);

    // Screenshot dragged HUD with live score!
    await page.evaluate(() => {
      window.msgListeners.forEach((fn) => fn({
        type: 'BRIDGE_STATUS',
        status: { step: 'checking', text: 'Double-checking Fill in the blank…', progress: 'Q2/10', qType: 'Fill in the blank', aiMs: 5200, fillMs: 120, avgMs: 7400, qDone: 1, startedAt: Date.now() - 5200 }
      }, { id: 'test' }, () => {}));
    });
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(outDir, 'hud-score-drag.png') });

    // Double-click header resets position back to default top-right!
    const hBox = await page.evaluate(() => document.getElementById('g3q-ai-bridge-widget').getBoundingClientRect().toJSON());
    await page.mouse.dblclick(hBox.left + 80, hBox.top + 18);
    await page.waitForTimeout(100);
    const resetPos = await page.evaluate(() => {
      const r = document.getElementById('g3q-ai-bridge-widget').getBoundingClientRect();
      return { top: Math.round(r.top), rightGap: Math.round(window.innerWidth - r.right), saved: window.saved.g3qHudPos };
    });
    assert(resetPos.top <= 20 && resetPos.rightGap <= 20 && !resetPos.saved, `Double-click must reset HUD: ${JSON.stringify(resetPos)}`);

    // Returning to Question 1/10 of a brand-new quiz resets score cleanly!
    await page.evaluate(() => {
      document.getElementById('modal').innerHTML = '';
      document.getElementById('qCounter').textContent = 'Question 1/10';
      document.getElementById('qStem').textContent = 'Fresh quiz question 1?';
    });
    await page.waitForTimeout(200);
    assert.equal(await page.evaluate(() => document.getElementById('g3q-ai-bridge-widget').shadowRoot.getElementById('hudScore').textContent), '', 'Score must reset on new quiz Q1');

    // Narrow side-by-side viewport (640x720): HUD auto-docks to bottom and must NOT overlap header or question card!
    await page.setViewportSize({ width: 640, height: 720 });
    await page.waitForTimeout(150);
    const narrowCheck = await page.evaluate(() => {
      const hud = document.getElementById('g3q-ai-bridge-widget').getBoundingClientRect();
      const card = document.querySelector('[data-quiz-question-card]').getBoundingClientRect();
      const hdr = document.querySelector('header').getBoundingClientRect();
      const overlapsCard = hud.top < card.bottom && hud.bottom > card.top && hud.left < card.right && hud.right > card.left;
      const overlapsHdr = hud.top < hdr.bottom && hud.bottom > hdr.top && hud.left < hdr.right && hud.right > hdr.left;
      return { hudTop: Math.round(hud.top), hudBottom: Math.round(hud.bottom), cardBottom: Math.round(card.bottom), overlapsCard, overlapsHdr };
    });
    assert.equal(narrowCheck.overlapsCard, false, `Narrow HUD must not overlap question card: ${JSON.stringify(narrowCheck)}`);
    assert.equal(narrowCheck.overlapsHdr, false, `Narrow HUD must not overlap header: ${JSON.stringify(narrowCheck)}`);
    await page.screenshot({ path: path.join(outDir, 'hud-narrow-side-by-side.png') });
    await page.setViewportSize({ width: 1280, height: 720 });

    // Leaving quiz back to /home removes stale HUD and resets score cleanly!
    await page.evaluate(() => {
      try { history.pushState({}, '', '/home'); } catch {}
      document.querySelector('[data-quiz-question-card]')?.remove();
    });
    await page.waitForTimeout(450);
    assert.equal(await page.evaluate(() => !!document.getElementById('g3q-ai-bridge-widget')), false, 'Stale HUD must be removed outside quiz');

    // Popup screenshot with live score chip!
    const pop = await b.newPage({ viewport: { width: 372, height: 420 } });
    await pop.evaluate(() => {
      window.chrome = {
        runtime: { id: 'test', sendMessage(m, cb) {
          if (m.type === 'GET_STATE') cb({
            settings: { provider: 'google-ai', mode: 'auto-chatgpt', enabled: true, autoSubmit: true, autoNext: true },
            aiProvider: 'google-ai', aiTabOpen: true, aiPermissionGranted: true,
            status: { step: 'checking', progress: 'Q5/10', qType: 'Fill in the blank', result: 'correct', scoreCorrect: 4, scoreIncorrect: 1, text: 'Double-checking Fill in the blank…', aiMs: 5200, avgMs: 7400, qDone: 4, startedAt: Date.now() - 5200 }
          });
        } },
        storage: { onChanged: { addListener() {}, removeListener() {} } }
      };
    });
    await pop.setContent(fs.readFileSync(path.join(ROOT, 'popup.html'), 'utf8'));
    await pop.addScriptTag({ path: path.join(ROOT, 'shared/providers.js') });
    await pop.addScriptTag({ path: path.join(ROOT, 'popup.js') });
    await pop.waitForTimeout(450);
    const popH = await pop.evaluate(() => document.body.scrollHeight);
    await pop.setViewportSize({ width: 372, height: popH });
    assert.equal(await pop.locator('#liveScore').textContent(), '✓ 4 · ✗ 1');
    await pop.screenshot({ path: path.join(outDir, 'popup-score.png') });
    console.log('PASS: live score dedup/reset, draggable HUD, viewport clamping, dblclick reset, popup score chip');
  } finally {
    await b.close();
  }
})().catch((err) => { console.error(err); process.exit(1); });
