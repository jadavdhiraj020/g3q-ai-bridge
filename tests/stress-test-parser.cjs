const path = require('path');
const fs = require('fs');
const vm = require('vm');
const base = require('path').resolve(__dirname, '..');
const ctx = { window: {} };
vm.runInNewContext(fs.readFileSync(base + '/shared/parser.js', 'utf8'), ctx);
const P = ctx.window.G3QBridgeParser;

let passed = 0;
function check(name, fn) {
  try {
    fn();
    passed++;
  } catch (e) {
    console.error('FAIL:', name, '=>', e.message);
    process.exit(1);
  }
}
function eq(a, b, msg) {
  const ja = JSON.stringify(a), jb = JSON.stringify(b);
  if (ja !== jb) throw new Error(`${msg || ''} expected ${jb}, got ${ja}`);
}
function mustThrow(fn, msg) {
  let threw = false;
  try { fn(); } catch { threw = true; }
  if (!threw) throw new Error(msg || 'Expected function to throw');
}

const F = '```';

// --- stripCodeFence ---
check('single-word fence ```True```', () => eq(P.stripCodeFence(`${F}True${F}`), 'True'));
check('single-word fence ```Paris```', () => eq(P.stripCodeFence(`${F}Paris${F}`), 'Paris'));
check('single-word fence ```1```', () => eq(P.stripCodeFence(`${F}1${F}`), '1'));
check('last of multiple code blocks', () => eq(P.stripCodeFence(`${F}text\nwrong\n${F}\nfinal:\n${F}text\nright\n${F}`), 'right'));
check('stacked leading + trailing UI noise', () => eq(P.stripCodeFence(`ChatGPT said:\nPlain text\nCopy code\nGandhinagar\nCopy\nEdit`), 'Gandhinagar'));
check('unclosed fence with preamble', () => eq(P.stripCodeFence(`Sure!\n${F}text\nGandhinagar`), 'Gandhinagar'));
check('zero-width spaces stripped', () => eq(P.stripCodeFence('\u200B\uFEFFTrue\u200D'), 'True'));

// --- MCQ & True/False ---
const mcq = { type: 'Multiple choice', question: 'Capital?', options: ['Surat', 'Gandhinagar', 'Rajkot', 'Vadodara'] };
check('MCQ basic', () => eq(P.parseAnswer(mcq, 'Gandhinagar').optionText, 'Gandhinagar'));
check('MCQ multi-line preamble', () => eq(P.parseAnswer(mcq, 'Sure, here is the answer:\nGandhinagar').optionText, 'Gandhinagar'));
check('MCQ Answer: (B) prefix', () => eq(P.parseAnswer(mcq, 'Answer: (B) Gandhinagar').optionText, 'Gandhinagar'));
check('MCQ bare letter B', () => eq(P.parseAnswer(mcq, 'B').optionText, 'Gandhinagar'));
check('MCQ explicit Option 2', () => eq(P.parseAnswer(mcq, 'Option 2').optionText, 'Gandhinagar'));
check('MCQ bold/backtick/angle wrap', () => eq(P.parseAnswer(mcq, '**`Gandhinagar`**').optionText, 'Gandhinagar'));
check('MCQ angle brackets', () => eq(P.parseAnswer(mcq, '<Gandhinagar>').optionText, 'Gandhinagar'));

// --- Negation & short-number safety ---
check('Negation safety: True must not match Not True', () => {
  const idx = P.findBestOptionIndex('True', ['Not True', 'Maybe']);
  eq(idx, -1);
});
check('Short number safety: 5 must not match 15', () => {
  const idx = P.findBestOptionIndex('5', ['15', '25', '35']);
  eq(idx, -1);
});
check('Used numeric option collision prevented', () => {
  const used = new Set([3]); // "2" at index 3 already used!
  const idx = P.findBestOptionIndex('2', ['10', '20', '30', '2'], used);
  eq(idx, -1);
});
check('Symbol-only option exact match', () => {
  eq(P.findBestOptionIndex('+', ['-', '+']), 1);
});

