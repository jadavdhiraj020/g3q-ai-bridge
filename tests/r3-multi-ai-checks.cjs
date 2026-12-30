const fs = require('fs');
const vm = require('vm');
const path = require('path');
const os = require('os');
const { chromium } = require('./_playwright.cjs');

const EXT = require('path').resolve(__dirname, '..');
let passed = 0;
let failed = 0;

function check(name, ok, detail) {
  if (ok) { passed++; console.log('PASS:', name, detail ? '— ' + detail : ''); }
  else { failed++; console.error('FAIL:', name, detail ? '— ' + detail : ''); }
}

// 1. Load shared/providers.js & shared/parser.js in VM (include URL global!)
const ctx = { window: {}, self: {}, URL };
ctx.self = ctx.window;
vm.runInNewContext(fs.readFileSync(path.join(EXT, 'shared/parser.js'), 'utf8'), ctx);
vm.runInNewContext(fs.readFileSync(path.join(EXT, 'shared/providers.js'), 'utf8'), ctx);
const P = ctx.window.G3QBridgeParser;
const PR = ctx.window.G3QProviders;

// Providers red-team checks
check('providers rejects ftp://', !PR.normalizeCustomUrl('ftp://example.com').ok);
check('providers rejects vbscript:', !PR.normalizeCustomUrl('vbscript:msgbox(1)').ok);
check('providers rejects data:', !PR.normalizeCustomUrl('data:text/html,<h1>x</h1>').ok);
check('providers rejects user:pass@', !PR.normalizeCustomUrl('http://user:pass@example.com').ok);
check('providers rejects bare word "hello"', !PR.normalizeCustomUrl('hello').ok);
const up = PR.normalizeCustomUrl('HTTPS://EXAMPLE.COM/chat?foo=1#bar');
check('providers accepts uppercase HTTPS:// & strips query/hash on matchPattern',
  up.ok && up.origin === 'https://example.com' && up.matchPattern === 'https://example.com/*',
  JSON.stringify(up));
const lh = PR.normalizeCustomUrl('http://localhost:3000/');
check('providers accepts http://localhost:3000/', lh.ok && lh.matchPattern === 'http://localhost/*', JSON.stringify(lh));
const ip4 = PR.normalizeCustomUrl('http://127.0.0.1:8080/api');
check('providers accepts http://127.0.0.1:8080', ip4.ok && ip4.matchPattern === 'http://127.0.0.1/*', JSON.stringify(ip4));
const ip6 = PR.normalizeCustomUrl('http://[::1]:3000/');
check('providers rejects MV3-unsupported http://[::1]:3000/ with IPv4 hint', !ip6.ok && /IPv4/i.test(ip6.error), JSON.stringify(ip6));
const udmHash = PR.scoreTabForProvider('https://www.google.com/search?q=test#udm=50', 'google-ai');
const udmAmp = PR.scoreTabForProvider('https://www.google.com/search?q=test&udm=50', 'google-ai');
const regSearch = PR.scoreTabForProvider('https://www.google.com/search?q=test', 'google-ai');
check('providers scores udm=50 (query or hash) above regular search', udmAmp > regSearch && udmHash > regSearch, JSON.stringify({ udmAmp, udmHash, regSearch }));

// Parser red-team checks
check('parser countBlanks handles (1) ___', P.countBlanksInQuestion({ question: 'A (1) ___ and B (2) ___' }) === 2);
check('parser countBlanks handles [blank]', P.countBlanksInQuestion({ question: 'Pick [blank] and [blank].' }) === 2);
check('parser Gujarati True/False parsing',
  P.parseAnswer({ type: 'True/False', question: 'આ સાચું છે?', options: ['સાચું', 'ખોટું'] }, 'સાચું').optionText === 'સાચું');
check('parser Hindi True/False parsing',
  P.parseAnswer({ type: 'True/False', question: 'यह सही है?', options: ['सही', 'गलत'] }, 'गलत').optionText === 'गलत');
check('parser 4-backtick outer fence preserves inner 3-backticks',
  P.stripCodeFence('````markdown\n```\nGandhinagar\n```\n````') === '```\nGandhinagar\n```',
  JSON.stringify(P.stripCodeFence('````markdown\n```\nGandhinagar\n```\n````')));
const embMatch = P.parseAnswer(
  { type: 'Match', question: 'M', rows: ['A -> B', 'C'], options: ['D', 'E -> F'] },
  'A -> B -> E -> F\nC -> D'
);
check('parser Match with embedded arrows in row & option',
  JSON.stringify(embMatch.pairs.map((p) => [p.rowText, p.optionText])) === JSON.stringify([['A -> B', 'E -> F'], ['C', 'D']]),
  JSON.stringify(embMatch.pairs));
const fillReuse = P.parseAnswer(
  { type: 'Fill in the blank', question: '___ 1 and ___ 2 and ___ 3', expectedBlankCount: 3, options: ['Yes', 'No'] },
  'Blank 1: Yes\nBlank 2: No\nBlank 3: Yes'
);
check('parser Fill allows chip reuse when options.length < expectedBlankCount',
  JSON.stringify(fillReuse.picks.map((p) => p.optionText)) === JSON.stringify(['Yes', 'No', 'Yes']),
  JSON.stringify(fillReuse.picks));

