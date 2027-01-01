// E2E reorder drag matrix exercising real background.js reorder logic
// (getReorderIds, getReorderDragCoords, waitReorderChange, cdpDrag, applyParsedAnswer)
// over CDP against 3 realistic drag layouts: edge, overshoot, and handle.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { chromium, findPlaywrightChromium } = require('./_playwright.cjs');

const root = path.join(__dirname, '..');

function buildReorderFixtureHtml(mode, items) {
  const rows = items.map(({ id, label }, idx) => {
    const handle = mode === 'handle'
      ? '<span class="grip" data-drag-handle aria-label="Drag handle">⋮</span>'
      : '<span class="index">' + (idx + 1) + '</span>';
    return `<li data-item-id="${id}">${handle}<span class="label">${label}</span></li>`;
  }).join('');

  return `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; }
  body { margin: 0; padding: 64px 24px; font-family: sans-serif; user-select: none; }
  [data-quiz-question-card] { max-width: 520px; margin: 0 auto; border: 1px solid #cbd5e1; border-radius: 12px; padding: 24px; }
  h2 { margin: 0 0 16px; font-size: 18px; }
  ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 16px; }
  li { display: flex; align-items: center; gap: 12px; padding: 14px 16px; border: 1px solid #94a3b8; border-radius: 8px; background: #fff; cursor: grab; }
  .grip { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; font-size: 18px; cursor: grab; color: #475569; flex-shrink: 0; }
  .index { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; font-size: 13px; font-weight: 600; color: #475569; flex-shrink: 0; }
  .label { flex: 1; }
  button.submit { margin-top: 16px; padding: 8px 16px; }
</style>
</head>
<body>
  <div data-quiz-question-card>
    <h2>Arrange the steps (${mode} layout)</h2>
    <ul id="list">${rows}</ul>
    <button class="submit" type="button">Submit</button>
  </div>
  <script>
    (() => {
      const mode = ${JSON.stringify(mode)};
      const list = document.getElementById('list');
      const stats = {
        mode,
        pointerDowns: 0,
        bodyDownsIgnored: 0,
        insideEdgeDropsIgnored: 0,
        commits: 0
      };
      window.__dragStats = stats;

      let drag = null;
      const getItems = () => [...list.querySelectorAll('li[data-item-id]')];

      list.addEventListener('pointerdown', (e) => {
        const li = e.target.closest('li[data-item-id]');
        if (!li) return;
        stats.pointerDowns++;
        if (mode === 'handle') {
          const onHandle = !!e.target.closest('[data-drag-handle]');
          if (!onHandle) {
            stats.bodyDownsIgnored++;
            return;
          }
        }
        const items = getItems();
        drag = {
          li,
          fromIdx: items.indexOf(li),
          rects: items.map((el) => el.getBoundingClientRect())
        };
      });

      document.addEventListener('pointerup', (e) => {
        if (!drag) return;
        const { li, fromIdx, rects } = drag;
        drag = null;

        const items = getItems();
        const y = e.clientY;
        let toIdx = -1;

        if (mode === 'overshoot') {
          // Ignore drops that remain inside any item's vertical bounds;
          // only commit when pointer crosses cleanly past an outer edge.
          if (y < rects[0].top) {
            toIdx = 0;
          } else if (y > rects[rects.length - 1].bottom) {
            toIdx = items.length - 1;
          } else {
            for (let i = 0; i < rects.length - 1; i++) {
              if (y > rects[i].bottom && y < rects[i + 1].top) {
                toIdx = fromIdx > i ? i + 1 : i;
                break;
              }
            }
          }
          if (toIdx < 0 || toIdx === fromIdx) {
            stats.insideEdgeDropsIgnored++;
            return;
          }
        } else {
          // Standard edge/handle drop: resolve target slot from pointer Y.
          for (let i = 0; i < rects.length; i++) {
            if (y >= rects[i].top - 6 && y <= rects[i].bottom + 6) {
              toIdx = i;
              break;
            }
          }
          if (toIdx < 0) {
            if (y < rects[0].top) toIdx = 0;
            else if (y > rects[rects.length - 1].bottom) toIdx = items.length - 1;
          }
          if (toIdx < 0 || toIdx === fromIdx) return;
        }

        const next = [...items];
        const [moved] = next.splice(fromIdx, 1);
        next.splice(toIdx, 0, moved);
        for (const el of next) list.appendChild(el);
        stats.commits++;
      });
    })();
  </script>
</body>
</html>`;
}

