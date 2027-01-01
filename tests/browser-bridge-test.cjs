// Exercise both real content scripts and the worker on routed pages when
// managed Chromium cannot load unpacked extensions. Only MV3 APIs are mocked.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { chromium, findPlaywrightChromium } = require('./_playwright.cjs');
const { buildQuizHtml, buildMockChatGptHtml, QUESTIONS } = require('./sim-e2e-test.cjs');
const root = path.join(__dirname, '..');
const lateQuiz = process.argv.includes('--late-quiz');
const reconnect = process.argv.includes('--reconnect');
const clipboard = process.argv.includes('--clipboard');
const finalClock = process.argv.includes('--final-clock');
const reload = process.argv.includes('--reload');
const persistent = process.argv.includes('--persistent-rollback');
const rollback = persistent || process.argv.includes('--rollback');
const storageRollback = process.argv.includes('--storage-rollback');
const reorder = rollback || storageRollback || process.argv.includes('--reorder');
const reorderCase = {
  id: 'pm', type: 'reorder', label: 'PM Gati Shakti',
  question: 'Arrange the journey from approved projects to progress under PM Gati Shakti in the correct order.',
  items: [
    { id: 'p1', text: 'So far, 256 projects are approved.' },
    { id: 'p2', text: 'Infrastructure development is planned under PM Gati Shakti.' },
    { id: 'p3', text: 'Approved projects play an important role in infrastructure development.' },
    { id: 'p4', text: "This development speeds up the country's progress." }
  ],
  correctOrder: ['p2', 'p1', 'p3', 'p4'],
  aiReply: '2 -> 1 -> 3 -> 4,,', asCode: true
};
const split = process.argv.includes('--split');
const splitMatch = {
  id: 'q6', type: 'match', label: 'Split screen Match',
  question: 'Match the key aspects of the India Semiconductor Mission 2.0 with their details.',
  rows: ['Announcement Year', 'Mission Name', 'Main Objective', 'Expected Outcome'],
  options: ['India Semiconductor Mission 2.0', 'Domestic chip production', 'Self-reliance in technology', '2026-27'],
  correct: { 'Announcement Year': '2026-27', 'Mission Name': 'India Semiconductor Mission 2.0',
    'Main Objective': 'Self-reliance in technology', 'Expected Outcome': 'Domestic chip production' },
  aiReply: 'Announcement Year -> 2026-27\nMission Name -> India Semiconductor Mission 2.0\nMain Objective -> Self-reliance in technology\nExpected Outcome -> Domestic chip production',
  asCode: true
};
const cases = split ? [splitMatch, QUESTIONS[3], QUESTIONS[0]] : reorder ? [reorderCase] : (reload || lateQuiz || reconnect || finalClock) ? QUESTIONS.slice(0, 1) : QUESTIONS;
const settings = { enabled: true, provider: 'chatgpt', secondaryProvider: 'none', mode: 'auto-chatgpt', autoCopy: false, autoSubmit: true, autoNext: true };

if (lateQuiz || reconnect) settings.enabled = false;
if (clipboard) Object.assign(settings, { enabled: false, provider: 'clipboard', mode: 'clipboard-only' });