// 2. Real browser DOM checks on ai-content.js
(async () => {
  const base = path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright');
  const dirs = fs.readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse();
  const executablePath = dirs.map((d) => path.join(base, d, 'chrome-win64', 'chrome.exe')).find((p) => fs.existsSync(p));
  const browser = await chromium.launch({ headless: true, executablePath });
  const pCode = fs.readFileSync(path.join(EXT, 'shared/providers.js'), 'utf8');
  const aCode = fs.readFileSync(path.join(EXT, 'ai-content.js'), 'utf8');

  try {
    // A. Google AI Mode disclaimer, buttons, and Markdown table newline preservation
    const gPage = await browser.newPage();
    await gPage.route('https://www.google.com/search?udm=50*', (r) => r.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><html><body>
        <main role="main" id="t"></main>
        <input type="text" aria-label="Search" value="old search" style="position:fixed;top:0">
        <div style="position:fixed;bottom:10px"><textarea placeholder="Ask anything" aria-label="Ask anything" id="ask"></textarea></div>
        <script>
          document.getElementById('ask').addEventListener('keydown', (e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              const d = document.createElement('div');
              d.setAttribute('data-subtree', 'aimc');
              d.innerHTML = '<table><tr><td>Lander</td><td>Vikram</td></tr><tr><td>Rover</td><td>Pragyan</td></tr></table>' +
                '<button type="button">Show more</button><button type="button">Copy</button>' +
                '<div>AI responses may include mistakes.</div>';
              document.getElementById('t').appendChild(d);
            }
          });
        </script></body></html>`
    }));
    await gPage.goto('https://www.google.com/search?udm=50');
    const gRes = await gPage.evaluate(async ({ pCode, aCode }) => {
      window.__h = [];
      window.chrome = { runtime: { id: 'x', onMessage: { addListener: (fn) => window.__h.push(fn) } } };
      (0, eval)(pCode); (0, eval)(aCode);
      const r1 = await new Promise((res) => window.__h[0]({ type: 'ASK_AI', prompt: 'Match?' }, { id: 'x' }, res));
      if (r1 && r1.needRealEnter) {
        const ask = document.getElementById('ask');
        const val = ask.value;
        ask.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        const r2 = await new Promise((res) => window.__h[0]({
          type: 'WAIT_AI_ANSWER',
          requestId: r1.requestId,
          beforeCount: r1.beforeCount,
          beforeUserCount: r1.beforeUserCount
        }, { id: 'x' }, res));
        return { ...r2, pickedAskValue: val };
      }
      return r1;
    }, { pCode, aCode });
    const gAns = (gRes && gRes.answer) || '';
    check('ai-content Google AI Mode picks Ask anything box & strips Show more/disclaimer',
      gRes && gRes.ok && gRes.pickedAskValue === 'Match?' && gAns.includes('Vikram') && gAns.includes('Pragyan') && !/Show more|may include mistakes/i.test(gAns),
      JSON.stringify(gRes));
    check('ai-content Google AI Mode preserves table row newlines',
      gAns.split(/\r?\n/).filter((l) => l.trim()).length >= 2,
      JSON.stringify(gAns));

    // B. DeepSeek class="answer-thinking-quiz" must NOT be stripped by [class*="think"]!
    const dPage = await browser.newPage();
    await dPage.route('https://chat.deepseek.com/**', (r) => r.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><html><body>
        <div id="chat"></div>
        <textarea id="chat-input" placeholder="Message DeepSeek"></textarea>
        <button type="button" aria-label="Send">Send</button>
        <script>
          const inp = document.getElementById('chat-input');
          function send() {
            const u = document.createElement('div'); u.className = 'ds-message'; u.dataset.role = 'user'; u.textContent = inp.value; chat.appendChild(u); inp.value = '';
            setTimeout(() => {
              const a = document.createElement('div'); a.className = 'ds-message'; a.dataset.role = 'assistant';
              a.innerHTML = '<div class="ds-think-content">INTERNAL_REASONING_NO</div>' +
                '<div class="ds-markdown answer-thinking-quiz"><pre><code>REAL_ANSWER_YES</code></pre></div>';
              chat.appendChild(a);
            }, 120);
          }
          inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); send(); } });
          document.querySelector('button').addEventListener('click', send);
        </script></body></html>`
    }));
    await dPage.goto('https://chat.deepseek.com/');
    const dRes = await dPage.evaluate(({ pCode, aCode }) => {
      window.__h = [];
      window.chrome = { runtime: { id: 'x', onMessage: { addListener: (fn) => window.__h.push(fn) } } };
      (0, eval)(pCode); (0, eval)(aCode);
      return new Promise((res) => window.__h[0]({ type: 'ASK_AI', prompt: 'Q?' }, { id: 'x' }, res));
    }, { pCode, aCode });
    check('ai-content DeepSeek preserves .answer-thinking-quiz & strips .ds-think-content',
      dRes && dRes.ok && dRes.answer === 'REAL_ANSWER_YES',
      JSON.stringify(dRes));
  } finally {
    await browser.close();
  }

  console.log(`\nR3 MULTI-AI CHECKS: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