function createBackgroundWorker(page, cdpSession, autoSubmit = false) {
  const settings = {
    enabled: true,
    provider: 'chatgpt',
    mode: 'auto-chatgpt',
    autoCopy: false,
    autoSubmit,
    autoNext: false,
    delaySec: 0
  };
  const event = { addListener() {}, removeListener() {} };
  const tab = { id: 1, url: page.url(), status: 'complete' };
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
      sendMessage: async (_, msg) => msg.type === 'GET_CURRENT_QUESTION'
        ? page.evaluate(message => new Promise(resolve => window.receive(message, { id: 'test' }, resolve)), msg)
        : {}
    },
    debugger: {
      onDetach: event,
      attach: async () => {},
      detach: async () => {},
      sendCommand: (_target, method, args) => cdpSession.send(method, args)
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

const CASES = [
  {
    mode: 'edge',
    items: [
      { id: 'i1', label: 'Step 1' },
      { id: 'i2', label: 'Step 2' },
      { id: 'i3', label: 'Step 3' },
      { id: 'i4', label: 'Step 4' }
    ],
    targetIds: ['i4', 'i2', 'i1', 'i3'],
    orderNumbers: [4, 2, 1, 3],
    verifyStats(stats) {
      assert(stats.commits >= 1, 'edge layout should commit at least one drag');
    }
  },
  {
    mode: 'overshoot',
    items: [
      { id: 'i1', label: 'Step 1' },
      { id: 'i2', label: 'Step 2' },
      { id: 'i3', label: 'Step 3' },
      { id: 'i4', label: 'Step 4' }
    ],
    targetIds: ['i3', 'i4', 'i1', 'i2'],
    orderNumbers: [3, 4, 1, 2],
    verifyStats(stats) {
      assert(stats.insideEdgeDropsIgnored >= 1, 'overshoot layout fixture must reject inside-edge drops');
      assert(stats.commits >= 1, 'overshoot layout should recover and commit');
    }
  },
  {
    mode: 'handle',
    items: [
      { id: 'i1', label: 'Step 1' },
      { id: 'i2', label: 'Step 2' },
      { id: 'i3', label: 'Step 3' },
      { id: 'i4', label: 'Step 4' }
    ],
    targetIds: ['i4', 'i1', 'i3', 'i2'],
    orderNumbers: [4, 1, 3, 2],
    verifyStats(stats) {
      assert.equal(stats.bodyDownsIgnored, 0, 'handle layout should target grip handle directly without wasted body drags');
      assert(stats.commits >= 1, 'handle layout should commit via grip handle');
    }
  }
];

async function runCase(browser, testCase) {
  const context = await browser.newContext({ viewport: { width: 800, height: 600 } });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (err) => errors.push(err.message));
  try {
    const cdp = await context.newCDPSession(page);
    await page.setContent(buildReorderFixtureHtml(testCase.mode, testCase.items));
    const worker = createBackgroundWorker(page, cdp);

    const question = {
      pageId: null,
      signature: `reorder-${testCase.mode}-test`,
      type: 'Reorder',
      prompt: `Arrange the steps (${testCase.mode} layout)`,
      itemIds: testCase.items.map((i) => i.id)
    };
    const parsed = {
      type: 'order',
      orderedIds: testCase.targetIds,
      orderNumbers: testCase.orderNumbers
    };
    const runId = vm.runInContext('autoRunId', worker);
    await worker.applyParsedAnswer(1, question, parsed, Date.now(), false, runId, 0);

    const actualIds = await page.evaluate(() =>
      [...document.querySelectorAll('[data-quiz-question-card] li[data-item-id]')].map((li) => li.dataset.itemId)
    );
    const stats = await page.evaluate(() => window.__dragStats);
    assert.deepEqual(actualIds, testCase.targetIds, `[${testCase.mode}] unexpected final order`);
    testCase.verifyStats(stats);
    assert.deepEqual(errors, [], `[${testCase.mode}] unexpected page errors`);
    console.log(`PASS reorder-${testCase.mode}:`, actualIds.join(' -> '), JSON.stringify(stats));
  } finally {
    await context.close();
  }
}

