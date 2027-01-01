// Exhaustive real-browser Reorder perfection E2E matrix exercising real
// quiz-content.js + shared/parser.js + background.js CDP drag/submit pipeline.
// Zero external network calls, zero source-file edits.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { chromium, findPlaywrightChromium } = require('./_playwright.cjs');

const root = path.join(__dirname, '..');
const parserSrc = fs.readFileSync(path.join(root, 'shared/parser.js'), 'utf8');
const quizSrc = fs.readFileSync(path.join(root, 'quiz-content.js'), 'utf8');

function createWorker(page, cdp, opts = {}) {
  const settings = {
    enabled: true,
    provider: 'chatgpt',
    mode: 'auto-chatgpt',
    autoCopy: false,
    autoSubmit: !!opts.autoSubmit,
    autoNext: false,
    delaySec: 0
  };
  const event = { addListener() {}, removeListener() {} };
  const tab = { id: 1, url: page.url() || 'https://quiz.g3q.ai/practice-quiz', status: 'complete' };
  const chrome = {
    runtime: { id: 'test', onMessage: event },
    storage: { local: { get: (_, cb) => queueMicrotask(() => cb({ g3qBridgeSettings: settings })) } },
    commands: { onCommand: event },
    tabs: {
      onUpdated: event,
      onActivated: event,
      onRemoved: event,
      get: async () => tab,
      query: async () => [tab],
      sendMessage: async (_tid, msg) => {
        if (msg?.type === 'GET_CURRENT_QUESTION') {
          return page.evaluate((afterFill) => {
            const card = document.querySelector('[data-quiz-question-card]');
            const ids = card ? [...card.querySelectorAll('li[data-item-id]')].map((li) => li.dataset.itemId) : [];
            return {
              question: {
                pageId: 1,
                signature: window.__sig || 'sig',
                type: 'Reorder',
                prompt: 'Arrange',
                itemIds: ids
              },
              unsafeSubmit: false,
              unsafeChoice: false,
              submitMoved: false,
              liveOrder: afterFill ? ids : undefined
            };
          }, !!msg.afterFill);
        }
        return {};
      }
    },
    debugger: {
      onDetach: event,
      attach: async () => {},
      detach: async () => {},
      sendCommand: (_t, method, args) => cdp.send(method, args)
    },
    scripting: {
      executeScript: async ({ func, args }) => {
        const handle = await page.evaluateHandle(`(${func})`);
        try {
          return [{ result: await handle.evaluate((fn, params) => fn(...params), args) }];
        } finally {
          await handle.dispose();
        }
      }
    }
  };
  const worker = vm.createContext({
    chrome,
    console,
    URL,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval
  });
  worker.self = worker;
  worker.importScripts = (...files) => files.forEach((file) => {
    vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), worker, { filename: file });
  });
  worker.importScripts('background.js');
  return worker;
}

function loadParser() {
  const ctx = { console };
  ctx.self = ctx;
  ctx.window = ctx;
  vm.runInNewContext(parserSrc, ctx, { filename: 'shared/parser.js' });
  return ctx.G3QBridgeParser;
}

