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

function createBackgroundWorker(page, cdpSession) {
  const settings = {
    enabled: true,
    provider: 'chatgpt',
    mode: 'auto-chatgpt',
    autoCopy: false,
    autoSubmit: false,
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
      sendMessage: async () => ({})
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

(async () => {
  const browser = await chromium.launch({ executablePath: findPlaywrightChromium() });
  try {
    for (const testCase of CASES) {
      await runCase(browser, testCase);
    }
    console.log(`Reorder drag matrix passed (${CASES.length}/${CASES.length} layouts)`);
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