// Round-trip the actual prompt, strict parser, CDP drags and order read at click time.
// IDs intentionally have no numeric relation to their position in the prompt.
const journey = [
  { id: 'g9', label: 'So far, 256 projects are approved.' },
  { id: 'f7', label: 'Infrastructure development is planned under PM Gati Shakti.' },
  { id: 'k1', label: 'Approved projects play an important role in infrastructure development.' },
  { id: 'c2', label: "This development speeds up the country's progress." }
];
async function runJourney(browser, order, index) {
  const mode = index % 3 === 0 ? 'handle' : 'edge';
  const width = index % 2 ? 900 : 375;
  const context = await browser.newContext({ viewport: { width, height: 850 } });
  try {
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await page.setContent(buildReorderFixtureHtml(mode, journey));
    await page.evaluate(hidden => {
      document.querySelector('h2').textContent = 'Arrange the journey from approved projects to progress under PM Gati Shakti in the correct order.';
      const list = document.querySelector('#list');
      if (hidden) {
        const clone = list.cloneNode(true);
        clone.removeAttribute('id');
        if (hidden === 'aria') {
          clone.setAttribute('aria-hidden', 'true');
          clone.style.cssText = 'position:absolute; left:-2500px; width:300px';
        } else {
          clone.style.display = 'none';
        }
        list.before(clone);
      }
      window.submissions = [];
      document.querySelector('.submit').onclick = () => {
        submissions.push([...list.children].map(row => row.dataset.itemId));
      };
      window.chrome.runtime = {
        id: 'test', onMessage: { addListener(fn) { window.receive = fn; } },
        sendMessage: async msg => { if (msg.type === 'NEW_QUESTION') window.question = msg.question; }
      };
      window.chrome.storage = { local: { get: (_, cb) => cb({ g3qBridgeSettings: { autoCopy: false } }) } };
    }, index % 4 === 2 ? 'display' : index % 4 === 1 ? 'aria' : null);
    for (const file of ['shared/parser.js', 'quiz-content.js']) await page.addScriptTag({ path: path.join(root, file) });
    await page.waitForFunction(() => !!window.question);
    const question = await page.evaluate(() => window.question);
    assert.deepEqual(question.items, journey.map(item => item.label));
    const worker = createBackgroundWorker(page, cdp, true);
    await vm.runInContext('settingsReady', worker);
    const answer = (index % 2 && order.join('') !== '2134'
      ? order.map(n => '(' + n + ')').join(' -> ')
      : order.join(' -> ')) + (order.join('') === '2134' ? ',,' : '');
    const parsed = worker.G3QBridgeParser.parseAnswer(question, answer, { strictAuto: true });
    const expected = order.map(n => journey[n - 1].id);
    assert.deepEqual([...parsed.orderedIds], expected);
    await worker.applyParsedAnswer(1, question, parsed, Date.now(), true, vm.runInContext('autoRunId', worker), 0);
    assert.deepEqual(await page.evaluate(() => window.submissions), [expected], 'Exact order submitted once');
    if (order.join('') === '2134') {
      // Keep DOM order unchanged while CSS reverses or overlaps the visible rows.
      const readings = await page.evaluate(() => {
        const list = document.querySelector('#list');
        function read() {
          let ids;
          window.receive({ type: 'GET_CURRENT_QUESTION', afterFill: true }, { id: 'test' },
            reply => { ids = reply.liveOrder; });
          return ids;
        }
        list.style.flexDirection = 'column-reverse';
        const reversed = read();
        list.style.flexDirection = 'column';
        list.children[1].style.transform = 'translateY(-32px)';
        const overlapping = read();
        list.children[1].style.transform = '';
        return [reversed, overlapping, read()];
      });
      assert.deepEqual(readings, [undefined, undefined, expected], 'Only a settled visible order is verifiable');
    }
    console.log('PASS journey', answer, mode, width);
  } finally {
    await context.close();
  }
}

