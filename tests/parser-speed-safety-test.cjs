const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const context = { self: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../shared/parser.js'), 'utf8'), context);
const parser = context.self.G3QBridgeParser;

// Table fragments are revisited while looking for the best split. They must
// still resolve the complete values rather than a shorter matching prefix.
const table = {
  type: 'Match', question: 'Match',
  rows: ['Alpha | Beta', 'Gamma | Delta', 'Epsilon | Zeta', 'Eta | Theta'],
  options: ['A | B | C', 'D | E | F', 'G | H | I', 'J | K | L']
};
const reply = '| Alpha | Beta | A | B | C |\n| Gamma | Delta | D | E | F |\n| Epsilon | Zeta | G | H | I |\n| Eta | Theta | J | K | L |';
const parsed = parser.parseAnswer(table, reply);
assert.deepEqual(Array.from(parsed.pairs, p => p.optionText), table.options);

// Lookups constrained by consumed option indices must stay independent of
// earlier unconstrained lookups and use both identical option chips.
const duplicates = { type: 'Match', question: 'Match', rows: ['First', 'Second'], options: ['Same', 'Same'] };
const pairs = parser.parseAnswer(duplicates, 'First -> Same\nSecond -> Same').pairs;
assert.deepEqual(Array.from(pairs, p => p.optionIndex), [0, 1]);
console.log('Parser match lookup: 2 passed');
