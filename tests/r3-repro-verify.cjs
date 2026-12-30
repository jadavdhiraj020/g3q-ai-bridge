const path = require('path');
const assert = require('assert');
const fs = require('fs');
const vm = require('vm');
const sandbox = { self: {} };
vm.runInNewContext(fs.readFileSync(require('path').resolve(__dirname, '..', 'shared', 'parser.js'), 'utf8'), sandbox);
const P = sandbox.self.G3QBridgeParser;
const eqArr = (a, b) => assert.strictEqual(JSON.stringify(a), JSON.stringify(b));

const cases = [
  ['wrong order negation', () => {
    const r = P.parseAnswer({ type: 'Reorder', items: ['A', 'B', 'C'], itemIds: ['a', 'b', 'c'] }, 'Correct: 3 -> 1 -> 2 (wrong order: 1 -> 2 -> 3)');
    eqArr(r.orderNumbers, [3, 1, 2]);
  }],
  ['compact right-to-left', () => {
    const r = P.parseAnswer({ type: 'Reorder', items: ['A', 'B', 'C', 'D'], itemIds: ['a', 'b', 'c', 'd'] }, 'Answer: 1324 is wrong; correct is 3124');
    eqArr(r.orderNumbers, [3, 1, 2, 4]);
  }],
  ['emoji arrow ➡️', () => {
    const r = P.parseAnswer({ type: 'Reorder', items: ['A', 'B', 'C'], itemIds: ['a', 'b', 'c'] }, '3 \u27A1\uFE0F 1 \u27A1\uFE0F 2');
    eqArr(r.orderNumbers, [3, 1, 2]);
  }],
  ['World War 2 rejects World War 1', () => {
    assert.throws(() => P.parseAnswer({ type: 'Multiple choice', options: ['World War 1', 'Cold War', 'Gulf War', 'Boer War'] }, 'World War 2'));
  }],
  ['Article 21 rejects Article 19', () => {
    assert.throws(() => P.parseAnswer({ type: 'Multiple choice', options: ['Article 19 of the Constitution', 'Fundamental Duties', 'Directive Principles'] }, 'Article 21 of the Constitution'));
  }],
  ['Python 2 rejects Python', () => {
    assert.throws(() => P.parseAnswer({ type: 'Multiple choice', options: ['Python', 'Java', 'C++', 'Ruby'] }, 'Python 2'));
  }],
  ['Version 1.2.3 rejects Version 1.2', () => {
    assert.throws(() => P.parseAnswer({ type: 'Multiple choice', options: ['Version 1.2 release', 'Version 2.0 release'] }, 'Version 1.2.3 release'));
  }],
  ['Gujarati decimal vs comma', () => {
    assert.throws(() => P.parseAnswer({ type: 'Multiple choice', options: ['કિંમત ૧,૫ છે', 'કિંમત ૨,૫ છે'] }, 'કિંમત ૧.૫ છે'));
  }],
  ['Gujarati ખોટું does not flip to નથી છે', () => {
    try {
      const r = P.parseAnswer({ type: 'Multiple choice', options: ['આ નિવેદન ખોટું છે', 'આ નિવેદન નથી છે'] }, 'આ નિવેદન ખોટા છે');
      assert.strictEqual(r.optionIndex, 0);
    } catch (e) {
      assert.match(e.message, /Could not match option/);
    }
  }],
  ['Gujarati ખોટું matches ખોટુ', () => {
    const r = P.parseAnswer({ type: 'Multiple choice', options: ['આ નિવેદન ખોટું છે', 'આ નિવેદન સાચું નથી'] }, 'આ નિવેદન ખોટુ છે');
    assert.strictEqual(r.optionIndex, 0);
  }],
  ['Match 3-col pipe option OR | a | b', () => {
    const r = P.parseAnswer({ type: 'Match', rows: ['OR', 'AND'], options: ['a | b', 'a', 'c'] }, '| OR | a | b |\n| AND | c |');
    assert.strictEqual(r.pairs[0].optionText, 'a | b');
    assert.strictEqual(r.pairs[1].optionText, 'c');
  }],
  ['Inline multiline code fence', () => {
    const r = P.parseAnswer({ type: 'Multiple choice', options: ['Paris', 'London'] }, 'Answer is ```\nParis\n```.');
    assert.strictEqual(r.optionText, 'Paris');
  }],
  ['Bold blank labels multi-line', () => {
    const r = P.parseAnswer({ type: 'Fill in the blank', expectedBlankCount: 2, options: ['foo', 'bar', 'baz'] }, '**Blank 1:** foo\n**Blank 2:** bar');
    eqArr(r.picks.map((p) => p.optionText), ['foo', 'bar']);
  }],
  ['Bold blank labels no space', () => {
    const r = P.parseAnswer({ type: 'Fill in the blank', expectedBlankCount: 2, options: ['foo', 'bar', 'baz'] }, '**Blank 1:**foo\n**Blank 2:**bar');
    eqArr(r.picks.map((p) => p.optionText), ['foo', 'bar']);
  }],
  ['Bullet blank labels', () => {
    const r = P.parseAnswer({ type: 'Fill in the blank', expectedBlankCount: 2, options: ['foo', 'bar', 'baz'] }, '- Blank 1: foo\n- Blank 2: bar');
    eqArr(r.picks.map((p) => p.optionText), ['foo', 'bar']);
  }]
];

let passed = 0;
for (const [name, fn] of cases) {
  try {
    fn();
    passed++;
    console.log('PASS:', name);
  } catch (e) {
    console.log('FAIL:', name, '=>', e.message);
  }
}
console.log(`\nR3 REPRO SUITE: ${passed}/${cases.length} PASSED`);
if (passed !== cases.length) process.exit(1);