// --- True/False ---
const tf = { type: 'True/False', question: 'Q', options: ['True', 'False'] };
check('TF single-word fence', () => eq(P.parseAnswer(tf, `${F}True${F}`).optionText, 'True'));
check('TF trailing period', () => eq(P.parseAnswer(tf, 'False.').optionText, 'False'));

// --- Fill in the blank ---
const fillComma = { type: 'Fill in the blank', question: 'A ___ 1 and B ___ 2', options: ['10,000', '1,27,500', '500', '900'] };
check('Fill comma numbers single line', () => eq(P.parseAnswer(fillComma, 'Blank 1: 10,000, Blank 2: 1,27,500').picks.map(p => p.optionText), ['10,000', '1,27,500']));
check('Fill comma numbers multiline', () => eq(P.parseAnswer(fillComma, '10,000\n1,27,500').picks.map(p => p.optionText), ['10,000', '1,27,500']));
check('Fill out-of-order numbered lines', () => eq(P.parseAnswer(fillComma, '2. 1,27,500\n1. 10,000').picks.map(p => p.optionText), ['10,000', '1,27,500']));
check('Fill Indic blank numbers', () => eq(P.parseAnswer(fillComma, 'Blank ૧: 10,000\nBlank ૨: 1,27,500').picks.map(p => p.optionText), ['10,000', '1,27,500']));
check('Fill wrong blank count throws', () => mustThrow(() => P.parseAnswer(fillComma, 'Blank 1: 10,000')));
check('Fill duplicate option chips', () => {
  const fd = { type: 'Fill in the blank', question: 'A ___ 1 and B ___ 2', options: ['10,000 crore', '10,000 crore', '5,000 crore'] };
  const r = P.parseAnswer(fd, 'Blank 1: 10,000 crore\nBlank 2: 10,000 crore');
  if (r.picks[0].optionIndex === r.picks[1].optionIndex) throw new Error('Duplicate option reused same index');
});
check('countBlanksInQuestion unnumbered', () => eq(P.countBlanksInQuestion({ question: 'A ___ and B ___ and C ___' }), 3));

// --- Match ---
const match = { type: 'Match', question: 'M', rows: ['Lander', 'Rover'], options: ['Pragyan', 'Vikram'] };
check('Match Unicode arrow variants', () => eq(P.parseAnswer(match, 'Lander ⇒ Vikram\nRover ➔ Pragyan').pairs.map(p => p.optionText), ['Vikram', 'Pragyan']));
check('Match letter index 1 -> B', () => eq(P.parseAnswer(match, '1 -> B\n2 -> A').pairs.map(p => p.optionText), ['Vikram', 'Pragyan']));
check('Match colon separator', () => eq(P.parseAnswer(match, 'Lander: Vikram\nRover: Pragyan').pairs.map(p => p.optionText), ['Vikram', 'Pragyan']));
check('Match markdown table', () => eq(P.parseAnswer(match, '| Lander | Vikram |\n| --- | --- |\n| Rover | Pragyan |').pairs.map(p => p.optionText), ['Vikram', 'Pragyan']));
check('Match empty rows throws', () => mustThrow(() => P.parseAnswer({ type: 'Match', question: 'M', rows: [], options: ['A'] }, 'A -> A')));
check('Match arrowless with header line', () => eq(P.parseAnswer(match, 'Here are the matches:\nVikram\nPragyan').pairs.map(p => p.optionText), ['Vikram', 'Pragyan']));

