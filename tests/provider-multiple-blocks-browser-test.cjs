const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { chromium, findPlaywrightChromium } = require('./_playwright.cjs');
const { buildGoogleAiModeHtml } = require('./multi-ai-e2e-test.cjs');
const { buildMockChatGptHtml } = require('./sim-e2e-test.cjs');
const ctx = { self: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../shared/parser.js'), 'utf8'), ctx);
const question = { type: 'Multiple choice', options: ['Paris', 'London'] };

(async () => {
  const browser = await chromium.launch({ executablePath: findPlaywrightChromium() });
  try {
    const google = buildGoogleAiModeHtml()
      .replace("code.textContent = q ? q.aiReply : 'Unknown';", "code.textContent = 'Paris';")
      .replace('aim.appendChild(pre);', "aim.appendChild(pre); const extra = document.createElement('pre'); extra.innerHTML = '<code>London</code>'; aim.appendChild(extra);");
    const chat = buildMockChatGptHtml()
      .replace('const full = q.aiReply;', "const full = 'Paris';")
      .replace('a.setAttribute(\'data-talvt-turn-state\', \'complete\');', "const extra = document.createElement('div'); extra.setAttribute('data-code-block-source', 'true'); extra.innerHTML = '<code>London</code>'; a.appendChild(extra); a.setAttribute('data-talvt-turn-state', 'complete');");
    for (const [url, html, files, askType, waitType] of [
      ['https://www.google.com/search?udm=50', google, ['shared/providers.js', 'ai-content.js'], 'ASK_AI', 'WAIT_AI_ANSWER'],
      ['https://chatgpt.com/', chat, ['chatgpt-content.js'], 'ASK_CHATGPT', 'WAIT_CHATGPT_ANSWER']
    ]) {
      const page = await browser.newPage();
      await page.route('**/*', route => route.request().url() === url ? route.fulfill({ contentType: 'text/html', body: html }) : route.abort());
      await page.goto(url);
      await page.evaluate(() => { window.chrome.runtime = { id: 'test', onMessage: { addListener(fn) { window.receive = fn; } } }; });
      for (const file of files) await page.addScriptTag({ path: path.join(__dirname, '..', file) });
      const send = msg => page.evaluate(message => new Promise(resolve => window.receive(message, { id: 'test' }, resolve)), msg);
      let reply = await send({ type: askType, prompt: 'Choose a city', timeoutMs: 8000 });
      if (reply.needRealEnter) {
        const { requestId, beforeCount, beforeUserCount } = reply;
        assert((await send({ type: 'GET_ENTER_TARGET', requestId })).ok);
        await page.keyboard.press('Enter');
        reply = await send({ type: waitType, requestId, beforeCount, beforeUserCount, timeoutMs: 8000 });
      }
      assert(reply.ok, `${url}: ${JSON.stringify(reply)}`);
      assert.throws(() => ctx.self.G3QBridgeParser.parseAnswer(question, reply.answer), /conflict/i, url);
      await page.close();
    }
    console.log('Provider multiple blocks in Chromium: 2 passed');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
