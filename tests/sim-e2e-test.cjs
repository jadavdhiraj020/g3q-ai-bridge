const fs = require('fs');
const path = require('path');
const os = require('os');
const { chromium, findPlaywrightChromium } = require('./_playwright.cjs');

const EXT_PATH = require('path').resolve(__dirname, '..');
const OUT_DIR = path.join(__dirname, 'artifacts');
const USER_DATA_DIR = path.join(os.tmpdir(), 'g3q-bridge-sim-' + Date.now());

const QUESTIONS = [
  {
    id: 'q1', type: 'mcq', label: 'MCQ (normal)',
    question: 'Which city is the capital of Gujarat?',
    options: ['Surat', 'Gandhinagar', 'Rajkot', 'Vadodara'],
    correct: 'Gandhinagar',
    aiReply: 'Gandhinagar', asCode: true, lang: ''
  },
  {
    id: 'q2', type: 'tf', label: 'True/False (tagged code fence)',
    question: 'India launched the Digital India program on July 1, 2015.',
    options: ['True', 'False'],
    correct: 'True',
    aiReply: 'True', asCode: true, lang: 'plaintext'
  },
  {
    id: 'q3', type: 'fill', label: 'Fill blank (single)',
    question: 'The Vande Bharat Express targets ___ 1 trains by 2047.',
    blanks: 1,
    options: ['800', '4,500', '1,200', '3,000'],
    correct: ['4,500'],
    aiReply: 'Blank 1: 4,500', asCode: true
  },
  {
    id: 'q4', type: 'fill', label: 'Fill blank (2 blanks with commas)',
    question: 'Chandrayaan-4 budget is ___ 1 crore and target export is ___ 2 crore.',
    blanks: 2,
    options: ['2,104', '38,424', '1,000', '5,000'],
    correct: ['2,104', '38,424'],
    aiReply: 'Blank 1: 2,104, Blank 2: 38,424', asCode: true
  },
  {
    id: 'q5', type: 'fill', label: 'Fill blank (duplicate identical options)',
    question: 'Phase 1 got ___ 1 and Phase 2 got ___ 2 .',
    blanks: 2,
    options: ['10,000 crore', '5,000 crore', '10,000 crore', '2,000 crore'],
    correct: ['10,000 crore', '10,000 crore'],
    aiReply: 'Blank 1: 10,000 crore, Blank 2: 10,000 crore', asCode: true
  },
  {
    id: 'q6', type: 'match', label: 'Match (mixed → and ->, shuffled order)',
    question: 'Match the mission details correctly.',
    rows: ['Lander', 'Rover', 'Budget', 'Agency'],
    options: ['Pragyan', 'ISRO', 'Vikram', '2,104 crore'],
    correct: { Lander: 'Vikram', Rover: 'Pragyan', Budget: '2,104 crore', Agency: 'ISRO' },
    aiReply: 'Agency -> ISRO\nLander → Vikram\nBudget -> 2,104 crore\nRover → Pragyan', asCode: true
  },
  {
    id: 'q7', type: 'match', label: 'Match (plain text without code block)',
    question: 'Match each pillar with its number.',
    rows: ['First', 'Second'],
    options: ['Two', 'One'],
    correct: { First: 'One', Second: 'Two' },
    aiReply: 'First -> One\nSecond -> Two', asCode: false
  },
  {
    id: 'q8', type: 'reorder', label: 'Reorder (screenshot format 4 → 2 → 3 → 1)',
    question: 'Arrange the TTDF process steps in logical order:',
    items: [
      { id: 't1', text: 'These projects will help in developing future new technologies.' },
      { id: 't2', text: 'Proposals for various R&D projects were prepared under the TTDF fund.' },
      { id: 't3', text: '136 R&D projects were approved by June 2026.' },
      { id: 't4', text: 'Government decides to boost research in the telecom sector.' }
    ],
    correctOrder: ['t4', 't2', 't3', 't1'],
    aiReply: '4 → 2 → 3 → 1', asCode: true
  },
  {
    id: 'q9', type: 'reorder', label: 'Reorder (full reverse 4 -> 3 -> 2 -> 1)',
    question: 'Arrange stages from start to finish:',
    items: [
      { id: 'r1', text: 'Stage four: completion' },
      { id: 'r2', text: 'Stage three: testing' },
      { id: 'r3', text: 'Stage two: building' },
      { id: 'r4', text: 'Stage one: planning' }
    ],
    correctOrder: ['r4', 'r3', 'r2', 'r1'],
    aiReply: '4 -> 3 -> 2 -> 1', asCode: true
  },
  {
    id: 'q10', type: 'mcq', label: 'MCQ (punctuation & quotes in answer)',
    question: 'Which framework focuses on seven streams?',
    options: ["'Sapta Dhara' framework", 'Digital India', 'Make in India', 'Sagarmala'],
    correct: "'Sapta Dhara' framework",
    aiReply: "\"'Sapta Dhara' framework\"", asCode: true
  }
];