(async () => {
  const browser = await chromium.launch({ executablePath: findPlaywrightChromium() });
  try {
    const permutations = (a) => a.length <= 1 ? [a] : a.flatMap((x, i) =>
      permutations([...a.slice(0, i), ...a.slice(i + 1)]).map((p) => [x, ...p]));
    const orders = permutations([1, 2, 3, 4]);
    // 1. Exhaustive mathematical proof across all 24 four-item orders + 1-drag verification
    {
      const context = await browser.newContext();
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      const worker = createBackgroundWorker(page, cdp);
      const all24 = orders.map(order => order.map(n => 'i' + n));
      let totalDrags = 0;
      for (const want of all24) {
        const cur = ['i1', 'i2', 'i3', 'i4'];
        const rank = new Map(want.map((id, idx) => [id, idx]));
        const anchored = worker.computeReorderAnchorIds(cur, want);
        let drags = 0;
        for (const id of want) {
          if (anchored.has(id)) continue;
          const from = cur.indexOf(id);
          const to = worker.getReorderInsertIndex(cur, id, anchored, rank);
          const [moved] = cur.splice(from, 1);
          cur.splice(to, 0, moved);
          anchored.add(id);
          drags++;
        }
        assert.deepEqual(cur, want, `LIS planner mismatch for ${want.join('->')}`);
        totalDrags += drags;
        if (want.join(',') === 'i2,i3,i4,i1' || want.join(',') === 'i1,i3,i4,i2' || want.join(',') === 'i4,i1,i2,i3') {
          assert.equal(drags, 1, `expected 1 optimal drag for ${want.join('->')}, got ${drags}`);
        }
      }
      assert.equal(totalDrags, 38, `expected optimal 38 total drags across all 24 orders, got ${totalDrags}`);
      console.log(`PASS reorder-planner-24: 24/24 orders, totalDrags=38, avg=${(totalDrags / 24).toFixed(2)}`);
      await context.close();
    }

    // The reported swap (index 6) includes a hidden duplicate list and wrapped rows.
    for (const [index, order] of orders.entries()) await runJourney(browser, order, index);

    // 2. Real CDP drag matrix across edge, overshoot, and handle layouts
    for (const testCase of CASES) {
      await runCase(browser, testCase);
    }

    // 3. Verify remembered winning drag mode avoids wasted retries on the next question
    {
      const context = await browser.newContext({ viewport: { width: 800, height: 600 } });
      const page = await context.newPage();
      try {
        const cdp = await context.newCDPSession(page);
        const items = [
          { id: 'i1', label: 'Step 1' },
          { id: 'i2', label: 'Step 2' },
          { id: 'i3', label: 'Step 3' },
          { id: 'i4', label: 'Step 4' }
        ];
        await page.setContent(buildReorderFixtureHtml('overshoot', items));
        const worker = createBackgroundWorker(page, cdp);
        const runId = vm.runInContext('autoRunId', worker);
        const q1 = { pageId: null, signature: 'reorder-mem-1', type: 'Reorder', prompt: 'Q1', itemIds: items.map((i) => i.id) };
        await worker.applyParsedAnswer(1, q1, { type: 'order', orderedIds: ['i2', 'i3', 'i4', 'i1'], orderNumbers: [2, 3, 4, 1] }, Date.now(), false, runId, 0);
        const stats1 = await page.evaluate(() => ({ ...window.__dragStats }));
        assert.equal(stats1.commits, 1, '2->3->4->1 must finish in 1 committed drag');
        assert(stats1.insideEdgeDropsIgnored >= 1, 'Q1 learns overshoot mode');

        await page.setContent(buildReorderFixtureHtml('overshoot', items));
        const q2 = { pageId: null, signature: 'reorder-mem-2', type: 'Reorder', prompt: 'Q2', itemIds: items.map((i) => i.id) };
        await worker.applyParsedAnswer(1, q2, { type: 'order', orderedIds: ['i1', 'i3', 'i4', 'i2'], orderNumbers: [1, 3, 4, 2] }, Date.now(), false, runId, 0);
        const stats2 = await page.evaluate(() => ({ ...window.__dragStats }));
        assert.equal(stats2.insideEdgeDropsIgnored, 0, 'Q2 must reuse remembered overshoot mode with zero failed drags');
        assert.equal(stats2.commits, 1, '1->3->4->2 must finish in 1 committed drag');
        console.log('PASS reorder-memory: Q2 reused overshoot with 0 wasted drags, 1 commit!');
      } finally {
        await context.close();
      }
    }

    console.log(`Reorder drag matrix passed (${CASES.length}/${CASES.length} layouts + 24/24 planner + 24/24 browser submissions + mode memory)`);
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
