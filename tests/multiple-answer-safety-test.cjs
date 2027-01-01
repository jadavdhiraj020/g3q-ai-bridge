const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const context = { self: {} };
vm.runInNewContext(fs.readFileSync(require('node:path').join(__dirname, '../shared/parser.js'), 'utf8'), context);
const parse = context.self.G3QBridgeParser.parseAnswer;
const q = { type: 'Multiple choice', question: 'Capital?', options: ['Paris', 'London'] };
const block = text => '```text\n' + text + '\n```';
assert.throws(() => parse(q, block('Paris') + '\n' + block('I am unsure')));
assert.throws(() => parse(q, block('Paris') + '\n' + block('London')), /conflict/i);
assert.equal(parse(q, block('Paris') + '\n' + block('Paris')).optionText, 'Paris');
assert.equal(parse(q, block('Paris') + '\n' + block('Source: example.org')).optionText, 'Paris');
assert.throws(() => parse(q, block('Paris') + '\n' + block('I am unsure') + '\n' + block('Source: example.org')));
const fill = { type: 'Fill in the blank', question: '___ 1', options: ['Paris', 'London'], expectedBlankCount: 1 };
assert.throws(() => parse(fill, block('Blank 1: Paris') + '\n' + block('Blank 1: London')), /conflict/i);
const match = { type: 'Match', question: 'Match', rows: ['A', 'B'], options: ['One', 'Two'] };
assert.throws(() => parse(match, block('A -> One\nB -> Two') + '\n' + block('A -> Two\nB -> One')), /conflict/i);
const order = { type: 'Reorder', question: 'Order', items: ['A', 'B', 'C'], itemIds: ['a', 'b', 'c'] };
assert.throws(() => parse(order, block('1 -> 2 -> 3') + '\n' + block('3 -> 2 -> 1')), /conflict/i);
const tf = { type: 'True/False', question: 'Test', options: ['True', 'False'] };
assert.throws(() => parse(tf, block('True') + '\n' + block('False')), /conflict/i);
assert.throws(() => parse(tf, 'Here are top web results for exploring this topic:\nTrue or False?\nLearn more'), /web results/i);
const sourceOption = { type: 'Multiple choice', options: ['Source: example.org', 'Other'] };
assert.throws(() => parse(sourceOption, block('Other') + '\n' + block('Source: example.org')), /conflict/i);

// A4: Contradictory explicit label vs trailing option text must throw { conflicting: true }
const abcd = { type: 'Multiple choice', options: ['Alpha', 'Beta', 'Gamma', 'Delta'] };
for (const bad of ['C) Beta', '(A) Beta', 'B. Alpha', '3. Alpha', 'Option 2: Alpha', '[D] Alpha']) {
  assert.throws(() => parse(abcd, bad), (err) => err && err.conflicting === true, bad);
}
assert.throws(() => parse({ type: 'Multiple choice', options: ['2020', '2021'] }, '2. 2020'), (err) => err && err.conflicting === true);
assert.equal(parse(abcd, '- 4. Delta').optionText, 'Delta');
assert.equal(parse(abcd, 'Answer: B').optionText, 'Beta');
assert.equal(parse({ type: 'Multiple choice', options: ['A) First', 'B) Second'] }, 'A) First').optionText, 'A) First');

// A6: Dual-AI isSameParsedAnswer rejects distinct optionIndex when literal optionText differs
const isSame = context.self.G3QBridgeParser.isSameParsedAnswer;
const dupNum = { type: 'Multiple choice', options: ['10,000', '10000'] };
assert.equal(isSame(dupNum, { optionIndex: 0, optionText: '10,000' }, { optionIndex: 1, optionText: '10000' }), false);
assert.equal(isSame(dupNum, { optionIndex: 0, optionText: '10,000 crore' }, { optionIndex: 1, optionText: '10,000 crore' }), true);
const fillDup = { type: 'Fill in the blank', options: ['10,000', '10000'], expectedBlankCount: 1 };
assert.equal(isSame(fillDup, { picks: [{ blankNumber: 1, optionIndex: 0, optionText: '10,000' }] }, { picks: [{ blankNumber: 1, optionIndex: 1, optionText: '10000' }] }), false);
const matchDup = { type: 'Match', rows: ['R1'], options: ['A', 'a'] };
assert.equal(isSame(matchDup, { pairs: [{ rowIndex: 0, rowText: 'R1', optionIndex: 0, optionText: 'A' }] }, { pairs: [{ rowIndex: 0, rowText: 'R1', optionIndex: 1, optionText: 'a' }] }), false);
assert.equal(isSame(matchDup, { pairs: [{ rowIndex: 0, rowText: 'R1', optionIndex: 0, optionText: 'A' }] }, { pairs: [{ rowIndex: 0, rowText: 'R1', optionIndex: 0, optionText: 'A' }] }), true);

// Auto must reject conflicting references even when one uses a shorter label.
const auto = { strictAuto: true };
for (const bad of ['A\nB', 'Answer: A\nAnswer: B', 'Option A\nFinal answer: B',
  '(A)\n(B)', '[A]\n[B]', 'Answer: A) London', 'Final answer: Option B: Paris',
  block('Choice A\nAnswer: B')]) {
  assert.throws(() => parse(q, bad, auto), err => err.conflicting === true, bad);
}
assert.equal(parse(q, 'A\nB').optionText, 'London');
assert.equal(parse(q, 'B\nLondon', auto).optionText, 'London');
assert.equal(parse({ ...q, options: ['B', 'A'] }, 'A\nOption B', auto).optionText, 'A');
assert.equal(parse({ ...q, options: ['A\nB', 'Other'] }, 'A\nB', auto).optionText, 'A\nB');
assert.equal(parse({ ...q, options: ['London', 'A) London'] }, 'A) London', auto).optionText, 'A) London');

assert.equal(parse({ ...q, options: ['London', 'A) London'] }, 'Answer: A) London', auto).optionText, 'A) London');
console.log('Multiple answer safety: 40 passed');