// --- Reorder ---
const order = {
  type: 'Reorder',
  question: 'Order',
  items: ['Alpha first', 'Beta second', 'Gamma third', 'Delta fourth'],
  itemIds: ['a', 'b', 'c', 'd']
};
check('Reorder arrow unicode', () => eq(P.parseAnswer(order, '4 → 2 → 3 → 1').orderNumbers, [4, 2, 3, 1]));
check('Reorder compact with prose', () => eq(P.parseAnswer(order, 'Answer (4 items): 4231').orderNumbers, [4, 2, 3, 1]));
check('Reorder Indic digits', () => eq(P.parseAnswer(order, '૪ -> ૨ -> ૩ -> ૧').orderNumbers, [4, 2, 3, 1]));
check('Reorder numbered ITEM-TEXT list (NOT 1234!)', () => {
  const txt = '1. Delta fourth\n2. Beta second\n3. Gamma third\n4. Alpha first';
  eq(P.parseAnswer(order, txt).orderNumbers, [4, 2, 3, 1]);
});
check('Reorder single-line item text with arrows', () => {
  eq(P.parseAnswer(order, 'Delta fourth -> Beta second -> Gamma third -> Alpha first').orderNumbers, [4, 2, 3, 1]);
});
check('Reorder empty items throws', () => mustThrow(() => P.parseAnswer({ type: 'Reorder', question: 'O', items: [], itemIds: [] }, '')));
check('buildRetryPrompt includes reason and format', () => {
  const rp = P.buildRetryPrompt(order, 'invalid format');
  if (!rp.includes('invalid format') || !rp.includes('Items:')) throw new Error('Retry prompt incomplete');
});

