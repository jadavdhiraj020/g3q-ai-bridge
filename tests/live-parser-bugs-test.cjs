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
test('Contradictory choice labels require clarification', () => {
  for (const options of [['Delhi', 'Surat'], ['હા', 'ના'], ['सही', 'गलत']]) {
    const q = { type: 'Multiple choice', options };
    assert.throws(() => P.parseAnswer(q, options.join('\n')), /Conflicting/);
    assert.strictEqual(P.parseAnswer(q, [options[0], options[0]].join('\n')).optionIndex, 0);
  }
});
test('Reject unfinished fenced answer before matching an option', () => {
  assert.throws(() => P.parseAnswer({ type: 'Multiple choice', options: ['Delhi', 'Surat'] },
    '```text\nDelhi'), /Incomplete/);
});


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

test('R2: Grouped-comma equivalence (127500 matches 1,27,500)', () => {
  const q = { type: 'Fill in the blank', question: 'Amount ___ 1.', options: ['1,27,500', '5,000'], expectedBlankCount: 1 };
  assert.strictEqual(P.parseAnswer(q, 'Blank 1: 127500').picks[0].optionText, '1,27,500');
});

test('R2: preserveFenceInfo keeps JSON/SQL option on first line of code fence', () => {
  const q = { type: 'Fill in the blank', question: '___ 1 and ___ 2', options: ['JSON', 'SQL', 'XML'], expectedBlankCount: 2 };
  const r = P.parseAnswer(q, '```JSON\nSQL\n```');
  sameArr(r.picks.map((p) => p.optionText), ['JSON', 'SQL']);
});

test('R2: Superscript citation strips Paris¹² but keeps math exponents x² and m²', () => {
  const q1 = { type: 'Multiple choice', question: 'Capital?', options: ['Paris', 'London'] };
  assert.strictEqual(P.parseAnswer(q1, 'Paris¹²').optionText, 'Paris');
  const q2 = { type: 'Multiple choice', question: 'Formula?', options: ['x²', 'x', 'x³'] };
  assert.strictEqual(P.parseAnswer(q2, 'x² [1]').optionText, 'x²');
  const q3 = { type: 'Fill in the blank', question: 'Unit ___ 1', options: ['m²', 'm'], expectedBlankCount: 1 };
  assert.strictEqual(P.parseAnswer(q3, 'Blank 1: m² [1]').picks[0].optionText, 'm²');
});

test('R2: Answer: B index fallback works after prefix stripping', () => {
  const q = { type: 'Multiple choice', question: 'Pick one', options: ['Alpha', 'Beta', 'Gamma'] };
  assert.strictEqual(P.parseAnswer(q, 'Answer: B').optionText, 'Beta');
  assert.strictEqual(P.parseAnswer(q, 'Option 2 [1]').optionText, 'Beta');
});

test('R2: Unicode fractions stay distinct (½ vs ¼)', () => {
  assert.strictEqual(P.findBestOptionIndex('Add ½ cup sugar', ['Add ¼ cup', 'Add ¾ cup']), -1);
});

test('R2: Negative decimal and fraction preserved (- .5, - ½)', () => {
  assert.strictEqual(P.parseAnswer({ type: 'Multiple choice', options: ['0.5', '-0.5'] }, '- .5').optionText, '-0.5');
  assert.strictEqual(P.parseAnswer({ type: 'Multiple choice', options: ['½', '-½'] }, '- ½').optionText, '-½');
});

test('R2: Multiline answer starting with "Source code" is not truncated', () => {
  const q = { type: 'Fill in the blank', question: '___ 1 and ___ 2', options: ['Data', 'Source code'], expectedBlankCount: 2 };
  const r = P.parseAnswer(q, 'Data\nSource code');
  sameArr(r.picks.map((p) => p.optionText), ['Data', 'Source code']);
});

test('R2: providers.js www/apex sibling allows grok.com <-> www.grok.com, blocks www.co.uk/www.localhost', () => {
  const pCtx = { self: {}, URL };
  vm.createContext(pCtx);
  vm.runInContext(fs.readFileSync(require('path').resolve(__dirname, '..', 'shared', 'providers.js'), 'utf8'), pCtx);
  const PR = pCtx.self.G3QProviders;
  assert.strictEqual(PR.urlMatchesProvider('https://www.grok.com/chat', 'custom', 'https://grok.com/'), true);
  assert.strictEqual(PR.urlMatchesProvider('https://grok.com/', 'custom', 'https://www.grok.com/'), true);
  assert.strictEqual(PR.urlMatchesProvider('https://co.uk/', 'custom', 'https://www.co.uk/'), false);
  assert.strictEqual(PR.urlMatchesProvider('http://localhost:3000/', 'custom', 'http://www.localhost:3000/'), false);
});

test('R4: Answer prefix preserves > 10, <div>, ANSI C, and __init__', () => {
  assert.strictEqual(P.parseAnswer({ type: 'Multiple choice', options: ['> 10', '< 10', '10'] }, 'Answer: > 10').optionText, '> 10');
  assert.strictEqual(P.parseAnswer({ type: 'Multiple choice', options: ['div', '<div>'] }, 'Answer: <div>').optionText, '<div>');
  assert.strictEqual(P.parseAnswer({ type: 'Multiple choice', options: ['I C', 'ANSI C'] }, 'Answer: ANSI C').optionText, 'ANSI C');
  assert.strictEqual(P.parseAnswer({ type: 'Multiple choice', options: ['init', '__init__'] }, 'Answer: __init__').optionText, '__init__');
});

