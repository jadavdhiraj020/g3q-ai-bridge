const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const context = { self: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../shared/parser.js'), 'utf8'), context);
const parse = context.self.G3QBridgeParser.parseAnswer;

for (const [answer, options] of [
  ['not false', ['True', 'False']],
  ['not no', ['Yes', 'No']],
  ['not incorrect', ['Correct', 'Incorrect']],
  ['ખોટું નહીં', ['સાચું', 'ખોટું']],
  ['गलत नहीं', ['सही', 'गलत']],
  ['नहीं नहीं', ['हाँ', 'नहीं']]
]) {
  assert.throws(() => parse({ type: 'True/False', options }, answer), undefined, answer);
}
assert.throws(() => parse({ type: 'Fill in the blank', options: ['False', 'True'], expectedBlankCount: 1 }, 'Blank 1: not false'));
assert.throws(() => parse({ type: 'Match', rows: ['Verdict'], options: ['False', 'True'] }, 'Verdict -> not false'));
assert.equal(parse({ type: 'True/False', options: ['True', 'False'] }, 'False').optionText, 'False');
assert.equal(parse({ type: 'Multiple choice', options: ['not false', 'false'] }, 'not false').optionText, 'not false');

// A5: Guarded English True/False leading verdict + single-negated statement rules
const tf = { type: 'True/False', options: ['True', 'False'] };
assert.equal(parse(tf, 'False — the actual figure is 200.').optionText, 'False');
assert.equal(parse(tf, 'True: launched in 2015.').optionText, 'True');
assert.equal(parse(tf, 'False - actual is 500.').optionText, 'False');
assert.equal(parse(tf, 'True, the act took effect in 2015.').optionText, 'True');
assert.equal(parse(tf, 'The statement is not true.').optionText, 'False');
assert.equal(parse(tf, 'The claim is not false.').optionText, 'True');
assert.equal(parse(tf, 'That is not true.').optionText, 'False');
for (const badTf of [
  'True, but actually false.',
  'True, however the claim may be wrong.',
  'It is not true that the claim is false.',
  'If it is not true, explain why.',
  'Neither true nor false.',
  'The statement is not true?',
  'The statement is not true, or maybe true.',
  'Wrong to say it is not false.'
]) {
  assert.throws(() => parse(tf, badTf), undefined, badTf);
}
console.log('Negation accuracy: 25 passed');
