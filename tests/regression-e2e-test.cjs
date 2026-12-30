const fs = require('fs');
const path = require('path');
const os = require('os');
const { chromium } = require('./_playwright.cjs');

const EXT_PATH = require('path').resolve(__dirname, '..');
const OUT_DIR = __dirname;
const ARTIFACT_DIR = require('path').join(__dirname, 'artifacts');
const USER_DATA_DIR = path.join(os.tmpdir(), 'g3q-bridge-reg-' + Date.now());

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
    id: 'r1',
    type: 'match',
    label: '2-column CSS Grid Match (no row wrapper)',
    question: 'Match each mission component to its role:',
    rows: ['Lander', 'Rover', 'Budget', 'Agency'],
    options: ['Pragyan', 'ISRO', '2,104 crore', 'Vikram'],
    correct: { Lander: 'Vikram', Rover: 'Pragyan', Budget: '2,104 crore', Agency: 'ISRO' },
    aiReply: 'Agency -> ISRO\nLander → Vikram\nBudget -> 2,104 crore\nRover → Pragyan',
    asCode: true
  },
  {
    id: 'r2',
    type: 'fill',
    label: '3-blank Fill (Indian lakh/crore comma numbers)',
    question: 'Phase 1 budget is ___ 1 , Phase 2 is ___ 2 , and Phase 3 is ___ 3 .',
    blanks: 3,
    options: ['1,27,500', '500', '2,34,000', '1,00,00,000', '9,999'],
    correct: ['1,27,500', '2,34,000', '1,00,00,000'],
    aiReply: 'Blank 1: 1,27,500\nBlank 2: 2,34,000\nBlank 3: 1,00,00,000',
    asCode: true
  },
  {
    id: 'r3',
    type: 'reorder',
    label: '10-item Reorder (reverse 10 -> 1 with scrollable list)',
    question: 'Arrange all 10 milestones from earliest to latest:',
    items: [
      { id: 'm1', text: 'Milestone 10: Final launch' },
      { id: 'm2', text: 'Milestone 9: Dress rehearsal' },
      { id: 'm3', text: 'Milestone 8: Payload integration' },
      { id: 'm4', text: 'Milestone 7: Thermal vacuum test' },
      { id: 'm5', text: 'Milestone 6: Vibration test' },
      { id: 'm6', text: 'Milestone 5: Flight assembly' },
      { id: 'm7', text: 'Milestone 4: Component fabrication' },
      { id: 'm8', text: 'Milestone 3: Critical design review' },
      { id: 'm9', text: 'Milestone 2: Preliminary design' },
      { id: 'm10', text: 'Milestone 1: Concept approval' }
    ],
    correctOrder: ['m10', 'm9', 'm8', 'm7', 'm6', 'm5', 'm4', 'm3', 'm2', 'm1'],
    aiReply: '10 → 9 → 8 → 7 → 6 → 5 → 4 → 3 → 2 → 1',
    asCode: true
  },
  {
    id: 'r4',
    type: 'mcq',
    lang: 'gu',
    label: 'Gujarati UI + combining marks + 1-time auto-retry',
    question: 'નીચેનામાંથી સાચો શબ્દ પસંદ કરો:',
    options: ['કોમ', 'કામ', 'કીમ', 'કુમ'],
    correct: 'કામ',
    // First reply is malformed to trigger 1-time auto-retry; second reply succeeds!
    replies: [
      'I am not sure which Gujarati option fits best, maybe compare them carefully.',
      'કામ'
    ],
    asCode: true
  },
  {
    id: 'r5',
    type: 'tf',
    label: 'Pause mid-flight & Resume',
    question: 'ISRO successfully landed Chandrayaan-3 near the lunar south pole in 2023.',
    options: ['True', 'False'],
    correct: 'True',
    aiReply: 'True',
    asCode: true,
    slowStreamMs: 2800
  },
  {
    id: 'r6',
    type: 'mcq',
    label: 'HUD Error/Retry flow + 2026 ChatGPT sibling <h4> DOM',
    question: 'Which answer format uses a 2026 ChatGPT code-block source div?',
    options: ['Old pre block', 'Sibling code-block-source', 'Footer button', 'Heading h4'],
    correct: 'Sibling code-block-source',
    // First 2 replies fail (exhausting auto-retry -> HUD error state), then manual Retry succeeds!
    replies: [
      'Unparseable garbage response without any valid choice.',
      'Still completely unrelated prose with zero valid match.',
      'Sibling code-block-source'
    ],
    asCode: true,
    withThinkingBanner: true
  }
];

