const fs = require('fs');
const path = require('path');
const os = require('os');
const { chromium } = require('./_playwright.cjs');

const EXT_PATH = require('path').resolve(__dirname, '..');
const OUT_DIR = __dirname;
const ARTIFACT_DIR = require('path').join(__dirname, 'artifacts');
const USER_DATA_DIR = path.join(os.tmpdir(), 'g3q-bridge-multi-ai-' + Date.now());

fs.mkdirSync(ARTIFACT_DIR, { recursive: true });

function findPlaywrightChromium() {
  const base = path.join(os.homedir(), 'AppData', 'Local', 'ms-playwright');
  const dirs = fs.readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse();
  for (const d of dirs) {
    const exe = path.join(base, d, 'chrome-win64', 'chrome.exe');
    if (fs.existsSync(exe)) return exe;
  }
  return undefined;
}

const QUESTIONS = [
  {
    id: 'g1',
    type: 'mcq',
    label: 'MCQ via Google AI Mode',
    question: 'Which city is the capital of Gujarat?',
    options: ['Surat', 'Gandhinagar', 'Rajkot', 'Vadodara'],
    correct: 'Gandhinagar',
    aiReply: 'Gandhinagar'
  },
  {
    id: 'g2',
    type: 'fill',
    label: 'Fill (2 blanks) via Google AI Mode',
    question: 'ISRO budget is ___ 1 crore and target year is ___ 2 .',
    blanks: 2,
    options: ['2,104', '2027', '1,000', '2035'],
    correct: ['2,104', '2027'],
    aiReply: 'Blank 1: 2,104\nBlank 2: 2027'
  },
  {
    id: 'g3',
    type: 'match',
    label: 'Match (2-col grid) via Google AI Mode',
    question: 'Match the mission details:',
    rows: ['Lander', 'Rover'],
    options: ['Pragyan', 'Vikram'],
    correct: { Lander: 'Vikram', Rover: 'Pragyan' },
    aiReply: 'Lander -> Vikram\nRover -> Pragyan'
  },
  {
    id: 'g4',
    type: 'reorder',
    label: 'Reorder via Google AI Mode',
    question: 'Arrange the launch steps in order:',
    items: [
      { id: 's1', text: 'Orbital insertion' },
      { id: 's2', text: 'Liftoff' },
      { id: 's3', text: 'Pre-launch countdown' },
      { id: 's4', text: 'Booster separation' }
    ],
    correctOrder: ['s3', 's2', 's4', 's1'],
    aiReply: '3 -> 2 -> 4 -> 1'
  }
];

