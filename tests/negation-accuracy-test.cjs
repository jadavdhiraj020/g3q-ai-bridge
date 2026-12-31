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
console.log('Negation accuracy: 10 passed');
