const path = require('path');
const fs = require('fs');
const vm = require('vm');
const assert = require('assert');
const sameArr = (a, b) => assert.strictEqual(JSON.stringify(a), JSON.stringify(b), `${JSON.stringify(a)} !== ${JSON.stringify(b)}`);

const code = fs.readFileSync(require('path').resolve(__dirname, '..', 'shared', 'parser.js'), 'utf8');
const ctx = { self: {}, console };
vm.createContext(ctx);
vm.runInContext(code, ctx);
const P = ctx.self.G3QBridgeParser;

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

test('MCQ strips inline [1] citation and Source:', () => {
  const q = { type: 'Multiple choice', question: 'Capital of Gujarat?', options: ['Gandhinagar', 'Ahmedabad', 'Surat', 'Rajkot'] };
  const r = P.parseAnswer(q, 'Gandhinagar [1, 2] | Source: pib.gov.in');
  assert.strictEqual(r.optionText, 'Gandhinagar');
});

test('MCQ handles trailing punctuation outside quotes', () => {
  const q = { type: 'Multiple choice', question: 'Year launched?', options: ['2024', '2025', '2026', '2027'] };
  const r = P.parseAnswer(q, 'Here is the answer: "2026".');
  assert.strictEqual(r.optionText, '2026');
});

test('MCQ strips bullet + numbered prefix (- 4. Delta) but keeps negative - 5', () => {
  const q1 = { type: 'Multiple choice', question: 'Pick letter', options: ['Alpha', 'Beta', 'Gamma', 'Delta'] };
  assert.strictEqual(P.parseAnswer(q1, '- 4. Delta').optionText, 'Delta');

  const q2 = { type: 'Multiple choice', question: 'Value?', options: ['5', '-5', '10', '-10'] };
  assert.strictEqual(P.parseAnswer(q2, '- 5').optionText, '-5');
});

test('MCQ handles citation + (wikipedia.org) + follow-up line', () => {
  const q = { type: 'Multiple choice', question: 'Reserve bank?', options: ['RBI', 'SBI', 'SEBI', 'NABARD'] };
  const r = P.parseAnswer(q, 'The correct answer is RBI [1] (wikipedia.org).\nWould you like to know more?');
  assert.strictEqual(r.optionText, 'RBI');
});

test('Fill handles bullet-numbered lines and trailing noise', () => {
  const q = {
    type: 'Fill in the blank',
    question: 'The ___ 1 and ___ 2 launched it.',
    options: ['RBI', 'SBI', 'SEBI', 'NITI'],
    expectedBlankCount: 2
  };
  const r = P.parseAnswer(q, '- 1. "RBI" [1]\n- 2. "SBI" (source: gov.in)\nWould you like to know more?');
  sameArr(r.picks.map((p) => p.optionText), ['RBI', 'SBI']);
});

test('Fill handles Blank N with citations and trailing Explanation', () => {
  const q = {
    type: 'Fill in the blank',
    question: '___ 1 started in ___ 2.',
    options: ['PMJDY', '2014', '2018', 'UPI'],
    expectedBlankCount: 2
  };
  const r = P.parseAnswer(q, 'Blank 1: PMJDY [1]\nBlank 2: 2014.\nSource: pib.gov.in\nExplanation: Launched in August 2014.');
  sameArr(r.picks.map((p) => p.optionText), ['PMJDY', '2014']);
});

test('Match strips | Source: and handles arrowless window before follow-up noise', () => {
  const q = {
    type: 'Match',
    question: 'Match components:',
    rows: ['Green shipping', 'Smart ports', 'Maritime logistics'],
    options: ['Modern ports', 'Eco sea transport', 'Efficient cargo']
  };
  const r1 = P.parseAnswer(q, 'Green shipping -> Eco sea transport [1]\nSmart ports -> Modern ports | Source: gov.in\nMaritime logistics -> Efficient cargo (pib.gov.in)');
  sameArr(r1.pairs.map((p) => p.optionText), ['Eco sea transport', 'Modern ports', 'Efficient cargo']);

  const r2 = P.parseAnswer(q, 'Sure, here are the matches:\nEco sea transport\nModern ports\nEfficient cargo\nWould you like to know more?\n3 sites');
  sameArr(r2.pairs.map((p) => p.optionText), ['Eco sea transport', 'Modern ports', 'Efficient cargo']);
});

test('Reorder prefers first standalone line over trailing explanation sequence', () => {
  const q = {
    type: 'Reorder',
    question: 'Order the steps:',
    items: ['Step A', 'Step B', 'Step C', 'Step D'],
    itemIds: ['a', 'b', 'c', 'd']
  };
  const r = P.parseAnswer(q, '4 -> 2 -> 3 -> 1\nUnlike the original order 1 -> 2 -> 3 -> 4, this starts with Step D.');
  sameArr(r.orderNumbers, [4, 2, 3, 1]);
});

test('Reorder handles NEG_BEFORE_RE with "original order"', () => {
  const q = {
    type: 'Reorder',
    question: 'Order the steps:',
    items: ['First', 'Second', 'Third', 'Fourth'],
    itemIds: ['a', 'b', 'c', 'd']
  };
  const r = P.parseAnswer(q, 'The right sequence is 3 -> 1 -> 4 -> 2 (not the original order 1 -> 2 -> 3 -> 4).');
  sameArr(r.orderNumbers, [3, 1, 4, 2]);
});

test('Reorder preserves all-numeric literal items (years)', () => {
  const q = {
    type: 'Reorder',
    question: 'Arrange years chronologically:',
    items: ['2020', '2000', '2010', '1990'],
    itemIds: ['y1', 'y2', 'y3', 'y4']
  };
  const r = P.parseAnswer(q, '1990\n2000\n2010\n2020');
  sameArr(r.orderedIds, ['y4', 'y2', 'y3', 'y1']);
});

test('Multiple fenced code blocks: falls back to valid earlier block', () => {
  const q = {
    type: 'Multiple choice',
    question: 'Which agency?',
    options: ['ISRO', 'DRDO', 'BARC', 'CSIR']
  };
  const r = P.parseAnswer(q, '```text\nISRO\n```\n```text\nSource: isro.gov.in\n```');
  assert.strictEqual(r.optionText, 'ISRO');
});

test('buildRetryPrompt forbids citations, URLs, Source:, follow-up', () => {
  const q = { type: 'Multiple choice', question: 'Test?', options: ['A', 'B'] };
  const p = P.buildRetryPrompt(q, 'Could not match option');
  assert.ok(/\[1\]/.test(p) && /Source:/i.test(p) && /URLs/i.test(p) && /follow-up/i.test(p));
});

let pass = 0;
let fail = 0;
for (const t of tests) {
  try {
    t.fn();
    console.log(`PASS: ${t.name}`);
    pass++;
  } catch (e) {
    console.error(`FAIL: ${t.name} -> ${e.message}`);
    fail++;
  }
}
console.log(`LIVE_PARSER_BUGS: ${pass}/${tests.length} passed, ${fail} failed`);
if (fail > 0) process.exit(1);
