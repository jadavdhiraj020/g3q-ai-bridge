const assert = require('node:assert/strict');
global.self = {};
require('../shared/parser.js');
const parser = global.self.G3QBridgeParser;
const auto = (q, reply) => parser.parseAnswer(q, reply, { strictAuto: true });
const order = { type: 'Reorder', items: ['Two', 'Three', 'One', 'Four'], itemIds: ['x','y','z','w'] };
for (const reply of ['Answer: (2) -> (4) -> (1) -> (3)', '[2] → [4] → [1] → [3]', 'Step 2 -> Step 4 -> Step 1 -> Step 3']) {
  assert.deepEqual(auto(order, reply).orderedIds, ['y','w','x','z']);
}
for (const reply of ['(2) -> (4) -> (2) -> (3)', '(2) -> (4) -> (1) -> (3) -> (2)', '[2] → [4] → [1] → [3] [1]']) {
  assert.throws(() => auto(order, reply));
}
for (const build of [parser.formatPrompt, parser.formatFollowUpPrompt, parser.buildRetryPrompt]) {
  const prompt = build({ ...order, question: 'Arrange the milestones starting with the most recent event.' });
  assert.doesNotMatch(prompt, /earliest year\/event to latest/);
  assert.match(prompt, /first.*last/i);
}
const fill = { type: 'Fill in the blank', expectedBlankCount: 2, options: ['Paris','London','Tokyo'] };
for (const reply of ['2:London\n1:Paris','2→London\n1→Paris','___ 2: London\n___ 1: Paris', 'Blank 2: London | Blank 1: Paris', '2)London\n1)Paris', '2:London\nBlank 1: Paris']) {
  assert.deepEqual(auto(fill, reply).picks.map(x => x.optionText), ['Paris','London'], reply);
}
assert.throws(() => auto(fill, '2:London\n2:Paris'));
assert.throws(() => auto(fill, '2:London\n1:Paris\n1:Tokyo'));
const times = { ...fill, options: ['2:15','1:00','15','00'] };
assert.deepEqual(auto(times, '2:15\n1:00').picks.map(x => x.optionText), ['2:15','1:00']);
console.log('Strict Auto wrapped order, direction, compact Fill and conflict cases passed');