function buildLayoutHtml(kind, items, sig = 'sig') {
  const rows = items.map(({ id, label }, idx) => {
    const attrs = kind === 'html5'
      ? ` draggable="true"`
      : (kind === 'keyboard' ? ` tabindex="0" role="button" aria-roledescription="sortable" aria-grabbed="false"` : '');
    const handle = kind === 'handle'
      ? '<span class="grip" data-drag-handle aria-label="Drag handle">⋮</span>'
      : `<span class="badge">${idx + 1}</span>`;
    return `<li data-item-id="${id}"${attrs}>${handle}<span class="label">${label}</span></li>`;
  }).join('');

  const itemCss = kind === 'tall'
    ? 'padding: 16px 14px; line-height: 1.45;'
    : 'padding: 12px 14px;';
  const listGap = kind === 'gap' ? '22px' : '12px';
  const bodyPad = kind === 'scroll' ? '40px 16px 220px' : '40px 24px';

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; }
  body { margin: 0; padding: ${bodyPad}; font-family: sans-serif; user-select: none; }
  [data-quiz-question-card] { max-width: 520px; margin: 0 auto; border: 1px solid #cbd5e1; border-radius: 12px; padding: 20px; }
  h2 { margin: 0 0 14px; font-size: 16px; }
  ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: ${listGap}; }
  li { display: flex; align-items: center; gap: 10px; border: 1px solid #94a3b8; border-radius: 8px; background: #fff; cursor: grab; transition: transform 80ms ease; ${itemCss} }
  li[aria-grabbed="true"] { border-color: #2563eb; background: #eff6ff; }
  .grip, .badge { display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; flex-shrink: 0; color: #475569; }
  .label { flex: 1; font-size: 14px; }
  button.submit { margin-top: 16px; padding: 10px 18px; }
</style>
</head>
<body>
  <header>Question 1/10</header>
  <div data-quiz-question-card>
    <h2>Arrange the items (${kind})</h2>
    <ul id="list">${rows}</ul>
    <button class="submit" type="button">Submit</button>
  </div>
  <script>
    (() => {
      window.__sig = ${JSON.stringify(sig)};
      window.__submittedOrder = null;
      window.__submitCount = 0;
      const kind = ${JSON.stringify(kind)};
      const list = document.getElementById('list');
      const getItems = () => [...list.querySelectorAll('li[data-item-id]')];
      window.__resetOrder = (ids) => {
        window.__submittedOrder = null;
        window.__submitCount = 0;
        const map = new Map(getItems().map((el) => [el.dataset.itemId, el]));
        for (const id of ids) list.appendChild(map.get(id));
      };
      document.querySelector('button.submit').addEventListener('click', () => {
        window.__submitCount++;
        window.__submittedOrder = getItems().map((el) => el.dataset.itemId);
        const res = document.createElement('p');
        res.textContent = 'Correct!';
        document.querySelector('[data-quiz-question-card]').appendChild(res);
      });

      const commitMove = (fromIdx, toIdx) => {
        if (toIdx < 0 || toIdx === fromIdx) return;
        const items = getItems();
        const [moved] = items.splice(fromIdx, 1);
        items.splice(toIdx, 0, moved);
        if (kind === 'delayed') {
          setTimeout(() => { for (const el of items) list.appendChild(el); }, 100);
        } else {
          for (const el of items) list.appendChild(el);
        }
      };

      if (kind === 'html5') {
        let dragEl = null;
        list.addEventListener('dragstart', (e) => {
          dragEl = e.target.closest('li[data-item-id]');
          if (dragEl && e.dataTransfer) e.dataTransfer.setData('text/plain', dragEl.dataset.itemId);
        });
        list.addEventListener('dragover', (e) => {
          if (dragEl) e.preventDefault();
        });
        list.addEventListener('drop', (e) => {
          if (!dragEl) return;
          e.preventDefault();
          const target = e.target.closest('li[data-item-id]');
          const items = getItems();
          const fromIdx = items.indexOf(dragEl);
          const toIdx = target ? items.indexOf(target) : -1;
          dragEl = null;
          commitMove(fromIdx, toIdx);
        });
        return;
      }

      if (kind === 'keyboard') {
        let grabbed = null;
        list.addEventListener('keydown', (e) => {
          const li = e.target.closest('li[data-item-id]');
          if (!li) return;
          if (e.key === ' ' || e.key === 'Enter') {
            e.preventDefault();
            if (grabbed === li) {
              li.setAttribute('aria-grabbed', 'false');
              grabbed = null;
            } else {
              if (grabbed) grabbed.setAttribute('aria-grabbed', 'false');
              grabbed = li;
              li.setAttribute('aria-grabbed', 'true');
            }
          } else if (grabbed && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
            e.preventDefault();
            const items = getItems();
            const fromIdx = items.indexOf(grabbed);
            const toIdx = e.key === 'ArrowUp' ? Math.max(0, fromIdx - 1) : Math.min(items.length - 1, fromIdx + 1);
            commitMove(fromIdx, toIdx);
            grabbed.focus();
          }
        });
        return;
      }

      let drag = null;
      list.addEventListener('pointerdown', (e) => {
        const li = e.target.closest('li[data-item-id]');
        if (!li) return;
        if (kind === 'handle' && !e.target.closest('[data-drag-handle]')) return;
        const items = getItems();
        drag = { li, fromIdx: items.indexOf(li), rects: items.map((el) => el.getBoundingClientRect()) };
      });
      document.addEventListener('pointerup', (e) => {
        if (!drag) return;
        const { fromIdx, rects } = drag;
        drag = null;
        const y = e.clientY;
        let toIdx = -1;
        if (kind === 'gap') {
          // Only accept outer-edge / inter-item gap drops; reject drops inside card bounds.
          if (y < rects[0].top) toIdx = 0;
          else if (y > rects[rects.length - 1].bottom) toIdx = rects.length - 1;
          else {
            for (let i = 0; i < rects.length - 1; i++) {
              if (y > rects[i].bottom && y < rects[i + 1].top) {
                toIdx = fromIdx > i ? i + 1 : i;
                break;
              }
            }
          }
        } else {
          for (let i = 0; i < rects.length; i++) {
            if (y >= rects[i].top - 6 && y <= rects[i].bottom + 6) { toIdx = i; break; }
          }
          if (toIdx < 0) {
            if (y < rects[0].top) toIdx = 0;
            else if (y > rects[rects.length - 1].bottom) toIdx = rects.length - 1;
          }
        }
        commitMove(fromIdx, toIdx);
      });
    })();
  </script>
</body>
</html>`;
}

(async () => {
  const startedAt = Date.now();
  const P = loadParser();
  const browser = await chromium.launch({ executablePath: findPlaywrightChromium() });
  const pageErrors = [];
  const consoleErrors = [];

  try {
    // 1. DOM Badge-Stripping Matrix (real quiz-content.js + shared/parser.js)
    let badgePassed = 0;
    {
      const ctx = await browser.newContext();
      const page = await ctx.newPage();
      page.on('pageerror', (e) => pageErrors.push('BADGE: ' + e.message));
      const badgeCases = [
        {
          name: 'Q7/10 G20 unstyled trailing badges',
          html: '<ul><li data-item-id="a"><span>The African Union received a permanent seat in the G20.</span><span>1</span></li><li data-item-id="b"><span>India assumed the G20 presidency and began global leadership.</span><span>2</span></li><li data-item-id="c"><span>This step increased the representation of 55 African countries on the global stage.</span><span>3</span></li><li data-item-id="d"><span>India presented a historic proposal to make the African Union a member.</span><span>4</span></li></ul>',
          expected: [
            'The African Union received a permanent seat in the G20.',
            'India assumed the G20 presidency and began global leadership.',
            'This step increased the representation of 55 African countries on the global stage.',
            'India presented a historic proposal to make the African Union a member.'
          ],
          checkNoTrailBadge: true
        },
        {
          name: 'Mixed tough endings (Phase 2./Article 21./FY26./Vision-2047./Rs. 50.)',
          html: '<ul><li data-item-id="a"><span>Phase 2.</span><span>1</span></li><li data-item-id="b"><span>Article 21.</span><span>2</span></li><li data-item-id="c"><span>FY26.</span><span>3</span></li><li data-item-id="d"><span>Vision-2047.</span><span>4</span></li><li data-item-id="e"><span>Rs. 50.</span><span>5</span></li><li data-item-id="f"><span>Global rollout began.</span><span>6</span></li></ul>',
          expected: ['Phase 2.', 'Article 21.', 'FY26.', 'Vision-2047.', 'Rs. 50.', 'Global rollout began.']
        },
        {
          name: 'Standalone years 2025..2028',
          html: '<ul><li data-item-id="a"><span>2025.</span><span>1</span></li><li data-item-id="b"><span>2026.</span><span>2</span></li><li data-item-id="c"><span>2027.</span><span>3</span></li><li data-item-id="d"><span>2028.</span><span>4</span></li></ul>',
          expected: ['2025.', '2026.', '2027.', '2028.']
        },
        {
          name: 'Gujarati trailing badges G20. ૧',
          html: '<ul><li data-item-id="a"><span>G20.</span><span>૧</span></li><li data-item-id="b"><span>તબક્કો ૨.</span><span>૨</span></li><li data-item-id="c"><span>સફળ રહ્યું.</span><span>૩</span></li></ul>',
          expected: ['G20.', 'તબક્કો ૨.', 'સફળ રહ્યું.']
        },
        {
          name: 'Unstyled leading 1. before 2026 saw reforms. / 5G launched.',
          html: '<ul><li data-item-id="a"><span>1.</span><span>2026 saw reforms.</span></li><li data-item-id="b"><span>2.</span><span>5G launched.</span></li><li data-item-id="c"><span>3.</span><span>Exports rose.</span></li></ul>',
          expected: ['2026 saw reforms.', '5G launched.', 'Exports rose.']
        },
        {
          name: 'Preserves single-row split decimal Value is 3. 14',
          html: '<ul><li data-item-id="a"><span>Value is 3.</span><span>14</span></li><li data-item-id="b"><span>Next step.</span><span>2</span></li></ul>',
          expected: ['Value is 3. 14', 'Next step. 2']
        },
        {
          name: 'Preserves all-row split decimals Approx 3. 1 / Approx 2. 2',
          html: '<ul><li data-item-id="a"><span>Approx 3.</span><span>1</span></li><li data-item-id="b"><span>Approx 2.</span><span>2</span></li></ul>',
          expected: ['Approx 3. 1', 'Approx 2. 2']
        },
        {
          name: 'Preserves duplicate stems Phase 1 / Phase 2',
          html: '<ul><li data-item-id="a"><span>Phase</span><span>1</span></li><li data-item-id="b"><span>Phase</span><span>2</span></li></ul>',
          expected: ['Phase 1', 'Phase 2']
        }
      ];

      for (const tc of badgeCases) {
        await page.setContent(`<!doctype html><html><body><header>Question 7/10</header><div data-quiz-question-card><p>Arrange in chronological order.</p>${tc.html}<button>Submit</button></div></body></html>`);
        await page.evaluate(() => {
          window.chrome = {
            runtime: { id: 'ext1', lastError: null, sendMessage: () => Promise.resolve({ ok: true }), onMessage: { addListener: (fn) => { window.__fn = fn; } } },
            storage: { local: { get: (_k, cb) => cb({ g3qBridgeSettings: { enabled: false, mode: 'auto-chatgpt', provider: 'chatgpt' } }), set() {} } }
          };
        });
        await page.addScriptTag({ content: parserSrc });
        await page.addScriptTag({ content: quizSrc });
        const res = await page.evaluate(async () => {
          const got = await new Promise((r) => window.__fn({ type: 'GET_CURRENT_QUESTION' }, { id: 'ext1' }, r));
          return { items: got?.question?.items || [], prompt: got?.question?.prompt || '' };
        });
        assert.deepEqual(res.items, tc.expected, `[BADGE] ${tc.name}`);
        if (tc.checkNoTrailBadge) {
          for (const line of res.prompt.split('\n').filter((l) => /^\d+\.\s/.test(l))) {
            assert.equal(/\.\s+[1-4]\s*$/.test(line), false, `Trailing badge leaked in prompt: ${line}`);
          }
        }
        badgePassed++;
      }
      await ctx.close();
      console.log(`PASS badge-matrix: ${badgePassed}/${badgeCases.length}`);
    }

    // 2. All 24 four-item real CDP drag permutations (reusing one page & worker)
    let permsPassed = 0;
    {
      const ctx = await browser.newContext({ viewport: { width: 800, height: 640 } });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => pageErrors.push('PERM24: ' + e.message));
      page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push('PERM24: ' + m.text()); });
      const cdp = await ctx.newCDPSession(page);
      const baseItems = [
        { id: 'i1', label: 'So far, 256 projects are approved.' },
        { id: 'i2', label: 'Infrastructure development is planned under PM Gati Shakti.' },
        { id: 'i3', label: 'Approved projects play an important role in infrastructure development.' },
        { id: 'i4', label: "This development speeds up the country's progress." }
      ];
      await page.setContent(buildLayoutHtml('edge', baseItems));
      const worker = createWorker(page, cdp, { autoSubmit: true });
      const perms = (a) => a.length <= 1 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map((p) => [x, ...p]));
      const all24 = perms([1, 2, 3, 4]);
      for (const orderNumbers of all24) {
        const targetIds = orderNumbers.map((n) => `i${n}`);
        await page.evaluate((ids) => {
          window.__resetOrder(ids);
          window.__sig = 'perm-' + Math.random();
          document.querySelectorAll('[data-quiz-question-card] p').forEach((p) => p.remove());
        }, ['i1', 'i2', 'i3', 'i4']);
        const sig = await page.evaluate(() => window.__sig);
        const question = { pageId: 1, signature: sig, type: 'Reorder', prompt: 'Arrange', itemIds: ['i1', 'i2', 'i3', 'i4'] };
        const parsed = { type: 'order', orderNumbers, orderedIds: targetIds };
        const runId = vm.runInContext('autoRunId', worker);
        await worker.applyParsedAnswer(1, question, parsed, Date.now(), false, runId, 0);
        const domOrder = await page.evaluate(() => [...document.querySelectorAll('li[data-item-id]')].map((el) => el.dataset.itemId));
        const sub = await page.evaluate(() => ({ order: window.__submittedOrder, count: window.__submitCount }));
        assert.deepEqual(domOrder, targetIds, `perm24 DOM mismatch for ${orderNumbers.join('->')}`);
        assert.deepEqual(sub.order, targetIds, `perm24 submitted wrong order for ${orderNumbers.join('->')}`);
        assert.equal(sub.count, 1, `perm24 duplicate submit for ${orderNumbers.join('->')}`);
        permsPassed++;
      }
      await ctx.close();
      console.log(`PASS drag-permutations-24: ${permsPassed}/24 (incl. 2->1->3->4, 1->2->3->4, 4->3->2->1, 4->2->3->1)`);
    }

    // 3. Real-World Layout & Interaction Torture Matrix
    let torturePassed = 0;
    const tortureCases = [
      {
        name: 'tall-wrapping',
        kind: 'tall',
        viewport: { width: 520, height: 720 },
        items: [
          { id: 'i1', label: 'The African Union received a permanent seat in the G20 summit after unanimous member consensus across participating delegations.' },
          { id: 'i2', label: 'India assumed the G20 presidency and launched inclusive global development consultations.' },
          { id: 'i3', label: 'This historic step increased the representation of 55 African countries on the global diplomatic stage.' },
          { id: 'i4', label: 'India formally presented the historic proposal to invite the African Union as a permanent member.' }
        ],
        orderNumbers: [4, 2, 3, 1]
      },
      {
        name: 'five-item',
        kind: 'edge',
        viewport: { width: 800, height: 720 },
        items: [1, 2, 3, 4, 5].map((n) => ({ id: `i${n}`, label: `Milestone stage ${n} in the national mission.` })),
        orderNumbers: [3, 5, 1, 4, 2]
      },
      {
        name: 'narrow-scrollable',
        kind: 'scroll',
        viewport: { width: 420, height: 300 },
        items: [1, 2, 3, 4].map((n) => ({ id: `i${n}`, label: `Scrollable step ${n} with extra detail to make cards taller.` })),
        orderNumbers: [4, 3, 2, 1]
      },
      {
        name: 'delayed-animated-commit',
        kind: 'delayed',
        viewport: { width: 800, height: 640 },
        items: [1, 2, 3, 4].map((n) => ({ id: `i${n}`, label: `Animated step ${n}` })),
        orderNumbers: [2, 1, 3, 4]
      },
      {
        name: 'handle-only',
        kind: 'handle',
        viewport: { width: 800, height: 640 },
        items: [1, 2, 3, 4].map((n) => ({ id: `i${n}`, label: `Handle step ${n}` })),
        orderNumbers: [3, 1, 4, 2]
      },
      {
        name: 'html5-drag-event',
        kind: 'html5',
        viewport: { width: 800, height: 640 },
        items: [1, 2, 3, 4].map((n) => ({ id: `i${n}`, label: `HTML5 step ${n}` })),
        orderNumbers: [4, 3, 2, 1]
      },
      {
        name: 'aria-keyboard',
        kind: 'keyboard',
        viewport: { width: 800, height: 640 },
        items: [1, 2, 3, 4].map((n) => ({ id: `i${n}`, label: `Keyboard step ${n}` })),
        orderNumbers: [3, 1, 4, 2]
      },
      {
        name: 'gap-outer-edge',
        kind: 'gap',
        viewport: { width: 800, height: 640 },
        items: [1, 2, 3, 4].map((n) => ({ id: `i${n}`, label: `Gap-drop step ${n}` })),
        orderNumbers: [4, 3, 2, 1]
      }
    ];
    for (const tc of tortureCases) {
      const ctx = await browser.newContext({ viewport: tc.viewport });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => pageErrors.push(`${tc.name}: ${e.message}`));
      page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(`${tc.name}: ${m.text()}`); });
      const cdp = await ctx.newCDPSession(page);
      const sig = `torture-${tc.name}`;
      await page.setContent(buildLayoutHtml(tc.kind, tc.items, sig));
      await page.evaluate(() => {
        window.attempts = 0;
        document.addEventListener('pointerdown', e => {
          if (e.target.closest('li[data-item-id]')) window.attempts++;
        });
      });
      const worker = createWorker(page, cdp, { autoSubmit: true });
      const targetIds = tc.orderNumbers.map((n) => `i${n}`);
      const question = { pageId: 1, signature: sig, type: 'Reorder', prompt: 'Arrange', itemIds: tc.items.map((x) => x.id) };
      const parsed = { type: 'order', orderNumbers: tc.orderNumbers, orderedIds: targetIds };
      const runId = vm.runInContext('autoRunId', worker);
      await worker.applyParsedAnswer(1, question, parsed, Date.now(), false, runId, 0);
      const sub = await page.evaluate(() => ({ order: window.__submittedOrder, count: window.__submitCount }));
      assert.deepEqual(sub.order, targetIds, `[TORTURE] ${tc.name} wrong submitted order`);
      assert.equal(sub.count, 1, `[TORTURE] ${tc.name} expected exactly 1 submit`);
      if (['html5', 'keyboard'].includes(tc.kind)) {
        assert(await page.evaluate(() => window.attempts) <= tc.items.length - 1,
          'Do not exhaust pointer strategies on every explicitly sortable row');
      }
      torturePassed++;
      console.log(`PASS torture-${tc.name}: ${sub.order.join(' -> ')}`);
      await ctx.close();
    }
    console.log(`PASS layout-torture-matrix: ${torturePassed}/${tortureCases.length}`);

    // 4. Parser-to-Drag End-to-End Spot Checks
    let p2dPassed = 0;
    {
      const ctx = await browser.newContext({ viewport: { width: 800, height: 640 } });
      const page = await ctx.newPage();
      page.on('pageerror', (e) => pageErrors.push('P2D: ' + e.message));
      const cdp = await ctx.newCDPSession(page);
      const items = [
        { id: 'i1', label: 'So far, 256 projects are approved.' },
        { id: 'i2', label: 'Infrastructure development is planned under PM Gati Shakti.' },
        { id: 'i3', label: 'Approved projects play an important role in infrastructure development.' },
        { id: 'i4', label: "This development speeds up the country's progress." }
      ];
      await page.setContent(buildLayoutHtml('edge', items));
      const worker = createWorker(page, cdp, { autoSubmit: true });
      const p2dCases = [
        { reply: '2 -> 1 -> 3 -> 4,,', expect: [2, 1, 3, 4] },
        { reply: 'Answer: (2) -> (1) -> (3) -> (4)', expect: [2, 1, 3, 4] },
        { reply: '[2] -> [1] -> [3] -> [4] [1]', expect: [2, 1, 3, 4] },
        { reply: 'Step 2 -> Step 1 -> Step 3 -> Step 4', expect: [2, 1, 3, 4] },
        { reply: '4 \u2212 3 \u2212 2 \u2212 1', expect: [4, 3, 2, 1] },
        { reply: '૨ -> ૧ -> ૩ -> ૪', expect: [2, 1, 3, 4] }
      ];
      for (const pc of p2dCases) {
        await page.evaluate((ids) => {
          window.__resetOrder(ids);
          window.__sig = 'p2d-' + Math.random();
          document.querySelectorAll('[data-quiz-question-card] p').forEach((p) => p.remove());
        }, ['i1', 'i2', 'i3', 'i4']);
        const sig = await page.evaluate(() => window.__sig);
        const question = { pageId: 1, signature: sig, type: 'Reorder', prompt: 'Arrange', items: items.map((x) => x.label), itemIds: items.map((x) => x.id) };
        const parsed = P.parseAnswer(question, pc.reply);
        assert.deepEqual(Array.from(parsed.orderNumbers), pc.expect, `[P2D] parse mismatch for ${pc.reply}`);
        const runId = vm.runInContext('autoRunId', worker);
        await worker.applyParsedAnswer(1, question, parsed, Date.now(), false, runId, 0);
        const sub = await page.evaluate(() => ({ order: window.__submittedOrder, count: window.__submitCount }));
        assert.deepEqual(sub.order, pc.expect.map((n) => `i${n}`), `[P2D] drag mismatch for ${pc.reply}`);
        assert.equal(sub.count, 1, `[P2D] duplicate submit for ${pc.reply}`);
        p2dPassed++;
      }
      await ctx.close();
      console.log(`PASS parser-to-drag-e2e: ${p2dPassed}/${p2dCases.length}`);
    }

    assert.deepEqual(pageErrors, [], `Unexpected pageErrors: ${JSON.stringify(pageErrors)}`);
    assert.deepEqual(consoleErrors, [], `Unexpected consoleErrors: ${JSON.stringify(consoleErrors)}`);
    console.log(`REORDER PERFECTION E2E PASSED (elapsedMs=${Date.now() - startedAt}, pageErrors=0, consoleErrors=0)`);
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error('REORDER PERFECTION E2E FAILED:', e);
  process.exit(1);
});