(async () => {
  const errors = [];
  let progress;
  const droppedOrders = [];
  const clockReads = [];
  const timings = new Map();
  let retries = 0, sends = 0, reads = 0;
  const started = Date.now();
  const browser = await chromium.launch({ executablePath: findPlaywrightChromium() });
  try {
    const context = await browser.newContext(split ? { viewport: { width: 640, height: 610 } } : {});
    const pages = new Map();
    const sessions = new Map();
    let activeTabId = 1;
    const event = { addListener() {}, removeListener() {} };
    const tab = id => ({ id, url: pages.get(id).url(), status: 'complete' });
    let receive, command, opens = 0, injections = 0;
    const chrome = {
      runtime: { id: 'test', onMessage: { addListener(fn) { receive = fn; } } },
      storage: { local: { set: async values => Object.assign(settings, values.g3qBridgeSettings), get: (_, cb) => queueMicrotask(() => cb({ g3qBridgeSettings: settings })) } },
      commands: { onCommand: { addListener(fn) { command = fn; } } },
      tabs: {
        onUpdated: event, onActivated: event, onRemoved: event,
        get: async id => tab(id), query: async filter => [...pages.keys()].map(tab).filter(t =>
          !filter?.url || [].concat(filter.url).some(pattern => t.url.startsWith(pattern.split('*')[0]))),
        create: async ({ url, active }) => {
          opens++;
          assert.equal(url, 'https://chatgpt.com/');
          assert.equal(active, false);
          assert(!pages.has(2), 'duplicate AI tab');
          const prevActive = active === false ? pages.get(activeTabId) : null;
          const chatHtml = buildMockChatGptHtml(cases).replace(
            'const q = QS[qIdx++];',
            "const q = prompt.includes('Reply only: READY') ? { aiReply: 'READY', asCode: false } : QS[qIdx++];"
          );
          await mount(2, url, chatHtml, ['chatgpt-content.js']);
          if (active === false && prevActive && !prevActive.isClosed()) {
            await prevActive.bringToFront();
          } else {
            activeTabId = 2;
          }
          return tab(2);
        },
        sendMessage: async (id, msg) => {
          if (msg.status?.progress && msg.status.progress !== progress) {
            progress = msg.status.progress;
            console.log(progress, msg.status.qType);
          }
          const status = msg.status;
          if (process.env.TRACE_QUIZ && (status || msg.prompt)) console.log(status?.text || msg.prompt.slice(0, 100));
          if (status?.step === 'retrying') retries++;
          // Measure the first grading event independently of UI wording.
          // The quiz result log below verifies every actual submission.
          if (status?.step === 'checking' && Number.isFinite(status.fillMs) && !timings.has(status.progress)) {
            timings.set(status.progress, { ai: status.aiMs, fill: status.fillMs });
          }
          if (msg.status?.error) errors.push(msg.status.error);
          const page = pages.get(id);
          if (msg.type === 'READ_RECOVERED_ANSWER') reads++;
          if (rollback && (persistent || !droppedOrders.length) && msg.type === 'GET_CURRENT_QUESTION' && msg.submitPos) {
            await restoreOriginalOrder();
          }
          if (reconnect && id === 1 && !await page.evaluate(() => !!window.receive)) {
            throw new Error('Receiving end does not exist');
          }
          const response = await page.evaluate(message => new Promise(resolve => {
            if (window.receive(message, { id: 'test' }, resolve) !== true) resolve();
          }), msg);
          if (msg.type === 'READ_FINAL_CLOCK') {
            clockReads.push(response.seconds);
            if (finalClock && clockReads.length <= 3) {
              const next = [55, 59, 60][clockReads.length - 1];
              await page.evaluate(seconds => {
                if (results.length || selectedOpt == null || selectedOpt < 0) throw Error('Expected filled and unsubmitted answer');
                document.getElementById('hdr').textContent = 'Question 15/15 Total Time: ' + seconds + ' sec';
              }, next);
            }
          }
          if (msg.type === 'ASK_CHATGPT' && msg.prompt.includes('Request ID (omit from answer)')) {
            sends++;
            if (!reload) return response;
            // Restore the conversation after a real navigation, dropping the original response.
            const history = await page.locator('#messages').innerHTML();
            await page.reload();
            await page.locator('#messages').evaluate((node, html) => { node.innerHTML = html; }, history);
            await install(page, ['chatgpt-content.js']);
            throw new Error('The message port closed before a response was received');
          }
          return response;
        }
      },
      debugger: {
        onDetach: event, attach: async () => {}, detach: async () => {},
        sendCommand: ({ tabId }, method, args) => sessions.get(tabId).send(method, args)
      },
      scripting: {
        executeScript: async ({ target, func, args, files }) => {
          if (files) {
            injections++;
            await install(pages.get(target.tabId), files);
            return [{}];
          }
          // Playwright takes one argument, while the worker passes a list.
          const page = pages.get(target.tabId);
          const handle = await page.evaluateHandle(`(${func})`);
          try {
            return [{ result: await handle.evaluate((fn, params) => fn(...params), args) }];
          } finally { await handle.dispose(); }
        }
      }
    };
    async function restoreOriginalOrder() {
      // Simulate a server render that undoes both the grading state and the DOM.
      droppedOrders.push(await pages.get(1).evaluate(() => {
        if (window.submitClicks === undefined) {
          window.submitClicks = 0;
          document.addEventListener('click', event => {
            if (event.target.closest('button.submit')) window.submitClicks++;
          }, true);
        }
        const dropped = [...currentOrder];
        currentOrder = QS[0].items.map(item => item.id);
        render();
        return dropped;
      }));
    }
    if (storageRollback) {
      const session = {};
      chrome.storage.session = {
        get: (_, cb) => queueMicrotask(() => cb({ ...session })),
        set: async values => {
          Object.assign(session, values);
          if (values.g3qBridgeSubmissions?.[1]) await restoreOriginalOrder();
        }
      };
    }
    const worker = vm.createContext({ chrome, console, URL, URLSearchParams, setTimeout, clearTimeout, setInterval, clearInterval });
    worker.self = worker;
    worker.importScripts = (...files) => files.forEach(file => vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), worker, { filename: file }));
    worker.importScripts('background.js');
    async function mount(id, url, html, scripts) {
      const page = await context.newPage();
      pages.set(id, page);
      page.on('pageerror', err => errors.push(err.message));
      sessions.set(id, await context.newCDPSession(page));
      await page.route('**/*', route => route.request().url() === url ? route.fulfill({ contentType: 'text/html', body: html }) : route.abort());
      await page.goto(url);
      await page.exposeFunction('dispatch', message => {
        if (process.env.TRACE_QUIZ && message.question) console.log(message.question.signature);
        receive(message, { id: 'test', tab: tab(id) }, () => {});
      });
      return install(page, scripts);
    }
    async function install(page, scripts) {
      await page.evaluate(config => {
        window.chrome.runtime = { id: 'test', onMessage: { addListener(fn) { window.receive = fn; } }, sendMessage: msg => window.dispatch(msg) };
        window.chrome.storage = { local: { get: (_, cb) => cb({ g3qBridgeSettings: config }) } };
      }, settings);
      for (const file of scripts) await page.addScriptTag({ path: path.join(root, file) });
      return page;
    }
    if (clipboard) {
      await context.grantPermissions(['clipboard-read', 'clipboard-write']);
      const { QUIZ_HTML } = require('./clip-mode-test.cjs');
      const page = await mount(1, 'https://quiz.g3q.ai/practice-quiz', QUIZ_HTML, ['shared/parser.js', 'quiz-content.js']);
      const copyRes = await page.evaluate(() => new Promise(resolve => {
        if (window.receive({ type: 'COPY_CURRENT_QUESTION' }, { id: 'test' }, resolve) !== true) resolve();
      }));
      assert.equal(copyRes?.ok, true);
      await page.waitForFunction(async () => (await navigator.clipboard.readText()).includes('Step A'));
      await page.evaluate(() => navigator.clipboard.writeText(''));
      await page.locator('#hudCopyBtn').click();
      await page.waitForFunction(async () => (await navigator.clipboard.readText()).includes('Step A'));
      await page.evaluate(() => navigator.clipboard.writeText('4 → 2 → 3 → 1'));
      await page.locator('#hudFillBtn').click();
      await page.waitForFunction(() => /Total Time/i.test(document.body.innerText));
      await vm.runInContext("waitForBusyClear(5000)", worker);
      assert.equal(vm.runInContext("busy", worker), false);
      assert((await page.evaluate(() => window.__clipTestResult.ok)));
      assert.equal(pages.size, 1);
      assert.deepEqual(errors, []);
      console.log('Clipboard Copy and Fill passed');
      return;
    }
    if (lateQuiz) {
      await command('start-auto');
      await vm.runInContext('saveQueue', worker);
      await vm.runInContext('prewarmPromise', worker);
      assert(settings.enabled && pages.has(2), 'Start must open AI before any quiz');
    }
    let html = buildQuizHtml(cases);
    const counter = "hdr.textContent = 'Question ' + (idx + 1) + '/' + QS.length;";
    if (finalClock) {
      html = html.replace(counter, "hdr.textContent = 'Question 15/15 Total Time: 48 sec';");
    } else if (cases !== QUESTIONS) {
      // Short recovery fixtures represent quizzes already past the threshold.
      html = html.replace(counter, counter + " hdr.textContent += ' Total Time: 65 sec';");
    }
    if (split) html = html.replace('</head>', `<script>
      window.actions = [];
      window.blockingPanels = 0;
      document.addEventListener('click', event => {
        const button = event.target.closest('button.submit');
        if (button) {
          window.actions.push(button.textContent);
          const panel = document.getElementById('g3q-ai-bridge-widget');
          if (panel && getComputedStyle(panel).pointerEvents !== 'none') window.blockingPanels++;
        }
      }, true);
    </script><style>
      body { padding: 8px; font-size: 12px; }
      header { margin-bottom: 4px; }
      [data-quiz-question-card] { width: 320px; padding: 10px; }
      h2 { font-size: 15px; }
      .match-label, .drop-slot { box-sizing: border-box; height: 40px; min-width: 0; margin: 0; padding: 4px; }
      button[draggable], button.submit { display: block; margin: 4px auto; width: 100%; padding: 8px; }
    </style></head>`);
    const quiz = await mount(1, 'https://quiz.g3q.ai/practice-quiz', html,
      reconnect ? [] : ['shared/parser.js', 'quiz-content.js']);
    if (reconnect) {
      await quiz.evaluate(() => {
        const orphan = document.createElement('div');
        orphan.id = 'g3q-ai-bridge-widget';
        document.body.append(orphan);
      });
      const result = await new Promise(resolve => receive({ type: 'SET_ENABLED', enabled: true }, { id: 'test' }, resolve));
      assert(result.ok, result.error);
    }
    await quiz.waitForFunction(() => window.__simResults ||
      document.querySelector('#g3q-ai-bridge-widget')?.shadowRoot?.getElementById('hudErrorText')?.textContent, null, { timeout: 120000 });
    if (split) {
      assert.deepEqual(errors, []);
      assert.equal(sends, cases.length);
      assert.equal(await quiz.evaluate(() => window.blockingPanels), 0);
      assert.deepEqual(await quiz.evaluate(() => window.actions),
        ['Submit', 'Next question', 'Submit', 'Next question', 'Submit', 'View Result']);
      await quiz.waitForFunction(() => !document.querySelector('#g3q-ai-bridge-widget[data-quiz-input]'));
    }
    if (reorder) {
      assert.equal(sends, 1, 'Never send another AI question to recover a drop');
      assert.deepEqual(droppedOrders, Array(persistent ? 2 : (rollback || storageRollback) ? 1 : 0).fill(reorderCase.correctOrder),
        'Each rollback must occur only after a successful drop');
    }
    if (persistent || storageRollback) {
      await vm.runInContext('waitForBusyClear(5000)', worker);
      assert.equal(await quiz.evaluate(() => window.submitClicks), 0, 'No click after rollback');
      assert.equal(await quiz.evaluate(() => results.length), 0, 'Rolled-back list must never be submitted');
      assert.equal(errors.length, 1);
      if (storageRollback) {
        assert.equal(retries, 0, 'Never retry after recording the submission guard');
        assert.equal(vm.runInContext('submittedQuestionByTab.has(1)', worker), true);
        assert.match(errors[0], /Do not submit twice/i);
      } else {
        assert.match(errors[0], /Reorder changed before Submit/i);
      }
      assert.equal(vm.runInContext('settings.enabled', worker), false);
      console.log('Reorder rollback stopped before Submit');
      return;
    }
    assert.deepEqual(errors, []);
    const results = await quiz.evaluate(() => window.__simResults);
    assert.deepEqual(results.results.map(row => row.id), cases.map(q => q.id),
      'Expected exactly one submitted answer per question, in order');
    assert.equal(results.correctCount, cases.length, JSON.stringify(results));
    assert.equal(results.wrongCount, 0);
    assert.deepEqual(errors, []);
    assert.equal(timings.size, cases.length);
    if (finalClock) {
      assert.deepEqual(clockReads, [48, 55, 59, 60]);
      assert.equal(sends, 1);
    } else if (cases === QUESTIONS) {
      assert(clockReads[0] < 60 && clockReads.at(-1) >= 60);
      assert(Date.now() - started >= 60000);
    } else {
      assert(clockReads.length && clockReads.every(value => value === 65));
    }
    if (lateQuiz || reconnect) {
      assert.equal(opens, 1);
      assert.equal(injections, reconnect ? 1 : 0);
      assert.equal(sends, 1);
      assert.equal(await quiz.locator('#g3q-ai-bridge-widget').count(), 1);
    }
    if (reload) {
      assert.equal(sends, 1);
      assert.ok(reads >= 2, 'Expected two stable recovery reads');
    }
    const average = key => Math.round([...timings.values()].reduce((sum, sample) => sum + sample[key], 0) / timings.size);
    console.log({ elapsedMs: Date.now() - started, meanAiMs: average('ai'), meanFillMs: average('fill'), retries });
    console.log('Browser bridge passed', results.correctCount);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