function buildQuizHtml(questions = QUESTIONS) {
  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>G3Q Practice Quiz (Simulation)</title>
  <style>
    body { font: 15px system-ui, sans-serif; background: #f1f5f9; color: #0f172a; margin: 0; padding: 24px; }
    header { text-align: center; font-weight: 700; margin-bottom: 18px; }
    [data-quiz-question-card] { max-width: 680px; margin: 0 auto; background: #fff; border-radius: 16px; padding: 24px; box-shadow: 0 10px 30px rgba(0,0,0,.08); }
    button { display: inline-flex; align-items: center; justify-content: center; padding: 10px 16px; margin: 6px 4px; border-radius: 10px; border: 1px solid #cbd5e1; background: #fff; cursor: pointer; font: inherit; }
    button.opt { display: block; width: 100%; text-align: left; justify-content: flex-start; }
    button.selected { background: #dbeafe; border-color: #2563eb; }
    button.submit { background: #2563eb; color: #fff; border-color: #2563eb; margin-top: 16px; font-weight: 700; }
    button:disabled { opacity: 0.45; cursor: not-allowed; }
    .match-row { display: flex; align-items: center; justify-content: space-between; margin: 8px 0; padding: 6px 10px; background: #f8fafc; border-radius: 8px; }
    .match-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; align-items: center; margin: 12px 0; }
    .match-col { display: flex; flex-direction: column; gap: 8px; }
    .match-label { height: 42px; display: flex; align-items: center; padding: 0 12px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; }
    .drop-slot { min-width: 160px; }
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
    const QS = ${JSON.stringify(questions)};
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
        app.innerHTML = '<div style="max-width:600px;margin:0 auto;background:#fff;padding:28px;border-radius:16px;text-align:center">' +
          '<h1>' + pct + '%</h1>' +
          '<p>' + correctCount + ' Correct ' + wrongCount + ' Incorrect ' + secs + ' sec Total Time</p></div>';
        window.__simResults = { correctCount, wrongCount, results };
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
            if (!isTrustedEvent(e)) return; // Enforce real trusted clicks just like live site!
            selectedOpt = i;
            [...card.querySelectorAll('button.opt')].forEach((x, xi) => x.classList.toggle('selected', xi === i));
            updateSubmitState();
          });
          card.appendChild(b);
        });
      } else if (q.type === 'fill') {
        // Render blanks inline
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
              if (!isTrustedEvent(e)) return;
              if (selectedOpt === null) return;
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
        if (q.id === 'q6') {
          // Real 2-column CSS Grid layout (NO row wrappers — matches live quiz.g3q.ai!)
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
            drop.style.height = '42px';
            drop.style.margin = '0';
            drop.textContent = matchedRows[row] !== undefined ? q.options[matchedRows[row]] : 'Drop here';
            drop.addEventListener('click', (e) => {
              if (!isTrustedEvent(e)) return;
              if (selectedOpt === null) return;
              matchedRows[row] = selectedOpt;
              poolUsed.add(selectedOpt);
              selectedOpt = null;
              render();
            });
            rightCol.appendChild(drop);
          });
          grid.append(leftCol, rightCol);
          card.appendChild(grid);
        } else {
          q.rows.forEach((row) => {
            const wrap = document.createElement('div');
            wrap.className = 'match-row';
            const lbl = document.createElement('span');
            lbl.textContent = row;
            const drop = document.createElement('button');
            drop.type = 'button';
            drop.className = 'drop-slot';
            drop.textContent = matchedRows[row] !== undefined ? q.options[matchedRows[row]] : 'Drop here';
            drop.addEventListener('click', (e) => {
              if (!isTrustedEvent(e)) return;
              if (selectedOpt === null) return;
              matchedRows[row] = selectedOpt;
              poolUsed.add(selectedOpt);
              selectedOpt = null;
              render();
            });
            wrap.append(lbl, drop);
            card.appendChild(wrap);
          });
        }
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
          badge.className = q.plainBadge ? '' : 'badge';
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
      submitBtn.textContent = 'Submit';
      updateSubmitState();
      submitBtn.addEventListener('click', async (e) => {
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
        fb.textContent = q.feedback ? 'Checking Answer...' : (ok ? 'Correct Answer!' : 'Incorrect');
        card.appendChild(fb);

        setTimeout(() => {
          if (q.feedback) fb.innerText = 'Correct Answer: ' + q.feedback + '\\n' + (ok ? 'Correct Answer!' : 'Incorrect Answer!');
          const next = document.createElement('button');
          next.type = 'button';
          next.className = 'submit';
          next.textContent = idx + 1 >= QS.length ? 'View Result' : 'Next question';
          next.addEventListener('click', (ev) => {
            if (!isTrustedEvent(ev)) return;
            if (q.retryResult && !next.dataset.tried) {
              next.dataset.tried = '1';
              next.disabled = true;
              setTimeout(() => { next.disabled = false; }, 180);
              return;
            }
            idx++;
            selectedOpt = null;
            poolUsed = new Set();
            filledBlanks = {};
            matchedRows = {};
            currentOrder = [];
            render();
          });
          card.appendChild(next);
        }, q.feedback ? 2400 : 250);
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

function buildMockChatGptHtml(questions) {
  return `<!doctype html>
<html>
<head><meta charset="utf-8"><title>ChatGPT Mock</title>
<style>
  body { font: 14px system-ui, sans-serif; background: #1e1e1e; color: #f5f5f5; padding: 16px; margin: 0; }
  [data-message-author-role="assistant"] { white-space: pre-line; }
  pre { background: #111; padding: 8px; border-radius: 6px; }
  #prompt-textarea { min-height: 44px; border: 1px solid #555; padding: 8px; background: #2a2a2a; color: #fff; }
</style>
</head>
<body>
  <div id="messages"></div>
  <div id="prompt-textarea" contenteditable="true" role="textbox"></div>
  <button id="sendBtn" data-testid="send-button" type="button">Send</button>
  <button id="stopBtn" data-testid="stop-button" type="button" style="display:none">Stop</button>
  <script>
    const QS = ${JSON.stringify(questions || QUESTIONS)};
    const messages = document.getElementById('messages');
    const composer = document.getElementById('prompt-textarea');
    const sendBtn = document.getElementById('sendBtn');
    const stopBtn = document.getElementById('stopBtn');
    let qIdx = 0;

    async function handleSend() {
      const prompt = composer.innerText.trim();
      if (!prompt) return;
      const u = document.createElement('div');
      u.setAttribute('data-message-author-role', 'user');
      u.textContent = prompt;
      messages.appendChild(u);
      composer.innerText = '';
      window.__lastPrompt = prompt;

      ${questions ? `const q = QS.find(x => prompt.includes('Q: ' + x.question)) ||
        {aiReply:'READY', asCode:true};` : 'const q = QS[qIdx++];'}
      stopBtn.style.display = 'inline-block';
      sendBtn.style.display = 'none';

      // EXACT 2026 ChatGPT DOM: [data-chatgpt-assistant-response] wrapping <h4 data-conversation-role="assistant">ChatGPT said:</h4>
      const a = document.createElement('div');
      a.setAttribute('data-chatgpt-assistant-response', '');
      a.setAttribute('data-talvt-turn-state', 'streaming');
      const h4 = document.createElement('h4');
      h4.setAttribute('data-conversation-role', 'assistant');
      h4.textContent = 'ChatGPT said:';
      a.appendChild(h4);
      messages.appendChild(a);
      await new Promise(r => setTimeout(r, 700));
      let target;
      if (q.asCode) {
        // Real 2026 ChatGPT code block structure (no <pre> wrapper)
        const wrap = document.createElement('div');
        wrap.setAttribute('data-code-block', 'true');
        const src = document.createElement('div');
        src.setAttribute('data-code-block-source', 'true');
        const code = document.createElement('code');
        code.setAttribute('data-language', q.lang || 'plaintext');
        src.appendChild(code);
        wrap.appendChild(src);
        a.appendChild(wrap);
        target = code;
      } else {
        target = a;
      }
      messages.appendChild(a);

      // Stream answer in chunks to test stability detection
      const full = q.aiReply;
      const mid = Math.max(1, Math.floor(full.length / 2));
      await new Promise(r => setTimeout(r, 80));
      target.textContent = full.slice(0, mid);
      await new Promise(r => setTimeout(r, 80));
      target.textContent = full;
      await new Promise(r => setTimeout(r, 60));

      a.setAttribute('data-talvt-turn-state', 'complete');
      stopBtn.style.display = 'none';
      sendBtn.style.display = 'inline-block';
    }
    sendBtn.addEventListener('click', handleSend);
  </script>
</body>
</html>`;
}

module.exports = { buildQuizHtml, buildMockChatGptHtml, QUESTIONS };
if (require.main === module) (async () => {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const executablePath = findPlaywrightChromium();
  const context = await chromium.launchPersistentContext(USER_DATA_DIR, {
    headless: process.env.HEADLESS === '1',
    ignoreDefaultArgs: ['--disable-extensions'],
    executablePath,
    args: [
      `--disable-extensions-except=${EXT_PATH}`,
      `--load-extension=${EXT_PATH}`,
      '--window-size=1440,900'
    ]
  });

  const swErrors = [];
  const pageErrors = [];

  try {
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 15000 });
    const extId = sw.url().split('/')[2];
    sw.on('console', m => { if (m.text().startsWith('[G3Q Timing]')) console.log(m.text()); });
    sw.on('console', (m) => { if (m.type() === 'error') swErrors.push(m.text()); });

    const popupPage = await context.newPage();
    popupPage.on('pageerror', (e) => pageErrors.push('POPUP: ' + e.message));
    await popupPage.goto(`chrome-extension://${extId}/popup.html`);
    await popupPage.waitForSelector('#startBtn');

    const chatPage = await context.newPage();
    chatPage.on('pageerror', (e) => pageErrors.push('CHATGPT: ' + e.message));
    await chatPage.route('https://chatgpt.com/**', (route) => {
      route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: buildMockChatGptHtml(QUESTIONS) });
    });
    await chatPage.goto('https://chatgpt.com/', { waitUntil: 'domcontentloaded' });

    const quizPage = await context.newPage();
    quizPage.on('pageerror', (e) => pageErrors.push('QUIZ: ' + e.message));
    await quizPage.route('https://quiz.g3q.ai/practice-quiz*', (route) => {
      route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: buildQuizHtml() });
    });
    await quizPage.goto('https://quiz.g3q.ai/practice-quiz', { waitUntil: 'domcontentloaded' });
    await quizPage.waitForSelector('[data-quiz-question-card]');

    // Start Full Auto via the real popup UI!
    await popupPage.bringToFront();
    await popupPage.selectOption('#provider', 'chatgpt');
    await popupPage.selectOption('#secondaryProvider', 'none');
    await popupPage.click('#startBtn');

    await quizPage.bringToFront();

    const started = Date.now();
    let lastWidget = '';
    const readHud = () => quizPage.evaluate(() => {
      const host = document.getElementById('g3q-ai-bridge-widget');
      const sr = host && host.shadowRoot;
      if (!sr) return { hdr: document.getElementById('hdr')?.innerText || '', widget: '(no widget)' };
      const step = sr.getElementById('hudStep')?.textContent || '';
      const prog = sr.getElementById('hudProgress')?.textContent || '';
      const qtype = sr.getElementById('hudQType')?.textContent || '';
      const sub = sr.getElementById('hudSubtext')?.textContent || '';
      const err = sr.getElementById('hudErrorText')?.textContent || '';
      return { hdr: document.getElementById('hdr')?.innerText || '', widget: [step, prog, qtype, sub, err].filter(Boolean).join(' | ') };
    });
    const poll = setInterval(async () => {
      try {
        const w = await readHud();
        const line = `[${((Date.now()-started)/1000).toFixed(1)}s] ${w.hdr} :: ${w.widget}`;
        if (line !== lastWidget && w.widget !== (lastWidget.split(' :: ')[1] || '')) {
          lastWidget = line;
          console.log(' ', line);
        }
      } catch {}
    }, 350);
    try {
      await quizPage.waitForFunction(() => /Total Time/i.test(document.body.innerText), null, { timeout: 85000, polling: 150 });
    } catch (e) {
      const state = await readHud();
      console.log('STOPPED AT:', JSON.stringify(state, null, 2));
      console.log('SW ERRORS:', swErrors, 'PAGE ERRORS:', pageErrors);
      throw e;
    } finally {
      clearInterval(poll);
    }
    const elapsedSec = ((Date.now() - started) / 1000).toFixed(1);
    const sim = await quizPage.evaluate(() => window.__simResults);
    await quizPage.screenshot({ path: path.join(OUT_DIR, 'sim-result.png') });

    const report = {
      passed: sim.correctCount === QUESTIONS.length && sim.wrongCount === 0 && swErrors.length === 0 && pageErrors.length === 0,
      score: `${sim.correctCount}/${QUESTIONS.length}`,
      wrong: sim.wrongCount,
      elapsedSec,
      cases: sim.results,
      swErrors,
      pageErrors
    };
    fs.writeFileSync(path.join(OUT_DIR, 'sim-report.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    if (!report.passed) process.exitCode = 1;
  } finally {
    await context.close();
    try { fs.rmSync(USER_DATA_DIR, { recursive: true, force: true }); } catch {}
  }
})().catch((e) => {
  console.error('SIM E2E FAILED:', e);
  process.exit(1);
});
