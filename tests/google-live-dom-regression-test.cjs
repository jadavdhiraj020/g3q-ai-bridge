const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium, findPlaywrightChromium } = require('./_playwright.cjs');

// Real Google AI Mode DOM patterns captured from signed-in Chrome (2026-12-31).
function buildLiveGoogleAiDom() {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Google AI Mode</title></head><body>
    <main role="main" id="rcnt">
      <div id="thread">
        <div style="display: contents" data-container-id="ph_turn_0" data-processed="true">
          <div data-subtree="aimc">
            <div class="Zkbeff" data-complete="true" data-processed="true">
              <h3 class="iMqumd" data-ignore-copy="">AI Mode reply for previous question</h3>
              <div data-subtree="aimfl"><div class="PGvq2d"><pre><code>Paris</code></pre></div></div>
              <div class="jZq6C UtxbKb" style="display: none;">
                <div role="region" aria-label="Feedback" style="display: none;">
                  <textarea class="e3RQ5d" placeholder="Share some details…" aria-label="Share some details…"></textarea>
                </div>
                <div class="XpWxo WFfaP" style="display: none;">
                  <div class="QRnEfb">Google may use account and system data to understand your feedback and improve our services.</div>
                </div>
              </div>
            </div>
          </div>
        </div>
        <div style="display: contents" data-container-id="ph_empty_placeholder" data-processed="true">
          <div data-subtree="aimc"><div class="Zkbeff" data-complete="true"></div></div>
        </div>
      </div>
      <div class="composer-wrap">
        <textarea class="ITIRGe" placeholder="Ask anything"></textarea>
      </div>
    </main>
    <script>
      window.__scenario = 'delayed-code';
      window.__sentCount = 0;
      const ta = document.querySelector('textarea.ITIRGe');
      ta.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        window.__sentCount++;
        const prompt = ta.value;
        ta.value = '';
        const thread = document.getElementById('thread');
        const wrap = document.createElement('div');
        wrap.style.display = 'contents';
        wrap.setAttribute('data-container-id', 'ph_turn_' + window.__sentCount);
        wrap.setAttribute('data-processed', 'true');

        if (window.__scenario === 'fallback') {
          const fb = document.createElement('div');
          fb.setAttribute('data-subtree', 'aimc');
          const z = document.createElement('div');
          z.className = 'Zkbeff';
          z.setAttribute('data-complete', 'true');
          const h3 = document.createElement('h3');
          h3.className = 'iMqumd';
          h3.setAttribute('data-ignore-copy', '');
          h3.textContent = 'AI Mode reply for ' + prompt;
          const fallback = document.createElement('div');
          fallback.setAttribute('data-container-id', 'ph_fallback_layout_aix');
          const count = document.createElement('span');
          count.textContent = '1 site';
          const fl = document.createElement('span');
          fl.setAttribute('data-subtree', 'aimfl');
          fl.textContent = 'Here are top web results for exploring this topic:';
          const link = document.createElement('div');
          link.textContent = 'GitHub - unrelated result';
          fallback.append(count, document.createElement('br'), fl, document.createElement('br'), link);
          z.append(h3, fallback);
          fb.appendChild(z);
          wrap.appendChild(fb);
          thread.appendChild(wrap);
          return;
        }

        // Phase 1: mount echoed hidden H3 (containing all 4 options!), hidden Feedback disclosure,
        // and "Try without personalization" BEFORE <pre><code> arrives (exact live failure pattern).
        const turn = document.createElement('div');
        turn.setAttribute('data-subtree', 'aimc');
        const z = document.createElement('div');
        z.className = 'Zkbeff';
        z.setAttribute('data-complete', 'true');
        const h3 = document.createElement('h3');
        h3.className = 'iMqumd';
        h3.setAttribute('data-ignore-copy', '');
        h3.style.cssText = 'position:absolute;clip:rect(0,0,0,0);width:1px;height:1px;overflow:hidden;';
        h3.textContent = 'AI Mode reply for ' + prompt + '\\nOptions:\\n- More than 400\\n- More than 600\\n- More than 800\\n- More than 1000';
        const bodySlot = document.createElement('div');
        bodySlot.style.display = 'contents';
        const pers = document.createElement('div');
        pers.textContent = 'Try without personalization';
        const fbWrap = document.createElement('div');
        fbWrap.className = 'jZq6C UtxbKb';
        fbWrap.style.display = 'none';
        const fbRegion = document.createElement('div');
        fbRegion.setAttribute('role', 'region');
        fbRegion.setAttribute('aria-label', 'Feedback');
        fbRegion.style.display = 'none';
        const fbTa = document.createElement('textarea');
        fbTa.className = 'e3RQ5d';
        fbTa.placeholder = 'Share some details…';
        fbRegion.appendChild(fbTa);
        const fbDisc = document.createElement('div');
        fbDisc.style.display = 'none';
        fbDisc.textContent = 'Google may use account and system data to understand your feedback and improve our services.';
        fbWrap.append(fbRegion, fbDisc);
        const toast = document.createElement('div');
        toast.setAttribute('data-ignore-copy', '');
        toast.textContent = 'CopiedFailed to copyCopy';
        z.append(h3, bodySlot, pers, fbWrap, toast);
        turn.appendChild(z);
        wrap.appendChild(turn);
        thread.appendChild(wrap);

        // Phase 2: 450ms later (> fallbackStableMs 300ms!), real <pre><code> mounts with Copy button.
        setTimeout(() => {
          const fl = document.createElement('div');
          fl.setAttribute('data-subtree', 'aimfl');
          const box = document.createElement('div');
          box.className = 'PGvq2d';
          const pre = document.createElement('pre');
          const code = document.createElement('code');
          code.textContent = 'More than 800';
          pre.appendChild(code);
          const caution = document.createElement('div');
          caution.textContent = 'Use code with caution.';
          const copyBtn = document.createElement('button');
          copyBtn.setAttribute('aria-label', 'Copy code text to clipboard.');
          copyBtn.textContent = 'Copy';
          box.append(pre, copyBtn);
          fl.append(box, caution);
          bodySlot.appendChild(fl);
        }, 450);
      });
    </script>
  </body></html>`;
}

(async () => {
  const browser = await chromium.launch({ executablePath: findPlaywrightChromium() });
  try {
    const url = 'https://www.google.com/search?udm=50';
    const page = await browser.newPage();
    await page.route('**/*', (route) => route.request().url() === url
      ? route.fulfill({ contentType: 'text/html', body: buildLiveGoogleAiDom() })
      : route.abort());
    await page.goto(url);
    await page.evaluate(() => {
      window.chrome.runtime = { id: 'test', onMessage: { addListener(fn) { window.receive = fn; } } };
    });
    for (const file of ['shared/providers.js', 'ai-content.js']) {
      await page.addScriptTag({ path: path.join(__dirname, '..', file) });
    }
    const send = (msg) => page.evaluate((message) => new Promise((resolve) => {
      window.receive(message, { id: 'test' }, resolve);
    }), msg);

    // 1. Delayed <pre><code> after H3 echoed options + hidden feedback disclosure + empty turn
    const ask1 = async () => {
      let reply = await send({ type: 'ASK_AI', prompt: 'Sagarmala projects?', timeoutMs: 5000 });
      if (reply.needRealEnter) {
        assert((await send({ type: 'GET_ENTER_TARGET', requestId: reply.requestId })).ok);
        await page.keyboard.press('Enter');
        reply = await send({
          type: 'WAIT_AI_ANSWER',
          requestId: reply.requestId,
          beforeCount: reply.beforeCount,
          beforeUserCount: reply.beforeUserCount,
          timeoutMs: 5000
        });
      }
      return reply;
    };

    const r1 = await ask1();
    assert.equal(r1.ok, true, JSON.stringify(r1));
    assert.equal(r1.answer, 'More than 800');
    assert.equal(await page.evaluate(() => window.__sentCount), 1);

    // 2. Visible open Feedback textarea must NOT hijack composer selection
    await page.evaluate(() => {
      const fb = document.querySelector('[role="region"][aria-label="Feedback"]');
      fb.style.display = 'block';
      fb.parentElement.style.display = 'block';
      fb.querySelector('textarea').focus();
    });
    const ping = await send({ type: 'PING_AI' });
    assert.equal(ping.ok, true);
    assert.equal(ping.hasComposer, true);

    // 3. Web-results-only fallback layout must fail fast as retryable error
    await page.evaluate(() => { window.__scenario = 'fallback'; });
    const r2 = await ask1();
    assert.equal(r2.ok, false, JSON.stringify(r2));
    assert.equal(r2.retryable, true);
    assert.match(r2.error, /web results/i);

    console.log('Google live DOM regression: 3 checks passed');
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
