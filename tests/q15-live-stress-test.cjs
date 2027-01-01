const fs = require('fs');
const path = require('path');
const os = require('os');
const { chromium, findPlaywrightChromium } = require('./_playwright.cjs');

const EXT_PATH = require('path').resolve(__dirname, '..');
const USER_DATA_DIR = path.join(os.tmpdir(), 'g3q-bridge-q15-' + Date.now());

const persistentConflict = process.argv.includes('--persistent-conflict');
const QUESTIONS = [
  { id: 'q1', type: 'mcq', hideHeader: false, question: 'Which city is the capital of Gujarat?', options: ['Surat', 'Gandhinagar', 'Rajkot', 'Vadodara'], correct: 'Gandhinagar', aiReplies: ['```text\nGandhinagar\n```'] },
  {
    id: 'q2', type: 'reorder', hideHeader: false,
    question: "Arrange the stages of India's global digital public infrastructure expansion in order.",
    items: [
      { id: 'd1', text: "This initiative strengthened India's global leadership in the technology sector." },
      { id: 'd2', text: 'Collaborations were formed with various nations for India Stack technology.' },
      { id: 'd3', text: 'MoUs were completed with a total of 24 countries by February 2026.' },
      { id: 'd4', text: 'India initiated sharing its digital success with other countries.' }
    ],
    correctOrder: ['d4', 'd2', 'd3', 'd1'],
    aiReplies: ['4 -> 2 -> 3 -> 1\nUnlike the original order 1 -> 2 -> 3 -> 4, India first initiated sharing.', '4 -> 2 -> 3 -> 1']
  },
  { id: 'q3', type: 'mcq', hideHeader: false, question: 'UPI is operated by NPCI.', options: ['True', 'False'], correct: 'True', aiReplies: ['The correct answer is True [1] (pib.gov.in).\nWould you like to know more?'] },
  { id: 'q4', type: 'fill', hideHeader: false, question: 'Target year for the mission is ___ 1 .', blanks: 1, options: ['2024', '2025', '2026', '2027'], correct: ['2026'], aiReplies: ['Here is the answer: "2026".'] },
  { id: 'q5', type: 'fill', hideHeader: false, question: 'Regulators ___ 1 and ___ 2 issued the framework.', blanks: 2, options: ['RBI', 'SBI', 'SEBI', 'NITI'], correct: ['RBI', 'SBI'], aiReplies: ['- 1. "RBI" [1]\n- 2. "SBI" (source: gov.in)\nWould you like to know more?'] },
  {
    id: 'q6', type: 'match', hideHeader: false,
    question: 'Match the Sagarmala S2I2 components:',
    rows: ['Green shipping', 'Smart ports', 'Maritime logistics'],
    options: ['Modern ports', 'Eco sea transport', 'Efficient cargo'],
    correct: { 'Green shipping': 'Eco sea transport', 'Smart ports': 'Modern ports', 'Maritime logistics': 'Efficient cargo' },
    aiReplies: ['Green shipping -> Eco sea transport [1]\nSmart ports -> Modern ports | Source: gov.in\nMaritime logistics -> Efficient cargo (pib.gov.in)'],
    showMoreChrome: true
  },
  {
    id: 'q7', type: 'reorder', hideHeader: false, variableHeight: true,
    question: 'Arrange the planning stages of the Bharatmala Pariyojana in logical order.',
    items: [
      { id: 'b1', text: 'An initial estimated cost of Rs 5.35 lakh crore was set for the project.' },
      { id: 'b2', text: "The process of transforming the country's road infrastructure moved towards completion." },
      { id: 'b3', text: 'Bharatmala Pariyojana was conceived by the government to improve infrastructure across all major corridors and remote border regions.' },
      { id: 'b4', text: 'Road network construction work began based on financial allocation.' }
    ],
    correctOrder: ['b3', 'b1', 'b4', 'b2'],
    aiReplies: ['```text\n3 -> 1 -> 4 -> 2\n```']
  },
  { id: 'q8', type: 'mcq', hideHeader: false, question: 'નીચેમાંથી ગુજરાતની રાજધાની કઈ છે?', options: ['સુરત', 'ગાંધીનગર', 'રાજકોટ', 'વડોદરા'], correct: 'ગાંધીનગર', aiReplies: ['```text\nગાંધીનગર\n```'] },
  { id: 'q9', type: 'mcq', hideHeader: true, question: 'Which of the following is correct?', options: ['Alpha', 'Beta', 'Gamma', 'Delta'], correct: 'Delta', aiReplies: ['- 4. Delta'] },
  { id: 'q10', type: 'mcq', hideHeader: true, question: 'Which of the following is correct?', options: ['One', 'Two', 'Three', 'Four'], correct: 'Two', aiReplies: ['Two [1] | Source: example.org'] },
  { id: 'q11', type: 'mcq', hideHeader: false, question: 'Which Indian agency launched Chandrayaan-3?', options: ['ISRO', 'DRDO', 'BARC', 'CSIR'], correct: 'ISRO', aiReplies: ['Sorry, I need more context.', '```text\nISRO\n```'] },
  { id: 'q12', type: 'mcq', hideHeader: false, question: 'Where is the headquarters of RBI?', options: ['Delhi', 'Mumbai', 'Kolkata', 'Chennai'], correct: 'Mumbai', aiReplies: ['```text\nMumbai\n```'] },
  {
    id: 'q13', type: 'match', hideHeader: false,
    question: 'Match the port features:',
    rows: ['Green shipping', 'Smart ports', 'Maritime logistics'],
    options: ['Modern ports', 'Eco sea transport', 'Efficient cargo'],
    correct: { 'Green shipping': 'Eco sea transport', 'Smart ports': 'Modern ports', 'Maritime logistics': 'Efficient cargo' },
    aiReplies: ['Sure, here are the matches:\nEco sea transport\nModern ports\nEfficient cargo\nWould you like to know more?\n3 sites']
  },
  {
    id: 'q14', type: 'reorder', hideHeader: false,
    question: 'Arrange the years in chronological order:',
    items: [
      { id: 'y1', text: '2020' },
      { id: 'y2', text: '2000' },
      { id: 'y3', text: '2010' },
      { id: 'y4', text: '1990' }
    ],
    correctOrder: ['y4', 'y2', 'y3', 'y1'],
    aiReplies: ['1990\n2000\n2010\n2020']
  },
  { id: 'q15', type: 'mcq', hideHeader: false, question: 'What is 5 - 10?', options: ['5', '-5', '10', '-10'], correct: '-5', aiReplies: ['- 5'] }
];

