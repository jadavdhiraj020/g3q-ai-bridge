const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium, findPlaywrightChromium } = require('./_playwright.cjs');

(async () => {
  const browser = await chromium.launch({ executablePath: findPlaywrightChromium() });
  try {
    const page = await browser.newPage();
    const url = 'https://www.google.com/search?udm=50';
    await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: `
      <main><div data-query-bubble>Old</div>
      <div data-subtree="aimc" data-message-id="old" data-status="done"><pre>True</pre></div>
      <textarea placeholder="Ask anything"></textarea></main>` }));
    await page.goto(url);
    await page.evaluate(() => {
      window.chrome.runtime = { id: 'test', onMessage: { addListener(fn) { window.receive = fn; } } };
      const input = document.querySelector('textarea');
      window.sent = 0;
      input.onkeydown = event => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        window.sent++;
        const answer = document.querySelector('[data-subtree]');
        const user = document.createElement('div');
        user.dataset.queryBubble = '';
        user.textContent = input.value;
        answer.before(user);
        input.value = '';
        answer.dataset.messageId = String(window.sent);
        if (window.sent === 3) return; // new ID but still showing old code
        answer.dataset.status = 'in_progress';
        answer.innerHTML = '<pre>True</pre>';
        setTimeout(() => {
          if (window.sent === 2) answer.firstChild.textContent = 'False';
          answer.dataset.status = 'done';
        }, 80);
      };
    });
    for (const file of ['shared/providers.js', 'ai-content.js']) await page.addScriptTag({ path: path.join(__dirname, '..', file) });
    const send = msg => page.evaluate(message => new Promise(resolve => window.receive(message, { id: 'test' }, resolve)), msg);
    const timings = [];
    for (const prompt of ['First', 'Second', 'Third']) {
      const start = Date.now();
      const ask = await send({ type: 'ASK_AI', prompt, timeoutMs: 600 });
      timings.push(Date.now() - start);
      assert(ask.needRealEnter, JSON.stringify(ask));
      assert((await send({ type: 'GET_ENTER_TARGET', requestId: ask.requestId })).ok);
      await page.keyboard.press('Enter');
      const result = await send({ type: 'WAIT_AI_ANSWER', requestId: ask.requestId, timeoutMs: 600 });
      if (prompt === 'Third') assert.match(result.error, /timed out/i);
      else assert.equal(result.answer, prompt === 'First' ? 'True' : 'False', JSON.stringify(result));
    }
    assert.equal(await page.evaluate(() => window.sent), 3);
    console.log('Google follow-up and stale reply checks passed. Enter handoff ms:', timings);
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
