const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const parserSrc = fs.readFileSync(path.join(__dirname, '..', 'shared', 'parser.js'), 'utf8');
const ctx = vm.createContext({ console });
ctx.self = ctx;
vm.runInContext(parserSrc, ctx, { filename: 'shared/parser.js' });
const P = ctx.G3QBridgeParser;

// 1. buildMasterPrompt structure & English clarity
{
  const mp = P.buildMasterPrompt();
  assert.equal(typeof mp, 'string');
  assert(mp.length >= 300 && mp.length <= 2000, `unexpected master prompt length: ${mp.length}`);
  assert.match(mp, /ONE plain-text code block/i);
  assert.match(mp, /Multiple choice/i);
  assert.match(mp, /True\/False/i);
  assert.match(mp, /Fill in the blank/i);
  assert.match(mp, /Match/i);
  assert.match(mp, /Reorder/i);
  assert.match(mp, /Reply only:\s*READY/i);
  assert.match(mp, /think twice silently/i);
  assert.match(mp, /recheck/i);
  assert.match(mp, /never repeat a previous answer/i);
  assert.match(mp, /INSTANTLY/);
  const fq = P.formatPrompt({ type: 'Multiple choice', question: 'Test?', options: ['A', 'B'] });
  assert.match(fq, /think twice silently/i);
  assert.match(fq, /recheck once/i);
  assert.match(fq, /INSTANTLY/);
  assert.match(fq, /never repeat a previous answer/i);
}

// 2. Fuzzy Match: partial / ~half text overlap succeeds cleanly (Screenshot 3 style rows/options)
{
  const matchQ = {
    type: 'Match',
    question: 'Match the following policy concepts:',
    rows: [
      'Main objective',
      'Basis of development',
      'Impact on trade',
      'Resource utilization'
    ],
    options: [
      'Reduction in logistics costs',
      'Port-led development',
      'Easier and cheaper import-export',
      'Coastline and waterways'
    ]
  };
  const reply = [
    '```text',
    'Main objective -> Reduction in logistics',
    'Basis of development -> Port-led',
    'Impact on trade -> cheaper import-export',
    'Resource utilization -> Coastline waterways',
    '```'
  ].join('\n');
  const parsed = P.parseAnswer(matchQ, reply);
  assert.equal(parsed.type, 'match');
  assert.equal(parsed.pairs.length, 4);
  assert.equal(parsed.pairs[0].optionText, 'Reduction in logistics costs');
  assert.equal(parsed.pairs[1].optionText, 'Port-led development');
  assert.equal(parsed.pairs[2].optionText, 'Easier and cheaper import-export');
  assert.equal(parsed.pairs[3].optionText, 'Coastline and waterways');
}

// 3. Fuzzy Match: does NOT steal an exact-matched option from another row
{
  const matchQ = {
    type: 'Match',
    question: 'Match carefully:',
    rows: ['Alpha', 'Beta'],
    options: ['Port development', 'Port logistics']
  };
  const reply = [
    '```text',
    'Alpha -> Port',
    'Beta -> Port development',
    '```'
  ].join('\n');
  const parsed = P.parseAnswer(matchQ, reply);
  assert.equal(parsed.pairs[0].optionText, 'Port logistics');
  assert.equal(parsed.pairs[1].optionText, 'Port development');
}

// 4. Fuzzy Match: rejects genuine ambiguity / tie
{
  const matchQ = {
    type: 'Match',
    question: 'Match item:',
    rows: ['Item 1'],
    options: ['Data storage layer', 'Data storage engine']
  };
  const reply = '```text\nItem 1 -> Data storage\n```';
  assert.throws(() => P.parseAnswer(matchQ, reply), /could not match|ambiguous/i);
}

// 5. Fuzzy Match: respects negation and digit parity
{
  const matchQ = {
    type: 'Match',
    question: 'Match version:',
    rows: ['Legacy release', 'Current release'],
    options: ['Python 2 runtime', 'Python 3 runtime']
  };
  const reply = [
    '```text',
    'Legacy release -> Python 2',
    'Current release -> Python 3',
    '```'
  ].join('\n');
  const parsed = P.parseAnswer(matchQ, reply);
  assert.equal(parsed.pairs[0].optionText, 'Python 2 runtime');
  assert.equal(parsed.pairs[1].optionText, 'Python 3 runtime');

  const negQ = {
    type: 'Match',
    question: 'Match statement:',
    rows: ['Condition A'],
    options: ['Allowed in production', 'Not allowed in production']
  };
  const negParsed = P.parseAnswer(negQ, '```text\nCondition A -> allowed production\n```');
  assert.equal(negParsed.pairs[0].optionText, 'Allowed in production');
  assert.throws(() => P.parseAnswer({
    type: 'Match',
    question: 'Match statement:',
    rows: ['Condition A'],
    options: ['Allowed in production']
  }, '```text\nCondition A -> not allowed production\n```'));
}

console.log('Fuzzy Match & Master Prompt: 5 checks passed');