function buildQuizHtml() {
  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8">
  <title>G3Q Q15 Stress Quiz</title>
  <style>
    body { font: 15px system-ui, sans-serif; background: #f1f5f9; color: #0f172a; margin: 0; padding: 24px; }
    header { text-align: center; font-weight: 700; margin-bottom: 18px; min-height: 22px; }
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
    li[data-item-id] { display: flex; align-items: center; justify-content: space-between; padding: 12px 14px; margin: 8px 0; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 10px; user-select: none; cursor: grab; gap: 12px; }
    .badge { flex-shrink: 0; width: 24px; height: 24px; border-radius: 999px; background: #e2e8f0; display: inline-flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 700; }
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
          '<p style="color:#475569;font-size:13px">Q15 Google AI Mode Live Stress</p></div>';
        window.__q15Results = { correctCount, wrongCount, total: QS.length, secs, results };
        return;
      }
      const q = QS[idx];
      hdr.textContent = q.hideHeader ? '' : ('Question ' + (idx + 1) + '/' + QS.length);
      app.innerHTML = '';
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
          if (q.variableHeight) li.style.padding = pos === 2 ? '18px 14px' : '12px 14px';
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
            dragSrcId = null;
            if (from < 0 || to < 0) return;
            const rect = li.getBoundingClientRect();
            const moved = currentOrder.splice(from, 1)[0];
            const insertAt = e.clientY > rect.top + rect.height / 2 ? currentOrder.indexOf(id) + 1 : currentOrder.indexOf(id);
            currentOrder.splice(insertAt, 0, moved);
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
        let got = null;
        if (q.type === 'mcq') {
          got = q.options[selectedOpt];
          ok = got === q.correct;
        } else if (q.type === 'fill') {
          got = q.correct.map((_, i) => q.options[filledBlanks[i + 1]]);
          ok = JSON.stringify(got) === JSON.stringify(q.correct);
        } else if (q.type === 'match') {
          got = {};
          q.rows.forEach((r) => { got[r] = q.options[matchedRows[r]]; });
          ok = q.rows.every((r) => got[r] === q.correct[r]);
        } else if (q.type === 'reorder') {
          got = [...currentOrder];
          ok = JSON.stringify(got) === JSON.stringify(q.correctOrder);
        }
        results.push({ id: q.id, type: q.type, ok, got });
        if (ok) correctCount++; else wrongCount++;
        submitBtn.remove();
        const fb = document.createElement('div');
        fb.className = 'feedback' + (ok ? '' : ' wrong');
        fb.textContent = ok ? 'Correct!' : 'Incorrect!';
        card.appendChild(fb);
        const nextBtn = document.createElement('button');
        nextBtn.type = 'button';
        nextBtn.className = 'submit';
        nextBtn.textContent = idx === QS.length - 1 ? 'View Result' : 'Next Question';
        nextBtn.addEventListener('click', (ev) => {
          if (!isTrustedEvent(ev)) return;
          idx++;
          selectedOpt = null;
          poolUsed = new Set();
          filledBlanks = {};
          matchedRows = {};
          currentOrder = [];
          render();
        });
        card.appendChild(nextBtn);
      });
      card.appendChild(submitBtn);
      app.appendChild(card);
    }
    render();
  </script>
