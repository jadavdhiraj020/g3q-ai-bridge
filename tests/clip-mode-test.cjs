const fs = require('fs');
const path = require('path');
const os = require('os');
const { chromium } = require('./_playwright.cjs');

const EXT_PATH = require('path').resolve(__dirname, '..');
const OUT_DIR = __dirname;
const USER_DATA_DIR = path.join(os.tmpdir(), 'g3q-bridge-clip-' + Date.now());

function findPlaywrightChromium() {
  const base = path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright');
  const dirs = fs.readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse();
  for (const d of dirs) {
    const exe = path.join(base, d, 'chrome-win64', 'chrome.exe');
    if (fs.existsSync(exe)) return exe;
  }
  return undefined;
}

const QUIZ_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>G3Q Clipboard Test</title><style>li[data-item-id]{padding:12px;margin:8px 0;background:#f1f5f9;border:1px solid #cbd5e1;user-select:none;cursor:grab;}</style></head>
<body>
<header>Question 1/1</header>
<div data-quiz-question-card>
  <h2>Arrange the steps in order:</h2>
  <p>Drag to rearrange</p>
  <ul>
    <li data-item-id="a"><span>Step A (last)</span><em>1</em></li>
    <li data-item-id="b"><span>Step B (second)</span><em>2</em></li>
    <li data-item-id="c"><span>Step C (third)</span><em>3</em></li>
    <li data-item-id="d"><span>Step D (first)</span><em>4</em></li>
  </ul>
  <button id="sub" type="button">Submit</button>
</div>
<script>
  let dragSrc = null;
  function wire() {
    document.querySelectorAll('li[data-item-id]').forEach(li => {
      li.onmousedown = e => { if (e.isTrusted) dragSrc = li.dataset.itemId; };
      li.onmouseup = e => {
        if (!e.isTrusted || !dragSrc || dragSrc === li.dataset.itemId) { dragSrc = null; return; }
        const ul = li.parentElement;
        const list = [...ul.querySelectorAll('li[data-item-id]')];
        const from = list.findIndex(x => x.dataset.itemId === dragSrc);
        const to = list.findIndex(x => x.dataset.itemId === li.dataset.itemId);
        const srcEl = list[from];
        if (from > to) ul.insertBefore(srcEl, list[to]);
        else ul.insertBefore(srcEl, list[to].nextSibling);
        dragSrc = null;
      };
    });
  }
  wire();
  document.getElementById('sub').onclick = e => {
    if (!e.isTrusted) return;
    const order = [...document.querySelectorAll('li[data-item-id]')].map(x => x.dataset.itemId).join(',');
    window.__clipTestResult = { order, ok: order === 'd,b,c,a' };
    const div = document.createElement('div');
    div.textContent = order === 'd,b,c,a' ? 'Correct Answer!' : 'Incorrect: ' + order;
    document.querySelector('[data-quiz-question-card]').appendChild(div);
    setTimeout(() => {
      const n = document.createElement('button');
      n.textContent = 'View Result';
      n.onclick = () => { document.body.innerHTML = '<h1>Total Time: 3 sec</h1>'; };
      document.querySelector('[data-quiz-question-card]').appendChild(n);
    }, 200);
  };
</script>
</body></html>`;

(async () => {
  const executablePath = findPlaywrightChromium();
  const context = await chromium.launchPersistentContext(USER_DATA_DIR, {
    headless: false,
    executablePath,
    permissions: ['clipboard-read', 'clipboard-write'],
    args: [
      `--disable-extensions-except=${EXT_PATH}`,
      `--load-extension=${EXT_PATH}`,
      '--window-size=1280,800'
    ]
  });

  try {
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 15000 });
    sw.on('console', m => console.log('[SW]', m.type(), m.text()));
    const extId = sw.url().split('/')[2];

    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extId}/popup.html`);
    await popup.evaluate(() => { const d = document.getElementById('moreOptions'); if (d) d.open = true; });
    await popup.selectOption('#mode', 'clipboard-only');

    const page = await context.newPage();
    await page.route('https://quiz.g3q.ai/practice-quiz*', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: QUIZ_HTML }));
    await page.goto('https://quiz.g3q.ai/practice-quiz', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#g3q-ai-bridge-widget', { timeout: 10000 });
    await page.waitForTimeout(400);

    // 1. Click Copy button inside Shadow DOM HUD
    await page.evaluate(() => document.getElementById('g3q-ai-bridge-widget').shadowRoot.getElementById('hudCopyBtn').click());
    await page.waitForTimeout(300);
    const copiedPrompt = await page.evaluate(() => navigator.clipboard.readText());
    console.log('COPIED PROMPT:\n' + copiedPrompt);

    // 2. Simulate user copying ChatGPT sidebar's code-block answer
    await page.evaluate(() => navigator.clipboard.writeText('```\n4 → 2 → 3 → 1\n```'));

    // 3. Click Fill button inside Shadow DOM HUD
    await page.evaluate(() => document.getElementById('g3q-ai-bridge-widget').shadowRoot.getElementById('hudFillBtn').click());
    await page.waitForTimeout(3000);
    console.log('ORDER NOW:', await page.evaluate(() => [...document.querySelectorAll('li[data-item-id]')].map(x => x.dataset.itemId)));
    console.log('HUD AFTER FILL:', await page.evaluate(() => {
      const sr = document.getElementById('g3q-ai-bridge-widget').shadowRoot;
      return sr.getElementById('hudStep').textContent + ' | ' + sr.getElementById('hudSubtext').textContent;
    }));
    await page.waitForFunction(() => /Total Time/i.test(document.body.innerText), null, { timeout: 8000 });
    const res = await page.evaluate(() => window.__clipTestResult);
    console.log('CLIPBOARD MODE RESULT:', JSON.stringify(res));
    if (!res || !res.ok) throw new Error('Clipboard mode failed: ' + JSON.stringify(res));
    console.log('CLIPBOARD MODE PASSED!');
  } finally {
    await context.close();
    try { fs.rmSync(USER_DATA_DIR, { recursive: true, force: true }); } catch {}
  }
})().catch((e) => {
  console.error('CLIPBOARD TEST FAILED:', e);
  process.exit(1);
});
