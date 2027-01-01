const test = require('node:test');
const assert = require('node:assert/strict');
global.self = {};
require('../shared/parser.js');
const { parseAnswer } = global.self.G3QBridgeParser;

const quiz = {
  type: 'Reorder',
  question: 'Arrange the journey from approved projects to progress under PM Gati Shakti in the correct order.',
  items: [
    'So far, 256 projects are approved.',
    'Infrastructure development is planned under PM Gati Shakti.',
    'Approved projects play an important role in infrastructure development.',
    "This development speeds up the country's progress."
  ],
  itemIds: ['approved', 'planned', 'role', 'progress']
};
const numeric = { ...quiz, items: ['2', '1', '3', '4'] };
const parse = (q, reply) => parseAnswer(q, reply, { strictAuto: true });

function expectOrder(q, reply, expected) {
  const result = parse(q, reply);
  assert.deepEqual(result.orderNumbers, expected, reply);
  assert.deepEqual(result.orderedIds, expected.map(n => q.itemIds[n - 1]), reply);
}

function permutations(items) {
  if (!items.length) return [[]];
  return items.flatMap(head => permutations(items.filter(x => x !== head)).map(rest => [head, ...rest]));
}

for (const [name, q] of [['PM Gati Shakti', quiz], ['numeric item labels', numeric]]) {
  test(name + ' uses initial list indices for all 24 permutations', () => {
    for (const order of permutations([1, 2, 3, 4])) {
      const reply = order.join(' -> ');
      expectOrder(q, reply, order);
      expectOrder(q, reply + ',,', order);
      expectOrder(q, '```text\n' + reply + '\n```', order);
    }
  });
  for (const reply of [
    '2 1 2 3 4',
    '2 -> 1 -> 2 -> 3 -> 4',
    '2,1 -> 2 -> 3 -> 4',
    '2 -> 1 -> 3 -> 4,2',
    '2 -> 1 -> 3 -> 4\n4 -> 3 -> 2 -> 1',
    '2 -> 1 -> 2 -> 4',
    '2 -> 1 -> 3',
    '2 -> 1 -> 3 -> 4 ->',
    '2 -> 1 -> 3 -> 5'
  ]) {
    test(name + ' rejects invalid indices ' + JSON.stringify(reply), () => {
      assert.throws(() => parse(q, reply), /order|sequence|conflict|indices/i);
    });
  }
}

test('unambiguous literal years remain supported', () => {
  const years = { ...quiz, items: ['2020', '2000', '2010', '1990'] };
  expectOrder(years, '1990\n2000\n2010\n2020', [4, 2, 3, 1]);
  expectOrder(years, '1990 -> 2000 -> 2010 -> 2020', [4, 2, 3, 1]);
});

test('literal text containing numbers is matched without interpreting them as indices', () => {
  expectOrder(quiz, [1, 0, 2, 3].map(i => quiz.items[i]).join('\n'), [2, 1, 3, 4]);
});

test('decimal item text, compact order and multi-digit indices', () => {
  const decimals = { ...quiz, items: ['2.5', '1.5', '3.5', '4.5'] };
  expectOrder(decimals, '1.5 -> 2.5 -> 3.5 -> 4.5', [2, 1, 3, 4]);
  expectOrder(numeric, '2134', [2, 1, 3, 4]);
  const ten = Array.from({ length: 10 }, (_, i) => 10 - i);
  expectOrder({ ...quiz, items: ten.map(String), itemIds: ten.map(n => 'id-' + n) }, ten.join(' -> '), ten);
});