</body>
</html>`;
}

// Simulates real Google Search AI Mode:
// - Initial landing page ("Hi there, what's on your mind?") with NO send button until typing
// - After Q1, changes title to "Answer in ONE code block only.", updates URL with &q=..., and
//   REMOUNTS the composer after a 900ms delay (reproducing the user's exact Q2/10 screenshot bug!)
// - On Q12, hides the composer for 500ms before mounting it (transient mount delay)
// - On Q11, replies with garbage on attempt 1, then replies with "ISRO" on retry
function buildGoogleAiModeLiveHtml() {
  const replyMap = {};
  for (const q of QUESTIONS) replyMap[q.id] = { replies: q.aiReplies, showMoreChrome: !!q.showMoreChrome };
  if (persistentConflict) replyMap.q2.replies = replyMap.q2.replies.slice(0, 1);
  return `<!doctype html>
<html>
<head><meta charset="utf-8"><title>Google Search</title></head>
<body style="font:15px system-ui;background:#1f2125;color:#e8eaed;margin:0;padding:20px">
  <div style="font-weight:700;margin-bottom:12px">AI Mode</div>
  <div id="greeting" style="text-align:center;margin:80px 0;font-size:24px">Hi there, what's on your mind?</div>
  <div id="thread"></div>
  <div id="composerHost" style="position:fixed;bottom:18px;left:24px;right:24px;display:flex;gap:8px;align-items:center"></div>
  <script>
    const REPLY_DATA = ${JSON.stringify(replyMap)};
    const MATCHERS = ${JSON.stringify(QUESTIONS.map((q) => ({ id: q.id, key: q.id === 'q9' ? 'Alpha' : q.id === 'q10' ? 'One' : q.question.slice(0, 26) })))};
    const seenCounts = {};
    let turnNum = 0;

    function pickReply(prompt) {
      for (const m of MATCHERS) {
        if (prompt.includes(m.key)) {
          const idx = seenCounts[m.id] || 0;
          seenCounts[m.id] = idx + 1;
          const entry = REPLY_DATA[m.id];
          const text = entry.replies[Math.min(idx, entry.replies.length - 1)];
          return { id: m.id, text, showMoreChrome: entry.showMoreChrome };
        }
      }
      return { id: 'unknown', text: 'UNKNOWN_PROMPT', showMoreChrome: false };
    }

    function mountComposer(placeholderText) {
      const host = document.getElementById('composerHost');
      host.innerHTML = '';
      const ta = document.createElement('textarea');
      ta.id = 'askBox';
      ta.placeholder = placeholderText || 'Ask anything';
      ta.style.cssText = 'flex:1;min-height:42px;padding:10px 14px;border-radius:18px;background:#303134;color:#e8eaed;border:1px solid #5f6368';
      const plus = document.createElement('button');
      plus.type = 'button';
      plus.textContent = '+';
      plus.setAttribute('aria-label', 'Add file');
      const mic = document.createElement('button');
      mic.type = 'button';
      mic.textContent = 'Mic';
      mic.setAttribute('aria-label', 'Search by voice');
      const sendBtn = document.createElement('button');
      sendBtn.type = 'button';
      sendBtn.textContent = 'Send';
      sendBtn.setAttribute('aria-label', 'Submit');
      sendBtn.style.display = 'none';

      const syncBtn = () => {
        sendBtn.style.display = ta.value.trim() ? 'inline-block' : 'none';
      };
      ta.addEventListener('input', syncBtn);
      ta.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          doSend(ta);
        }
      });
      sendBtn.addEventListener('click', () => doSend(ta));
      host.append(plus, ta, mic, sendBtn);
    }

    function doSend(ta) {
      const prompt = ta.value.trim();
      if (!prompt) return;
      ta.value = '';
      turnNum++;
      const greeting = document.getElementById('greeting');
      if (greeting) greeting.remove();

      const thread = document.getElementById('thread');
      const u = document.createElement('div');
      u.setAttribute('data-q-query', String(turnNum));
      u.style.cssText = 'padding:10px 14px;margin:8px 0;background:#303134;border-radius:12px;font-weight:600';
      u.textContent = prompt;
      thread.appendChild(u);

      const picked = pickReply(prompt);

      // Reproduce exact Q1 -> Q2 Google AI Mode DOM transition & 900ms composer remount delay!
      if (turnNum === 1) {
        document.title = 'Answer in ONE code block only.';
        history.replaceState(null, '', '/search?udm=50&q=Answer+in+ONE+code+block+only');
        document.getElementById('composerHost').innerHTML = '<div style="color:#9aa0a6">Loading follow-up...</div>';
        setTimeout(() => mountComposer('Ask anything'), 900);
      } else if (picked.id === 'q12') {
        document.getElementById('composerHost').innerHTML = '';
        setTimeout(() => mountComposer('Ask anything'), 500);
      }

      const resp = document.createElement('div');
      resp.setAttribute('data-container-id', 'r-' + turnNum);
      resp.setAttribute('data-hveid', 'HV' + turnNum);
      resp.setAttribute('data-is-streaming', 'true');
      resp.textContent = 'Thinking...';
      thread.appendChild(resp);

      setTimeout(() => {
        resp.setAttribute('data-is-streaming', 'false');
        if (picked.text.includes('\`\`\`')) {
          const inner = picked.text.replace(/^\`\`\`[a-z]*\\n?/i, '').replace(/\\n?\`\`\`$/, '');
          resp.innerHTML = '<div class="code-wrap"><pre><code></code></pre></div>';
          resp.querySelector('code').textContent = inner;
        } else {
          resp.innerHTML = '';
          const p = document.createElement('div');
          p.style.whiteSpace = 'pre-wrap';
          p.textContent = picked.text;
          resp.appendChild(p);
        }
        if (picked.showMoreChrome) {
          const sm = document.createElement('div');
          sm.setAttribute('role', 'button');
          sm.textContent = 'Show more';
          resp.appendChild(sm);
          const disc = document.createElement('div');
          disc.setAttribute('data-disclaimer', 'true');
          disc.textContent = 'AI responses may include mistakes.';
          resp.appendChild(disc);
        }
      }, 120);
    }

    mountComposer('Ask anything');
  </script>
</body>
</html>`;
}

(async () => {
  const startedAll = Date.now();
  const executablePath = findPlaywrightChromium();
  const context = await chromium.launchPersistentContext(USER_DATA_DIR, {
    headless: process.env.HEADLESS === '1',
    ignoreDefaultArgs: ['--disable-extensions'],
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
  try {
    let [sw] = context.serviceWorkers();
    if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 15000 });
    const extId = sw.url().split('/')[2];
    sw.on('console', (m) => { if (m.type() === 'error') swErrors.push(m.text()); });

    await context.route('https://quiz.g3q.ai/practice-quiz*', (route) =>
      route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: buildQuizHtml() })
    );
    await context.route('https://www.google.com/search*', (route) =>
      route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: buildGoogleAiModeLiveHtml() })
    );

    const aiPage = await context.newPage();
    aiPage.on('pageerror', (e) => pageErrors.push('AI: ' + e.message));
    await aiPage.goto('https://www.google.com/search?udm=50', { waitUntil: 'domcontentloaded' });

    const quizPage = await context.newPage();
    if (process.argv.includes('--split')) await quizPage.setViewportSize({ width: 640, height: 610 });
    quizPage.on('pageerror', (e) => pageErrors.push('QUIZ: ' + e.message));
    await quizPage.goto('https://quiz.g3q.ai/practice-quiz#gb2', { waitUntil: 'domcontentloaded' });

    // Start via popup using Google AI Mode (exact real-user flow!)
    const popup = await context.newPage();
    popup.on('pageerror', (e) => pageErrors.push('POPUP: ' + e.message));
    await popup.goto(`chrome-extension://${extId}/popup.html`, { waitUntil: 'domcontentloaded' });
    await popup.waitForTimeout(400);
    await popup.selectOption('#provider', 'google-ai');
    await popup.waitForTimeout(300);

    const badge = (await popup.textContent('#chatBadge') || '').trim();
    console.log(`POPUP_BADGE: ${badge}`);
    await popup.click('#startBtn');

    if (persistentConflict) {
      const assert = require('node:assert/strict');
      await quizPage.locator('.error-text').filter({ hasText: /Ambiguous reorder/ }).waitFor({ timeout: 20000 });
      assert.equal(await aiPage.evaluate(() => seenCounts.q2), 3);
      assert.equal(await quizPage.evaluate(() => results.length), 1, 'Only Q1 may be submitted');
      console.log('Repeated conflicting orders stopped before Q2 submission');
      return;
    }
    // Wait up to 90s for all 15 questions to finish! (options is the 3rd arg in Playwright)
    await quizPage.waitForFunction(() => !!window.__q15Results, null, { timeout: 90000 });
    // Strict Auto must request clarification before using a reply containing two orders.
    require('node:assert/strict').equal(await aiPage.evaluate(() => seenCounts.q2), 2);
    const res = await quizPage.evaluate(() => window.__q15Results);
    const wallSec = ((Date.now() - startedAll) / 1000).toFixed(1);

    console.log(`\nQ15_LIVE_STRESS: ${res.correctCount}/${res.total} correct (${res.wrongCount} wrong), wall=${wallSec}s, site=${res.secs}s`);
    for (const r of res.results) {
      console.log(`  ${r.ok ? 'PASS' : 'FAIL'} ${r.id} (${r.type}): got=${JSON.stringify(r.got)}`);
    }
    console.log(`SW_ERRORS: ${swErrors.length}`);
    console.log(`PAGE_ERRORS: ${pageErrors.length}`);
    if (swErrors.length) console.log(swErrors);
    if (pageErrors.length) console.log(pageErrors);

    if (res.correctCount !== QUESTIONS.length || res.wrongCount !== 0 || swErrors.length > 0 || pageErrors.length > 0) {
      process.exitCode = 1;
    }
  } finally {
    await context.close();
    try { fs.rmSync(USER_DATA_DIR, { recursive: true, force: true }); } catch {}
  }
})().catch((e) => {
  console.error('FATAL:', e);
  process.exit(1);
});
