const fs = require('fs');
const path = require('path');
const os = require('os');
const { chromium } = require('./_playwright.cjs');

const EXT_PATH = require('path').resolve(__dirname, '..');
const USER_DATA_DIR = path.join(os.tmpdir(), 'g3q-bridge-reorder-' + Date.now());

function findPlaywrightChromium() {
  const base = path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright');
  const dirs = fs.readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse();
  for (const d of dirs) {
    const exe = path.join(base, d, 'chrome-win64', 'chrome.exe');
    if (fs.existsSync(exe)) return exe;
  }
  return undefined;
}

function makePageHtml(mode) {
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Reorder Edge ${mode}</title><style>
  body { font-family: system-ui, sans-serif; background: #f8fafc; margin: 0; padding: 32px; }
  [data-quiz-question-card] { max-width: 680px; margin: 0 auto; background: #fff; border-radius: 16px; padding: 28px; box-shadow: 0 4px 20px rgba(0,0,0,.06); }
  ul { list-style: none; padding: 0; margin: 16px 0; }
  li[data-item-id] { display: flex; align-items: center; gap: 12px; padding: 14px 16px; margin: 10px 0; background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; user-select: none; cursor: grab; }
  li[data-item-id] span.txt { flex: 1; font-size: 15px; line-height: 1.4; }
  li[data-item-id] em.badge { font-style: normal; width: 24px; height: 24px; border-radius: 999px; background: #e0f2fe; color: #0369a1; display: grid; place-items: center; font-size: 12px; font-weight: 700; }
  li[data-item-id] .grip { width: 24px; height: 24px; display: grid; place-items: center; color: #94a3b8; cursor: grab; flex-shrink: 0; }
</style></head>
<body>
<header>Question 6/10</header>
<div data-quiz-question-card>
  <h2>Arrange the planning stages of the Bharatmala Pariyojana in logical order.</h2>
  <p>Drag to rearrange</p>
  <ul id="list">
    <li data-item-id="i1"><span class="txt">An initial estimated cost of ₹5.35 lakh crore was set for the project.</span><em class="badge">1</em><span class="grip" data-drag-handle><svg width="16" height="16" viewBox="0 0 16 16"><circle cx="5" cy="4" r="1.2" fill="currentColor"/><circle cx="11" cy="4" r="1.2" fill="currentColor"/><circle cx="5" cy="8" r="1.2" fill="currentColor"/><circle cx="11" cy="8" r="1.2" fill="currentColor"/><circle cx="5" cy="12" r="1.2" fill="currentColor"/><circle cx="11" cy="12" r="1.2" fill="currentColor"/></svg></span></li>
    <li data-item-id="i2"><span class="txt">The process of transforming the country's road infrastructure moved<br>towards completion across all corridors.</span><em class="badge">2</em><span class="grip" data-drag-handle><svg width="16" height="16" viewBox="0 0 16 16"><circle cx="5" cy="4" r="1.2" fill="currentColor"/><circle cx="11" cy="4" r="1.2" fill="currentColor"/><circle cx="5" cy="8" r="1.2" fill="currentColor"/><circle cx="11" cy="8" r="1.2" fill="currentColor"/><circle cx="5" cy="12" r="1.2" fill="currentColor"/><circle cx="11" cy="12" r="1.2" fill="currentColor"/></svg></span></li>
    <li data-item-id="i3"><span class="txt">Bharatmala Pariyojana was conceived by the government to improve<br>national road infrastructure.</span><em class="badge">3</em><span class="grip" data-drag-handle><svg width="16" height="16" viewBox="0 0 16 16"><circle cx="5" cy="4" r="1.2" fill="currentColor"/><circle cx="11" cy="4" r="1.2" fill="currentColor"/><circle cx="5" cy="8" r="1.2" fill="currentColor"/><circle cx="11" cy="8" r="1.2" fill="currentColor"/><circle cx="5" cy="12" r="1.2" fill="currentColor"/><circle cx="11" cy="12" r="1.2" fill="currentColor"/></svg></span></li>
    <li data-item-id="i4"><span class="txt">Road network construction work began based on financial allocation.</span><em class="badge">4</em><span class="grip" data-drag-handle><svg width="16" height="16" viewBox="0 0 16 16"><circle cx="5" cy="4" r="1.2" fill="currentColor"/><circle cx="11" cy="4" r="1.2" fill="currentColor"/><circle cx="5" cy="8" r="1.2" fill="currentColor"/><circle cx="11" cy="8" r="1.2" fill="currentColor"/><circle cx="5" cy="12" r="1.2" fill="currentColor"/><circle cx="11" cy="12" r="1.2" fill="currentColor"/></svg></span></li>
  </ul>
  <button id="sub" type="button">Submit</button>
</div>
<script>
  const MODE = ${JSON.stringify(mode)};
  const ul = document.getElementById('list');
  let dragSrc = null;
  let lastY = 0;

  const swap = (srcId, dstId, delayMs = 0) => {
    const doSwap = () => {
      const list = [...ul.querySelectorAll('li[data-item-id]')];
      const from = list.findIndex(x => x.dataset.itemId === srcId);
      const to = list.findIndex(x => x.dataset.itemId === dstId);
      if (from < 0 || to < 0 || from === to) return;
      if (from > to) ul.insertBefore(list[from], list[to]);
      else ul.insertBefore(list[from], list[to].nextSibling);
    };
    if (delayMs > 0) setTimeout(doSwap, delayMs);
    else doSwap();
  };

  ul.addEventListener('mousedown', (e) => {
    if (!e.isTrusted) return;
    const li = e.target.closest('li[data-item-id]');
    if (!li) return;
    if (MODE === 'handle' && !e.target.closest('[data-drag-handle]')) return;
    dragSrc = li.dataset.itemId;
    lastY = e.clientY;
  });

  document.addEventListener('mousemove', (e) => {
    if (!dragSrc) return;
    lastY = e.clientY;
  });

  document.addEventListener('mouseup', (e) => {
    if (!e.isTrusted || !dragSrc) { dragSrc = null; return; }
    const srcId = dragSrc;
    dragSrc = null;
    if (MODE === 'unmovable') return;
    const list = [...ul.querySelectorAll('li[data-item-id]')];
    const from = list.findIndex(x => x.dataset.itemId === srcId);
    if (from < 0) return;

    if (MODE === 'overshoot') {
      // Only swap when pointer crosses past target outer edge!
      for (let idx = 0; idx < list.length; idx++) {
        if (idx === from) continue;
        const r = list[idx].getBoundingClientRect();
        if (from > idx && e.clientY <= r.top) { swap(srcId, list[idx].dataset.itemId); return; }
        if (from < idx && e.clientY >= r.bottom) { swap(srcId, list[idx].dataset.itemId); return; }
      }
      return;
    }

    // Find target under pointer
    const hit = list.find((li) => {
      if (li.dataset.itemId === srcId) return false;
      const r = li.getBoundingClientRect();
      return e.clientY >= r.top && e.clientY <= r.bottom;
    });
    if (!hit) return;
    // Simulate late async React/animation reorder (160ms after mouseup)
    swap(srcId, hit.dataset.itemId, MODE === 'late' ? 160 : 0);
  });

  document.getElementById('sub').onclick = (e) => {
    if (!e.isTrusted) return;
    const order = [...ul.querySelectorAll('li[data-item-id]')].map(x => x.dataset.itemId).join(',');
    window.__reorderResult = { order, ok: order === 'i3,i1,i4,i2' };
    const n = document.createElement('button');
    n.textContent = 'View Result';
    n.onclick = () => { document.body.innerHTML = '<h1>Total Time: 2 sec</h1>'; };
    document.querySelector('[data-quiz-question-card]').appendChild(n);
  };
</script>
</body></html>`;
}

async function runCase(context, mode) {
  const page = await context.newPage();
  try {
    await page.route('https://quiz.g3q.ai/practice-quiz*', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: makePageHtml(mode) }));
    await page.goto(`https://quiz.g3q.ai/practice-quiz?case=${mode}`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#g3q-ai-bridge-widget', { timeout: 10000 });
    await page.waitForTimeout(300);

    await page.evaluate(() => navigator.clipboard.writeText('```\n3 -> 1 -> 4 -> 2\n```'));
    await page.evaluate(() => document.getElementById('g3q-ai-bridge-widget').shadowRoot.getElementById('hudFillBtn').click());

    if (mode === 'unmovable') {
      await page.waitForFunction(() => {
        const sr = document.getElementById('g3q-ai-bridge-widget')?.shadowRoot;
        return sr && /Error/i.test(sr.getElementById('hudStep')?.textContent || '');
      }, null, { timeout: 18000 });
      const errText = await page.evaluate(() => {
        const sr = document.getElementById('g3q-ai-bridge-widget').shadowRoot;
        return sr.getElementById('hudErrorText')?.textContent || '';
      });
      const ok = /3 -> 1 -> 4 -> 2/.test(errText) && /got:\s*1 -> 2 -> 3 -> 4/.test(errText);
      console.log(`[${mode}] ok=${ok} err="${errText}"`);
      if (!ok) throw new Error(`Expected got/expected mismatch error, got: ${errText}`);
      return;
    }

    try {
      await page.waitForFunction(() => !!window.__reorderResult, null, { timeout: 15000 });
    } catch (e) {
      const diag = await page.evaluate(() => {
        const sr = document.getElementById('g3q-ai-bridge-widget')?.shadowRoot;
        return {
          step: sr?.getElementById('hudStep')?.textContent,
          sub: sr?.getElementById('hudSubtext')?.textContent,
          err: sr?.getElementById('hudErrorText')?.textContent,
          order: [...document.querySelectorAll('li[data-item-id]')].map(x => x.dataset.itemId)
        };
      });
      console.log(`[${mode}] DIAG:`, JSON.stringify(diag));
      throw e;
    }
    const res = await page.evaluate(() => window.__reorderResult);
    console.log(`[${mode}] result=${JSON.stringify(res)}`);
    if (!res.ok) throw new Error(`[${mode}] failed: ${JSON.stringify(res)}`);
    // Let extension finish clicking View Result so background `busy` clears cleanly
    await page.waitForFunction(() => /Total Time/i.test(document.body.innerText), null, { timeout: 8000 });
    await page.waitForTimeout(300);
  } finally {
    await page.close();
  }
}

(async () => {
  const executablePath = findPlaywrightChromium();
  const context = await chromium.launchPersistentContext(USER_DATA_DIR, {
    headless: false,
    executablePath,
    permissions: ['clipboard-read', 'clipboard-write'],
    args: [
      `--disable-extensions-except=${EXT_PATH}`,
      `--load-extension=${EXT_PATH}`,
      '--window-size=1280,860'
    ]
  });
  try {
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 15000 });
    const extId = sw.url().split('/')[2];
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extId}/popup.html`);
    await popup.evaluate(() => { const d = document.getElementById('moreOptions'); if (d) d.open = true; });
    await popup.selectOption('#mode', 'clipboard-only');
    await popup.close();

    for (const mode of ['overshoot', 'handle', 'late', 'unmovable']) {
      await runCase(context, mode);
    }
    console.log('ALL 4 REORDER EDGE TESTS PASSED!');
  } finally {
    await context.close();
    fs.rmSync(USER_DATA_DIR, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error('REORDER EDGE TEST FAILED:', err);
  process.exit(1);
});
