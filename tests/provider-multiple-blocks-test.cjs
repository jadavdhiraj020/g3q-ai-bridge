const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const parserCtx = { self: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../shared/parser.js'), 'utf8'), parserCtx);
const parse = parserCtx.self.G3QBridgeParser.parseAnswer;
const q = { type: 'Multiple choice', options: ['Paris', 'London'] };

function extract(file, contents) {
  const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  const start = source.indexOf('  const extractAnswerFromMessage =');
  const end = source.indexOf('\n  const getVisibleAlertTexts', start);
  assert(start >= 0 && end > start);
  const nodes = contents.map(value => ({ value, tagName: 'CODE', closest: () => null, matches: () => false, querySelector: () => null }));
  const context = {
    getAdapter: () => ({ skipChromeSel: 'button' }), BASE_SKIP_CHROME_SEL: 'button', SKIP_CHROME_SEL: 'button',
    CODE_CHROME_RE: /never-match/, stripInvisible: x => x, collectCleanText: node => node.value || '',
    stripProseNoise: x => x, stripHeadingPrefix: x => x
  };
  vm.createContext(context);
  vm.runInContext(source.slice(start, end) + '\nthis.extract = extractAnswerFromMessage;', context);
  return context.extract({ tagName: 'DIV', querySelectorAll: () => nodes });
}

for (const file of ['ai-content.js', 'chatgpt-content.js']) {
  const single = extract(file, ['Paris']);
  assert.equal(single.text, 'Paris', file + ' must preserve single-block output');
  const conflict = extract(file, ['Paris', 'London']);
  assert.throws(() => parse(q, conflict.text), /conflict/i, file + ' must preserve conflicting blocks for the parser');
  const source = extract(file, ['Paris', 'Source: example.org']);
  assert.equal(parse(q, source.text).optionText, 'Paris', file + ' must retain source-only fallback');
}
console.log('Provider multiple blocks: 6 passed');
