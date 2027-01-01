const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium, findPlaywrightChromium } = require('./_playwright.cjs');
const mocks = require('./multi-ai-e2e-test.cjs');

const examples = [
  ['https://www.google.com/search?udm=50', mocks.buildGoogleAiModeHtml, 'Gandhinagar'],
  ['https://chat.deepseek.com/', mocks.buildDeepSeekMockHtml, '42'],
  ['https://claude.ai/new', mocks.buildClaudeMockHtml, 'CLAUDE_OK'],
  ['https://gemini.google.com/app', mocks.buildGeminiMockHtml, 'GEMINI_OK'],
  ['https://www.perplexity.ai/', mocks.buildPerplexityMockHtml, 'PERPLEXITY_OK'],
  ['https://custom.example/', mocks.buildCustomAiMockHtml, 'CUSTOM_AI_OK']
];
(async () => {
  const browser = await chromium.launch({ executablePath: findPlaywrightChromium() });
  try {
    for (const [url, build, expected] of examples) {
      const page = await browser.newPage();
      await page.route('**/*', route => route.request().url() === url
        ? route.fulfill({ contentType: 'text/html', body: build() }) : route.abort());
      await page.goto(url);
      await page.evaluate(() => {
        window.chrome.runtime = { id: 'test', onMessage: { addListener(fn) { window.receive = fn; } } };
      });
      for (const file of ['shared/providers.js', 'ai-content.js']) {
        await page.addScriptTag({ path: path.join(__dirname, '..', file) });
      }
      const send = msg => page.evaluate(message => new Promise(resolve => {
        window.receive(message, { id: 'test' }, resolve);
      }), msg);
      let reply = await send({ type: 'ASK_AI', prompt: 'Quiz example', timeoutMs: 8000 });
      if (reply.needRealEnter) {
        const { requestId, beforeCount, beforeUserCount } = reply;
        assert((await send({ type: 'GET_ENTER_TARGET', requestId })).ok);
        await page.keyboard.press('Enter');
        reply = await send({ type: 'WAIT_AI_ANSWER', requestId, beforeCount, beforeUserCount, timeoutMs: 8000 });
      }
      assert.equal(reply.answer, expected, url + ' ' + JSON.stringify(reply));
      if (url === 'https://custom.example/' || url === 'https://gemini.google.com/app') {
        const read = { type: 'READ_RECOVERED_ANSWER', prompt: 'Quiz example #42' };
        const user = '<div data-message-author-role="user">Quiz example #42</div>';
        const answer = '<div data-message-author-role="assistant">NO</div>';
        for (const [body, expectedAnswer] of [
          [user + answer, 'NO'],
          [answer + user, ''],
          [user + '<blockquote>' + answer + '</blockquote>', ''],
          [user + '<q>' + answer + '</q>', '']
        ]) {
          await page.evaluate(html => { document.body.innerHTML = html; }, '<main>' + body + '</main>');
          assert.deepEqual(await send(read), { matched: true, answer: expectedAnswer }, url + ' ' + body);
        }
      }
      console.log('Passed', url);
      await page.close();
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