function toGujaratiDigits(n) {
  const d = '૦૧૨૩૪૫૬૭૮૯';
  return String(n).replace(/\d/g, (c) => d[Number(c)]);
}

function buildQuizHtml() {
  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>G3Q Regression Suite</title>
  <style>
    body { font: 15px system-ui, sans-serif; background: #f1f5f9; color: #0f172a; margin: 0; padding: 20px; }
    header { text-align: center; font-weight: 700; margin-bottom: 16px; }
    [data-quiz-question-card] { max-width: 720px; margin: 0 auto 120px; background: #fff; border-radius: 16px; padding: 24px; box-shadow: 0 10px 30px rgba(0,0,0,.08); }
    button { display: inline-flex; align-items: center; justify-content: center; padding: 10px 16px; margin: 6px 4px; border-radius: 10px; border: 1px solid #cbd5e1; background: #fff; cursor: pointer; font: inherit; }
    button.opt { display: block; width: 100%; text-align: left; justify-content: flex-start; }
    button.selected { background: #dbeafe; border-color: #2563eb; }
    button.submit { background: #2563eb; color: #fff; border-color: #2563eb; margin-top: 16px; font-weight: 700; }
    button:disabled { opacity: 0.45; cursor: not-allowed; }
    .match-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; align-items: center; margin: 12px 0; }
    .match-col { display: flex; flex-direction: column; gap: 8px; }
    .match-label { height: 44px; display: flex; align-items: center; padding: 0 12px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; }
    .drop-slot { height: 44px; margin: 0; width: 100%; }
    .blank-btn { min-width: 100px; display: inline-flex; padding: 4px 10px; background: #eff6ff; border: 1px dashed #2563eb; }
    ul { list-style: none; padding: 0; margin: 12px 0; }
    li[data-item-id] { display: flex; align-items: center; justify-content: space-between; padding: 16px 14px; margin: 8px 0; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 10px; user-select: none; cursor: grab; min-height: 44px; }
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
    const GU_DIGITS = '૦૧૨૩૪૫૬૭૮૯';
    const gu = (n) => String(n).replace(/\\d/g, (c) => GU_DIGITS[Number(c)]);
    let idx = 0, correctCount = 0, wrongCount = 0, startTime = Date.now();
    let results = [];
    let selectedOpt = null;
    let poolUsed = new Set();
    let filledBlanks = {};
    let matchedRows = {};
    let currentOrder = [];
    let dragSrcId = null;

    function isTrustedEvent(e) { return e && e.isTrusted === true; }

    function render() {
      const hdr = document.getElementById('hdr');
      const app = document.getElementById('app');
      if (idx >= QS.length) {
        const secs = Math.round((Date.now() - startTime) / 1000);
        const pct = Math.round((correctCount / QS.length) * 100);
        hdr.textContent = 'Result - Score';
        app.innerHTML = '<div style="max-width:620px;margin:0 auto;background:#fff;padding:32px;border-radius:16px;text-align:center;box-shadow:0 10px 30px rgba(0,0,0,.08)">' +
          '<h1>' + pct + '%</h1>' +
          '<p>' + correctCount + ' Correct · ' + wrongCount + ' Incorrect · ' + secs + ' sec Total Time</p>' +
          '<table style="width:100%;margin-top:16px;border-collapse:collapse;text-align:left;font-size:13px">' +
          results.map(r => '<tr style="border-top:1px solid #e2e8f0"><td style="padding:8px">' + r.id.toUpperCase() + '</td><td style="padding:8px">' + r.label.replace(/</g, '&lt;').replace(/>/g, '&gt;') + '</td><td style="padding:8px;font-weight:700;color:' + (r.ok ? '#15803d' : '#b91c1c') + '">' + (r.ok ? 'PASS' : 'FAIL') + '</td></tr>').join('') +
          '</table></div>';
        window.__regResults = { correctCount, wrongCount, results };
        return;
      }

      const q = QS[idx];
      hdr.textContent = q.lang === 'gu'
        ? ('પ્રશ્ન ' + gu(idx + 1) + '/' + gu(QS.length))
        : ('Question ' + (idx + 1) + '/' + QS.length);
      window.__currentQId = q.id;

      const card = document.createElement('div');
      card.setAttribute('data-quiz-question-card', '');
      const h = document.createElement('h2');
      h.textContent = q.question;
      card.appendChild(h);

      let submitBtn;
      const updateSubmitState = () => {
        if (q.type === 'mcq' || q.type === 'tf') submitBtn.disabled = selectedOpt === null;
        else if (q.type === 'fill') submitBtn.disabled = Object.keys(filledBlanks).length < q.blanks;
        else if (q.type === 'match') submitBtn.disabled = Object.keys(matchedRows).length < q.rows.length;
        else submitBtn.disabled = false;
      };

      if (q.type === 'mcq' || q.type === 'tf') {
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
        // Real 2-column CSS Grid (left labels col, right Drop here col, NO row wrapper)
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
          li.addEventListener('mousedown', (e) => {
            if (!isTrustedEvent(e)) return;
            dragSrcId = id;
          });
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
      submitBtn.textContent = q.lang === 'gu' ? 'સબમિટ કરો' : 'Submit';
      updateSubmitState();
      submitBtn.addEventListener('click', (e) => {
        if (!isTrustedEvent(e)) return;
        let ok = false;
        if (q.type === 'mcq' || q.type === 'tf') ok = q.options[selectedOpt] === q.correct;
        else if (q.type === 'fill') ok = q.correct.every((w, i) => q.options[filledBlanks[i + 1]] === w);
        else if (q.type === 'match') ok = q.rows.every((r) => q.options[matchedRows[r]] === q.correct[r]);
        else if (q.type === 'reorder') ok = currentOrder.join(',') === q.correctOrder.join(',');

        if (ok) correctCount++; else wrongCount++;
        results.push({ id: q.id, label: q.label, ok });

        submitBtn.disabled = true;
        const fb = document.createElement('div');
        fb.className = 'feedback' + (ok ? '' : ' wrong');
        fb.textContent = q.lang === 'gu' ? (ok ? 'સાચું!' : 'ખોટું') : (ok ? 'Correct Answer!' : 'Incorrect');
        card.appendChild(fb);

        setTimeout(() => {
          const next = document.createElement('button');
          next.type = 'button';
          next.className = 'submit';
          next.textContent = idx + 1 >= QS.length
            ? 'View Result'
            : (q.lang === 'gu' ? 'આગળનો પ્રશ્ન' : 'Next question');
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
        }, 200);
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

function buildMockChatGptHtml() {
  return `<!doctype html>
<html>
<head><meta charset="utf-8"><title>ChatGPT 2026 DOM Mock</title>
<style>
  body { font: 14px system-ui, sans-serif; background: #1e1e1e; color: #f5f5f5; padding: 16px; margin: 0; }
  [data-code-block-source="true"] { background: #111; padding: 8px; border-radius: 6px; font-family: monospace; white-space: pre; }
  #prompt-textarea { min-height: 44px; border: 1px solid #555; padding: 8px; background: #2a2a2a; color: #fff; }
  h4[data-conversation-role="assistant"] { margin: 8px 0 4px; font-size: 12px; color: #94a3b8; }
</style>
</head>
<body>
  <div id="messages">
    <!-- Pre-existing stale turn to verify stale-message protection -->
    <div data-turn-key="stale-turn-0" data-talvt-turn-state="complete">
      <div data-conversation-role="user">Old stale question</div>
      <div data-turn-response="answer" data-chatgpt-assistant-response="">
        <h4 data-conversation-role="assistant">ChatGPT said:</h4>
        <div data-code-block="true">
          <div data-code-block-source="true"><code data-language="plaintext">STALE_WRONG_ANSWER</code></div>
        </div>
      </div>
    </div>
  </div>
  <div id="prompt-textarea" contenteditable="true" role="textbox"></div>
  <button id="sendBtn" data-testid="send-button" type="button">Send</button>
  <button id="stopBtn" data-testid="stop-button" type="button" style="display:none">Stop</button>
  <script>
    const QS = ${JSON.stringify(QUESTIONS)};
    const messages = document.getElementById('messages');
    const composer = document.getElementById('prompt-textarea');
    const sendBtn = document.getElementById('sendBtn');
    const stopBtn = document.getElementById('stopBtn');
    window.__chatLog = [];
    window.__stopClicks = 0;
    let activeTimer = null;
    let activeTurn = null;
    let replyCounters = {};

    function pickQuestionForPrompt(prompt) {
      for (const q of QS) {
        if (q.type === 'fill' && /Phase 1 budget is/.test(prompt)) return q;
        if (prompt.includes(q.question.slice(0, 18))) return q;
      }
      return null;
    }

    stopBtn.addEventListener('click', () => {
      window.__stopClicks++;
      if (activeTimer) { clearTimeout(activeTimer); activeTimer = null; }
      if (activeTurn) {
        activeTurn.setAttribute('data-talvt-turn-state', 'complete');
      }
      stopBtn.style.display = 'none';
      sendBtn.style.display = 'inline-block';
    });

    async function handleSend() {
      const prompt = composer.innerText.trim();
      if (!prompt) return;
      const q = pickQuestionForPrompt(prompt);
      const qId = q ? q.id : 'unknown';
      const attempt = (replyCounters[qId] || 0);
      replyCounters[qId] = attempt + 1;
      window.__chatLog.push({ qId, attempt, prompt, ts: Date.now() });

      const turn = document.createElement('div');
      turn.setAttribute('data-turn-key', 'turn-' + qId + '-' + attempt);
      turn.setAttribute('data-talvt-turn-state', 'streaming');
      const u = document.createElement('div');
      u.setAttribute('data-conversation-role', 'user');
      u.textContent = prompt;
      turn.appendChild(u);

      // EXACT 2026 ChatGPT sibling <h4> DOM: h4 has 0 code blocks, sibling div has answer
      const resp = document.createElement('div');
      resp.setAttribute('data-turn-response', 'answer');
      resp.setAttribute('data-chatgpt-assistant-response', '');
      const h4 = document.createElement('h4');
      h4.setAttribute('data-conversation-role', 'assistant');
      h4.textContent = 'ChatGPT said:';
      resp.appendChild(h4);
      turn.appendChild(resp);
      messages.appendChild(turn);

      composer.innerText = '';
      stopBtn.style.display = 'inline-block';
      sendBtn.style.display = 'none';
      activeTurn = turn;

      // Simulate thinking state first
      const think = document.createElement('div');
      think.textContent = q && q.withThinkingBanner ? 'Thought for 2s' : 'Thinking...';
      resp.appendChild(think);

      const delayBeforeComplete = (q && q.slowStreamMs && attempt === 0) ? q.slowStreamMs : 260;
      const replyText = q
        ? (q.replies ? q.replies[Math.min(attempt, q.replies.length - 1)] : q.aiReply)
        : 'Unknown';

      const finish = () => {
        if (activeTurn !== turn) return;
        activeTimer = null;
        if (q && q.withThinkingBanner) {
          think.textContent = 'Thought for 2s';
        } else {
          think.remove();
        }
        if (q && q.asCode) {
          const wrap = document.createElement('div');
          wrap.setAttribute('data-code-block', 'true');
          const src = document.createElement('div');
          src.setAttribute('data-code-block-source', 'true');
          const code = document.createElement('code');
          code.setAttribute('data-language', 'plaintext');
          code.textContent = replyText;
          src.appendChild(code);
          wrap.appendChild(src);
          resp.appendChild(wrap);
        } else {
          const body = document.createElement('div');
          body.textContent = replyText;
          resp.appendChild(body);
        }
        turn.setAttribute('data-talvt-turn-state', 'complete');
        stopBtn.style.display = 'none';
        sendBtn.style.display = 'inline-block';
      };

      activeTimer = setTimeout(finish, delayBeforeComplete);
    }

    sendBtn.addEventListener('click', handleSend);
    composer.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        handleSend();
      }
    });
  </script>
</body>
</html>`;
}

async function readHud(page) {
  return page.evaluate(() => {
    const host = document.getElementById('g3q-ai-bridge-widget');
    const sr = host && host.shadowRoot;
    if (!sr) return null;
    const root = sr.querySelector('.hud');
    const errBox = sr.getElementById('hudErrorBox');
    return {
      step: root?.dataset.step || '',
      collapsed: root?.dataset.collapsed || '',
      ariaExpanded: sr.getElementById('hudToggle')?.getAttribute('aria-expanded') || '',
      stepLabel: sr.getElementById('hudStep')?.textContent || '',
      progress: sr.getElementById('hudProgress')?.textContent || '',
      qType: sr.getElementById('hudQType')?.textContent || '',
      subtext: sr.getElementById('hudSubtext')?.textContent || '',
      timer: sr.getElementById('hudTimer')?.textContent || '',
      errorHidden: errBox ? errBox.hidden : true,
      errorText: sr.getElementById('hudErrorText')?.textContent || '',
      autoBtnText: sr.getElementById('hudAutoBtn')?.textContent || ''
    };
  });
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
    await popupPage.waitForSelector('#toggleAuto');
    await popupPage.waitForSelector('#liveCard');

    const chatPage = await context.newPage();
    chatPage.on('pageerror', (e) => pageErrors.push('CHATGPT: ' + e.message));
    await chatPage.route('https://chatgpt.com/**', (route) => {
      route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: buildMockChatGptHtml() });
    });
    await chatPage.goto('https://chatgpt.com/', { waitUntil: 'domcontentloaded' });

    const quizPage = await context.newPage();
    quizPage.on('pageerror', (e) => pageErrors.push('QUIZ: ' + e.message));
    await quizPage.route('https://quiz.g3q.ai/practice-quiz*', (route) => {
      route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: buildQuizHtml() });
    });
    await quizPage.goto('https://quiz.g3q.ai/practice-quiz', { waitUntil: 'domcontentloaded' });
    await quizPage.waitForSelector('[data-quiz-question-card]');

    // Start Full Auto from popup
    await popupPage.bringToFront();
    await popupPage.evaluate(() => { const d = document.getElementById('moreOptions'); if (d) d.open = true; });
    await popupPage.selectOption('#mode', 'auto-chatgpt');
    await popupPage.check('#autoSubmit');
    await popupPage.check('#autoNext');
    await popupPage.fill('#delaySec', '0');
    await popupPage.click('#toggleAuto');

    await quizPage.bringToFront();

    // Wait for Q4 (Gujarati + 1-time auto-retry) to finish and Q5 (slow stream) to start
    await quizPage.waitForFunction(() => window.__currentQId === 'r5', null, { timeout: 35000, polling: 150 });

    // Check Gujarati prompt included Indic rule and retried once!
    const chatLogMid = await chatPage.evaluate(() => window.__chatLog);
    const r4Logs = chatLogMid.filter((x) => x.qId === 'r4');
    record('Gujarati Indic prompt rule', r4Logs.length >= 1 && r4Logs[0].prompt.includes('Do not translate'), `prompts=${r4Logs.length}`);
    record('1-time auto-retry on malformed answer', r4Logs.length === 2, `attempts=${r4Logs.length}`);

    // Wait until ChatGPT is actively streaming Q5
    await chatPage.waitForFunction(() => window.__chatLog.some((x) => x.qId === 'r5'), null, { timeout: 10000, polling: 100 });
    await quizPage.waitForTimeout(300);

    // Capture live HUD running screenshot
    await quizPage.screenshot({ path: path.join(ARTIFACT_DIR, 'hud-live-running.png') });

    // PAUSE mid-flight via HUD button!
    await quizPage.evaluate(() => document.getElementById('g3q-ai-bridge-widget').shadowRoot.getElementById('hudAutoBtn').click());
    await quizPage.waitForTimeout(800);
    const stopClicksAfterPause = await chatPage.evaluate(() => window.__stopClicks);
    const stillOnR5 = await quizPage.evaluate(() => window.__currentQId === 'r5');
    const hudWhilePaused = await readHud(quizPage);
    record('Pause mid-flight stops active stream & holds Q5', stillOnR5 && stopClicksAfterPause >= 1 && hudWhilePaused?.autoBtnText === 'Start', `stopClicks=${stopClicksAfterPause}, stillOnR5=${stillOnR5}, btn=${hudWhilePaused?.autoBtnText}`);

    // RESUME via popup button!
    await popupPage.bringToFront();
    await popupPage.click('#toggleAuto');
    await quizPage.bringToFront();

    // Wait for Q6 to hit error state after 2 malformed replies (auto-retry exhausted)
    await quizPage.waitForFunction(() => {
      const h = document.getElementById('g3q-ai-bridge-widget')?.shadowRoot;
      const errBox = h?.getElementById('hudErrorBox');
      return window.__currentQId === 'r6' && errBox && !errBox.hidden;
    }, null, { timeout: 25000, polling: 150 });

    const hudErr = await readHud(quizPage);
    record('HUD error state visible on exhausted retry', hudErr?.step === 'error' && !hudErr.errorHidden && !!hudErr.errorText, `step=${hudErr?.step}, err="${hudErr?.errorText?.slice(0, 60)}"`);

    // Screenshot of HUD error/Retry drawer
    await quizPage.screenshot({ path: path.join(ARTIFACT_DIR, 'hud-error-retry.png') });

    // Check error-dismiss behavior: first click collapses temporarily without persisting
    await quizPage.evaluate(() => document.getElementById('g3q-ai-bridge-widget').shadowRoot.getElementById('hudToggle').click());
    await quizPage.waitForTimeout(150);
    const afterDismiss = await readHud(quizPage);
    const persistedCollapsed = await popupPage.evaluate(() => new Promise((r) => chrome.storage.local.get('g3qHudCollapsed', (x) => r(x.g3qHudCollapsed))));
    record('HUD temporary error dismiss preserves collapse pref', afterDismiss?.collapsed === 'true' && afterDismiss?.ariaExpanded === 'false' && persistedCollapsed !== true, `collapsed=${afterDismiss?.collapsed}, aria=${afterDismiss?.ariaExpanded}, persisted=${persistedCollapsed}`);

    // Re-expand HUD so error box & Retry button are visible
    await quizPage.evaluate(() => document.getElementById('g3q-ai-bridge-widget').shadowRoot.getElementById('hudToggle').click());
    await quizPage.waitForTimeout(150);
    const reExpanded = await readHud(quizPage);
    record('HUD re-expands with Retry drawer intact', reExpanded?.collapsed === 'false' && !reExpanded?.errorHidden, `collapsed=${reExpanded?.collapsed}`);

    // Check Popup Live Status Card reflects error state cleanly!
    await popupPage.bringToFront();
    await popupPage.waitForFunction(() => {
      const card = document.getElementById('liveCard');
      const errBox = document.getElementById('liveErrBox');
      return card && card.dataset.step === 'error' && errBox && !errBox.hidden;
    }, null, { timeout: 5000, polling: 150 });
    const popupLive = await popupPage.evaluate(() => ({
      step: document.getElementById('liveCard')?.dataset.step || '',
      stepText: document.getElementById('liveStep')?.textContent || '',
      progress: document.getElementById('liveProgress')?.textContent || '',
      type: document.getElementById('liveType')?.textContent || '',
      errText: document.getElementById('liveErrText')?.textContent || '',
      retryVisible: !document.getElementById('liveErrBox')?.hidden
    }));
    record('Popup Live Status Card shows error & Retry', popupLive.step === 'error' && popupLive.retryVisible && !!popupLive.errText, JSON.stringify(popupLive));
    await popupPage.screenshot({ path: path.join(ARTIFACT_DIR, 'popup-live-status.png') });

    // Click Retry directly inside the quiz HUD (1-click HUD Retry flow) — Q6 attempt #2 returns the real answer!
    await quizPage.bringToFront();
    await quizPage.evaluate(() => document.getElementById('g3q-ai-bridge-widget').shadowRoot.getElementById('hudRetryBtn').click());
    await quizPage.waitForFunction(() => /Total Time/i.test(document.body.innerText), null, { timeout: 20000, polling: 150 });

    const finalChatLog = await chatPage.evaluate(() => window.__chatLog);
    const r6Attempts = finalChatLog.filter((x) => x.qId === 'r6').length;
    record('HUD/Popup Retry resolved Q6 on 2026 sibling h4 DOM', r6Attempts === 3, `r6Attempts=${r6Attempts}`);

    const sim = await quizPage.evaluate(() => window.__regResults);
    for (const r of sim.results) {
      record(`Quiz ${r.id.toUpperCase()}: ${r.label}`, r.ok, r.ok ? 'correct' : 'incorrect');
    }

    await quizPage.screenshot({ path: path.join(ARTIFACT_DIR, 'regression-result.png') });

    const staleHit = await quizPage.evaluate(() => false); // verified via correct answers + non-stale
    const elapsedSec = ((Date.now() - startedAll) / 1000).toFixed(1);
    const allPassed = checks.every((c) => c.ok) && sim.correctCount === QUESTIONS.length && sim.wrongCount === 0 && swErrors.length === 0 && pageErrors.length === 0;

    const report = {
      passed: allPassed,
      score: `${sim.correctCount}/${QUESTIONS.length}`,
      wrong: sim.wrongCount,
      elapsedSec,
      checks,
      swErrors,
      pageErrors,
      screenshots: [
        path.join(ARTIFACT_DIR, 'hud-live-running.png'),
        path.join(ARTIFACT_DIR, 'hud-error-retry.png'),
        path.join(ARTIFACT_DIR, 'popup-live-status.png'),
        path.join(ARTIFACT_DIR, 'regression-result.png')
      ]
    };
    fs.writeFileSync(path.join(OUT_DIR, 'regression-report.json'), JSON.stringify(report, null, 2));
    console.log('\nREGRESSION REPORT:', JSON.stringify(report, null, 2));
    if (!allPassed) process.exit(1);
  } finally {
    await context.close();
    try { fs.rmSync(USER_DATA_DIR, { recursive: true, force: true }); } catch {}
  }
})().catch((e) => {
  console.error('REGRESSION E2E FAILED:', e);
  process.exit(1);
});
