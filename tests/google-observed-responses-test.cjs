// Answer text transcribed from a manual Google AI Mode session, 2026-12-31.
// The last case combines its observed results-only header with a synthetic snippet.
// This exercises the parser only; it is not a live-provider test.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ctx = { self: {} };
vm.runInNewContext(fs.readFileSync(require('node:path').join(__dirname, '../shared/parser.js'), 'utf8'), ctx);
const parse = ctx.self.G3QBridgeParser.parseAnswer;

assert.equal(parse({ type: 'Multiple choice', options: ['Venus', 'Mars', 'Jupiter', 'Saturn'] }, 'Mars').optionText, 'Mars');
const fill = parse({ type: 'Fill in the blank', expectedBlankCount: 2, options: ['0', '100', '50'] }, 'Blank 1: 0\nBlank 2: 100');
assert.deepEqual(Array.from(fill.picks, p => p.optionText), ['0', '100']);
const q = {
  type: 'Match', question: 'વંદે ભારત એક્સપ્રેસની વિશેષતાઓ અને તેના સંદર્ભને યોગ્ય રીતે જોડો.',
  rows: ['ટ્રેનનો પ્રકાર', 'નિર્માણની પહેલ', 'ડિઝાઇનનું સ્વરૂપ', 'મુખ્ય વિશેષતા'],
  options: ['ભારતમાં જ ઉત્પાદિત', 'સેમી-હાઈ-સ્પીડ ટ્રેનસેટ', 'સ્વદેશી રીતે તૈયાર કરેલી', 'મેક ઇન ઇન્ડિયા']
};
const answer = 'ટ્રેનનો પ્રકાર: સેમી-હાઈ-સ્પીડ ટ્રેનસેટ\nનિર્માણની પહેલ: મેક ઇન ઇન્ડિયા\nડિઝાઇનનું સ્વરૂપ: સ્વદેશી રીતે તૈયાર કરેલી\nમુખ્ય વિશેષતા: ભારતમાં જ ઉત્પાદિત';
assert.deepEqual(Array.from(parse(q, answer).pairs, p => p.optionIndex), [1, 3, 2, 0]);
assert.throws(() => parse({ type: 'True/False', options: ['True', 'False'] },
  'Here are top web results for exploring this topic:\nTrue or False?'), /web results/i);
assert.throws(() => parse({ type: 'Match', rows: ['Green'], options: ['Leaf'] },
  '1 site\nHere are top web results for exploring this topic:\nGitHub - unrelated'), /web results/i);
console.log('Google observed response text: 5 passed');
