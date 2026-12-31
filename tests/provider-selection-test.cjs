const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const context = { self: {}, URL, URLSearchParams };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../shared/providers.js'), 'utf8'), context);
const { scoreTabForProvider: score } = context.self.G3QProviders;

// A normal search tab can expose a composer but must never receive quiz prompts.
assert.equal(score('https://www.google.com/search?q=weather', 'google-ai'), 0);
assert.equal(score('https://www.google.co.in/search', 'google-ai'), 0);
assert.ok(score('https://www.google.com/search?udm=50', 'google-ai') > 0);
assert.ok(score('https://www.google.com/search?q=quiz#state?udm=50', 'google-ai') > 0);
assert.ok(score('https://www.google.com/search?q=quiz&aim=1', 'google-ai') > 0);
assert.equal(score('https://www.google.com/search?udm=50&tbm=isch', 'google-ai'), 0);
assert.ok(score('https://chatgpt.com/c/example', 'chatgpt') > 0);
assert.ok(score('https://chat.deepseek.com/', 'deepseek') > 0);
assert.ok(score('https://claude.ai/new', 'claude') > 0);
assert.ok(score('https://gemini.google.com/app', 'gemini') > 0);
assert.ok(score('https://www.perplexity.ai/', 'perplexity') > 0);
assert.ok(score('https://grok.com/chat', 'custom', 'https://grok.com/') > 0);
console.log('Provider selection checks passed');
