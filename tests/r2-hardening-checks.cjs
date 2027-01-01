const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { chromium, findPlaywrightChromium } = require('./_playwright.cjs');

const ROOT = path.resolve(__dirname, '..');
let passed = 0;
let failed = 0;

function check(name, ok, detail) {
  if (ok) {
    passed++;
    console.log(`PASS: ${name}${detail ? ' — ' + detail : ''}`);
  } else {
    failed++;
    console.error(`FAIL: ${name}${detail ? ' — ' + detail : ''}`);
  }
}

function mustThrow(fn) {
  try {
    fn();
    return false;
  } catch {
    return true;
  }
}

(async () => {
  // --- 1. Parser & Providers VM Checks ---
  const parserSrc = fs.readFileSync(path.join(ROOT, 'shared', 'parser.js'), 'utf8');
  const providersSrc = fs.readFileSync(path.join(ROOT, 'shared', 'providers.js'), 'utf8');
  const vmCtx = { window: {}, self: {}, URL };
  vmCtx.self = vmCtx.window;
  vm.runInNewContext(parserSrc, vmCtx);
  vm.runInNewContext(providersSrc, vmCtx);
  const P = vmCtx.window.G3QBridgeParser;
  const PR = vmCtx.window.G3QProviders;

  const ord4 = {
    type: 'Reorder',
    question: 'Order:',
    items: ['One', 'Two', 'Three', 'Four'],
    itemIds: ['a', 'b', 'c', 'd']
  };
  check('parser compact rejects "1234 -> 5"', mustThrow(() => P.parseAnswer(ord4, 'Answer: 1234 -> 5')));
  check('parser compact rejects "1234 5"', mustThrow(() => P.parseAnswer(ord4, '1234 5')));
  check('parser compact accepts [4321], (4321), {4321}',
    JSON.stringify(P.parseAnswer(ord4, '[4321]').orderNumbers) === '[4,3,2,1]' &&
    JSON.stringify(P.parseAnswer(ord4, '(4321)').orderNumbers) === '[4,3,2,1]' &&
    JSON.stringify(P.parseAnswer(ord4, '{4321}').orderNumbers) === '[4,3,2,1]'
  );
  check('parser compact rejects mismatched bracket "[4321)"', mustThrow(() => P.parseAnswer(ord4, '[4321)')));

  const ordArrow = {
    type: 'Reorder',
    question: 'Order:',
    items: ['Step 4 > 3 > 2 > 1', 'Alpha', 'Beta', 'Gamma'],
    itemIds: ['s', 'a', 'b', 'g']
  };
  const ordArrowLines = P.parseAnswer(ordArrow, 'Alpha\nBeta\nGamma\nStep 4 > 3 > 2 > 1');
  check('parser Reorder multiline item with ">" resolves exact order',
    JSON.stringify(ordArrowLines.orderNumbers) === '[2,3,4,1]',
    JSON.stringify(ordArrowLines.orderNumbers));
  check('parser Reorder item with ">" does not hijack arrow sequence into [4,3,2,1]',
    mustThrow(() => P.parseAnswer(ordArrow, 'Alpha -> Beta -> Gamma -> Step 4 > 3 > 2 > 1'))
  );

  check('parser preserves trig/unit exponents (sin², bytes²)',
    P.stripCodeFence('sin²') === 'sin²' &&
    P.parseAnswer({ type: 'Multiple choice', question: 'Q', options: ['sin²', 'cos²'] }, 'sin²').optionText === 'sin²' &&
    P.parseAnswer({ type: 'Multiple choice', question: 'Q', options: ['bytes²', 'bits²'] }, 'bytes²').optionText === 'bytes²'
  );

  const fillCite = P.parseAnswer(
    { type: 'Fill in the blank', question: 'City ___ 1 .', expectedBlankCount: 1, options: ['Paris', 'Rome'] },
    'Blank 1: Paris¹.'
  );
  check('parser Fill strips citation before trailing period ("Paris¹.")',
    fillCite.picks[0].optionText === 'Paris',
    JSON.stringify(fillCite.picks));

  const fillUrl = P.parseAnswer(
    { type: 'Fill in the blank', question: 'Go ___ 1 .', expectedBlankCount: 1, options: ['Visit https://example.com', 'Other'] },
    'Blank 1: Visit https://example.com'
  );
  check('parser Fill preserves literal URL option verbatim',
    fillUrl.picks[0].optionText === 'Visit https://example.com',
    JSON.stringify(fillUrl.picks));

  check('parser stripAnswerPrefixes handles "**Answer** Paris"',
    P.parseAnswer({ type: 'Multiple choice', question: 'Q', options: ['Paris', 'London'] }, '**Answer** Paris').optionText === 'Paris'
  );

  check('providers blocks www.foo.local & www.foo.lan sibling bypass',
    !PR.urlMatchesProvider('https://www.foo.local/chat', 'custom', 'https://foo.local/chat') &&
    !PR.urlMatchesProvider('https://www.foo.lan/chat', 'custom', 'https://foo.lan/chat')
  );

  // --- 2. Static HUD & background detachTab re-entry checks ---
  const quizSrc = fs.readFileSync(path.join(ROOT, 'quiz-content.js'), 'utf8');
  const bgSrc = fs.readFileSync(path.join(ROOT, 'background.js'), 'utf8');
  check('quiz-content.js has zero innerHTML', !/\binnerHTML\b/.test(quizSrc));

  // Verify detachTab clears detachPromises even on early return (already detached)
  const detachMatch = bgSrc.match(/async function detachTab\s*\([^)]*\)\s*\{[\s\S]*?\n\}/);
  check('background.js detachTab cleans detachPromises in finally',
    !!detachMatch && /\bfinally\s*\{[\s\S]*?detachPromises\.delete\s*\(/.test(detachMatch[0])
  );

  // Behavioral VM check for detachTab re-entry safety
  if (detachMatch) {
    const detachFnBody = detachMatch[0];
    const dtCtx = {
      attachedTabs: new Set(),
      attachPromises: new Map(),
      detachPromises: new Map(),
      chrome: { debugger: { detach: async () => { throw new Error('should not be called'); } } }
    };
    vm.runInNewContext(detachFnBody, dtCtx);
    await dtCtx.detachTab(99);
    check('background.js detachTab early-return leaves detachPromises empty', dtCtx.detachPromises.size === 0, `size=${dtCtx.detachPromises.size}`);
  }

  // --- 3. Real Browser DOM Checks (ai-content.js & quiz-content.js) ---
  const aiSrc = fs.readFileSync(path.join(ROOT, 'ai-content.js'), 'utf8');
  const executablePath = findPlaywrightChromium();
  const browser = await chromium.launch({ headless: true, executablePath });

  try {
    // A. ownsActiveStream guard + Shadow DOM stop button
    const gPage = await browser.newPage();
    await gPage.route('https://www.google.com/search?udm=50*', (r) => r.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><html><body>
        <main role="main" id="t"></main>
        <div id="shadow-host"></div>
        <div style="position:fixed;bottom:10px">
          <textarea placeholder="Ask anything" aria-label="Ask anything" id="ask"></textarea>
        </div>
        <script>
          window.__manualStopClicks = 0;
          const sh = document.getElementById('shadow-host').attachShadow({ mode: 'open' });
          const sb = document.createElement('button');
          sb.type = 'button';
          sb.setAttribute('aria-label', 'Stop response');
          sb.textContent = 'Stop';
          sb.addEventListener('click', () => { window.__manualStopClicks++; });
          sh.appendChild(sb);
        </script>
      </body></html>`
    }));
    await gPage.goto('https://www.google.com/search?udm=50', { waitUntil: 'domcontentloaded' });
    const stopGuardRes = await gPage.evaluate(async ({ pCode, aCode }) => {
      window.__h = [];
      window.chrome = { runtime: { id: 'ext1', onMessage: { addListener: (fn) => window.__h.push(fn) } } };
      (0, eval)(pCode);
      (0, eval)(aCode);
      const rStop = await new Promise((res) => window.__h[0]({ type: 'STOP_AI' }, { id: 'ext1' }, res));
      return { rStop, manualStopClicks: window.__manualStopClicks };
    }, { pCode: providersSrc, aCode: aiSrc });
    check('ai-content ownsActiveStream prevents STOP_AI clicking manual Shadow DOM stop',
      stopGuardRes.manualStopClicks === 0,
      JSON.stringify(stopGuardRes));

    // B. Table cell ' | ' join + math sup^2 vs linked citation sup
    const tPage = await browser.newPage();
    await tPage.route('https://custom-r2.example/**', (r) => r.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><html><body>
        <div id="messages"></div>
        <div style="position:fixed;bottom:10px;display:flex">
          <textarea id="inp" placeholder="Ask"></textarea>
          <button id="send" type="button" aria-label="Send">Send</button>
        </div>
        <script>
          let n = 0;
          function send() {
            const u = document.createElement('div');
            u.setAttribute('data-message-author-role', 'user');
            u.textContent = inp.value;
            messages.appendChild(u);
            inp.value = '';
            const cur = ++n;
            setTimeout(() => {
              const a = document.createElement('div');
              a.setAttribute('data-message-author-role', 'assistant');
              if (cur === 1) {
                a.innerHTML = '<table><tr><td>Lander</td><td>Vikram</td></tr><tr><td>Rover</td><td>Pragyan</td></tr></table>';
              } else {
                a.innerHTML = '<div>E = mc<sup>2</sup><sup><a href="https://example.com">[1]</a></sup></div>';
              }
              messages.appendChild(a);
            }, 80);
          }
          document.getElementById('send').addEventListener('click', send);
          inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); send(); } });
        </script>
      </body></html>`
    }));
    await tPage.goto('https://custom-r2.example/', { waitUntil: 'domcontentloaded' });
    const tableAndSup = await tPage.evaluate(async ({ pCode, aCode }) => {
      window.__h = [];
      window.chrome = { runtime: { id: 'ext1', onMessage: { addListener: (fn) => window.__h.push(fn) } } };
      (0, eval)(pCode);
      (0, eval)(aCode);
      const r1 = await new Promise((res) => window.__h[0]({ type: 'ASK_AI', prompt: 'Table?' }, { id: 'ext1' }, res));
      const r2 = await new Promise((res) => window.__h[0]({ type: 'ASK_AI', prompt: 'Formula?' }, { id: 'ext1' }, res));
      return { r1, r2 };
    }, { pCode: providersSrc, aCode: aiSrc });
    check('ai-content table cells joined with " | "',
      tableAndSup.r1 && tableAndSup.r1.ok && tableAndSup.r1.answer === 'Lander | Vikram\nRover | Pragyan',
      JSON.stringify(tableAndSup.r1));
    check('ai-content preserves math sup^2 and strips linked citation sup',
      tableAndSup.r2 && tableAndSup.r2.ok && /E\s*=\s*mc2/.test(tableAndSup.r2.answer) && !/\[1\]/.test(tableAndSup.r2.answer),
      JSON.stringify(tableAndSup.r2));

    // C. DeepSeek <details open> reasoning leak excluded
    const dsPage = await browser.newPage();
    await dsPage.route('https://chat.deepseek.com/**', (r) => r.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><html><body>
        <div id="chat"></div>
        <textarea id="chat-input" placeholder="Message DeepSeek"></textarea>
        <button type="button" aria-label="Send">Send</button>
        <script>
          function send() {
            const u = document.createElement('div'); u.className = 'ds-message'; u.dataset.role = 'user'; u.textContent = document.getElementById('chat-input').value; chat.appendChild(u);
            document.getElementById('chat-input').value = '';
            setTimeout(() => {
              const a = document.createElement('div'); a.className = 'ds-message'; a.dataset.role = 'assistant';
              a.innerHTML = '<details open><summary>Thought for 3s</summary><p>WRONG_REASONING_LEAK</p></details>' +
                '<div class="ds-markdown"><pre><code>FINAL_DS_OK</code></pre></div>';
              chat.appendChild(a);
            }, 80);
          }
          document.querySelector('button').addEventListener('click', send);
          document.getElementById('chat-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); send(); } });
        </script>
      </body></html>`
    }));
    await dsPage.goto('https://chat.deepseek.com/', { waitUntil: 'domcontentloaded' });
    const dsRes = await dsPage.evaluate(async ({ pCode, aCode }) => {
      window.__h = [];
      window.chrome = { runtime: { id: 'ext1', onMessage: { addListener: (fn) => window.__h.push(fn) } } };
      (0, eval)(pCode);
      (0, eval)(aCode);
      return await new Promise((res) => window.__h[0]({ type: 'ASK_AI', prompt: 'DeepSeek Q?' }, { id: 'ext1' }, res));
    }, { pCode: providersSrc, aCode: aiSrc });
    check('ai-content DeepSeek strips <details open> reasoning leak',
      dsRes && dsRes.ok && dsRes.answer === 'FINAL_DS_OK',
      JSON.stringify(dsRes));

    // D. quiz-content.js: Reorder Phase 1/2/3 vs <em>1..3</em> + zero-innerHTML HUD IDs + status-order guard
    const qPage = await browser.newPage();
    await qPage.route('https://quiz.g3q.ai/practice-quiz*', (r) => r.fulfill({
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><html><body>
        <header>Question 1/5</header>
        <div data-quiz-question-card>
          <h2>Arrange phases:</h2>
          <p>Drag to rearrange</p>
          <ul>
            <li data-item-id="p1"><span>Phase </span><span>1</span><em>1</em></li>
            <li data-item-id="p2"><span>Phase </span><span>2</span><em>2</em></li>
            <li data-item-id="p3"><span>Phase </span><span>3</span><em>3</em></li>
          </ul>
          <button type="button">Submit</button>
        </div>
      </body></html>`
    }));
    await qPage.goto('https://quiz.g3q.ai/practice-quiz', { waitUntil: 'domcontentloaded' });
    const qCheck = await qPage.evaluate(async ({ pCode, qCode }) => {
      window.__qh = [];
      const store = { g3qBridgeSettings: { enabled: true, mode: 'auto-chatgpt', provider: 'chatgpt', autoCopy: true } };
      window.chrome = {
        runtime: {
          id: 'ext1',
          lastError: null,
          sendMessage: () => Promise.resolve({ ok: true }),
          onMessage: { addListener: (fn) => window.__qh.push(fn) }
        },
        storage: {
          local: {
            get: (_k, cb) => cb(store),
            set: () => {}
          }
        }
      };
      (0, eval)(pCode);
      (0, eval)(qCode);
      await new Promise((r) => setTimeout(r, 120));
      const host = document.getElementById('g3q-ai-bridge-widget');
      const sr = host && host.shadowRoot;
      const reqIds = ['hudToggle', 'hudStep', 'hudPillMeta', 'hudTimer', 'hudProgress', 'hudQType', 'hudResult', 'hudSubtext', 'hudErrorBox', 'hudErrorText', 'hudStartBtn', 'hudStopBtn', 'hudRestartBtn'];
      const missingIds = sr ? reqIds.filter((id) => !sr.getElementById(id)) : reqIds;

      const gotQ = await new Promise((res) => window.__qh[0]({ type: 'GET_CURRENT_QUESTION' }, { id: 'ext1' }, res));

      // Verify Sending to... does NOT overwrite active Waiting for... on same question
      await new Promise((res) => window.__qh[0]({
        type: 'BRIDGE_STATUS',
        status: { step: 'asking', text: 'Waiting for ChatGPT…', progress: 'Q1/5', qType: 'Reorder', error: '', startedAt: Date.now() }
      }, { id: 'ext1' }, res));
      await new Promise((res) => window.__qh[0]({
        type: 'BRIDGE_STATUS',
        status: { step: 'asking', text: 'Sending to ChatGPT…', progress: 'Q1/5', qType: 'Reorder', error: '', startedAt: Date.now() }
      }, { id: 'ext1' }, res));
      const subAfter = sr ? sr.getElementById('hudSubtext')?.textContent : '';

      return {
        hasHost: !!host,
        missingIds,
        items: gotQ?.question?.items || [],
        subAfter
      };
    }, { pCode: parserSrc, qCode: quizSrc });

    check('quiz-content HUD renders required IDs cleanly without innerHTML',
      qCheck.hasHost && qCheck.missingIds.length === 0,
      `missing=${JSON.stringify(qCheck.missingIds)}`);
    check('quiz-content Reorder preserves Phase 1/2/3 & strips trailing <em>1..3</em>',
      JSON.stringify(qCheck.items) === JSON.stringify(['Phase 1', 'Phase 2', 'Phase 3']),
      JSON.stringify(qCheck.items));
    check('quiz-content does not overwrite Waiting for… with Sending to… on same Q',
      /Waiting for/i.test(qCheck.subAfter),
      JSON.stringify(qCheck.subAfter));

    // Feedback appended to the current card must not start another AI request.
    const reusePage = await browser.newPage();
    await reusePage.setContent('<header>Question 1/5</header><div data-quiz-question-card><p>Capital of Gujarat?</p><button>A</button><button>B</button><button>Submit</button></div>');
    const reuse = await reusePage.evaluate(async ({ pCode, qCode }) => {
      const sent = [];
      window.chrome = {
        runtime: { id: 'ext1', lastError: null,
          sendMessage: (msg) => { if (msg.type === 'NEW_QUESTION') sent.push(msg.question); return Promise.resolve({ ok: true }); },
          onMessage: { addListener() {} } },
        storage: { local: { get: (_k, cb) => cb({ g3qBridgeSettings: { enabled: true, mode: 'auto-chatgpt', provider: 'chatgpt' } }), set() {} } }
      };
      (0, eval)(pCode);
      (0, eval)(qCode);
      await new Promise((resolve) => setTimeout(resolve, 120));
      const feedback = document.createElement('p');
      feedback.textContent = 'Correct! Great work.';
      document.querySelector('[data-quiz-question-card]').appendChild(feedback);
      await new Promise((resolve) => setTimeout(resolve, 120));
      document.querySelector('button').className = 'selected';
      await new Promise((resolve) => setTimeout(resolve, 120));
      const card = document.querySelector('[data-quiz-question-card]');
      const replacement = card.cloneNode(true);
      replacement.querySelector('p').textContent = 'Capital of Gujarat? Correct! Great work.';
      card.replaceWith(replacement);
      await new Promise((resolve) => setTimeout(resolve, 120));
      return sent.map((q) => ({ question: q.question, signature: q.signature }));
    }, { pCode: parserSrc, qCode: quizSrc });
    check('quiz-content ignores feedback, selection, and card replacement on the current question',
      reuse.length === 1 && reuse[0].question === 'Capital of Gujarat?',
      JSON.stringify(reuse));

    // RO1: Reorder badge stripping for G20/Phase 2/Article 21/FY26/Vision-2047/Rs. 50/GU/leading 1. 2026 while preserving decimals & Phase 1/2 labels
    const ro1Page = await browser.newPage();
    const ro1Res = await ro1Page.evaluate(async ({ pCode, qCode }) => {
      const readItems = async (html) => {
        document.body.innerHTML = `<header>Question 1/5</header><div data-quiz-question-card><p>Arrange in chronological order.</p>${html}<button>Submit</button></div>`;
        let got = null;
        window.chrome = {
          runtime: { id: 'ext1', lastError: null, sendMessage: () => Promise.resolve({ ok: true }), onMessage: { addListener: (fn) => { window.__ro1Fn = fn; } } },
          storage: { local: { get: (_k, cb) => cb({ g3qBridgeSettings: { enabled: false, mode: 'auto-chatgpt', provider: 'chatgpt' } }), set() {} } }
        };
        (0, eval)(pCode);
        (0, eval)(qCode);
        got = await new Promise((res) => window.__ro1Fn({ type: 'GET_CURRENT_QUESTION' }, { id: 'ext1' }, res));
        return got?.question?.items || [];
      };
      return {
        g20: await readItems('<ul><li data-item-id="a"><span>The African Union received a permanent seat in the G20.</span><span>1</span></li><li data-item-id="b"><span>India assumed the G20 presidency and began global leadership.</span><span>2</span></li><li data-item-id="c"><span>This step increased the representation of 55 African countries on the global stage.</span><span>3</span></li><li data-item-id="d"><span>India presented a historic proposal to make the African Union a member.</span><span>4</span></li></ul>'),
        relatives: await readItems('<ul><li data-item-id="a"><span>Phase 2.</span><span>1</span></li><li data-item-id="b"><span>Article 21.</span><span>2</span></li><li data-item-id="c"><span>FY26.</span><span>3</span></li><li data-item-id="d"><span>Vision-2047.</span><span>4</span></li><li data-item-id="e"><span>Rs. 50.</span><span>5</span></li><li data-item-id="f"><span>Global rollout began.</span><span>6</span></li></ul>'),
        gu: await readItems('<ul><li data-item-id="a"><span>G20.</span><span>૧</span></li><li data-item-id="b"><span>તબક્કો ૨.</span><span>૨</span></li><li data-item-id="c"><span>સફળ રહ્યું.</span><span>૩</span></li></ul>'),
        lead: await readItems('<ul><li data-item-id="a"><span>1.</span><span>2026 saw reforms.</span></li><li data-item-id="b"><span>2.</span><span>5G launched.</span></li><li data-item-id="c"><span>3.</span><span>Exports rose.</span></li></ul>'),
        singleDec: await readItems('<ul><li data-item-id="a"><span>Value is 3.</span><span>14</span></li><li data-item-id="b"><span>Next step.</span><span>2</span></li></ul>'),
        allDec: await readItems('<ul><li data-item-id="a"><span>Approx 3.</span><span>1</span></li><li data-item-id="b"><span>Approx 2.</span><span>2</span></li></ul>'),
        bareYears: await readItems('<ul><li data-item-id="a"><span>2025.</span><span>1</span></li><li data-item-id="b"><span>2026.</span><span>2</span></li><li data-item-id="c"><span>2027.</span><span>3</span></li><li data-item-id="d"><span>2028.</span><span>4</span></li></ul>'),
        dupStem: await readItems('<ul><li data-item-id="a"><span>Phase</span><span>1</span></li><li data-item-id="b"><span>Phase</span><span>2</span></li></ul>')
      };
    }, { pCode: parserSrc, qCode: quizSrc });
    check('RO1 strips unstyled trailing badges on G20',
      JSON.stringify(ro1Res.g20) === JSON.stringify([
        'The African Union received a permanent seat in the G20.',
        'India assumed the G20 presidency and began global leadership.',
        'This step increased the representation of 55 African countries on the global stage.',
        'India presented a historic proposal to make the African Union a member.'
      ]), JSON.stringify(ro1Res.g20));
    check('RO1 strips trailing badges on Phase 2./Article 21./FY26./Vision-2047./Rs. 50.',
      JSON.stringify(ro1Res.relatives) === JSON.stringify(['Phase 2.', 'Article 21.', 'FY26.', 'Vision-2047.', 'Rs. 50.', 'Global rollout began.']),
      JSON.stringify(ro1Res.relatives));
    check('RO1 strips Gujarati trailing badges on G20./તબક્કો ૨.',
      JSON.stringify(ro1Res.gu) === JSON.stringify(['G20.', 'તબક્કો ૨.', 'સફળ રહ્યું.']),
      JSON.stringify(ro1Res.gu));
    check('RO1 strips unstyled leading 1. before 2026 saw reforms. / 5G launched.',
      JSON.stringify(ro1Res.lead) === JSON.stringify(['2026 saw reforms.', '5G launched.', 'Exports rose.']),
      JSON.stringify(ro1Res.lead));
    check('RO1 preserves single-row split decimal Value is 3. 14 (not stripped)',
      ro1Res.singleDec[0] === 'Value is 3. 14',
      JSON.stringify(ro1Res.singleDec));
    check('RO1 preserves all-row split decimals Approx 3. 1 / Approx 2. 2 (not stripped)',
      JSON.stringify(ro1Res.allDec) === JSON.stringify(['Approx 3. 1', 'Approx 2. 2']),
      JSON.stringify(ro1Res.allDec));
    check('RO1 preserves duplicate stem labels Phase 1 / Phase 2',
      JSON.stringify(ro1Res.dupStem) === JSON.stringify(['Phase 1', 'Phase 2']),
      JSON.stringify(ro1Res.dupStem));
    check('R2-5(1) strips trailing badges on standalone year rows 2025..2028',
      JSON.stringify(ro1Res.bareYears) === JSON.stringify(['2025.', '2026.', '2027.', '2028.']),
      JSON.stringify(ro1Res.bareYears));

    // RO2 & RO3 parser checks
    const ro23 = await ro1Page.evaluate(({ pCode }) => {
      (0, eval)(pCode);
      const P = window.G3QBridgeParser;
      const revPrompt = P.formatPrompt({ type: 'Reorder', question: 'Arrange these milestones in reverse chronological order (latest first).', items: ['A', 'B', 'C'], itemIds: ['1', '2', '3'] });
      const revRecentPrompt = P.formatPrompt({ type: 'Reorder', question: 'Arrange the growth stages from most recent to earliest.', items: ['A', 'B', 'C'], itemIds: ['1', '2', '3'] });
      const fwdOldestPrompt = P.formatPrompt({ type: 'Reorder', question: 'Arrange these milestones from oldest to newest.', items: ['A', 'B', 'C'], itemIds: ['1', '2', '3'] });
      const fwdPrompt = P.formatPrompt({ type: 'Reorder', question: 'Arrange these milestones in chronological order.', items: ['A', 'B', 'C'], itemIds: ['1', '2', '3'] });
      const rq = { type: 'Reorder', question: 'Order', items: ['Alpha', 'Beta', 'Gamma', 'Delta'], itemIds: ['a', 'b', 'c', 'd'] };
      const parseSafe = (s) => { try { return P.parseAnswer(rq, s).orderNumbers; } catch { return null; } };
      return {
        revHasFwdHint: /earliest year\/event to latest/i.test(revPrompt),
        revRecentHasFwdHint: /earliest year\/event to latest/i.test(revRecentPrompt),
        fwdOldestHasFwdHint: /earliest year\/event to latest/i.test(fwdOldestPrompt),
        fwdHasFwdHint: /earliest year\/event to latest/i.test(fwdPrompt),
        paren: parseSafe('(2) -> (4) -> (1) -> (3)'),
        bracket: parseSafe('[2] -> [4] -> [1] -> [3]'),
        rParen: parseSafe('2) -> 4) -> 1) -> 3)'),
        dotArrow: parseSafe('2. -> 4. -> 1. -> 3.'),
        dotSpace: parseSafe('2. 4. 1. 3.'),
        unicodeMinus: parseSafe('4 \u2212 3 \u2212 2 \u2212 1'),
        decReject: parseSafe('1.2 3.4'),
        decCommaReject: parseSafe('1.2, 3.4'),
        ansParen: parseSafe('Answer: (2) -> (1) -> (3) -> (4)'),
        ansBracket: parseSafe('Answer: [2] -> [1] -> [3] -> [4]'),
        ansDot: parseSafe('Answer: 2. 1. 3. 4.'),
        ansRParen: parseSafe('Answer: 2) -> 1) -> 3) -> 4)'),
        citeBracket: parseSafe('[2] -> [1] -> [3] -> [4] [1]'),
        citeParen: parseSafe('(2) -> (1) -> (3) -> (4) [1]'),
        ansCiteBracket: parseSafe('Answer: [2] -> [1] -> [3] -> [4] [1]'),
        plainBracket: parseSafe('[2] [1] [3] [4]'),
        stepArrow: parseSafe('Step 2 -> Step 1 -> Step 3 -> Step 4')
      };
    }, { pCode: parserSrc });
    check('RO2 omits forward chronology hint on reverse-order question & keeps it on forward',
      !ro23.revHasFwdHint && ro23.fwdHasFwdHint && !ro23.revRecentHasFwdHint && !ro23.fwdOldestHasFwdHint === false,
      JSON.stringify({ rev: ro23.revHasFwdHint, revRecent: ro23.revRecentHasFwdHint, fwdOldest: ro23.fwdOldestHasFwdHint, fwd: ro23.fwdHasFwdHint }));
    check('RO3 parses wrapped/dotted/unicode-minus orders & rejects "1.2 3.4"',
      JSON.stringify(ro23.paren) === '[2,4,1,3]' &&
      JSON.stringify(ro23.bracket) === '[2,4,1,3]' &&
      JSON.stringify(ro23.rParen) === '[2,4,1,3]' &&
      JSON.stringify(ro23.dotArrow) === '[2,4,1,3]' &&
      JSON.stringify(ro23.dotSpace) === '[2,4,1,3]' &&
      JSON.stringify(ro23.unicodeMinus) === '[4,3,2,1]' &&
      ro23.decReject === null &&
      ro23.decCommaReject === null,
      JSON.stringify(ro23));
    check('R2-1/R2-2/R2-3 parse label-prefixed, cited wrapped, and Step N orders',
      JSON.stringify(ro23.ansParen) === '[2,1,3,4]' &&
      JSON.stringify(ro23.ansBracket) === '[2,1,3,4]' &&
      JSON.stringify(ro23.ansDot) === '[2,1,3,4]' &&
      JSON.stringify(ro23.ansRParen) === '[2,1,3,4]' &&
      JSON.stringify(ro23.citeBracket) === '[2,1,3,4]' &&
      JSON.stringify(ro23.citeParen) === '[2,1,3,4]' &&
      JSON.stringify(ro23.ansCiteBracket) === '[2,1,3,4]' &&
      JSON.stringify(ro23.plainBracket) === '[2,1,3,4]' &&
      JSON.stringify(ro23.stepArrow) === '[2,1,3,4]',
      JSON.stringify(ro23));
  } finally {
    await browser.close();
  }

  console.log(`\nR2_HARDENING_CHECKS: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
})().catch((e) => {
  console.error('R2_HARDENING_CHECKS FAILED:', e);
  process.exit(1);
});