test('R4: Multiline MC option matched verbatim (HTML\\nCSS)', () => {
  assert.strictEqual(P.parseAnswer({ type: 'Multiple choice', options: ['CSS', 'HTML\nCSS'] }, '```\nHTML\nCSS\n```').optionText, 'HTML\nCSS');
});

test('R4: Unit exponent meters² preserved & Indic citations stripped (મુંબઈ¹, दिल्ली¹²)', () => {
  assert.strictEqual(P.parseAnswer({ type: 'Multiple choice', options: ['meters', 'meters²'] }, 'meters² [1]').optionText, 'meters²');
  assert.strictEqual(P.parseAnswer({ type: 'Multiple choice', options: ['મુંબઈ', 'દિલ્હી'] }, 'મુંબઈ¹').optionText, 'મુંબઈ');
  assert.strictEqual(P.parseAnswer({ type: 'Multiple choice', options: ['दिल्ली', 'मुंबई'] }, 'दिल्ली¹²').optionText, 'दिल्ली');
});

test('R4: Single-line numbered Fill pairs & negated Reorder lines', () => {
  const f = P.parseAnswer({ type: 'Fill in the blank', expectedBlankCount: 2, options: ['Paris', 'Lyon', 'Rome'] }, '1: Paris, 2: Lyon');
  sameArr(f.picks.map((p) => p.optionText), ['Paris', 'Lyon']);
  const r = P.parseAnswer({ type: 'Reorder', items: ['A', 'B', 'C', 'D'], itemIds: [1, 2, 3, 4] }, 'Correct order:\n4 -> 2 -> 3 -> 1\nNot:\n1 -> 2 -> 3 -> 4');
  sameArr(r.orderNumbers, [4, 2, 3, 1]);
  const r2 = P.parseAnswer({ type: 'Reorder', items: ['A', 'B', 'C', 'D'], itemIds: [1, 2, 3, 4] }, 'The correct order is 4->2->3->1, not the order 1->2->3->4.');
  sameArr(r2.orderNumbers, [4, 2, 3, 1]);
});

test('R4: Math negation symbols (¬, ∉, ≈) and True/False concluding verdict', () => {
  assert.strictEqual(P.findBestOptionIndex('¬valid', ['valid', 'invalid']), -1);
  assert.strictEqual(P.findBestOptionIndex('∉ {10, 20}', ['{10, 20}', '{30, 40}']), -1);
  assert.strictEqual(P.parseAnswer({ type: 'True/False', options: ['True', 'False'] }, 'Although some think it is true, the statement is false.').optionText, 'False');
  assert.strictEqual(P.parseAnswer({ type: 'True/False', options: ['સાચું', 'ખોટું'] }, 'આ વિધાન સાચું છે.').optionText, 'સાચું');
});

test('R4: providers.js handles localhost:3000, LAN IP, #state?udm=50, /en/login, exact custom /shared/chat', () => {
  const pCtx = { self: {}, URL, URLSearchParams };
  vm.createContext(pCtx);
  vm.runInContext(fs.readFileSync(require('path').resolve(__dirname, '..', 'shared', 'providers.js'), 'utf8'), pCtx);
  const PR = pCtx.self.G3QProviders;
  assert.strictEqual(PR.normalizeCustomUrl('localhost:3000').url, 'http://localhost:3000/');
  assert.strictEqual(PR.normalizeCustomUrl('192.168.1.10:3000').url, 'http://192.168.1.10:3000/');
  assert.strictEqual(PR.normalizeCustomUrl('http://localhost:0').ok, false);
  assert.strictEqual(PR.scoreTabForProvider('https://www.google.com/search?q=test#state?udm=50', 'google-ai'), 100);
  assert.strictEqual(PR.scoreTabForProvider('https://www.google.com/search?q=test&udm=14', 'google-ai'), 0);
  assert.strictEqual(PR.scoreTabForProvider('https://grok.com/en/login', 'custom', 'https://grok.com/'), 0);
  assert.strictEqual(PR.scoreTabForProvider('http://localhost:8080/shared/chat', 'custom', 'http://localhost:8080/shared/chat'), 100);
});

test('A7: Match recovers disjoint exact Option -> Row swap and rejects overlap/partial', () => {
  const m = P.parseAnswer(
    { type: 'Match', rows: ['Gujarat', 'Maharashtra'], options: ['Gandhinagar', 'Mumbai'] },
    'Gandhinagar -> Gujarat\nMumbai -> Maharashtra'
  );
  sameArr(m.pairs.map((p) => p.optionText), ['Gandhinagar', 'Mumbai']);
  assert.throws(() => P.parseAnswer(
    { type: 'Match', rows: ['A', 'B'], options: ['B', 'C'] },
    'B -> A\nC -> B'
  ));
  assert.throws(() => P.parseAnswer(
    { type: 'Match', rows: ['Gujarat', 'Maharashtra'], options: ['Gandhinagar', 'Mumbai'] },
    'Gandhinagar -> Gujarat\nMaharashtra -> Mumbai'
  ));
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