// --- NEW: Accuracy Specialist + Prompting Specialist checks ---
check('Gujarati combining marks preserved (કામ vs કોમ)', () => {
  eq(P.findBestOptionIndex('કામ.', ['કોમ', 'કામ', 'કીમ']), 1);
});
check('Hindi combining marks preserved (सही vs सहा)', () => {
  eq(P.findBestOptionIndex('सही.', ['सहा', 'सही']), 1);
});
check('Negation contraction mismatch (isnt valid vs is valid)', () => {
  eq(P.findBestOptionIndex("It isn't valid", ['It is valid', 'Completely different']), -1);
});
check('Match TRUE two-pass row matching (no swap!)', () => {
  const m2 = { type: 'Match', question: 'M', rows: ['RAM', 'RAM Cache'], options: ['Fast', 'Main'] };
  const r = P.parseAnswer(m2, 'RAM Cache Memory -> Fast\nRAM -> Main');
  eq(r.pairs.map((p) => p.optionText), ['Main', 'Fast']);
});
check('Match 3-column markdown table (| 1 | RAM | Memory |)', () => {
  const m3 = { type: 'Match', question: 'M', rows: ['RAM', 'CPU'], options: ['Brain', 'Memory'] };
  const r = P.parseAnswer(m3, '| 1 | RAM | Memory |\n| 2 | CPU | Brain |');
  eq(r.pairs.map((p) => p.optionText), ['Memory', 'Brain']);
});
check('Match colon inside row label', () => {
  const m4 = { type: 'Match', question: 'M', rows: ['RAM: Random', 'RAM: Static'], options: ['Cache', 'Volatile'] };
  const r = P.parseAnswer(m4, 'RAM: Static — Cache\nRAM: Random — Volatile');
  eq(r.pairs.map((p) => p.optionText), ['Volatile', 'Cache']);
});
check('Reorder 10 items with ASCII -> (must NOT become -->)', () => {
  const items = Array.from({ length: 10 }, (_, i) => `Item ${i + 1}`);
  const itemIds = Array.from({ length: 10 }, (_, i) => `id${i + 1}`);
  const r = P.parseAnswer({ type: 'Reorder', question: 'O', items, itemIds }, 'Answer: 10 -> 9 -> 8 -> 7 -> 6 -> 5 -> 4 -> 3 -> 2 -> 1');
  eq(r.orderNumbers, [10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
});
check('Reorder with trailing note after -> sequence', () => {
  eq(P.parseAnswer(order, '1 -> 3 -> 2 -> 4\n(note)').orderNumbers, [1, 3, 2, 4]);
});
check('MCQ prefers exact line 2 over weak fuzzy line 1', () => {
  const m5 = { type: 'Multiple choice', question: 'Q', options: ['HTTP protocol', 'HTTPS', 'FTP', 'SMTP'] };
  eq(P.parseAnswer(m5, 'First compare HTTP vs HTTPS protocol\nHTTPS').optionText, 'HTTPS');
});
check('Fill single blank with comma option stays intact', () => {
  const f1 = { type: 'Fill in the blank', question: 'Capital is ___ 1 .', expectedBlankCount: 1, options: ['New Delhi, India', 'Paris, France'] };
  eq(P.parseAnswer(f1, 'New Delhi, India').picks.map((p) => p.optionText), ['New Delhi, India']);
});
check('Fill out-of-range blank number throws', () => {
  const f1 = { type: 'Fill in the blank', question: 'A ___ 1 .', expectedBlankCount: 1, options: ['Alpha', 'Beta'] };
  mustThrow(() => P.parseAnswer(f1, 'Blank 2: Alpha'));
});
check('Fill disables bare numeric index fallback', () => {
  const f1 = { type: 'Fill in the blank', question: 'A ___ 1 .', expectedBlankCount: 1, options: ['10', '20', '30'] };
  mustThrow(() => P.parseAnswer(f1, 'Blank 1: 2'));
});
check('Prompt has zero real-option bias & uses bullets for MCQ', () => {
  const pr = P.formatPrompt(mcq);
  if (pr.includes('Example')) throw new Error('Should not include biased example');
  if (!pr.includes('- Gandhinagar')) throw new Error('Should use bullet list for MCQ');
  if (pr.includes('2. Gandhinagar')) throw new Error('Should not number MCQ options');
});
check('Prompt keeps numbered list for Reorder', () => {
  const pr = P.formatPrompt(order);
  if (!pr.includes('1. Alpha first') || !pr.includes('4. Delta fourth')) throw new Error('Reorder must stay numbered');
});

// --- ROUND 2: Accuracy R2 + Prompting R2 checks ---
check('Symbol parity: MCQ 5 vs -5 with Unicode minus', () => {
  eq(P.parseAnswer({ type: 'Multiple choice', question: 'Q', options: ['5', '-5'] }, '\u22125').optionText, '-5');
});
check('Symbol parity: MCQ C++ vs C#', () => {
  eq(P.parseAnswer({ type: 'Multiple choice', question: 'Q', options: ['C++', 'C#'] }, 'C#.').optionText, 'C#');
});
check('Symbol parity: MCQ A+ vs A-', () => {
  eq(P.parseAnswer({ type: 'Multiple choice', question: 'Q', options: ['A+', 'A-', 'B+', 'B-'] }, 'A-.').optionText, 'A-');
});
check('Symbol parity: Match C++ vs C# no swap', () => {
  const r = P.parseAnswer({ type: 'Match', question: 'M', rows: ['R1', 'R2'], options: ['C++', 'C#'] }, 'R1 -> C#.\nR2 -> C++.');
  eq(r.pairs.map((p) => p.optionText), ['C#', 'C++']);
});
check('Symbol parity: Fill -5 vs 5 rejects duplicate 5', () => {
  mustThrow(() => P.parseAnswer({ type: 'Fill in the blank', question: 'A ___ 1 and B ___ 2', options: ['5', '-5'] }, 'Blank 1: 5\nBlank 2: 5'));
});
check('Indian lakh/crore comma numbers in 2-blank Fill', () => {
  const f = { type: 'Fill in the blank', question: 'A ___ 1 and B ___ 2', options: ['1,27,500', '2,34,000', '500'] };
  eq(P.parseAnswer(f, '1,27,500, 2,34,000').picks.map((p) => p.optionText), ['1,27,500', '2,34,000']);
});
check('Indian crore number + word in 2-blank Fill', () => {
  const f = { type: 'Fill in the blank', question: 'A ___ 1 and B ___ 2', options: ['1,00,00,000', 'Delhi', 'Mumbai'] };
  eq(P.parseAnswer(f, '1,00,00,000, Delhi').picks.map((p) => p.optionText), ['1,00,00,000', 'Delhi']);
});
check('stripCodeFence preserves real CS answers JSON/SQL inside fence', () => {
  eq(P.stripCodeFence(`${F}\nJSON\nSQL\n${F}`), 'JSON\nSQL');
});
check('stripCodeFence preserves Copy/Download inside fence', () => {
  eq(P.stripCodeFence(`${F}\nCopy\nDownload\n${F}`), 'Copy\nDownload');
});
check('Reorder ignores year 1432 in prose', () => {
  mustThrow(() => P.parseAnswer(order, 'Since year 1432 happened'));
});
check('Reorder item-text with embedded 4,3,2,1 digits wins over regex', () => {
  const r4 = { type: 'Reorder', question: 'O', items: ['Step 4, 3, 2, 1', 'Alpha', 'Beta', 'Gamma'], itemIds: ['s', 'a', 'b', 'g'] };
  eq(P.parseAnswer(r4, 'Alpha -> Beta -> Gamma -> Step 4, 3, 2, 1').orderNumbers, [2, 3, 4, 1]);
});
check('Indic negation Gujarati નહિ & Hindi ग़लत', () => {
  eq(P.findBestOptionIndex('તે સાચું નહિ', ['તે સાચું છે', 'અન્ય']), -1);
  eq(P.findBestOptionIndex('यह ग़लत कथन है', ['यह कथन है', 'अन्य']), -1);
});
check('Match preserves A. 10 / B. 10 prefixes without swapping', () => {
  const mr = { type: 'Match', question: 'M', rows: ['B. 10', 'A. 10'], options: ['X', 'Y'] };
  eq(P.parseAnswer(mr, 'A. 10 -> Y\nB. 10 -> X').pairs.map((p) => p.optionText), ['X', 'Y']);
});
check('Prompt adds Indic script rule for Gujarati without adding to English', () => {
  const enP = P.formatPrompt(mcq);
  const guP = P.formatPrompt({ type: 'True/False', question: 'આ સાચું છે?', options: ['સાચું', 'ખોટું'] });
  if (enP.includes('Do not translate')) throw new Error('English prompt should not have Indic note');
  if (!guP.includes('Do not translate')) throw new Error('Gujarati prompt missing script rule');
});
check('Reorder prompt uses Items: heading and >9 guard', () => {
  const rp = P.formatPrompt({ type: 'Reorder', question: 'O', items: Array.from({ length: 10 }, (_, i) => `Step ${i + 1}`) });
  if (!rp.includes('Items:') || !rp.includes('never concatenated')) throw new Error('Reorder >9 prompt missing guard');
});
check('buildRetryPrompt keeps Q:, Type:, and classifies timeout', () => {
  const rp = P.buildRetryPrompt(mcq, 'Timed out waiting for ChatGPT answer.');
  if (!rp.includes('Q: Capital?') || !rp.includes('no usable answer')) throw new Error('Retry prompt missing Q or timeout label');
});

// --- ROUND 3: Hardening & subtle defect regression checks ---
check('stripCodeFence handles ```C++\\n``` without eating C++', () => {
  eq(P.stripCodeFence(`${F}C++\n${F}`), 'C++');
});
check('stripCodeFence handles ```plain text\\nJSON\\nSQL\\n```', () => {
  eq(P.stripCodeFence(`${F}plain text\nJSON\nSQL\n${F}`), 'JSON\nSQL');
});
check('stripCodeFence returns empty for empty code block only', () => {
  eq(P.stripCodeFence(`${F}\n   \n${F}`), '');
  mustThrow(() => P.parseAnswer(mcq, `${F}\n\n${F}`));
});
check('Unfenced CS/IT answers JSON/SQL preserved on 2-blank Fill', () => {
  const fcs = { type: 'Fill in the blank', question: 'A ___ 1 and B ___ 2', options: ['JSON', 'SQL', 'XML'] };
  eq(P.parseAnswer(fcs, 'JSON\nSQL').picks.map((p) => p.optionText), ['JSON', 'SQL']);
});
check('Unfenced Copy/Download preserved on 2-blank Fill', () => {
  const fcd = { type: 'Fill in the blank', question: 'A ___ 1 and B ___ 2', options: ['Copy', 'Download', 'Delete'] };
  eq(P.parseAnswer(fcd, 'Copy\nDownload').picks.map((p) => p.optionText), ['Copy', 'Download']);
});
check('Unfenced Copy option preserved when followed by Edit noise', () => {
  const mcs = { type: 'Multiple choice', question: 'Q', options: ['Copy', 'Paste', 'Cut'] };
  eq(P.parseAnswer(mcs, 'Copy\nEdit').optionText, 'Copy');
});
check('symbolSignature strips zero-width chars and Hindi/Gujarati danda', () => {
  if (!P.sameSymbols('\u200B-5', '-5')) throw new Error('Zero-width char broke sameSymbols');
  if (!P.sameSymbols('सही।', 'सही')) throw new Error('Hindi danda broke sameSymbols');
  if (!P.sameSymbols('C#. ', 'C#')) throw new Error('Trailing period with space broke sameSymbols');
});
check('stripQuotesAndStyle handles single *italic* and HTML <div> preservation', () => {
  eq(P.parseAnswer(mcq, '*Gandhinagar*').optionText, 'Gandhinagar');
  const fhtml = { type: 'Fill in the blank', question: 'Use ___ 1', expectedBlankCount: 1, options: ['<div>', 'div'] };
  eq(P.parseAnswer(fhtml, 'Blank 1: <div>').picks[0].optionText, '<div>');
  const fdunder = { type: 'Fill in the blank', question: 'Method ___ 1', expectedBlankCount: 1, options: ['__init__', 'init'] };
  eq(P.parseAnswer(fdunder, 'Blank 1: __init__').picks[0].optionText, '__init__');
});
check('stripAnswerPrefixes handles **Answer:** bold wrapper and Indic digits', () => {
  eq(P.parseAnswer(mcq, '**Answer:** Gandhinagar').optionText, 'Gandhinagar');
  const gm = { type: 'Multiple choice', question: 'રાજધાની?', options: ['સુરત', 'ગાંધીનગર', 'રાજકોટ'] };
  eq(P.parseAnswer(gm, '૨. ગાંધીનગર').optionText, 'ગાંધીનગર');
});
check('Leading negative sign "- 5" matches "-5", NOT "5"', () => {
  eq(P.parseAnswer({ type: 'Multiple choice', question: 'Q', options: ['5', '-5', '0'] }, '- 5').optionText, '-5');
});
check('Literal option "2" / "B" already used prevents "2." / "B." index collision', () => {
  eq(P.findBestOptionIndex('2.', ['10', '20', '30', '2'], new Set([3])), -1);
  eq(P.findBestOptionIndex('B.', ['B', 'A', 'C'], new Set([0])), -1);
  // Explicit keyword "Option 2" still resolves by 1-based index
  eq(P.findBestOptionIndex('Option 2', ['10', '20', '30', '2'], new Set([3])), 1);
});
check('Operator symbol parity blocks fuzzy collision on longer strings', () => {
  eq(P.findBestOptionIndex('C# language', ['C++ language', 'Java language']), -1);
  eq(P.findBestOptionIndex('x >= 10', ['x <= 10', 'y = 5']), -1);
  eq(P.findBestOptionIndex('HTTP/2 protocol', ['HTTP protocol', 'FTP protocol']), -1);
});
check('Ambiguous exact tie in fuzzy fallback returns -1 (triggers retry)', () => {
  eq(P.findBestOptionIndex('alpha beta', ['alpha one', 'alpha two']), -1);
});
check('Indic negation uses Unicode boundaries (no false positive in larger words)', () => {
  eq(P.findBestOptionIndex('તે સાચું છે', ['તે સાચું છે', 'અન્ય']), 0);
  eq(P.findBestOptionIndex('તે સાચું નથી', ['તે સાચું છે', 'અન્ય']), -1);
  eq(P.findBestOptionIndex('यह गलत है', ['यह सही है', 'अन्य']), -1);
});
check('Tight Indian lakh/crore comma numbers without spaces split via option-aware fallback', () => {
  const f = { type: 'Fill in the blank', question: 'A ___ 1 and B ___ 2', options: ['1,27,500', '2,34,000', '500'] };
  eq(P.parseAnswer(f, '1,27,500,2,34,000').picks.map((p) => p.optionText), ['1,27,500', '2,34,000']);
});
check('2-blank Fill with comma-containing city options on single line', () => {
  const f = { type: 'Fill in the blank', question: 'A ___ 1 and B ___ 2', options: ['New Delhi, India', 'Mumbai, India', 'Paris, France'] };
  eq(P.parseAnswer(f, 'New Delhi, India, Mumbai, India').picks.map((p) => p.optionText), ['New Delhi, India', 'Mumbai, India']);
});
check('Localized Gujarati & Hindi Blank N: labels supported', () => {
  const fg = { type: 'Fill in the blank', question: 'A ___ 1 and B ___ 2', options: ['સુરત', 'રાજકોટ', 'વડોદરા'] };
  eq(P.parseAnswer(fg, 'ખાલી જગ્યા ૧: સુરત\nખાલી જગ્યા ૨: રાજકોટ').picks.map((p) => p.optionText), ['સુરત', 'રાજકોટ']);
  const fh = { type: 'Fill in the blank', question: 'A ___ 1 and B ___ 2', options: ['दिल्ली', 'मुंबई', 'पुणे'] };
  eq(P.parseAnswer(fh, 'रिक्त स्थान १: दिल्ली\nरिक्त स्थान २: मुंबई').picks.map((p) => p.optionText), ['दिल्ली', 'मुंबई']);
});
check('Fill duplicate exact chip RAM throws instead of fuzzy-stealing RAM 2', () => {
  const fd = { type: 'Fill in the blank', question: 'A ___ 1 and B ___ 2', options: ['RAM', 'RAM 2'] };
  mustThrow(() => P.parseAnswer(fd, 'Blank 1: RAM\nBlank 2: RAM'));
});
check('Fill preserves option literally named "1. Alpha"', () => {
  const fl = { type: 'Fill in the blank', question: 'Pick ___ 1', expectedBlankCount: 1, options: ['1. Alpha', '2. Beta'] };
  eq(P.parseAnswer(fl, '1. Alpha').picks[0].optionText, '1. Alpha');
});
check('Match space-hyphen separator & preserves original separators in splitBest', () => {
  const mm = { type: 'Match', question: 'M', rows: ['RAM: Random', 'CPU — Core'], options: ['Memory', 'Processor'] };
  eq(P.parseAnswer(mm, 'RAM: Random - Memory\nCPU — Core - Processor').pairs.map((p) => p.optionText), ['Memory', 'Processor']);
});
check('Match 3-column markdown table with Gujarati digits', () => {
  const m3 = { type: 'Match', question: 'M', rows: ['RAM', 'CPU'], options: ['Brain', 'Memory'] };
  eq(P.parseAnswer(m3, '| ૧ | RAM | Memory |\n| ૨ | CPU | Brain |').pairs.map((p) => p.optionText), ['Memory', 'Brain']);
});
check('Match arrowless fallback uses TRUE two-pass exact-then-fuzzy', () => {
  const ma = { type: 'Match', question: 'M', rows: ['R1', 'R2'], options: ['Fast', 'Fast Speed'] };
  eq(P.parseAnswer(ma, 'Fast Speed Extra\nFast').pairs.map((p) => p.optionText), ['Fast Speed', 'Fast']);
});
check('Match duplicate exact option throws instead of fuzzy-stealing RAM 2', () => {
  const md = { type: 'Match', question: 'M', rows: ['R1', 'R2'], options: ['RAM', 'RAM 2'] };
  mustThrow(() => P.parseAnswer(md, 'R1 -> RAM\nR2 -> RAM'));
});
check('Match duplicate exact row leaves missing row and throws', () => {
  const mr2 = { type: 'Match', question: 'M', rows: ['RAM', 'RAM 2'], options: ['Main', 'Fast'] };
  mustThrow(() => P.parseAnswer(mr2, 'RAM -> Main\nRAM -> Fast'));
});
check('Match preserves HTML <div> and __init__ options verbatim', () => {
  const mh = { type: 'Match', question: 'M', rows: ['<div>', 'div'], options: ['__init__', 'init'] };
  eq(P.parseAnswer(mh, 'div -> init\n<div> -> __init__').pairs.map((p) => p.optionText), ['__init__', 'init']);
});
check('MCQ case-sensitive exact wins over earlier case-insensitive option', () => {
  eq(P.parseAnswer({ type: 'Multiple choice', question: 'Q', options: ['python', 'Python'] }, 'Python').optionIndex, 1);
});
check('MCQ Pass 2 prefers last line when no exact match exists', () => {
  eq(P.parseAnswer(mcq, 'Option A\nOption B').optionText, 'Gandhinagar');
});
check('Reorder preserves > inside item text on multiline reply', () => {
  const rgt = { type: 'Reorder', question: 'O', items: ['Check x > 5', 'Set x = 0', 'Print x'], itemIds: ['a', 'b', 'c'] };
  eq(P.parseAnswer(rgt, 'Set x = 0\nCheck x > 5\nPrint x').orderNumbers, [2, 1, 3]);
});
check('Reorder item-text matching uses TRUE two-pass exact-then-fuzzy', () => {
  const rt = { type: 'Reorder', question: 'O', items: ['Build', 'Build & Test', 'Deploy'], itemIds: ['b', 'bt', 'd'] };
  eq(P.parseAnswer(rt, '1. Build & Test Step\n2. Build\n3. Deploy').orderNumbers, [2, 1, 3]);
});
check('Reorder embedded item digits cannot hijack even with typo in another item', () => {
  const r4 = { type: 'Reorder', question: 'O', items: ['Step 4, 3, 2, 1', 'Alpha', 'Beta', 'Gamma'], itemIds: ['s', 'a', 'b', 'g'] };
  mustThrow(() => P.parseAnswer(r4, 'Alhpa -> Beta -> Gamma -> Step 4, 3, 2, 1'));
});
check('Reorder rejects "Answer: The year was 1432" year hijack', () => {
  mustThrow(() => P.parseAnswer(order, 'Answer: The year was 1432'));
});
check('Reorder ignores negated trailing sequence ("4 -> 2 -> 3 -> 1, not 1 -> 2 -> 3 -> 4")', () => {
  eq(P.parseAnswer(order, '4 -> 2 -> 3 -> 1, not 1 -> 2 -> 3 -> 4').orderNumbers, [4, 2, 3, 1]);
});
check('Reorder Indic prompt asks for ASCII digits without contradictory copy-text rule', () => {
  const gr = { type: 'Reorder', question: 'ક્રમમાં ગોઠવો', items: ['એ', 'બી', 'સી'] };
  const pr = P.formatPrompt(gr);
  if (pr.includes('copy text in the original script')) throw new Error('Contradictory Indic Reorder script rule');
  if (!pr.includes('ASCII digits 1-3')) throw new Error('Missing ASCII digit rule for Indic Reorder');
});
check('buildRetryPrompt sanitizes triple backticks inside error reason', () => {
  const rp = P.buildRetryPrompt(mcq, 'Bad reply ```oops``` here');
  if (rp.includes('```')) throw new Error('Retry prompt should not contain raw triple backticks');
});

console.log(`ALL ${passed} STRESS TESTS PASSED!`);
