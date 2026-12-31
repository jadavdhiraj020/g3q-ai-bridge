const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium, findPlaywrightChromium } = require('./_playwright.cjs');
const { buildQuizHtml, buildMockChatGptHtml } = require('./sim-e2e-test.cjs');

const fill = {
  id: 'Q4', type: 'fill', blanks: 2, asCode: true,
  question: "India's semiconductor market is growing fast and is expected to exceed ___ 1 billion dollars by ___ 2 .",
  options: ['FY2035', 'FY2030', '200', '150'], correct: ['200', 'FY2035'],
  aiReply: 'Blank 1: 150\nBlank 2: FY2030', feedback: '1. FY2035, 2. 200'
};
const pick = {
  id: 'Q7', type: 'mcq', asCode: true,
  question: "What was the private sector's share in total defense production during the 2025-26 financial year?",
  options: ['15 percent', '22 percent', '24 percent', '30 percent'],
  correct: '24 percent', aiReply: '30 percent', feedback: '(C) 24 percent'
};
const order = {
  id: 'Q8', type: 'reorder', asCode: true, plainBadge: true,
  question: "Arrange the stages of India's defence budget growth in the correct order.",
  items: [
    'In 2026-27, the defence budget reached 7.85 lakh crore rupees.',
    'In 2013-14, the defence budget was 2.53 lakh crore rupees.',
    'Budget allocation for the defence sector increased steadily over time.',
    'The government showed commitment to national security and modernization.'
  ].map((text, i) => ({ text, id: String(i + 1) })),
  correctOrder: ['2','3','4','1'], aiReply: '2 -> 3 -> 1 -> 4', feedback: '2 → 3 → 4 → 1'
};
const questions = [fill, pick, order,
  { ...fill, id: 'repeat4', options: [...fill.options].reverse() },
  { ...pick, id: 'repeat7', options: [...pick.options].reverse(), feedback: '(B) 24 percent' },
  { ...order, id: 'repeat8', retryResult: !process.env.NORMAL_RESULT, items: [...order.items].reverse().map(x => ({...x, id: 'new'+x.id})),
    correctOrder: order.correctOrder.map(id => 'new'+id), feedback: '3 → 2 → 1 → 4' }
];

(async () => {
  const root = path.resolve(__dirname, '..');
  const ctx = await chromium.launchPersistentContext('', {
    executablePath: findPlaywrightChromium(), headless: true, ignoreDefaultArgs: ['--disable-extensions'],
    args: ['--disable-extensions-except='+root, '--load-extension='+root],
    permissions: ['clipboard-read','clipboard-write'], viewport: {width: 950, height: 950}
  });
  try {
    const worker = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
    worker.on('console', m => { if (/Review|Timing/.test(m.text()) || m.type()==='error') console.log(m.text()); });
    await ctx.route('https://**/*', route => {
      const url = new URL(route.request().url());
      if (url.hostname === 'quiz.g3q.ai') return route.fulfill({contentType:'text/html', body:buildQuizHtml(questions)});
      if (url.hostname === 'chatgpt.com') return route.fulfill({contentType:'text/html', body:buildMockChatGptHtml(questions)});
      return route.abort();
    });
    const chat = await ctx.newPage();
    await chat.goto('https://chatgpt.com/c/replay');
    const quiz = await ctx.newPage();
    await quiz.goto('https://quiz.g3q.ai/practice-quiz');
    const popup = await ctx.newPage();
    await popup.goto(new URL('popup.html', worker.url()).href);
    await popup.selectOption('#provider', 'chatgpt');
    const start = Date.now();
    await popup.click('#startBtn', {timeout:5000});
    await quiz.bringToFront();
    await quiz.waitForFunction(() => window.__simResults, null, {timeout:55000}).catch(async e => {
      console.log(await quiz.locator('body').innerText(), await chat.locator('body').innerText());
      throw e;
    });
    const results = await quiz.evaluate(() => window.__simResults.results);
    const prompts = await chat.locator('[data-message-author-role=user]').allTextContents();
    console.log({results, requests:prompts.length, elapsedMs:Date.now()-start});
    assert.deepEqual(results.map(x=>x.ok), [false,false,false,true,true,true]);
    assert.equal(prompts.filter(p=>p.includes(fill.question)).length, 2);
    assert.equal(prompts.filter(p=>p.includes(pick.question)).length, 2);
    assert.equal(prompts.filter(p=>p.includes(order.question)).length, 2);
  } finally { await ctx.close(); }
})().catch(e => { console.error(e); process.exitCode=1; });
