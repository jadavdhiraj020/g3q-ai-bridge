const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ctx = { self: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../shared/parser.js'), 'utf8'), ctx);
const parser = ctx.self.G3QBridgeParser;

const examples = [
  { type: 'Multiple choice', question: 'Which is correct?', options: ['https://example.org/a', 'Source: [1]'] },
  { type: 'Fill in the blank', question: 'Choose ___ 1', expectedBlankCount: 1, options: ['"Hello"', 'https://example.org'] },
  { type: 'Match', question: 'Match', rows: ['Source: [1]'], options: ['https://example.org'] }
];
for (const q of examples) {
  for (const prompt of [parser.formatPrompt(q), parser.buildRetryPrompt(q, 'Format invalid')]) {
    assert.match(prompt, /Do not add explanation, \[1\] citations, URLs, Source:/);
    assert.match(prompt, /Preserve quotes, symbols, and punctuation if they are part of the exact required answer text/);
    for (const option of q.options) assert.ok(prompt.includes(option), `missing literal option ${option}`);
    if (q.rows) for (const row of q.rows) assert.ok(prompt.includes(row), `missing literal row ${row}`);
    if (q.type !== 'Match') assert.match(prompt, /no added bullet/i);
  }
}
assert.match(parser.buildMasterPrompt(), /Preserve quotes, symbols, and punctuation if they are part of the exact required answer text/);
console.log('Prompt literal accuracy: 7 checks passed');