function buildQuizHtml() {
  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>G3Q Multi-AI Quiz</title>
  <style>
    body { font: 15px system-ui, sans-serif; background: #f1f5f9; color: #0f172a; margin: 0; padding: 24px; }
    header { text-align: center; font-weight: 700; margin-bottom: 18px; }
    [data-quiz-question-card] { max-width: 680px; margin: 0 auto 120px; background: #fff; border-radius: 16px; padding: 24px; box-shadow: 0 10px 30px rgba(0,0,0,.08); }
    button { display: inline-flex; align-items: center; justify-content: center; padding: 10px 16px; margin: 6px 4px; border-radius: 10px; border: 1px solid #cbd5e1; background: #fff; cursor: pointer; font: inherit; }
    button.opt { display: block; width: 100%; text-align: left; justify-content: flex-start; }
    button.selected { background: #dbeafe; border-color: #2563eb; }
    button.submit { background: #2563eb; color: #fff; border-color: #2563eb; margin-top: 16px; font-weight: 700; }
    button:disabled { opacity: 0.45; cursor: not-allowed; }
    .match-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; align-items: center; margin: 12px 0; }
    .match-col { display: flex; flex-direction: column; gap: 8px; }
    .match-label { height: 42px; display: flex; align-items: center; padding: 0 12px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; }
    .drop-slot { height: 42px; margin: 0; width: 100%; }
    .blank-btn { min-width: 90px; display: inline-flex; padding: 4px 10px; background: #eff6ff; border: 1px dashed #2563eb; }
    ul { list-style: none; padding: 0; margin: 12px 0; }
    li[data-item-id] { display: flex; align-items: center; justify-content: space-between; padding: 12px 14px; margin: 8px 0; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 10px; user-select: none; cursor: grab; }
    .badge { width: 24px; height: 24px; border-radius: 999px; background: #e2e8f0; display: inline-flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 700; }
    .feedback { margin-top: 14px; padding: 10px 14px; border-radius: 10px; background: #dcfce7; color: #166534; font-weight: 600; }
    .feedback.wrong { background: #fee2e2; color: #991b1b; }
  </style>
</head>
<body>
  <header id="hdr"></header>
  <div id="app"></div>
  <script>
    const QS = ${JSON.stringify(QUESTIONS)};
    let idx = 0, correctCount = 0, wrongCount = 0, startTime = Date.now();
    let results = [];
    let selectedOpt = null;
    let poolUsed = new Set();
    let filledBlanks = {};
    let matchedRows = {};
    let currentOrder = [];
    let dragSrcId = null;
    const isTrustedEvent = (e) => e && e.isTrusted === true;

    function render() {
      const hdr = document.getElementById('hdr');
      const app = document.getElementById('app');
      if (idx >= QS.length) {
        const secs = Math.round((Date.now() - startTime) / 1000);
        const pct = Math.round((correctCount / QS.length) * 100);
        hdr.textContent = 'Result - Score';
        app.innerHTML = '<div style="max-width:600px;margin:0 auto;background:#fff;padding:28px;border-radius:16px;text-align:center">' +
          '<h1>' + pct + '%</h1>' +
          '<p>' + correctCount + ' Correct · ' + wrongCount + ' Incorrect · ' + secs + ' sec Total Time</p>' +
          '<p style="color:#475569;font-size:13px">Provider: Google AI Mode (udm=50)</p></div>';
        window.__multiAiResults = { correctCount, wrongCount, results };
        return;
      }
      const q = QS[idx];
      hdr.textContent = 'Question ' + (idx + 1) + '/' + QS.length;
      const card = document.createElement('div');
      card.setAttribute('data-quiz-question-card', '');
      const h = document.createElement('h2');
      h.textContent = q.question;
      card.appendChild(h);

      let submitBtn;
      const updateSubmitState = () => {
        if (q.type === 'mcq') submitBtn.disabled = selectedOpt === null;
        else if (q.type === 'fill') submitBtn.disabled = Object.keys(filledBlanks).length < q.blanks;
        else if (q.type === 'match') submitBtn.disabled = Object.keys(matchedRows).length < q.rows.length;
        else submitBtn.disabled = false;
      };

      if (q.type === 'mcq') {
        q.options.forEach((opt, i) => {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'opt' + (selectedOpt === i ? ' selected' : '');
          b.textContent = opt;
          b.addEventListener('click', (e) => {
            if (!isTrustedEvent(e)) return;
            selectedOpt = i;
            [...card.querySelectorAll('button.opt')].forEach((x, xi) => x.classList.toggle('selected', xi === i));
            updateSubmitState();
          });
          card.appendChild(b);
        });
      } else if (q.type === 'fill') {
        h.innerHTML = '';
        const parts = q.question.split(/(___\\s*\\d+)/);
        parts.forEach((part) => {
          const m = part.match(/^___\\s*(\\d+)$/);
          if (m) {
            const bn = Number(m[1]);
            const bb = document.createElement('button');
            bb.type = 'button';
            bb.className = 'blank-btn';
            bb.textContent = filledBlanks[bn] !== undefined ? q.options[filledBlanks[bn]] : '___ ' + bn;
            bb.addEventListener('click', (e) => {
              if (!isTrustedEvent(e) || selectedOpt === null) return;
              filledBlanks[bn] = selectedOpt;
              poolUsed.add(selectedOpt);
              selectedOpt = null;
              render();
            });
            h.appendChild(bb);
          } else {
            h.appendChild(document.createTextNode(part));
          }
        });
        const p = document.createElement('p');
        p.textContent = 'Select a word below and tap the blank space, or drag and drop it.';
        card.appendChild(p);
        q.options.forEach((opt, i) => {
          if (poolUsed.has(i)) return;
          const b = document.createElement('button');
          b.type = 'button';
          b.setAttribute('draggable', 'true');
          b.className = selectedOpt === i ? 'selected' : '';
          b.textContent = opt;
          b.addEventListener('click', (e) => {
            if (!isTrustedEvent(e)) return;
            selectedOpt = i;
            [...card.querySelectorAll('button[draggable="true"]')].forEach((x) => x.classList.remove('selected'));
            b.classList.add('selected');
          });
          card.appendChild(b);
        });
      } else if (q.type === 'match') {
        const grid = document.createElement('div');
        grid.className = 'match-grid';
        const leftCol = document.createElement('div');
        leftCol.className = 'match-col';
        const rightCol = document.createElement('div');
        rightCol.className = 'match-col';
        q.rows.forEach((row) => {
          const lbl = document.createElement('div');
          lbl.className = 'match-label';
          lbl.textContent = row;
          leftCol.appendChild(lbl);
          const drop = document.createElement('button');
          drop.type = 'button';
          drop.className = 'drop-slot';
          drop.textContent = matchedRows[row] !== undefined ? q.options[matchedRows[row]] : 'Drop here';
          drop.addEventListener('click', (e) => {
            if (!isTrustedEvent(e) || selectedOpt === null) return;
            matchedRows[row] = selectedOpt;
            poolUsed.add(selectedOpt);
            selectedOpt = null;
            render();
          });
          rightCol.appendChild(drop);
        });
        grid.append(leftCol, rightCol);
        card.appendChild(grid);
        const p = document.createElement('p');
        p.textContent = 'Select an option below and tap on the left side, or drag and drop it.';
        card.appendChild(p);
        q.options.forEach((opt, i) => {
          if (poolUsed.has(i)) return;
          const b = document.createElement('button');
          b.type = 'button';
          b.setAttribute('draggable', 'true');
          b.className = selectedOpt === i ? 'selected' : '';
          b.textContent = opt;
          b.addEventListener('click', (e) => {
            if (!isTrustedEvent(e)) return;
            selectedOpt = i;
            [...card.querySelectorAll('button[draggable="true"]')].forEach((x) => x.classList.remove('selected'));
            b.classList.add('selected');
          });
          card.appendChild(b);
        });
      } else if (q.type === 'reorder') {
        if (!currentOrder.length) currentOrder = q.items.map((x) => x.id);
        const p = document.createElement('p');
        p.textContent = 'Drag to rearrange';
        card.appendChild(p);
        const ul = document.createElement('ul');
        currentOrder.forEach((id, pos) => {
          const item = q.items.find((x) => x.id === id);
          const li = document.createElement('li');
          li.setAttribute('data-item-id', id);
          const span = document.createElement('span');
          span.textContent = item.text;
          const badge = document.createElement('em');
          badge.className = 'badge';
          badge.textContent = String(pos + 1);
          li.append(span, badge);
          li.addEventListener('mousedown', (e) => { if (isTrustedEvent(e)) dragSrcId = id; });
          li.addEventListener('mouseup', (e) => {
            if (!isTrustedEvent(e) || !dragSrcId || dragSrcId === id) { dragSrcId = null; return; }
            const from = currentOrder.indexOf(dragSrcId);
            const to = currentOrder.indexOf(id);
            const [moved] = currentOrder.splice(from, 1);
            currentOrder.splice(to, 0, moved);
            dragSrcId = null;
            render();
          });
          ul.appendChild(li);
        });
        card.appendChild(ul);
      }

      submitBtn = document.createElement('button');
      submitBtn.type = 'button';
      submitBtn.className = 'submit';
      submitBtn.textContent = 'Submit';
      updateSubmitState();
      submitBtn.addEventListener('click', (e) => {
        if (!isTrustedEvent(e)) return;
        let ok = false;
        if (q.type === 'mcq') ok = q.options[selectedOpt] === q.correct;
        else if (q.type === 'fill') ok = q.correct.every((w, i) => q.options[filledBlanks[i + 1]] === w);
        else if (q.type === 'match') ok = q.rows.every((r) => q.options[matchedRows[r]] === q.correct[r]);
        else if (q.type === 'reorder') ok = currentOrder.join(',') === q.correctOrder.join(',');
        if (ok) correctCount++; else wrongCount++;
        results.push({ id: q.id, label: q.label, ok });
        submitBtn.disabled = true;
        const fb = document.createElement('div');
        fb.className = 'feedback' + (ok ? '' : ' wrong');
        fb.textContent = ok ? 'Correct Answer!' : 'Incorrect';
        card.appendChild(fb);
        setTimeout(() => {
          const next = document.createElement('button');
          next.type = 'button';
          next.className = 'submit';
          next.textContent = idx + 1 >= QS.length ? 'View Result' : 'Next question';
          next.addEventListener('click', (ev) => {
            if (!isTrustedEvent(ev)) return;
            idx++;
            selectedOpt = null;
            poolUsed = new Set();
            filledBlanks = {};
            matchedRows = {};
            currentOrder = [];
            render();
          });
          card.appendChild(next);
        }, 180);
      });
      card.appendChild(submitBtn);
      app.innerHTML = '';
      app.appendChild(card);
    }
    render();
  </script>
</body>
</html>`;
}

function buildGoogleAiModeHtml() {
  return `<!doctype html>
<html>
<head><meta charset="utf-8"><title>Google AI Mode (Mock)</title>
<style>
  body { font: 14px system-ui, sans-serif; background: #1f1f1f; color: #e8eaed; margin: 0; padding: 16px; }
  nav[role="navigation"] { display: flex; gap: 16px; border-bottom: 1px solid #3c4043; padding-bottom: 10px; margin-bottom: 16px; color: #9aa0a6; }
  nav .active { color: #8ab4f8; border-bottom: 2px solid #8ab4f8; padding-bottom: 8px; }
  .turn { margin-bottom: 18px; }
  .user-q { background: #303134; padding: 10px 14px; border-radius: 14px; margin-bottom: 8px; }
  [data-subtree="aimc"] { background: #292a2d; padding: 12px 14px; border-radius: 12px; }
  pre { background: #111; padding: 10px; border-radius: 8px; overflow-x: auto; margin: 8px 0; }
  .sources { display: flex; gap: 8px; margin-top: 8px; }
  .source-card { background: #3c4043; padding: 6px 10px; border-radius: 8px; font-size: 12px; color: #8ab4f8; }
  .composer { position: fixed; bottom: 16px; left: 16px; right: 16px; display: flex; gap: 8px; background: #303134; padding: 10px; border-radius: 24px; }
  textarea { flex: 1; background: transparent; border: 0; color: #fff; font: inherit; resize: none; height: 28px; outline: none; }
</style>
</head>
<body>
  <nav role="navigation">
    <span class="active">AI Mode</span>
    <span>All</span>
    <span>Forums</span>
    <span>Images</span>
  </nav>
  <main role="main" id="thread"></main>
  <div class="composer">
    <textarea id="ask" class="gLFyf" placeholder="Ask anything" aria-label="Ask anything"></textarea>
    <button id="sendBtn" type="button" aria-label="Send" style="display:none">Send</button>
  </div>
  <script>
    const QS = ${JSON.stringify(QUESTIONS)};
    const thread = document.getElementById('thread');
    const ask = document.getElementById('ask');
    window.__googleAiLog = [];
    let qIdx = 0;

    async function submitPrompt() {
      const prompt = (ask.value || '').trim();
      if (!prompt) return;
      window.__googleAiLog.push({ prompt, ts: Date.now() });
      ask.value = '';

      const q = QS[qIdx++];
      const turn = document.createElement('div');
      turn.className = 'turn';
      const uq = document.createElement('div');
      uq.className = 'user-q';
      uq.setAttribute('data-conversation-role', 'user');
      uq.textContent = prompt;
      turn.appendChild(uq);

      const aim = document.createElement('div');
      aim.setAttribute('data-subtree', 'aimc');
      aim.setAttribute('data-is-streaming', 'true');
      const loader = document.createElement('div');
      loader.textContent = 'Thinking...';
      aim.appendChild(loader);
      turn.appendChild(aim);
      thread.appendChild(turn);

      await new Promise(r => setTimeout(r, 320));
      loader.remove();

      const pre = document.createElement('pre');
      const code = document.createElement('code');
      code.textContent = q ? q.aiReply : 'Unknown';
      pre.appendChild(code);
      aim.appendChild(pre);

      // Realistic Google AI Mode source citation cards that MUST be ignored
      const srcs = document.createElement('div');
      srcs.className = 'sources';
      srcs.setAttribute('data-attrid', 'source');
      srcs.innerHTML = '<a class="source-card" href="https://example.com/1">WRONG_SOURCE_SURAT</a><a class="source-card" href="https://example.com/2">Wikipedia</a>';
      aim.appendChild(srcs);

      aim.setAttribute('data-is-streaming', 'false');
    }

    // Submit on real Enter just like live Google AI Mode!
    ask.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        submitPrompt();
      }
    });
  </script>
</body>
</html>`;
}

function buildDeepSeekMockHtml() {
  return `<!doctype html>
<html>
<head><meta charset="utf-8"><title>DeepSeek Mock</title></head>
<body style="font:14px system-ui;background:#0f172a;color:#f8fafc;padding:20px">
  <div id="chat">
    <div class="ds-message" data-role="user">Which city is the capital of Gujarat? Options: Surat, Gandhinagar</div>
    <div class="ds-message" data-role="assistant">
      <div class="ds-think-content">Hmm, Surat is a major city and Gandhinagar is the capital. Let me double check: NOT Surat, wait maybe I should output Surat? No, Gandhinagar!</div>
      <div class="ds-markdown"><pre><code>Gandhinagar</code></pre></div>
    </div>
  </div>
  <textarea id="chat-input" placeholder="Message DeepSeek"></textarea>
  <button type="button" aria-label="Send">Send</button>
  <script>
    const inp = document.getElementById('chat-input');
    const chat = document.getElementById('chat');
    function send() {
      const p = inp.value.trim();
      if (!p) return;
      inp.value = '';
      const u = document.createElement('div');
      u.className = 'ds-message';
      u.setAttribute('data-role', 'user');
      u.textContent = p;
      chat.appendChild(u);

      const a = document.createElement('div');
      a.className = 'ds-message';
      a.setAttribute('data-role', 'assistant');
      a.innerHTML = '<div class="ds-think-content">Reasoning: considering Surat vs Rajkot vs Vadodara before picking Gandhinagar.</div>' +
        '<div class="ds-markdown"><pre><code>42</code></pre></div>';
      setTimeout(() => chat.appendChild(a), 180);
    }
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
    document.querySelector('button').addEventListener('click', send);
  </script>
</body>
</html>`;
}

function buildCustomAiMockHtml() {
  return `<!doctype html>
<html>
<head><meta charset="utf-8"><title>Custom AI Mock</title></head>
<body style="font:14px system-ui;background:#111827;color:#f9fafb;padding:20px">
  <div id="messages"></div>
  <div style="position:fixed;bottom:16px;left:16px;right:16px;display:flex;gap:8px">
    <textarea id="custom-input" placeholder="Ask Custom AI"></textarea>
    <button id="customSend" type="button" aria-label="Send">Send</button>
  </div>
  <script>
    const inp = document.getElementById('custom-input');
    const msgs = document.getElementById('messages');
    function send() {
      const p = inp.value.trim();
      if (!p) return;
      inp.value = '';
      const u = document.createElement('div');
      u.setAttribute('data-message-author-role', 'user');
      u.textContent = p;
      msgs.appendChild(u);
      setTimeout(() => {
        const a = document.createElement('div');
        a.setAttribute('data-message-author-role', 'assistant');
        a.innerHTML = '<pre><code>CUSTOM_AI_OK</code></pre>';
        msgs.appendChild(a);
      }, 180);
    }
    document.getElementById('customSend').addEventListener('click', send);
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
  </script>
</body>
</html>`;
}

function buildClaudeMockHtml() {
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Claude Mock</title></head>
<body style="font:14px system-ui;background:#1f1e1b;color:#f5f5f4;padding:20px">
  <div id="chat">
    <div data-testid="user-message">Old question</div>
    <div data-testid="assistant-message" class="font-claude-response"><pre><code>OLD_CLAUDE</code></pre></div>
  </div>
  <div class="ProseMirror" contenteditable="true" role="textbox"></div>
  <button type="button" aria-label="Send Message">Send</button>
  <script>
    const ed = document.querySelector('.ProseMirror');
    const chat = document.getElementById('chat');
    function send() {
      const p = ed.innerText.trim();
      if (!p) return;
      ed.innerText = '';
      const u = document.createElement('div');
      u.setAttribute('data-testid', 'user-message');
      u.textContent = p;
      chat.appendChild(u);
      setTimeout(() => {
        const a = document.createElement('div');
        a.setAttribute('data-testid', 'assistant-message');
        a.className = 'font-claude-response';
        a.setAttribute('data-is-streaming', 'false');
        a.innerHTML = '<pre><code>CLAUDE_OK</code></pre>';
        chat.appendChild(a);
      }, 160);
    }
    document.querySelector('button').addEventListener('click', send);
    ed.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
  </script>
</body></html>`;
}

function buildGeminiMockHtml() {
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Gemini Mock</title></head>
<body style="font:14px system-ui;background:#131314;color:#e3e3e3;padding:20px">
  <div id="chat">
    <user-query>Old Gemini prompt</user-query>
    <model-response>
      <model-thoughts>Old internal thoughts</model-thoughts>
      <message-content><pre><code>OLD_GEMINI</code></pre></message-content>
    </model-response>
  </div>
  <rich-textarea><div class="ql-editor" contenteditable="true" role="textbox"></div></rich-textarea>
  <button type="button" aria-label="Send message">Send</button>
  <script>
    const ed = document.querySelector('.ql-editor');
    const chat = document.getElementById('chat');
    function send() {
      const p = ed.innerText.trim();
      if (!p) return;
      ed.innerText = '';
      const u = document.createElement('user-query');
      u.textContent = p;
      chat.appendChild(u);
      setTimeout(() => {
        const mr = document.createElement('model-response');
        mr.innerHTML = '<model-thoughts>Let me think: definitely NOT wrong answer, maybe 99? No, GEMINI_OK.</model-thoughts>' +
          '<message-content><pre><code>GEMINI_OK</code></pre></message-content>';
        chat.appendChild(mr);
      }, 160);
    }
    document.querySelector('button').addEventListener('click', send);
    ed.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
  </script>
</body></html>`;
}

function buildPerplexityMockHtml() {
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Perplexity Mock</title></head>
<body style="font:14px system-ui;background:#191a1a;color:#ececec;padding:20px">
  <div id="chat"></div>
  <textarea id="ask-input" placeholder="Ask anything..."></textarea>
  <button type="button" aria-label="Submit">Submit</button>
  <script>
    const inp = document.getElementById('ask-input');
    const chat = document.getElementById('chat');
    function send() {
      const p = inp.value.trim();
      if (!p) return;
      inp.value = '';
      const u = document.createElement('div');
      u.setAttribute('data-testid', 'query-text');
      u.textContent = p;
      chat.appendChild(u);
      setTimeout(() => {
        const a = document.createElement('div');
        a.setAttribute('data-testid', 'answer');
        a.className = 'prose';
        a.innerHTML = '<pre><code>PERPLEXITY_OK</code></pre><div data-testid="sources"><a href="https://example.com">BAD_SOURCE</a></div>';
        chat.appendChild(a);
      }, 160);
    }
    document.querySelector('button').addEventListener('click', send);
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } });
  </script>
</body></html>`;
}

(async () => {
  const startedAll = Date.now();
  const executablePath = findPlaywrightChromium();
  const context = await chromium.launchPersistentContext(USER_DATA_DIR, {
    headless: false,
    executablePath,
    permissions: ['clipboard-read', 'clipboard-write'],
    args: [
      `--disable-extensions-except=${EXT_PATH}`,
      `--load-extension=${EXT_PATH}`,
      '--window-size=1440,900'
    ]
  });

  const swErrors = [];
  const pageErrors = [];
  const checks = [];
  const record = (name, ok, detail) => {
    checks.push({ name, ok, detail });
    console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${detail ? ' — ' + detail : ''}`);
  };

  try {
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 15000 });
    const extId = sw.url().split('/')[2];
    sw.on('console', (m) => { if (m.type() === 'error') swErrors.push(m.text()); });

    const popupPage = await context.newPage();
    popupPage.on('pageerror', (e) => pageErrors.push('POPUP: ' + e.message));
    await popupPage.goto(`chrome-extension://${extId}/popup.html`);
    await popupPage.waitForSelector('#provider');

    // Verify popup More options is collapsed by default & screenshot simple UI
    const moreOpenDefault = await popupPage.evaluate(() => document.getElementById('moreOptions')?.open === true);
    record('Popup More options collapsed by default', !moreOpenDefault, `open=${moreOpenDefault}`);

    // Open Google AI Mode tab (plus a regular non-AI Google search tab to verify udm=50 preference!)
    const regGoogle = await context.newPage();
    await regGoogle.route('https://www.google.com/search*', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>Regular Search</body></html>' }));
    await regGoogle.goto('https://www.google.com/search?q=hello', { waitUntil: 'domcontentloaded' });

    const googleAi = await context.newPage();
    googleAi.on('pageerror', (e) => pageErrors.push('GOOGLE_AI: ' + e.message));
    await googleAi.route('https://www.google.com/search?udm=50*', (r) => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: buildGoogleAiModeHtml() }));
    await googleAi.goto('https://www.google.com/search?udm=50', { waitUntil: 'domcontentloaded' });

    // 1. Test Custom AI URL validation (javascript:alert(1) rejected!) + screenshot popup-custom-url.png
    await popupPage.bringToFront();
    await popupPage.selectOption('#provider', 'custom');
    await popupPage.waitForSelector('#customUrlRow', { state: 'visible' });
    await popupPage.fill('#customAiUrl', 'javascript:alert(1)');
    await popupPage.click('#connectAiBtn');
    await popupPage.waitForTimeout(200);
    const badUrlMsg = await popupPage.textContent('#customUrlMsg');
    record('Custom AI rejects javascript:alert(1)', /http|https|valid|allowed|blocked|scheme/i.test(badUrlMsg || ''), `msg="${(badUrlMsg || '').trim()}"`);
    await popupPage.screenshot({ path: path.join(ARTIFACT_DIR, 'popup-custom-url.png') });

    // 2. Test Google AI Mode selection + Connected detection + simple UI screenshot
    await popupPage.selectOption('#provider', 'google-ai');
    await popupPage.waitForFunction(() => /Connected/i.test(document.getElementById('chatBadge')?.textContent || ''), null, { timeout: 6000, polling: 150 });
    const badgeGoogle = await popupPage.textContent('#chatBadge');
    record('Popup detects Google AI Mode (udm=50) tab', /Connected/i.test(badgeGoogle || ''), `badge="${badgeGoogle}"`);
    await popupPage.screenshot({ path: path.join(ARTIFACT_DIR, 'popup-simple-ui.png') });

    // Start Auto with Google AI Mode
    await popupPage.click('#toggleAuto');

    const quizPage = await context.newPage();
    quizPage.on('pageerror', (e) => pageErrors.push('QUIZ: ' + e.message));
    await quizPage.route('https://quiz.g3q.ai/practice-quiz*', (r) => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: buildQuizHtml() }));
    await quizPage.goto('https://quiz.g3q.ai/practice-quiz', { waitUntil: 'domcontentloaded' });

    await quizPage.waitForFunction(() => /Total Time/i.test(document.body.innerText), null, { timeout: 35000, polling: 150 });
    const googleRes = await quizPage.evaluate(() => window.__multiAiResults);
    const googleLog = await googleAi.evaluate(() => window.__googleAiLog);
    record('Google AI Mode preferred udm=50 tab over regular search', googleLog.length === QUESTIONS.length, `prompts=${googleLog.length}`);
    for (const r of googleRes.results) {
      record(`Google AI Mode ${r.id.toUpperCase()}: ${r.label}`, r.ok, r.ok ? 'correct' : 'incorrect');
    }
    await quizPage.screenshot({ path: path.join(ARTIFACT_DIR, 'google-ai-mode-e2e.png') });

    // 3. Test DeepSeek adapter directly (verify .ds-think-content reasoning block is IGNORED!)
    const dsPage = await context.newPage();
    dsPage.on('pageerror', (e) => pageErrors.push('DEEPSEEK: ' + e.message));
    await dsPage.route('https://chat.deepseek.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: buildDeepSeekMockHtml() }));
    await dsPage.goto('https://chat.deepseek.com/', { waitUntil: 'domcontentloaded' });

    const dsReply = await (async () => {
      const pCode = fs.readFileSync(path.join(EXT_PATH, 'shared/providers.js'), 'utf8');
      const aCode = fs.readFileSync(path.join(EXT_PATH, 'ai-content.js'), 'utf8');
      return await dsPage.evaluate(({ pCode, aCode }) => {
        window.__mockHandlers = [];
        window.chrome = {
          runtime: {
            id: 'test-ext-id',
            onMessage: { addListener: (fn) => window.__mockHandlers.push(fn) }
          }
        };
        (0, eval)(pCode);
        (0, eval)(aCode);
        return new Promise((resolve) => {
          const fn = window.__mockHandlers[0];
          fn({ type: 'ASK_AI', prompt: 'What is 6*7?' }, { id: 'test-ext-id' }, resolve);
        });
      }, { pCode, aCode });
    })();
    record('DeepSeek adapter skips .ds-think-content & extracts final answer', dsReply && dsReply.ok && dsReply.answer === '42', JSON.stringify(dsReply));

    // 4. Test Generic Custom AI URL normalization + extraction
    const customPage = await context.newPage();
    customPage.on('pageerror', (e) => pageErrors.push('CUSTOM: ' + e.message));
    await customPage.route('https://custom-ai.example/**', (r) => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: buildCustomAiMockHtml() }));
    await customPage.goto('https://custom-ai.example/chat', { waitUntil: 'domcontentloaded' });

    const normCheck = await popupPage.evaluate(() => ({
      bare: window.G3QProviders.normalizeCustomUrl('custom-ai.example/chat'),
      jsScheme: window.G3QProviders.normalizeCustomUrl('javascript:alert(1)'),
      chromeScheme: window.G3QProviders.normalizeCustomUrl('chrome://settings'),
      scoreUdm50: window.G3QProviders.scoreTabForProvider('https://www.google.com/search?q=test&udm=50', 'google-ai'),
      scoreReg: window.G3QProviders.scoreTabForProvider('https://www.google.com/search?q=test', 'google-ai')
    }));
    record('Providers URL normalization & udm=50 scoring',
      normCheck.bare.ok && normCheck.bare.url === 'https://custom-ai.example/chat' &&
      !normCheck.jsScheme.ok && !normCheck.chromeScheme.ok &&
      normCheck.scoreUdm50 > normCheck.scoreReg,
      JSON.stringify({ bare: normCheck.bare.url, udm50: normCheck.scoreUdm50, reg: normCheck.scoreReg })
    );

    const customReply = await (async () => {
      const pCode = fs.readFileSync(path.join(EXT_PATH, 'shared/providers.js'), 'utf8');
      const aCode = fs.readFileSync(path.join(EXT_PATH, 'ai-content.js'), 'utf8');
      return await customPage.evaluate(({ pCode, aCode }) => {
        window.__mockHandlers = [];
        window.chrome = {
          runtime: {
            id: 'test-ext-id',
            onMessage: { addListener: (fn) => window.__mockHandlers.push(fn) }
          }
        };
        (0, eval)(pCode);
        (0, eval)(aCode);
        return new Promise((resolve) => {
          const fn = window.__mockHandlers[0];
          fn({ type: 'ASK_AI', prompt: 'Ping custom AI' }, { id: 'test-ext-id' }, resolve);
        });
      }, { pCode, aCode });
    })();
    record('Generic Custom AI adapter extracts answer cleanly', customReply && customReply.ok && customReply.answer === 'CUSTOM_AI_OK', JSON.stringify(customReply));

    // 5. Round 2: google.co.in + ignoring Google Images (udm=2) & Shopping (udm=28)
    const r2ScoreCheck = await popupPage.evaluate(() => ({
      inAi: window.G3QProviders.scoreTabForProvider('https://www.google.co.in/search?q=quiz&udm=50', 'google-ai'),
      inReg: window.G3QProviders.scoreTabForProvider('https://www.google.co.in/search?q=quiz', 'google-ai'),
      images: window.G3QProviders.scoreTabForProvider('https://www.google.com/search?q=cats&udm=2', 'google-ai'),
      shopping: window.G3QProviders.scoreTabForProvider('https://www.google.com/search?q=phone&udm=28', 'google-ai'),
      matchIn: window.G3QProviders.urlMatchesProvider('https://www.google.co.in/search?q=quiz&udm=50', 'google-ai')
    }));
    record('google.co.in supported & Images/Shopping (udm=2/28) scored 0',
      r2ScoreCheck.matchIn && r2ScoreCheck.inAi > r2ScoreCheck.inReg && r2ScoreCheck.images === 0 && r2ScoreCheck.shopping === 0,
      JSON.stringify(r2ScoreCheck)
    );

    // 6. Round 2: Verify Google AI Mode follow-up Q2 in same thread does NOT re-read Q1 answer!
    const followUpDistinct = await googleAi.evaluate(() => window.__googleAiLog.length === 4);
    record('Google AI Mode same-thread follow-up turns handled (no Q1 re-read)', followUpDistinct && googleRes.correctCount === QUESTIONS.length, `turns=${googleLog.length}, score=${googleRes.correctCount}/${QUESTIONS.length}`);

    // 7. Round 2: Helper to inject & run ASK_AI on Claude, Gemini, Perplexity mocks
    const runAdapterTest = async (url, html, prompt) => {
      const p = await context.newPage();
      p.on('pageerror', (e) => pageErrors.push(`${url}: ` + e.message));
      await p.route(url + '**', (r) => r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html }));
      await p.goto(url, { waitUntil: 'domcontentloaded' });
      const pCode = fs.readFileSync(path.join(EXT_PATH, 'shared/providers.js'), 'utf8');
      const aCode = fs.readFileSync(path.join(EXT_PATH, 'ai-content.js'), 'utf8');
      return await p.evaluate(({ pCode, aCode, prompt }) => {
        window.__mockHandlers = [];
        window.chrome = {
          runtime: {
            id: 'test-ext-id',
            onMessage: { addListener: (fn) => window.__mockHandlers.push(fn) }
          }
        };
        (0, eval)(pCode);
        (0, eval)(aCode);
        return new Promise((resolve) => {
          window.__mockHandlers[0]({ type: 'ASK_AI', prompt }, { id: 'test-ext-id' }, resolve);
        });
      }, { pCode, aCode, prompt });
    };

    const claudeReply = await runAdapterTest('https://claude.ai/new', buildClaudeMockHtml(), 'Ping Claude');
    record('Claude adapter ignores previous turn & extracts CLAUDE_OK', claudeReply && claudeReply.ok && claudeReply.answer === 'CLAUDE_OK', JSON.stringify(claudeReply));

    const geminiReply = await runAdapterTest('https://gemini.google.com/app', buildGeminiMockHtml(), 'Ping Gemini');
    record('Gemini adapter skips model-thoughts & extracts GEMINI_OK', geminiReply && geminiReply.ok && geminiReply.answer === 'GEMINI_OK', JSON.stringify(geminiReply));

    const pplxReply = await runAdapterTest('https://www.perplexity.ai/', buildPerplexityMockHtml(), 'Ping Perplexity');
    record('Perplexity adapter skips citation sources & extracts PERPLEXITY_OK', pplxReply && pplxReply.ok && pplxReply.answer === 'PERPLEXITY_OK', JSON.stringify(pplxReply));

    const elapsedSec = ((Date.now() - startedAll) / 1000).toFixed(1);
    const passed = checks.every((c) => c.ok) && swErrors.length === 0 && pageErrors.length === 0;
    const report = { passed, elapsedSec, checks, swErrors, pageErrors };
    fs.writeFileSync(path.join(OUT_DIR, 'multi-ai-report.json'), JSON.stringify(report, null, 2));
    console.log('\nMULTI-AI REPORT:', JSON.stringify(report, null, 2));
    if (!passed) process.exit(1);
  } finally {
    await context.close();
    try { fs.rmSync(USER_DATA_DIR, { recursive: true, force: true }); } catch {}
  }
})().catch((e) => {
  console.error('MULTI-AI E2E FAILED:', e);
  process.exit(1);
});
