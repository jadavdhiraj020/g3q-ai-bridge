/* Shared question formatting, localized regexes, and AI answer parsing helpers.
 * Loaded in the quiz content script and via importScripts in background.js.
 */
(function (root) {
  'use strict';

  const GUJ_DIGITS = '૦૧૨૩૪૫૬૭૮૯';
  const DEV_DIGITS = '०१२३४५६७८९';
  const INDIC_DIGIT_RE = /[૦-૯०-९]/;
  const INDIC_DIGIT_G_RE = /[૦-૯०-९]/g;
  const NON_ASCII_RE = /[^\x00-\x7F]/;

  function toAsciiDigits(s) {
    const str = String(s ?? '');
    if (!INDIC_DIGIT_RE.test(str)) return str;
    return str.replace(INDIC_DIGIT_G_RE, (ch) => {
      const g = GUJ_DIGITS.indexOf(ch);
      if (g >= 0) return String(g);
      const d = DEV_DIGITS.indexOf(ch);
      return d >= 0 ? String(d) : ch;
    });
  }

  // Shared localized button & pattern helpers
  const SUBMIT_RE = /^(?:submit(?:\s*answer)?|સબમિટ(?:\s*કરો)?|सबमिट(?:\s*करें)?|जमा\s*करें)$/i;
  const DROP_RE = /^(?:drop\s*here|અહીં\s*(?:મૂકો|ડ્રોપ\s*કરો)|यहा[ँं]\s*(?:छोड़ें|डालें|रखें))$/i;
  const NEXT_RE = /^(?:next\s*question|view\s*result|see\s*result|આગળ(?:નો\s*પ્રશ્ન)?|પરિણામ\s*જુઓ|પરિણામ|अगला\s*प्रश्न|परिणाम\s*देखें|अगला|परिणाम)$/i;
  const RESULT_RE = /(?:Total\s*Time|કુલ\s*સમય|कुल\s*समय)/i;
  const BLANK_TOKEN_RE = /^___\s*[\d૦-૯०-९]+$/;
  const TF_PAIRS = [
    ['true', 'false'],
    ['yes', 'no'],
    ['right', 'wrong'],
    ['સાચું', 'ખોટું'],
    ['હા', 'ના'],
    ['सही', 'गलत'],
    ['हाँ', 'नहीं']
  ];

  function stripTrailingIconText(s) {
    return String(s || '')
      .replace(/[\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
      .replace(/[\u2190-\u21FF\u2794-\u27BF\u2039\u203A›»→←\u2713\u2714\u25B6\u25BC\u2B05-\u2B07\uFE0F]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  const ZERO_WIDTH_RE = /[\u200B-\u200D\uFEFF]/g;
  const INDIC_SCRIPT_RE = /[\u0900-\u097F\u0A80-\u0AFF]/;
  const INNER_ARROW_RE = /(?:-->|->|→|➔|➡\uFE0F?|⇒|⟹|➜|⟶|➝|➞|»|=>)/;
  const OPERATOR_SYMBOL_RE = /[+\-*/=<>#%$^~|!±×÷≤≥≠&₹€£¥:°√∛∜≈≉¬∈∉⊂⊃⊄⊅∌∞∑∫≪≫]/;
  const EN_NEG_RE = /\b(?:not|no|non|never|none|neither|nor|without|except|unable|impossible|unlikely|barely|hardly|seldom|rarely|nothing|nobody|nowhere|lack(?:s|ing)?|fails?|cannot|can[' ]t|don[' ]t|doesn[' ]t|didn[' ]t|isn[' ]t|aren[' ]t|wasn[' ]t|weren[' ]t|won[' ]t|wouldn[' ]t|shouldn[' ]t|couldn[' ]t|haven[' ]t|hasn[' ]t|hadn[' ]t|mustn[' ]t|needn[' ]t|shan[' ]t|mightn[' ]t|oughtn[' ]t|false|incorrect|wrong)\b/i;
  const INDIC_NEG_RE = /(?<![\p{L}\p{M}])(?:નથી|ના|નહિં?|નહીં?|ખોટ(?:[ાીો]|ાં|ુ\u0A82?)|અસત્ય|વિના|વગર|સિવાય|બિન|અશક્ય|नहीं?|ना|ग़?लत|असत्य|बिना|रहित|सिवाय|असंभव)(?![\p{L}\p{M}])/u;
  const EN_NEG_GLOBAL_RE = new RegExp(EN_NEG_RE.source, 'gi');
  const INDIC_NEG_GLOBAL_RE = new RegExp(INDIC_NEG_RE.source, 'gu');
  const MATCH_SEP_RE = /(\s*(?:-->|->|→|➔|➡\uFE0F?|⇒|⟹|➜|⟶|➝|➞|»|=>)\s*)/;
  const MATCH_FALLBACK_SEP_RE = /\s*(?:[:=—–|]|\t)\s*|\s+-\s+/;
  const MATCH_SPLIT_FALLBACK_RE = /(\s*[:=—–|\t]\s*|\s+-\s+)/;
  const MATCH_TABLE_RULE_RE = /^\|?[\s:-]+\|[\s:|-]*$/;
  const LEADING_NOISE_RE = /^(?:plain\s*text|plaintext|markdown|md|text|txt|json|csv|yaml|yml|sql|ini|log|code|output|copy(?:\s*code)?|copied!?|wrap|enable\s+word\s+wrap|chatgpt(?:\s*said\s*:)?)\s*\n+/i;
  const TRAILING_NOISE_RE = /\n+(?:copy(?:\s*code)?|copied!?|edit|wrap|run|download)\s*$/i;
  const MIN_LEADING_NOISE_RE = /^(?:plain\s*text|plaintext|copy\s*code|copied!?|wrap|enable\s+word\s+wrap|chatgpt(?:\s*said\s*:)?)\s*\n+/i;
  const MIN_TRAILING_NOISE_RE = /\n+(?:copy\s*code|copied!?|wrap|edit|run)\s*$/i;
  const ANY_DIGIT_RE = /\p{N}/u;
  const GROUPED_THOUSANDS_RE = /(?<![\d.,])([1-9]\d?(?:,\d{2})+,\d{3}|[1-9]\d{0,2}(?:,\d{3})+)(?!\d)/g;
  const stripGroupedCommas = (s) => (s.indexOf(',') < 0 ? s : s.replace(GROUPED_THOUSANDS_RE, (m) => m.replace(/,/g, '')));
  const NUM_SEP_LOOKAHEAD_RE = /(?=(\d[.,]\d))/g;
  const numSepSig = (s) => {
    const str = String(s ?? '');
    if ((str.indexOf('.') < 0 && str.indexOf(',') < 0) || !ANY_DIGIT_RE.test(str)) return '';
    const ascii = stripGroupedCommas(toAsciiDigits(str));
    const out = [];
    NUM_SEP_LOOKAHEAD_RE.lastIndex = 0;
    let m;
    while ((m = NUM_SEP_LOOKAHEAD_RE.exec(ascii)) !== null) {
      out.push(m[1]);
      NUM_SEP_LOOKAHEAD_RE.lastIndex = m.index + 1;
    }
    return out.join('|');
  };
  const DIGIT_TOKEN_RE = /\p{N}+/gu;
  const digitSig = (s) => {
    const str = String(s ?? '');
    return ANY_DIGIT_RE.test(str) ? (stripGroupedCommas(toAsciiDigits(str)).match(DIGIT_TOKEN_RE) || []).join(',') : '';
  };
  const QUOTE_STYLE_PAIRS = [
    ['"', '"'], ["'", "'"], ['“', '”'], ['‘', '’'],
    ['`', '`'], ['<', '>'], ['**', '**'], ['__', '__'], ['*', '*']
  ];
  const VARIATION_SEL_RE = /[\uFE0E\uFE0F]/g;
  const COMPACT_ORDER_RE_CACHE = new Map();
  const FENCE_INFO_RE = /^[ \t]*(?:plain[ \t]+text|[a-zA-Z0-9_+#.-]+)[ \t]*$/i;
  const FENCE_RE = /(?<!`)(`{3,})(?!`)([\s\S]*?)(?<!`)\1(?!`)/g;
  const LEADING_BT_RE = /^`+/;
  const BLANK_LINE_RE = /(?:blank|ખાલી\s*જગ્યા|रिक्त\s*स्थान)\s*(?:#\s*)?\(?(\d+)\)?\s*(?:(?:\*{1,2}|__)\s*)?(?:->|[:=\-–—]|→|➔|⇒|\bis\b)\s*(?:\*{1,2}|__(?=\s))?\s*([\s\S]*?)(?=(?:\n\s*(?:[-*•]\s*)?|[,;]\s*)?(?:\*{1,2}|__)?(?:blank|ખાલી\s*જગ્યા|रिक्त\s*स्थान)\s*(?:#\s*)?\(?\d+\)?\s*(?:(?:\*{1,2}|__)\s*)?(?:->|[:=\-–—]|→|➔|⇒|\bis\b)|$)/gi;
  const REORDER_ARROW_SPLIT_RE = /\n|\s*(?:-->|->|=>|[\u2192\u2794\u27A1\u279C\u27F6\u21D2\u27F9➝➞»›▸➤][\uFE0E\uFE0F]?)\s*|\s+>\s+|\s*;\s*/;
  const REORDER_LINE_SPLIT_RE = /\n|\s*;\s*/;
  const REORDER_STEP_PREFIX_RE = /^step\s+\d+\s*[:.)\-–—]\s*/i;
  const REORDER_SEQ_PATTERNS = [
    /(?<!\d)(\d+(?:\s*(?:->|–|—|-|\u2212)\s*\d+)+)/g,
    /(?<!\d)(\d+(?:\s*[,;/|]\s*\d+)+)/g,
    /(?<!\d)(\d+(?:\s+\d+)+)/g
  ];
  const ARROW_NORM_RE = /(?:-->|->|=>|[\u2192\u2794\u27A1\u279C\u27F6\u21D2\u27F9➝➞»›▸➤>][\uFE0E\uFE0F]?)/g;
  const NEG_BEFORE_RE = /(?:\bnot\b|\bdo\s+not\b|\bdon['’]t\b|\bdoesn['’]t\b|\bshouldn['’]t\b|\bmustn['’]t\b|\bincorrect\b|\bwrong\b|\bavoid(?:ing)?\b|\binstead\s+of\b|\brather\s+than\b|\bstarting\s+from\b|\bnever\b|\boriginal\b|\binitial\b|\bcurrent\b|\bgiven\b|\bunlike\b|\bfrom\b|\bitems?\b|નહીં?|નહિં?|ના|ખોટ(?:[ાીો]|ુ\u0A82?)?|नहीं?|ना|गलत)(?:\s+(?:the|a|an|correct|right|wrong|use|pick|choose|follow|give|write|output|order|sequence|answer|choice|list|was|is|are|of|in|as|like|क्रम|ક્રમ)){0,4}\s*[:\-–—]?\s*$/i;
  const ERA_AFTER_RE = /^\s*(?:ad|bc|bce|ce)\b/i;
  const YEAR_BEFORE_RE = /\b(?:year|in|since|circa|around|born|died|from|was)\s*[:\-–—]?\s*$/i;
  const COMPACT_SINGLE_TOKEN_RE = /^[ \t]*(?:->|[,\/;:|-])?[ \t]*\d/;
  const WRAPPED_COMPACT_RE = /^\s*(?:\[\s*(\d+)\s*\]|\(\s*(\d+)\s*\)|\{\s*(\d+)\s*\}|(\d+))\s*$/;
  const ASCII_NON_ALNUM_RE = /[^a-z0-9]+/g;
  const ASCII_ALNUM_SPACE_RE = /[a-zA-Z0-9\s]+/g;
  const ASCII_TRAIL_PUNCT_RE = /[.,;:]+$/g;
  const UNICODE_NON_ALNUM_RE = /[^\p{L}\p{M}\p{N}]+/gu;
  const UNICODE_ALNUM_SPACE_RE = /[\p{L}\p{M}\p{N}\s]+/gu;
  const UNICODE_TRAIL_PUNCT_RE = /[.,;:।]+$/g;

  // Keep \p{M} combining marks so Gujarati/Hindi matras, virama, anusvara stay distinct!
  function norm(s) {
    if (!s) return '';
    let str = String(s);
    const hasNonAscii = NON_ASCII_RE.test(str);
    if (hasNonAscii) {
      str = toAsciiDigits(str).normalize('NFC');
    }
    str = str.toLowerCase();
    if (hasNonAscii) {
      str = str
        .replace(ZERO_WIDTH_RE, '')
        .replace(VARIATION_SEL_RE, '')
        .replace(/[\u2018\u2019]/g, "'")
        .replace(/[\u201C\u201D]/g, '"');
    }
    let out = stripGroupedCommas(str)
      .replace(hasNonAscii ? UNICODE_NON_ALNUM_RE : ASCII_NON_ALNUM_RE, ' ')
      .trim();
    if (out.includes('fy ')) out = out.replace(/\bfy (?=\d)/g, 'fy');
    return out;
  }

  function countBlanksInQuestion(q) {
    const text = String(q.question || '');
    const numbered = text.match(/___+\s*[\d૦-૯०-९]+/g) || [];
    const plain = text.match(/_{2,}|\[blank\]|\(blank\)/gi) || [];
    if (numbered.length) return Math.max(numbered.length, plain.length);
    const preNumbered = text.match(/(?:^|\s)(?:\(?[\d૦-૯०-९]+\)?[.)]?\s*)___+/g) || [];
    if (preNumbered.length) return Math.max(preNumbered.length, plain.length);
    return Math.max(1, plain.length);
  }

  function hasIndicScript(q) {
    const parts = [
      q.question,
      ...(Array.isArray(q.rows) ? q.rows : []),
      ...(Array.isArray(q.options) ? q.options : []),
      ...(Array.isArray(q.items) ? q.items : [])
    ];
    return parts.some((p) => INDIC_SCRIPT_RE.test(String(p || '')));
  }

  function buildScriptRule(q) {
    if (q.type === 'Reorder') {
      const count = (q.items || []).length;
      return count > 0
        ? `Use ASCII digits 1-${count} only (never Gujarati/Hindi digits).`
        : 'Use ASCII digits only (never Gujarati/Hindi digits).';
    }
    const labelNote = q.type === 'Fill in the blank' ? ' Keep literal "Blank N:" labels in English.' : '';
    return `Do not translate or transliterate; copy text in the original script exactly.${labelNote}`;
  }

  function symbolSignature(s) {
    if (!s) return '';
    let str = String(s);
    const hasNonAscii = NON_ASCII_RE.test(str);
    if (hasNonAscii) {
      str = toAsciiDigits(str)
        .normalize('NFC')
        .replace(ZERO_WIDTH_RE, '')
        .replace(VARIATION_SEL_RE, '')
        .replace(/\u00A0/g, ' ')
        .replace(/[\u2212\u2013]/g, '-')
        .replace(/[\u2018\u2019]/g, "'")
        .replace(/[\u201C\u201D]/g, '"');
    }
    return stripGroupedCommas(str)
      .trim()
      .replace(hasNonAscii ? UNICODE_TRAIL_PUNCT_RE : ASCII_TRAIL_PUNCT_RE, '')
      .replace(hasNonAscii ? UNICODE_ALNUM_SPACE_RE : ASCII_ALNUM_SPACE_RE, '');
  }

  function operatorSignature(sig) {
    return String(sig || '').split('').filter((ch) => OPERATOR_SYMBOL_RE.test(ch)).join('');
  }

  function sameSymbols(a, b) {
    return symbolSignature(a) === symbolSignature(b);
  }

  function sameOperatorSymbols(a, b) {
    return operatorSignature(symbolSignature(a)) === operatorSignature(symbolSignature(b));
  }

  function truncateReason(reason, maxLen = 120) {
    const clean = String(reason || 'invalid format').replace(/```+/g, "'''").replace(/\s+/g, ' ').trim();
    if (clean.length <= maxLen) return clean;
    const cut = clean.slice(0, maxLen).replace(/\s+\S*$/, '').trim() || clean.slice(0, maxLen);
    return `${cut}…`;
  }

  // Unbiased, low-token format specs (zero real-option anchoring bias!)
  function buildFormatSpec(q) {
    if (q.type === 'True/False' || q.type === 'Multiple choice') {
      return 'Copy the exact text of the single correct option (no added bullet, quotes, or label).';
    }
    if (q.type === 'Fill in the blank') {
      const blankCount = q.expectedBlankCount || countBlanksInQuestion(q);
      const opts = Array.isArray(q.options) ? q.options : [];
      const hasCommaOpt = opts.some((o) => String(o || '').includes(','));
      if (blankCount === 1) {
        return hasCommaOpt
          ? '1 line: Blank 1: <exact option> (copy option verbatim including commas; no added bullet or quotes).'
          : '1 line: Blank 1: <exact option> (no added bullet or quotes).';
      }
      const commaNote = hasCommaOpt ? ', keeping commas inside options verbatim' : '';
      const hasDupOpt = new Set(opts.map((o) => norm(o))).size < opts.length;
      const dupNote = hasDupOpt ? ' (if an option text appears more than once in Options, you may use it that many times)' : '';
      const reuseNote = opts.length >= blankCount ? ` Match the numbered slots, not the order of options. Use each chip at most once.${dupNote}` : ' You may reuse an option chip if needed.';
      return `${blankCount} lines (one per line, never comma-separated): Blank 1: <exact option> through Blank ${blankCount}: <exact option>${commaNote}.${reuseNote}`;
    }
    if (q.type === 'Match') {
      const rows = Array.isArray(q.rows) ? q.rows : [];
      const opts = Array.isArray(q.options) ? q.options : [];
      const rowCount = rows.length;
      const optCount = opts.length;
      const hasDupOpt = new Set(opts.map((o) => norm(o))).size < opts.length;
      const dupNote = hasDupOpt ? ' (if an option text appears more than once in Options, you may use it that many times)' : '';
      const uniqRule = rowCount > 0 && optCount === rowCount
        ? `Use each row and option once.${dupNote}`
        : (optCount > rowCount ? `Use each row once; do not reuse an option.${dupNote}` : 'Use each row once.');
      const hasInnerArrow = [...rows, ...opts].some((s) => INNER_ARROW_RE.test(String(s || '')));
      const arrowNote = hasInnerArrow
        ? ' Keep any arrows inside row/option text verbatim; use the outer " -> " as the pair separator.'
        : '';
      return rowCount > 0
        ? `${rowCount} lines (plain text, no markdown table, no bullets): <exact row> -> <exact option>. Use the listed row order, with options on the right. ${uniqRule}${arrowNote}`
        : `<exact row> -> <exact option>, one pair per line (plain text, no markdown table, no bullets). Use the listed row order, with options on the right. ${uniqRule}${arrowNote}`;
    }
    if (q.type === 'Reorder') {
      const items = q.items || [];
      const count = items.length;
      const hasDigitsInItem = items.some((it) => ANY_DIGIT_RE.test(String(it ?? '')));
      const digitHint = hasDigitsInItem && count > 0 ? ` (use the list index 1-${count} shown below, not numbers inside item text)` : '';
      if (count > 9) {
        return `Only ASCII numbers 1-${count} in correct order, separated by " -> " (never concatenated, no item text, use each once)${digitHint}.`;
      }
      return count > 0
        ? `Only ASCII numbers 1-${count} in correct order, separated by " -> " (no item text, use each once)${digitHint}.`
        : 'Only ASCII item numbers in correct order, separated by " -> " (no item text, use each once).';
    }
    return 'Copy the exact text of the single correct option (no added bullet, quotes, or label).';
  }

  function appendPromptLists(lines, q) {
    const qAndOpts = `${q.question || ''} ${(q.options || []).join(' ')}`;
    if (q.type === 'True/False' && /[0-9૦-૯०-९]/.test(q.question)) {
      lines.push('Check the exact official figure, unit (crore/lakh/million/GW), date, location and period independently. A substituted figure or unit is False even with qualifiers like "over"/"up to". For pure math use literal inequalities.');
    }
    if (q.type === 'Fill in the blank' || q.type === 'Match') {
      if (/\bFY\s*\d/i.test(qAndOpts)) {
        lines.push('Verify each year and amount as a pair and place each slot/row by unit, regardless of option order.');
      } else if (/[0-9૦-૯०-९]/.test(qAndOpts) && /(?:crore|lakh|million|billion|GW|MW|km|%|rupee|budget|cost|worth|capacity|fund)/i.test(qAndOpts)) {
        lines.push('Recall the exact official number and unit for each named project, city, fund or scheme before matching close numeric options.');
      }
    }
    if (q.type === 'Multiple choice' && (q.options || []).length && (q.options || []).some(x => /%|percent/i.test(x))) {
      lines.push('Verify the exact reporting year, denominator and share. Distinguish share from growth rate.');
    }
    const indentItem = (s) => String(s ?? '').replace(/\n/g, '\n  ');
    if (q.type === 'Match' && Array.isArray(q.rows) && q.rows.length) {
      lines.push('Rows:');
      q.rows.forEach((row) => lines.push(`- ${indentItem(row)}`));
    }
    const list = q.type === 'Reorder' ? (q.items || []) : (q.options || []);
    if (list.length) {
      lines.push(q.type === 'Reorder' ? 'Items:' : 'Options:');
      list.forEach((item, i) => {
        lines.push(q.type === 'Reorder' ? `${i + 1}. ${indentItem(item)}` : `- ${indentItem(item)}`);
      });
    }
    if (q.type === 'Reorder') {
      const count = (q.items || []).length;
      if (/chronolog|growth|milestone|stage|process|logical/i.test(q.question) &&
          !/reverse|descending|(?:latest|newest|most\s+recent)\s+(?:to|first)|(?:starting|beginning|start|begin)\s+(?:with|from)\s+(?:the\s+)?(?:latest|newest|most\s+recent)|(?:to|ending\s+with)\s+(?:the\s+)?(?:earliest|oldest)|decreasing|last\s+to\s+first|highest\s+to\s+lowest|largest\s+to\s+smallest|backward|ઊલટ|ઘટતા\s*ક્રમ|અવરુદ્ધ|उल्टे|अवरोही|घटते\s*क्रम/i.test(q.question)) {
        lines.push('Follow actual chronology (earliest year/event to latest) and natural cause-to-effect (announcement/policy → action/approval/growth → concrete outcome/figure → broader impact/conclusion).');
      }
      lines.push(count > 0
        ? 'List original indices first to last as requested, not ranks per item.'
        : 'Follow the exact direction asked and verify the item indices before answering.');
    }
  }

  const reorderCheck = 'Before answering, carefully double-check each step against the requested order.';

  function finishPrompt(lines, q) {
    if (hasIndicScript(q)) lines.push(buildScriptRule(q));
    if (q.type === 'Reorder') lines.push(reorderCheck);
    return lines.join('\n');
  }

  function tagQuizPrompt(prompt, id) {
    const tag = '\nRequest ID (omit from answer): ' + id;
    const suffix = '\n' + reorderCheck;
    return prompt.endsWith(suffix) ? prompt.slice(0, -suffix.length) + tag + suffix : prompt + tag;
  }

  function formatPrompt(q) {
    const lines = [
      'Reply with ONLY the accurate, correct answer in ONE plain-text code block (answer this question independently). Do not restate the question. Do not add explanation, [1] citations, URLs, Source:, or follow-up text. Preserve quotes, symbols, and punctuation if they are part of the exact required answer text.',
      `Format: ${buildFormatSpec(q)}`,
      `Type: ${q.type}`,
      `Q: ${q.question}`
    ];
    appendPromptLists(lines, q);
    return finishPrompt(lines, q);
  }

  function formatFollowUpPrompt(q) {
    const lines = [
      'New question (independent). ONE plain-text code block only; no notes, [1], URLs, Source:. Keep quotes/symbols/punctuation.',
      `Format: ${buildFormatSpec(q)}`,
      `Type: ${q.type}`,
      `Q: ${q.question}`
    ];
    appendPromptLists(lines, q);
    return finishPrompt(lines, q);
  }

  function buildFallbackPrompt(q, parsedA, parsedB) {
    const ansA = formatParsedForVerify(q, parsedA);
    const ansB = formatParsedForVerify(q, parsedB);
    const lines = [
      'Two quick answers disagreed. Use web research if available and think deeply to verify the exact official fact, date, FY year, figure, unit, negation, and order. Return ONLY the single final verified answer in ONE plain-text code block (no explanation, no added [1]/URL/Source:, keep literal text).',
      `Format: ${buildFormatSpec(q)}`,
      `Type: ${q.type}`,
      `Q: ${q.question}`
    ];
    appendPromptLists(lines, q);
    if (ansA) lines.push(`Candidate A:\n${ansA}`);
    if (ansB) lines.push(`Candidate B:\n${ansB}`);
    return finishPrompt(lines, q);
  }

  function formatParsedForVerify(q, parsed) {
    if (!q || !parsed) return '';
    if (q.type === 'Fill in the blank' && Array.isArray(parsed.picks)) {
      return parsed.picks
        .map((p, i) => `Blank ${p.blankNumber || i + 1}: ${p.optionText}`)
        .join('\n');
    }
    if (q.type === 'Match' && Array.isArray(parsed.pairs)) {
      return parsed.pairs.map((p) => `${p.rowText} -> ${p.optionText}`).join('\n');
    }
    if (q.type === 'Reorder' && Array.isArray(parsed.orderNumbers)) {
      return parsed.orderNumbers.join(' -> ');
    }
    return String(parsed.optionText || parsed.answer || '');
  }

  function buildVerifyPrompt(q, parsed) {
    const candidate = formatParsedForVerify(q, parsed);
    const lines = [
      'Quick double-check: challenge the candidate answer below — could the figure, year, unit, blank, pair, or order be wrong or swapped? Recall the exact official fact independently before comparing. Only keep the candidate if 100% certain; otherwise reply with the corrected answer. Reply with ONE plain-text code block only (no explanation).',
      `Format: ${buildFormatSpec(q)}`,
      `Type: ${q.type}`,
      `Q: ${q.question}`
    ];
    appendPromptLists(lines, q);
    lines.push('Candidate answer:');
    lines.push(candidate);
    return finishPrompt(lines, q);
  }

  function isSameParsedAnswer(q, a, b) {
    if (!q || !a || !b) return false;
    const sameOpt = (x, y) => norm(x) === norm(y) && sameSymbols(x, y);
    const sameChoice = (x, y) => {
      if (!x || !y) return false;
      if (x.optionIndex != null && y.optionIndex != null && x.optionIndex !== y.optionIndex && String(x.optionText ?? '') !== String(y.optionText ?? '')) {
        return false;
      }
      return sameOpt(x.optionText ?? x.answer ?? '', y.optionText ?? y.answer ?? '');
    };
    if (q.type === 'Fill in the blank') {
      const pa = a.picks || [];
      const pb = b.picks || [];
      if (pa.length !== pb.length) return false;
      const mapB = new Map(pb.map((x, i) => [x.blankNumber || i + 1, x]));
      return pa.every((x, i) => {
        const key = x.blankNumber || i + 1;
        const peer = mapB.get(key);
        return peer && sameChoice(x, peer);
      });
    }
    if (q.type === 'Match') {
      const pa = a.pairs || [];
      const pb = b.pairs || [];
      if (pa.length !== pb.length) return false;
      const mapB = new Map(pb.map((x) => [x.rowIndex != null ? `i:${x.rowIndex}` : `t:${norm(x.rowText)}`, x]));
      return pa.every((x) => {
        const key = x.rowIndex != null ? `i:${x.rowIndex}` : `t:${norm(x.rowText)}`;
        const peer = mapB.get(key);
        return peer && sameOpt(x.rowText, peer.rowText) && sameChoice(x, peer);
      });
    }
    if (q.type === 'Reorder') {
      const oa = a.orderNumbers || [];
      const ob = b.orderNumbers || [];
      if (oa.length !== ob.length) return false;
      return oa.every((v, i) => v === ob[i]);
    }
    return sameChoice(a, b);
  }

  function buildRetryPrompt(q, reason) {
    const raw = String(reason || '').trim();
    const isNoAnswer = /empty\s+answer|no\s+answer|timed?\s*out|timeout|aborted|no\s+response/i.test(raw);
    const cleanReason = truncateReason(raw || (isNoAnswer ? 'no answer received' : 'invalid format'));
    const header = isNoAnswer
      ? `Previous attempt returned no usable answer (${cleanReason}). Recheck carefully for THIS question only, then reply in ONE code block only. Do not add explanation, [1] citations, URLs, Source:, or follow-up text. Preserve quotes, symbols, and punctuation if they are part of the exact required answer text.`
      : `Previous reply was invalid (${cleanReason}). Recheck carefully for THIS question only, then reply in ONE code block only. Do not add explanation, [1] citations, URLs, Source:, or follow-up text. Preserve quotes, symbols, and punctuation if they are part of the exact required answer text.`;
    const lines = [
      header,
      `Format: ${buildFormatSpec(q)}`,
      `Type: ${q.type}`,
      `Q: ${q.question}`
    ];
    appendPromptLists(lines, q);
    if (q.type === 'Reorder') lines.push('Return one sequence only. Omit the original list and alternative sequences.');
    if (q.type === 'Fill in the blank') lines.push('Check each numbered slot in the completed sentence and return every label once.');
    return finishPrompt(lines, q);
  }

  function buildMasterPrompt() {
    return [
      'Quiz questions, one at a time. Answer each question independently.',
      'Reply with ONLY the accurate, correct answer in ONE plain-text code block.',
      'No reasoning, explanation, [1] citations, URLs, Source:, or follow-up text. Preserve quotes, symbols, and punctuation if they are part of the exact required answer text. Do not restate the question.',
      'Copy option/row text verbatim in the original script. Reorder: ASCII digits only.',
      '',
      'Examples:',
      '',
      '1) Multiple choice:',
      'Q: Capital of France?',
      'Options: Paris | London | Berlin | Rome',
      '```text',
      'Paris',
      '```',
      '',
      '2) True/False:',
      'Q: Water boils at 100°C at sea level.',
      'Options: True | False',
      '```text',
      'True',
      '```',
      '',
      '3) Fill in the blank:',
      'Q: ___1___ is the red planet and ___2___ is the largest.',
      'Options: Mars | Jupiter | Venus',
      '```text',
      'Blank 1: Mars',
      'Blank 2: Jupiter',
      '```',
      '',
      '4) Match:',
      'Rows: H2O | NaCl',
      'Options: Salt | Water',
      '```text',
      'H2O -> Water',
      'NaCl -> Salt',
      '```',
      '',
      '5) Reorder:',
      'Q: Arrange earliest to latest.',
      'Items: 1. Deploy | 2. Code | 3. Test',
      '```text',
      '2 -> 3 -> 1',
      '```',
      '',
      'Reply only: READY'
    ].join('\n');
  }

  function stripFenceInfo(rawInner, preserveFenceInfo) {
    if (preserveFenceInfo) return rawInner;
    const nlIdx = rawInner.indexOf('\n');
    if (nlIdx > 0) {
      const rest = rawInner.slice(nlIdx + 1);
      if (rest.trim() && FENCE_INFO_RE.test(rawInner.slice(0, nlIdx))) return rest;
    }
    return rawInner;
  }

  function scanCodeBlocks(text, preserveFenceInfo) {
    const blocks = [];
    let fenceCount = 0;
    if (text.indexOf('```') >= 0) {
      FENCE_RE.lastIndex = 0;
      let m;
      while ((m = FENCE_RE.exec(text)) !== null) {
        const innerRaw = m[2];
        const beforeChar = m.index > 0 ? text[m.index - 1] : '\n';
        const afterIdx = m.index + m[0].length;
        const afterChar = afterIdx < text.length ? text[afterIdx] : '\n';
        const isLineStart = beforeChar === '\n' || beforeChar === '\r';
        const isLineEnd = afterChar === '\n' || afterChar === '\r';
        // Skip only prose mentions like "use ```md```" — allow multiline blocks preceded by ":" or whitespace (e.g. "Here: ```\nParis\n``` done")
        if (!isLineStart && !isLineEnd && innerRaw.includes('\n') && !/[\s:]/.test(beforeChar)) continue;
        fenceCount++;
        const inner = stripFenceInfo(innerRaw, preserveFenceInfo).trim();
        if (inner) blocks.push(inner);
      }
    }
    return { blocks, fenceCount };
  }

  function stripCodeFence(raw, opts = {}) {
    const preserveOptionLabels = opts.preserveOptionLabels === true;
    const preserveFenceInfo = opts.preserveFenceInfo === true;
    let text = String(raw ?? '')
      .replace(ZERO_WIDTH_RE, '')
      .replace(/\r\n?/g, '\n')
      .trim();

    // 1. Prefer the LAST non-empty fenced code block (O(N) fast path for clean single-block replies).
    //    CommonMark info-string rule: strip first line ONLY when followed by non-empty content,
    //    so ```True```, ```1```, ```C++\n```, and ```\nJSON\nSQL\n``` are never eaten.
    const stripUnclosedFence = (src) => {
      const openIdx = src.lastIndexOf('```');
      if (openIdx < 0) return src;
      return stripFenceInfo(src.slice(openIdx + 3).replace(LEADING_BT_RE, ''), preserveFenceInfo).trim() || src;
    };
    const firstFence = text.indexOf('```');
    if (firstFence === 0 && text.endsWith('```')) {
      let openLen = 3;
      while (text.charCodeAt(openLen) === 96) openLen++;
      const closeFence = '`'.repeat(openLen);
      const closeIdx = text.indexOf(closeFence, openLen);
      if (closeIdx === text.length - openLen) {
        const inner = stripFenceInfo(text.slice(openLen, closeIdx), preserveFenceInfo).trim();
        return inner || '';
      }
    }
    const { blocks, fenceCount } = firstFence >= 0 ? scanCodeBlocks(text, preserveFenceInfo) : { blocks: [], fenceCount: 0 };
    if (blocks.length) {
      text = blocks[blocks.length - 1];
    } else if (fenceCount > 0) {
      FENCE_RE.lastIndex = 0;
      const outside = text.replace(FENCE_RE, '').trim();
      if (!outside) return '';
      text = stripUnclosedFence(outside);
    } else if (firstFence >= 0) {
      text = stripUnclosedFence(text);
    }

    // 2. Strip stacked UI/language labels ONLY on unfenced fallback text
    //    (preserves real CS/IT quiz answers like "JSON", "SQL", "Copy", "Download" inside code blocks!)
    if (blocks.length === 0) {
      const leadRe = preserveOptionLabels ? MIN_LEADING_NOISE_RE : LEADING_NOISE_RE;
      const trailRe = preserveOptionLabels ? MIN_TRAILING_NOISE_RE : TRAILING_NOISE_RE;
      while (leadRe.test(text)) {
        text = text.replace(leadRe, '').trim();
      }
      while (trailRe.test(text)) {
        text = text.replace(trailRe, '').trim();
      }
    }

    return text;
  }

  function stripQuotesAndStyle(s) {
    if (!s) return '';
    let t = String(s).trim();
    if (t.length < 2) return t;
    let changed = true;
    while (changed && t.length >= 2) {
      changed = false;
      for (const [l, r] of QUOTE_STYLE_PAIRS) {
        if (t.startsWith(l) && t.endsWith(r) && t.length > l.length + r.length) {
          t = t.slice(l.length, t.length - r.length).trim();
          changed = true;
        }
      }
    }
    return t;
  }

  const CITATION_MD_LINK_RE = /\s*\[\[?\d+(?:\s*[,–—-]\s*\d+)*\]?\]\(https?:\/\/[^)]+\)/gi;
  const CITATION_PAREN_LINK_RE = /\s*\(\s*\[[^\]]+\]\(https?:\/\/[^)]+\)\s*\)/gi;
  const CITATION_SUPERSCRIPT_RE = /(?:(?<=[\s.,;:!?"'”’)\]])[¹²³⁴⁵⁶⁷⁸⁹⁰]+|(?<!\b(?:meters?|metres?|feet|foot|inch(?:es)?|grams?|secs?|seconds?|hrs?|hours?|mins?|minutes?|liters?|litres?|deg(?:rees?)?|units?|sin|cos|tan|cot|csc|sec|log|rad|mols?|cals?|ohms?|watts?|volts?|joules?|bytes?|bits?|pixels?|m|cm|mm|km|ft|yd|mi|oz|lb|kg|gm|g|s))(?<=[\p{L}\p{M}]{3})[¹²³⁴⁵⁶⁷⁸⁹⁰]+|[†‡]+)$/iu;
  const CITATION_BRACKET_RE = /\s*\[\s*\d+(?:\s*[,–—-]\s*\d+)*\s*\]/g;
  const SOURCE_PIPE_RE = /\s*\|\s*(?:source|ref(?:erence)?|cite)\s*:.*$/i;
  const SOURCE_PAREN_RE = /\s*\(\s*(?:source\s*:.*|[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[^\s)]*)?)\s*\)\s*$/i;
  const INLINE_URL_RE = /\s*https?:\/\/\S+/gi;
  const TRAILING_PROSE_NOISE_RE = /^(?:(?:sources?|references?|explanation|note|reasoning|why)(?=\s*[:\-–—]|$)|would\s+you\s+like\b|let\s+me\s+know\b|do\s+you\s+want\b|learn\s+more\b|use\s+code\s+with\s+caution\b|\d+\s+sites?\b)/i;

  function stripCitationsAndTrailingNoise(s) {
    let t = String(s ?? '').trim();
    if (!t) return '';
    t = t
      .replace(SOURCE_PIPE_RE, '')
      .replace(CITATION_MD_LINK_RE, '')
      .replace(CITATION_PAREN_LINK_RE, '')
      .replace(INLINE_URL_RE, '')
      .replace(CITATION_BRACKET_RE, '')
      .replace(SOURCE_PAREN_RE, '')
      .replace(CITATION_SUPERSCRIPT_RE, '')
      .trim();
    return t;
  }

  function filterNoiseLines(lines) {
    const kept = [];
    for (const line of lines) {
      const t = line.trim();
      if (!t) continue;
      if (kept.length > 0 && TRAILING_PROSE_NOISE_RE.test(t)) break;
      if (TRAILING_PROSE_NOISE_RE.test(t)) continue;
      kept.push(t);
    }
    return kept.length ? kept : lines.map((l) => l.trim()).filter(Boolean);
  }

  function stripTrailingPunct(s) {
    return String(s ?? '').trim().replace(/[.,;:।]+$/g, '').trim();
  }

  function extractCodeBlocks(raw, opts = {}) {
    const text = String(raw ?? '')
      .replace(ZERO_WIDTH_RE, '')
      .replace(/\r\n?/g, '\n')
      .trim();
    return scanCodeBlocks(text, opts.preserveFenceInfo === true).blocks;
  }

  const ANSWER_LABEL_EN_RE = /^(?:(\*{1,2}|__))?(?:here(?:'s|\s+is)\s+(?:the\s+(?:correct\s+)?)?(?:final\s+)?answer|the\s+(?:correct\s+|final\s+)?answer\s+is|final\s+answer|correct\s+answer|answer|ans)(?:[ \t]*[:=\-–—][ \t]*\1[ \t]*|\1[ \t]*[:=\-–—][ \t]*|\1[ \t]+|[ \t]+)(?!$)/i;
  const ANSWER_LABEL_INDIC_RE = /^(?:(\*{1,2}|__))?(?:સાચો\s+જવાબ|સહી\s+જવાબ|અંતિમ\s+જવાબ|જવાબ|सही\s+उत्तर|अंतिम\s+उत्तर|उत्तर|जवाब)(?:[ \t]*[:=\-–—][ \t]*\1[ \t]*|\1[ \t]*[:=\-–—][ \t]*)(?!$)/u;
  const OPTION_WORD_PREFIX_RE = /^(?:option|choice|વિકલ્પ|विकल्प)\s*(?:[1-9]\d*|[a-h])\s*[:.)\-–—]?\s+/iu;

  function stripAnswerPrefixes(line) {
    let t = String(line ?? '').trim();
    let labelStripped = false;
    for (let pass = 0; pass < 3; pass++) {
      const prev = t;
      if (pass === 0) t = t.replace(/^>\s+/, '');
      if (!labelStripped) {
        let afterLabel = t.replace(ANSWER_LABEL_EN_RE, '');
        if (afterLabel === t && NON_ASCII_RE.test(t)) {
          afterLabel = t.replace(ANSWER_LABEL_INDIC_RE, '');
        }
        if (afterLabel !== t) {
          t = afterLabel;
          labelStripped = true;
        }
      }
      // Convert leading Indic digits only for numeric prefix stripping
      const numLead = NON_ASCII_RE.test(t)
        ? t.replace(/^((?:option|choice|વિકલ્પ|विकल्प)\s*|[\[(]\s*)?([૦-૯०-९]+)/iu, (_, pre, d) => `${pre || ''}${toAsciiDigits(d)}`)
        : t;
      const stripped = numLead
        .replace(OPTION_WORD_PREFIX_RE, '')
        .replace(/^(?:[-–—](?!\s*(?:[\d૦-૯०-९\p{N}]+|\.\d+)(?![.)]\s))|[*•▪▸◦·]|\(\s*(?:[1-9]\d*|[a-h])\s*\)|\[\s*(?:[1-9]\d*|[a-h])\s*\]|(?:[1-9]\d*|[a-h])\s*[.)])\s+/iu, '')
        .trim();
      t = stripped === numLead.trim() ? t.trim() : stripped;
      if (t === prev) break;
    }
    return t;
  }

  function hasNegation(s) {
    if (!s) return false;
    const str = String(s);
    const hasNonAscii = NON_ASCII_RE.test(str);
    const c = hasNonAscii
      ? str.normalize('NFC').replace(ZERO_WIDTH_RE, '').toLowerCase().replace(/[\u2018\u2019]/g, "'")
      : str.toLowerCase();
    return EN_NEG_RE.test(c) || (hasNonAscii && INDIC_NEG_RE.test(c));
  }

  // Fuzzy matching must not collapse "not false" into "false".
  function negationCount(s) {
    const str = String(s || '').normalize('NFC').replace(ZERO_WIDTH_RE, '').toLowerCase().replace(/[\u2018\u2019]/g, "'");
    return (str.match(EN_NEG_GLOBAL_RE) || []).length +
      (NON_ASCII_RE.test(str) ? (str.match(INDIC_NEG_GLOBAL_RE) || []).length : 0);
  }

  // Test negations on lowercased text (preserving contractions & Indic words with Unicode boundaries)
  function hasNegationMismatch(a, b) {
    return hasNegation(a) !== hasNegation(b);
  }

  function findLiteralMatchIndex(targetText, options, usedIndices) {
    const used = usedIndices || new Set();
    const list = (options || []).map((o) => String(o ?? '').trim());
    const rawOrig = String(targetText ?? '').trim();
    if (!rawOrig || !list.length) return -1;

    for (let i = 0; i < list.length; i++) {
      if (!used.has(i) && list[i] === rawOrig) return i;
    }
    const rawOrigLower = rawOrig.toLowerCase();
    for (let i = 0; i < list.length; i++) {
      if (!used.has(i) && list[i].toLowerCase() === rawOrigLower) return i;
    }
    const rawUnquoted = stripQuotesAndStyle(rawOrig);
    if (rawUnquoted !== rawOrig) {
      for (let i = 0; i < list.length; i++) {
        if (!used.has(i) && list[i] === rawUnquoted) return i;
      }
      const rawUnqLower = rawUnquoted.toLowerCase();
      for (let i = 0; i < list.length; i++) {
        if (!used.has(i) && list[i].toLowerCase() === rawUnqLower) return i;
      }
    }
    const rn = norm(rawUnquoted);
    if (rn) {
      for (let i = 0; i < list.length; i++) {
        if (!used.has(i) && norm(list[i]) === rn && !hasNegationMismatch(rawUnquoted, list[i]) && sameSymbols(rawUnquoted, list[i])) {
          return i;
        }
      }
    }
    return -1;
  }

  function findExactMatchIndex(targetText, options, usedIndices) {
    const used = usedIndices || new Set();
    const lit = findLiteralMatchIndex(targetText, options, used);
    if (lit >= 0) return lit;

    const list = (options || []).map((o) => String(o ?? '').trim());
    const rawOrig = String(targetText ?? '').trim();
    if (!rawOrig || !list.length) return -1;

    const rawTrimmedPunct = stripTrailingPunct(rawOrig);
    const rawUnquoted = stripQuotesAndStyle(rawTrimmedPunct || rawOrig);
    const rawDeCited = stripQuotesAndStyle(stripTrailingPunct(stripCitationsAndTrailingNoise(rawUnquoted)));
    const signBase = rawUnquoted;
    const signCompact = signBase.replace(/[\u2212\u2013]/g, '-').replace(/^([+\-])\s+(?=\d)/, '$1');
    if (signCompact !== signBase) {
      const signNorm = norm(signCompact);
      if (signNorm) {
        for (let i = 0; i < list.length; i++) {
          if (!used.has(i) && norm(list[i]) === signNorm && !hasNegationMismatch(signCompact, list[i]) && sameSymbols(signCompact, list[i])) {
            return i;
          }
        }
      }
    }
    const noPref = stripAnswerPrefixes(rawUnquoted);
    if (noPref && noPref !== rawUnquoted) {
      const lit = findLiteralMatchIndex(noPref, list, used);
      if (lit >= 0) return lit;
    }
    const rawClean = stripQuotesAndStyle(noPref);
    if (rawClean && rawClean !== rawUnquoted && rawClean !== noPref) {
      const hit = findLiteralMatchIndex(rawClean, list, used);
      if (hit >= 0) return hit;
    }
    if (rawDeCited && rawDeCited !== rawOrig && rawDeCited !== rawUnquoted && rawDeCited !== rawClean) {
      const hit = findLiteralMatchIndex(rawDeCited, list, used);
      if (hit >= 0) return hit;
      const deCitedClean = stripQuotesAndStyle(stripAnswerPrefixes(rawDeCited));
      if (deCitedClean && deCitedClean !== rawDeCited) {
        return findLiteralMatchIndex(deCitedClean, list, used);
      }
    }
    return -1;
  }

  function matchesAnyUsedExact(targetText, options, usedIndices) {
    if (!usedIndices || usedIndices.size === 0) return false;
    const inverse = new Set();
    for (let i = 0; i < (options || []).length; i++) {
      if (!usedIndices.has(i)) inverse.add(i);
    }
    return findExactMatchIndex(targetText, options, inverse) >= 0;
  }

  function findBestOptionIndex(targetText, options, usedIndices, opts = {}) {
    const allowIndexFallback = opts.allowIndexFallback !== false;
    const used = usedIndices || new Set();
    const list = (options || []).map((o) => String(o ?? '').trim());
    if (!list.length) return -1;

    const rawOrig = String(targetText ?? '').trim();
    if (!rawOrig) return -1;

    // 1. Exact raw match (case-sensitive then case-insensitive, keeping +, #, -, ., <, >)
    for (let i = 0; i < list.length; i++) {
      if (!used.has(i) && list[i] === rawOrig) return i;
    }
    const rawOrigLower = rawOrig.toLowerCase();
    for (let i = 0; i < list.length; i++) {
      if (!used.has(i) && list[i].toLowerCase() === rawOrigLower) return i;
    }

    const rawTrimmedPunct = stripTrailingPunct(rawOrig);
    const rawUnquoted = stripQuotesAndStyle(rawTrimmedPunct || rawOrig);
    for (let i = 0; i < list.length; i++) {
      if (!used.has(i) && list[i] === rawUnquoted) return i;
    }
    const rawLower = rawUnquoted.toLowerCase();
    for (let i = 0; i < list.length; i++) {
      if (!used.has(i) && list[i].toLowerCase() === rawLower) return i;
    }

    // Check sign-collapsed match before bullet prefix stripping (prevents "- 5" / "- .5" / "- ½" -> positive!)
    const signCompact = rawUnquoted
      .replace(/[\u2212\u2013]/g, '-')
      .replace(/^([+\-])\s+(?=[\d.\p{N}])/u, '$1')
      .replace(/^([+\-])\.(?=\d)/, '$10.');
    if (signCompact !== rawUnquoted) {
      const signCompactLower = signCompact.toLowerCase();
      for (let i = 0; i < list.length; i++) {
        if (!used.has(i) && list[i].toLowerCase() === signCompactLower) return i;
      }
      const signNorm = norm(signCompact);
      if (signNorm) {
        for (let i = 0; i < list.length; i++) {
          if (!used.has(i) && norm(list[i]) === signNorm && !hasNegationMismatch(signCompact, list[i]) && sameSymbols(signCompact, list[i])) {
            return i;
          }
        }
      }
    }

    // If the entire input is an index reference with trailing citation (e.g. "Option 2 [1]"), strip citations first!
    const citedRefBase = stripCitationsAndTrailingNoise(rawUnquoted);
    if (allowIndexFallback && citedRefBase && citedRefBase !== rawUnquoted && /^(?:(?:option|choice)\s*#?\s*|#\s*)(?:[1-9]\d*|[A-H])(?:\s*[.):])?$/i.test(toAsciiDigits(citedRefBase))) {
      const refIdx = findBestOptionIndex(citedRefBase, list, used, { allowIndexFallback: true });
      if (refIdx >= 0) return refIdx;
    }

    const noPref = stripAnswerPrefixes(rawUnquoted);
    if (noPref && noPref !== rawUnquoted) {
      const literalNoPref = findLiteralMatchIndex(noPref, list, used);
      if (literalNoPref >= 0) return literalNoPref;
    }
    const rawPrefStripped = stripQuotesAndStyle(noPref);
    if (rawPrefStripped !== rawUnquoted && rawPrefStripped !== noPref) {
      const literal = findLiteralMatchIndex(rawPrefStripped, list, used);
      if (literal >= 0) return literal;
    }
    // Strip inline [1] citations / Source: / URLs (keeping superscript unit exponents if they literally match an option!)
    const noBracketUrl = stripQuotesAndStyle(stripTrailingPunct(
      rawPrefStripped.replace(SOURCE_PIPE_RE, '').replace(CITATION_MD_LINK_RE, '').replace(CITATION_PAREN_LINK_RE, '').replace(INLINE_URL_RE, '').replace(CITATION_BRACKET_RE, '').replace(SOURCE_PAREN_RE, '').trim()
    ));
    if (noBracketUrl && noBracketUrl !== rawPrefStripped) {
      const litNoBracket = findLiteralMatchIndex(noBracketUrl, list, used);
      if (litNoBracket >= 0) return litNoBracket;
    }
    const rawDeCited = stripQuotesAndStyle(stripTrailingPunct(stripCitationsAndTrailingNoise(rawPrefStripped)));
    const raw = (rawDeCited && rawDeCited !== rawPrefStripped) ? rawDeCited : rawPrefStripped;
    if (raw !== rawPrefStripped) {
      const litDeCited = findLiteralMatchIndex(raw, list, used);
      if (litDeCited >= 0) return litDeCited;
    }
    const wantedNorm = norm(raw);

    // Precompute option metadata once for steps 2-5
    const meta = list.map((o) => {
      const sym = symbolSignature(o);
      return {
        norm: norm(o),
        sym,
        opSym: operatorSignature(sym),
        neg: hasNegation(o),
        numSep: numSepSig(o),
        digits: digitSig(o),
        words: null
      };
    });
    const wantedSym = symbolSignature(raw);
    const wantedOpSym = operatorSignature(wantedSym);
    const wantedNumSep = numSepSig(raw);
    const wantedDigits = digitSig(raw);
    const wantedNeg = hasNegation(raw);
    const wantedNegCount = wantedNeg ? negationCount(raw) : 0;

    // 2. Exact normalized match (preserving combining marks, negation, and symbol/sign parity!)
    if (wantedNorm) {
      for (let i = 0; i < list.length; i++) {
        if (!used.has(i) && meta[i].norm === wantedNorm && meta[i].neg === wantedNeg && meta[i].sym === wantedSym) {
          return i;
        }
      }
    }

    // 3. Safe numeric / letter index reference (disabled for Fill word-bank chips)
    if (allowIndexFallback) {
      const rawAscii = toAsciiDigits(raw || rawUnquoted);
      const kwNum = rawAscii.match(/^(?:(?:option|choice)\s*#?\s*|#\s*)([1-9]\d*)(?:\s*[.):])?$/i);
      if (kwNum) {
        const idx = Number(kwNum[1]) - 1;
        if (idx >= 0 && idx < list.length && !used.has(idx)) return idx;
      }
      const parenNum = rawAscii.match(/^(?:\(\s*([1-9]\d*)\s*\)|\[\s*([1-9]\d*)\s*\]|([1-9]\d*)\s*[.):])$/);
      if (parenNum) {
        const numStr = parenNum[1] || parenNum[2] || parenNum[3];
        if (!meta.some((m) => m.norm === norm(numStr))) {
          const idx = Number(numStr) - 1;
          if (idx >= 0 && idx < list.length && !used.has(idx)) return idx;
        }
      }
      const kwLetter = rawAscii.match(/^(?:option|choice)\s*([A-H])(?:\s*[.):])?$/i);
      if (kwLetter) {
        const idx = kwLetter[1].toUpperCase().charCodeAt(0) - 65;
        if (idx >= 0 && idx < list.length && !used.has(idx)) return idx;
      }
      const parenLetter = rawAscii.match(/^(?:\(\s*([A-H])\s*\)|\[\s*([A-H])\s*\]|([A-H])\s*[.):])$/i);
      if (parenLetter) {
        const ltr = parenLetter[1] || parenLetter[2] || parenLetter[3];
        if (!meta.some((m) => m.norm === norm(ltr))) {
          const idx = ltr.toUpperCase().charCodeAt(0) - 65;
          if (idx >= 0 && idx < list.length && !used.has(idx)) return idx;
        }
      }
      const bareNum = rawAscii.match(/^([1-9]\d*)$/);
      if (bareNum && !meta.some((m) => m.norm === norm(bareNum[1]))) {
        const idx = Number(bareNum[1]) - 1;
        if (idx >= 0 && idx < list.length && !used.has(idx)) return idx;
      }
      const bareLetter = rawAscii.match(/^([A-H])$/i);
      if (bareLetter && !meta.some((m) => m.norm === norm(bareLetter[1]))) {
        const idx = bareLetter[1].toUpperCase().charCodeAt(0) - 65;
        if (idx >= 0 && idx < list.length && !used.has(idx)) return idx;
      }
    }

    if (!wantedNorm) return -1;

    // 4. Word-boundary, negation-safe & operator-symbol-safe containment match
    let bestIdx = -1;
    let bestScore = 0;
    let secondBestScore = 0;
    const isShort = wantedNorm.length <= 4;
    const wantWords = new Set(wantedNorm.split(' ').filter(Boolean));
    const wantWordsArr = [...wantWords];
    for (let i = 0; i < list.length; i++) {
      if (used.has(i)) continue;
      const optNorm = meta[i].norm;
      if (!optNorm) continue;
      if (meta[i].neg !== wantedNeg) continue;
      if (wantedNeg && negationCount(list[i]) !== wantedNegCount) continue;
      if (meta[i].digits !== wantedDigits) continue;
      if (isShort ? meta[i].sym !== wantedSym : (meta[i].opSym !== wantedOpSym || meta[i].numSep !== wantedNumSep)) continue;

      const optWords = meta[i].words || (meta[i].words = new Set(optNorm.split(' ').filter(Boolean)));
      const subOk =
        (optNorm.includes(wantedNorm) && wantWordsArr.length > 0 && wantWordsArr.every((w) => optWords.has(w))) ||
        (wantedNorm.includes(optNorm) && optWords.size > 0 && [...optWords].every((w) => wantWords.has(w)));

      if (subOk) {
        const ratio = Math.min(optNorm.length, wantedNorm.length) / Math.max(optNorm.length, wantedNorm.length);
        const minRatio = isShort ? 0.70 : 0.45;
        if (ratio >= minRatio) {
          if (ratio > bestScore + 1e-9) {
            secondBestScore = bestScore;
            bestScore = ratio;
            bestIdx = i;
          } else if (ratio > secondBestScore) {
            secondBestScore = ratio;
          }
        }
      }
    }
    const subAmbiguous = bestIdx >= 0 && secondBestScore > 0 && (bestScore - secondBestScore) < 0.05;
    if (bestIdx >= 0 && !subAmbiguous) return bestIdx;
    if (subAmbiguous) return -1;

    // 5. Fallback: token overlap (reset score cleanly; reject ambiguous exact ties!)
    bestIdx = -1;
    bestScore = 0;
    let tied = false;
    for (let i = 0; i < list.length; i++) {
      if (used.has(i)) continue;
      const optNorm = meta[i].norm;
      if (!optNorm || meta[i].neg !== wantedNeg || meta[i].digits !== wantedDigits) continue;
      if (wantedNeg && negationCount(list[i]) !== wantedNegCount) continue;
      if (isShort ? meta[i].sym !== wantedSym : (meta[i].opSym !== wantedOpSym || meta[i].numSep !== wantedNumSep)) continue;
      const optTokens = meta[i].words || (meta[i].words = new Set(optNorm.split(' ').filter(Boolean)));
      let overlap = 0;
      wantWords.forEach((t) => { if (optTokens.has(t)) overlap++; });
      const score = overlap / Math.sqrt((wantWords.size || 1) * (optTokens.size || 1));
      if (score >= 0.55) {
        if (score > bestScore + 1e-9) {
          bestScore = score;
          bestIdx = i;
          tied = false;
        } else if (Math.abs(score - bestScore) <= 1e-9) {
          tied = true;
        }
      }
    }
    return bestIdx >= 0 && !tied ? bestIdx : -1;
  }

  const FUZZY_MIN_TOKEN_OVERLAP = 0.45;
  const FUZZY_MIN_SUBSTR_LEN = 4;
  const FUZZY_MIN_SUBSTR_COVER = 0.40;
  const FUZZY_SUBSTR_BONUS = 0.15;
  const FUZZY_AMBIGUITY_MARGIN = 0.05;

  function computeFuzzySimilarity(wantNorm, wantTokens, optNorm, optTokens) {
    if (!wantNorm || !optNorm) return 0;

    let tokenOverlap = 0;
    if (wantTokens.size && optTokens.size) {
      let common = 0;
      wantTokens.forEach((t) => { if (optTokens.has(t)) common++; });
      if (common > 0) {
        tokenOverlap = common / Math.sqrt(wantTokens.size * optTokens.size);
      }
    }

    const minLen = Math.min(wantNorm.length, optNorm.length);
    const maxLen = Math.max(wantNorm.length, optNorm.length);
    let substrQualifies = false;
    let substrBonus = 0;
    if (minLen >= FUZZY_MIN_SUBSTR_LEN && (optNorm.includes(wantNorm) || wantNorm.includes(optNorm))) {
      const shorterCover = 1.0;
      const longerCover = minLen / maxLen;
      if (shorterCover >= FUZZY_MIN_SUBSTR_COVER) {
        substrQualifies = true;
        substrBonus = FUZZY_SUBSTR_BONUS + 0.35 * longerCover;
      }
    }

    if (tokenOverlap < FUZZY_MIN_TOKEN_OVERLAP && !substrQualifies) return 0;
    return tokenOverlap + substrBonus;
  }

  function findFuzzyMatchIndex(targetText, candidates, usedIndices) {
    const used = usedIndices || new Set();
    const list = (candidates || []).map((o) => String(o ?? '').trim());
    if (!list.length) return -1;

    const rawOrig = String(targetText ?? '').trim();
    if (!rawOrig) return -1;
    const rawClean = stripQuotesAndStyle(stripTrailingPunct(stripCitationsAndTrailingNoise(stripAnswerPrefixes(stripQuotesAndStyle(rawOrig)))));
    const want = rawClean || rawOrig;
    const wantNorm = norm(want);
    if (!wantNorm) return -1;

    const wantTokens = new Set(wantNorm.split(' ').filter(Boolean));
    const wantNeg = hasNegation(want);
    const wantNegCount = wantNeg ? negationCount(want) : 0;
    const wantDigits = digitSig(want);
    const wantSym = symbolSignature(want);
    const wantOpSym = operatorSignature(wantSym);
    const wantNumSep = numSepSig(want);
    const isShort = wantNorm.length <= 4;

    let bestIdx = -1;
    let bestScore = 0;
    let runnerUpScore = 0;

    for (let i = 0; i < list.length; i++) {
      if (used.has(i)) continue;
      const opt = list[i];
      if (!opt) continue;
      const optNorm = norm(opt);
      if (!optNorm) continue;
      if (hasNegation(opt) !== wantNeg) continue;
      if (wantNeg && negationCount(opt) !== wantNegCount) continue;
      if (digitSig(opt) !== wantDigits) continue;
      const optSym = symbolSignature(opt);
      if (isShort ? optSym !== wantSym : (operatorSignature(optSym) !== wantOpSym || numSepSig(opt) !== wantNumSep)) continue;

      const optTokens = new Set(optNorm.split(' ').filter(Boolean));
      const score = computeFuzzySimilarity(wantNorm, wantTokens, optNorm, optTokens);
      if (score <= 0) continue;

      if (score > bestScore) {
        runnerUpScore = bestScore;
        bestScore = score;
        bestIdx = i;
      } else if (score > runnerUpScore) {
        runnerUpScore = score;
      }
    }

    if (bestIdx < 0) return -1;
    if (runnerUpScore > 0 && bestScore - runnerUpScore < FUZZY_AMBIGUITY_MARGIN) return -1;
    return bestIdx;
  }

  function splitCommaSafe(line) {
    // Protect both Indian (1,27,500) and Western (1,000,000) tight digit grouping,
    // while always splitting on semicolons or commas touched by whitespace.
    return String(line || '')
      .split(/\s*;\s*|(?<!\d)\s*,\s*|,\s+|\s+,|,(?!(?:\d{2},|\d{3},)*\d{3}(?!\d))/)
      .map((s) => s.trim())
      .filter(Boolean);
  }

  function splitByKnownOptions(line, options, expectedCount, allowReuse = options.length < expectedCount) {
    const clean = toAsciiDigits(String(line || '').normalize('NFC').trim());
    if (!clean || !Array.isArray(options) || !options.length || expectedCount < 2) return null;
    // Build option list ordered longest-first; memoize dead (pos, used) states to prevent O(k!) backtracking
    const indexed = options
      .map((opt, idx) => {
        const text = toAsciiDigits(String(opt ?? '').normalize('NFC').trim());
        return { text, lower: text.toLowerCase(), idx };
      })
      .filter((o) => o.text.length > 0)
      .sort((a, b) => b.text.length - a.text.length);

    const dead = new Set();
    const used = new Set();
    const acc = [];
    const useMask = options.length <= 30;

    function solve(pos, mask) {
      while (pos < clean.length && /[\s,;]/.test(clean[pos])) pos++;
      if (pos === clean.length) return acc.length === expectedCount ? acc.slice() : null;
      if (acc.length >= expectedCount) return null;
      const key = allowReuse ? `${pos}:${acc.length}` : (useMask ? `${pos}:${mask}` : `${pos}:${[...used].sort((a, b) => a - b).join(',')}`);
      if (dead.has(key)) return null;
      const triedLower = new Set();
      for (const opt of indexed) {
        if ((!allowReuse && used.has(opt.idx)) || triedLower.has(opt.lower)) continue;
        const slice = clean.slice(pos, pos + opt.text.length);
        if (slice.toLowerCase() === opt.lower) {
          const nextPos = pos + opt.text.length;
          if (nextPos === clean.length || /^[\s,;]/.test(clean[nextPos])) {
            triedLower.add(opt.lower);
            if (!allowReuse) used.add(opt.idx);
            acc.push(slice);
            const res = solve(nextPos, (!allowReuse && useMask) ? (mask | (1 << opt.idx)) : 0);
            if (res) return res;
            acc.pop();
            if (!allowReuse) used.delete(opt.idx);
          }
        }
      }
      dead.add(key);
      return null;
    }
    return solve(0, 0);
  }

  function splitWithSeps(line, sepCaptureRe) {
    const parts = line.split(sepCaptureRe);
    const tokens = [];
    const seps = [];
    for (let i = 0; i < parts.length; i++) {
      if (i % 2 === 0) tokens.push(parts[i]);
      else seps.push(parts[i]);
    }
    return { tokens, seps };
  }

  function joinRange(tokens, seps, start, end) {
    let out = tokens[start];
    for (let i = start; i < end - 1; i++) {
      out += seps[i] + tokens[i + 1];
    }
    return out;
  }

  function parseAnswerCore(q, cleaned, strictAuto) {
    if (!cleaned) throw new Error('Empty answer received.');

    if (q.type === 'Multiple choice' || q.type === 'True/False') {
      const lines = filterNoiseLines(cleaned.split(/\n/));
      const opts = q.options || [];
      if (!opts.length) throw new Error('No options available for question.');

      // A prefixed multi-line match can swallow "Option A\nBlue". Only a
      // literal whole option should bypass the Auto conflict check there.
      const refs = strictAuto && lines.length > 1 ? lines.map(line => {
        const ref = stripQuotesAndStyle(stripAnswerPrefixes(stripQuotesAndStyle(line)));
        const label = ref.replace(/^(?:option|choice)\s+/i, '').replace(/^\(([^()]+)\)$|^\[([^\[\]]+)\]$/, '$1$2').trim();
        const match = label.match(/^(?:#?\s*([1-9]\d*)|([A-H]))(?:\s*[.):])?$/i);
        if (!match) return -1;
        const index = match[1] ? Number(match[1]) - 1 : match[2].toUpperCase().charCodeAt(0) - 65;
        return index < opts.length ? index : -1;
      }) : null;
      if (cleaned.includes('\n')) {
        const fullExact = refs?.some(index => index >= 0) ? findLiteralMatchIndex(cleaned, opts) : findExactMatchIndex(cleaned, opts);
        if (fullExact >= 0) return { type: 'pick', optionIndex: fullExact, optionText: opts[fullExact] };
      }

      const parseExplicitLabel = (rawLine) => {
        const line = String(rawLine || '').trim().replace(/^[-*•]\s+/, '');
        const m = line.match(/^(?:option|choice)\s+([1-9]\d*|[A-Ha-h])\s*[:.)\-]\s*([\s\S]+)$/i)
          || line.match(/^\(([A-Ha-h])\)\s+([\s\S]+)$/)
          || line.match(/^\[([A-Ha-h])\]\s+([\s\S]+)$/)
          || line.match(/^([A-Ha-h])[).]\s+([\s\S]+)$/)
          || line.match(/^([1-9]\d*)[).]\s+([\s\S]+)$/);
        if (!m) return null;
        const lbl = m[1];
        const tail = m[2].trim();
        if (!tail) return null;
        const labelIdx = /^\d+$/.test(lbl)
          ? Number(lbl) - 1
          : lbl.toUpperCase().charCodeAt(0) - 65;
        if (labelIdx < 0 || labelIdx >= opts.length) return null;
        return { labelIdx, tail };
      };
      const assertNoLabelConflict = (line) => {
        if (findLiteralMatchIndex(line, opts) >= 0) return;
        const labeled = parseExplicitLabel(line);
        if (!labeled) return;
        const tailIdx = findBestOptionIndex(labeled.tail, opts, new Set(), { allowIndexFallback: false });
        if (tailIdx >= 0 && tailIdx !== labeled.labelIdx) {
          throw Object.assign(new Error('Conflicting label and answer text. Return only one option.'), { conflicting: true });
        }
      };

      // Never choose between two different explicit answers in a single reply.
      let exact = -1;
      for (let i = lines.length - 1; i >= 0; i--) {
        let line = lines[i];
        // Remove just the answer prefix. stripAnswerPrefixes also removes
        // the option label whose index we need to check against the text.
        if (strictAuto && ANSWER_LABEL_EN_RE.test(line) && findLiteralMatchIndex(line, opts) < 0) {
          line = line.replace(ANSWER_LABEL_EN_RE, '');
        }
        let idx = findExactMatchIndex(line, opts);
        if (idx < 0 && refs) idx = refs[i];
        if (idx < 0) continue;
        assertNoLabelConflict(line);
        if (exact >= 0 && exact !== idx) {
          throw Object.assign(new Error('Conflicting answers. Return only one option.'), { conflicting: true });
        }
        exact = idx;
      }
      if (exact >= 0) return { type: 'pick', optionIndex: exact, optionText: opts[exact] };

      // Pass 2: fuzzy/index match preferring last line
      for (let i = lines.length - 1; i >= 0; i--) {
        const idx = findBestOptionIndex(lines[i], opts);
        if (idx >= 0) {
          assertNoLabelConflict(lines[i]);
          return { type: 'pick', optionIndex: idx, optionText: opts[idx] };
        }
      }
      if (q.type === 'True/False') {
        const tfMatches = [...cleaned.matchAll(/\b(?:statement|answer|claim|it)\s+is\s+(true|false|yes|no|right|wrong)\b/gi)];
        for (let i = tfMatches.length - 1; i >= 0; i--) {
          const m = tfMatches[i];
          const before = cleaned.slice(Math.max(0, m.index - 36), m.index);
          if (/(?:\bnot\b|\bnever\b|\bcannot\b|\bdon['’]t\b|\bdoesn['’]t\b|\bunlikely\b|\bfalse\s+that\b|\bnot\s+the\s+case\s+that\b)/i.test(before)) continue;
          const idx = findBestOptionIndex(m[1], opts, new Set(), { allowIndexFallback: false });
          if (idx >= 0) return { type: 'pick', optionIndex: idx, optionText: opts[idx] };
        }
        const trueIdx = findBestOptionIndex('True', opts, new Set(), { allowIndexFallback: false });
        const falseIdx = findBestOptionIndex('False', opts, new Set(), { allowIndexFallback: false });
        if (trueIdx >= 0 && falseIdx >= 0 && trueIdx !== falseIdx && !/\?\s*$/.test(cleaned.trim()) && !/\b(?:neither|nor|both)\b/i.test(cleaned)) {
          const leadTf = cleaned.trim().match(/^(?:answer\s*[:=\-–—]\s*)?(true|false)\s*(?:[—–:\-,;.]|\s+(?:because|since)\b)([\s\S]*)$/i);
          if (leadTf && !/\b(?:but|however|although|actually|wait|correction|rather|instead|neither|nor|both|true|false|yes|no|correct|incorrect|right|wrong)\b/i.test(leadTf[2])) {
            const idx = leadTf[1].toLowerCase() === 'true' ? trueIdx : falseIdx;
            return { type: 'pick', optionIndex: idx, optionText: opts[idx] };
          }
          const negTfMatches = [...cleaned.matchAll(/\b(?:statement|answer|claim|it|that|this)\s+is\s+not\s+(true|false)\b(?![\s,]*that\b)/gi)];
          if (negTfMatches.length === 1) {
            const m = negTfMatches[0];
            const before = cleaned.slice(Math.max(0, m.index - 36), m.index);
            const after = cleaned.slice(m.index + m[0].length);
            const wantFlip = m[1].toLowerCase() === 'true' ? 'false' : 'true';
            const hasOppVerdict = new RegExp(`\\b${wantFlip}\\b`, 'i').test(cleaned);
            const badBefore = /\b(?:not|never|cannot|don['’]t|doesn['’]t|neither|nor|hardly|unlikely|without|false\s+that|if|unless|whether|suppose|wrong\s+to\s+say)\b/i.test(before);
            const badAfter = /\b(?:but|however|although|actually|or|maybe|perhaps|possibly|true|false|yes|no|correct|incorrect|right|wrong)\b/i.test(after);
            if (!badBefore && !badAfter && !hasOppVerdict) {
              const idx = wantFlip === 'true' ? trueIdx : falseIdx;
              return { type: 'pick', optionIndex: idx, optionText: opts[idx] };
            }
          }
        }
        const indicTfMatches = [...cleaned.matchAll(/(?:વિધાન|જવાબ|કથન|कथन|उत्तर|जवाब).{0,16}?(સાચું|ખોટું|હા|ના|सही|गलत|हाँ|नहीं)/gu)];
        for (let i = indicTfMatches.length - 1; i >= 0; i--) {
          const m = indicTfMatches[i];
          const after = cleaned.slice(m.index + m[0].length, m.index + m[0].length + 10);
          if (/^\s*(?:નથી|नहीं)/.test(after)) continue;
          const idx = findBestOptionIndex(m[1], opts, new Set(), { allowIndexFallback: false });
          if (idx >= 0) return { type: 'pick', optionIndex: idx, optionText: opts[idx] };
        }
      }
      const lastLine = lines[lines.length - 1] || cleaned;
      throw new Error(`Could not match option: "${lastLine.slice(0, 80)}"`);
    }

    if (q.type === 'Fill in the blank') {
      const opts = q.options || [];
      if (!opts.length) throw new Error('No word options available for Fill in the blank.');
      const expected = Number(q.expectedBlankCount) || countBlanksInQuestion(q);
      let asciiClean = toAsciiDigits(cleaned);
      // Accept compact numbered rows without treating literal times, ratios or
      // decimal amounts as blank indices. Never renumber by response order.
      if (expected > 1 && asciiClean.includes('\n') && /^\s*(?:[-*•]\s*)?(?:_{2,}\s*)?\d/m.test(asciiClean)) {
        const rows = asciiClean.split('\n').map(line => line.trim()).filter(Boolean);
        const labels = rows.map(line => line.match(/^(?:[-*•]\s*)?(?:blank\s*|_{2,}\s*)?(\d+)\s*(?:->|=>|→|⇒|[:=)])\s*(.+)$/i));
        if (labels.length >= expected && labels.every(Boolean) &&
            !rows.some(line => findLiteralMatchIndex(line, opts) >= 0)) {
          asciiClean = labels.map(m => 'Blank ' + m[1] + ': ' + m[2]).join('\n');
        }
      }
      const blankMap = new Map();
      function recordBlank(n, value) {
        if (blankMap.has(n) && blankMap.get(n) !== value) {
          throw new Error('Conflicting answers for blank ' + n + '.');
        }
        blankMap.set(n, value);
      }

      // 1. Explicit "Blank N: value" (supports English/Gujarati/Hindi label, :, =, -, ->, →, "is", #N, (N))
      BLANK_LINE_RE.lastIndex = 0;
      let m;
      while ((m = BLANK_LINE_RE.exec(asciiClean)) !== null) {
        const n = Number(m[1]);
        const firstValLine = m[2].split(/\n/).map((l) => l.trim()).filter(Boolean)[0] || '';
        const noTrailStyle = (s) => {
          if (/^(\*\*|__).+\1$/.test(s)) return s;
          if (/^(__)[\s\S]*\1$/.test(s)) return s;
          return s.replace(/(?:\*{1,2}|__)$/, '').trim();
        };
        const cleanedVal = noTrailStyle(stripTrailingPunct(stripCitationsAndTrailingNoise(stripTrailingPunct(firstValLine))));
        const litCand = noTrailStyle(firstValLine.replace(/[,;\s]+$/, '').trim());
        const rawVal = findLiteralMatchIndex(litCand, opts) >= 0
          ? litCand
          : (cleanedVal || litCand).replace(/\s+\|$/, '');
        if (rawVal) recordBlank(n, rawVal);
      }

      // 2. Explicit numbered lines like "1. value", "- 2) value", "(1) value" (preserves explicit order;
      //    never strip "1. " if the whole line literally matches an option or if single-line has multiple markers!)
      if (!blankMap.size) {
        const nonEmpty = filterNoiseLines(asciiClean.split(/\n/));
        const multiSingleLine = expected > 1 && nonEmpty.length === 1
          && [...nonEmpty[0].matchAll(/(?:^|[,;]\s*)(?:[\[(]\s*\d+\s*[\])]|\d+\s*[:.)=\-])\s*/g)].length >= expected;
        let explicitCount = 0;
        if (!multiSingleLine) {
          for (const line of nonEmpty) {
            if (findLiteralMatchIndex(line, opts) >= 0) {
              blankMap.clear();
              explicitCount = 0;
              break;
            }
            const lm = line.match(/^(?:[-*•]\s*)?(?:[\[(]\s*(\d+)\s*[\])]|(\d+)\s*[.):=\-])\s+(.+)$/);
            if (lm) {
              const n = Number(lm[1] || lm[2]);
              const litVal = lm[3].trim();
              const rawVal = findLiteralMatchIndex(litVal, opts) >= 0
                ? litVal
                : (stripTrailingPunct(stripCitationsAndTrailingNoise(stripTrailingPunct(litVal))) || litVal);
              if (rawVal) {
                recordBlank(n, rawVal);
                explicitCount++;
              }
            }
          }
        }
        if (explicitCount === 0) blankMap.clear();
      }

      // 2b. Single-line numbered Fill pairs like "1: Paris, 2: Lyon" / "1: Paris; 2: Lyon"
      if (!blankMap.size && expected > 1 && !asciiClean.includes('\n') && findLiteralMatchIndex(asciiClean, opts) < 0) {
        const markerRe = /(?:^|[,;]\s*)(?:[\[(]\s*(\d+)\s*[\])]|(\d+)\s*[:.)=\-])\s*/g;
        const markers = [...asciiClean.matchAll(markerRe)];
        if (markers.length >= expected) {
          for (let i = 0; i < markers.length; i++) {
            const m = markers[i];
            const n = Number(m[1] || m[2]);
            const valStart = m.index + m[0].length;
            const valEnd = i + 1 < markers.length ? markers[i + 1].index : asciiClean.length;
            const rawChunk = asciiClean.slice(valStart, valEnd).replace(/[,;.\s]+$/, '').trim();
            const rawVal = findLiteralMatchIndex(rawChunk, opts) >= 0
              ? rawChunk
              : (stripTrailingPunct(stripCitationsAndTrailingNoise(stripTrailingPunct(rawChunk))) || rawChunk);
            if (rawVal) recordBlank(n, rawVal);
          }
        }
      }

      // 3. Plain line or comma-safe fallback (never split a single-blank option containing a comma!)
      if (!blankMap.size) {
        const lines = filterNoiseLines(asciiClean.split(/\n/));
        let parts;
        if (expected === 1 && lines.length === 1) {
          const single = lines[0];
          parts = [findLiteralMatchIndex(single, opts) >= 0 ? single : stripQuotesAndStyle(stripTrailingPunct(stripCitationsAndTrailingNoise(stripAnswerPrefixes(single))))];
        } else if (lines.length > 1) {
          parts = lines.map((l) => (findLiteralMatchIndex(l, opts) >= 0 ? l : stripQuotesAndStyle(stripTrailingPunct(stripCitationsAndTrailingNoise(stripAnswerPrefixes(l))))));
        } else {
          const oneLine = lines[0] || asciiClean;
          const commaParts = splitCommaSafe(oneLine).map((l) => (findLiteralMatchIndex(l, opts) >= 0 ? l : stripQuotesAndStyle(stripTrailingPunct(stripCitationsAndTrailingNoise(stripAnswerPrefixes(l))))));
          if (commaParts.length === expected && commaParts.every((p) => findExactMatchIndex(p, opts) >= 0)) {
            parts = commaParts;
          } else {
            const cleanOneLine = findLiteralMatchIndex(oneLine, opts) >= 0 ? oneLine : stripQuotesAndStyle(stripTrailingPunct(stripCitationsAndTrailingNoise(stripAnswerPrefixes(oneLine))));
            const knownParts = splitByKnownOptions(oneLine, opts, expected) || (cleanOneLine !== oneLine ? splitByKnownOptions(cleanOneLine, opts, expected) : null);
            parts = knownParts || commaParts;
          }
        }
        parts.filter(Boolean).forEach((val, idx) => blankMap.set(idx + 1, val));
      }

      const blanks = [...blankMap.entries()]
        .map(([n, value]) => ({ n, value }))
        .sort((a, b) => a.n - b.n);

      if (!blanks.length) throw new Error(`Could not parse blanks from: "${cleaned.slice(0, 100)}"`);
      if (expected >= 1 && blanks.some((b) => b.n < 1 || b.n > expected)) {
        throw new Error(`Blank number out of range (expected 1-${expected}).`);
      }

      // TRUE two-pass matching: exact matches first (raw case-sensitive, raw CI, norm+neg+sym);
      // disable bare-number index fallback and never let an already-used exact chip steal another chip via fuzzy!
      // When options.length < expected, allow chip reuse once all unique matching chips are consumed.
      const allowReuse = opts.length < expected;
      const used = new Set();
      const picksByBlank = new Map();
      const unmatched = [];

      for (const b of blanks) {
        const exactIdx = findExactMatchIndex(b.value, opts, used);
        if (exactIdx >= 0) {
          used.add(exactIdx);
          picksByBlank.set(b.n, { blankNumber: b.n, optionIndex: exactIdx, optionText: opts[exactIdx] });
        } else if (allowReuse) {
          const reuseExactIdx = findExactMatchIndex(b.value, opts);
          if (reuseExactIdx >= 0) {
            picksByBlank.set(b.n, { blankNumber: b.n, optionIndex: reuseExactIdx, optionText: opts[reuseExactIdx] });
          } else {
            unmatched.push(b);
          }
        } else {
          unmatched.push(b);
        }
      }

      for (const b of unmatched) {
        if (!allowReuse && matchesAnyUsedExact(b.value, opts, used)) {
          throw new Error(`Option reused for Blank ${b.n}: "${b.value}"`);
        }
        let idx = findBestOptionIndex(b.value, opts, used, { allowIndexFallback: false });
        if (idx < 0 && allowReuse) {
          idx = findBestOptionIndex(b.value, opts, new Set(), { allowIndexFallback: false });
        }
        if (idx < 0) throw new Error(`Could not match Blank ${b.n}: "${b.value}"`);
        used.add(idx);
        picksByBlank.set(b.n, { blankNumber: b.n, optionIndex: idx, optionText: opts[idx] });
      }

      const picks = blanks.map((b) => picksByBlank.get(b.n));
      if (expected >= 1 && picks.length !== expected) {
        throw new Error(`Expected ${expected} blank(s), got ${picks.length}.`);
      }
      return { type: 'fill', picks };
    }

    if (q.type === 'Match') {
      const rowTexts = q.rows || [];
      const optTexts = q.options || [];
      if (!rowTexts.length || !optTexts.length) {
        throw new Error('Match rows or options are missing.');
      }

      const lines = cleaned
        .split(/\n/)
        .map((l) => l.trim())
        .filter((l) => l && !MATCH_TABLE_RULE_RE.test(l));

      const makeExactIndex = (list) => {
        const trimmed = list.map((o) => String(o ?? '').trim());
        const exactMap = new Map();
        const lowerMap = new Map();
        // Split candidates recur within this answer. Used indices change the
        // result, so only cache lookups without that constraint.
        const unrestrictedCache = new Map();
        for (let i = 0; i < trimmed.length; i++) {
          if (!exactMap.has(trimmed[i])) exactMap.set(trimmed[i], []);
          exactMap.get(trimmed[i]).push(i);
          const l = trimmed[i].toLowerCase();
          if (!lowerMap.has(l)) lowerMap.set(l, []);
          lowerMap.get(l).push(i);
        }
        const firstUnused = (arr, used) => {
          if (!arr) return -1;
          for (const i of arr) if (!used || !used.has(i)) return i;
          return -1;
        };
        return {
          hasLiteral: (s) => exactMap.has(s) || lowerMap.has(s.toLowerCase()),
          exact: (s, used) => {
            const raw = String(s ?? '').trim();
            if (!raw) return -1;
            const hit = firstUnused(exactMap.get(raw), used);
            if (hit >= 0) return hit;
            const lHit = firstUnused(lowerMap.get(raw.toLowerCase()), used);
            if (lHit >= 0) return lHit;
            if (!used && unrestrictedCache.has(raw)) return unrestrictedCache.get(raw);
            const result = findExactMatchIndex(raw, trimmed, used);
            if (!used) unrestrictedCache.set(raw, result);
            return result;
          }
        };
      };
      const rowIdx = makeExactIndex(rowTexts);
      const optIdx = makeExactIndex(optTexts);
      let maxRowLen = 0;
      for (const r of rowTexts) if (r.length > maxRowLen) maxRowLen = r.length;
      let maxOptLen = 0;
      for (const o of optTexts) if (o.length > maxOptLen) maxOptLen = o.length;
      const rowCap = maxRowLen + 80;
      const optCap = maxOptLen + 80;

      const hasIndexLikeVal = (arr) => arr.some((t) => ANY_DIGIT_RE.test(String(t || '')) || /^\p{L}$/u.test(String(t || '').trim()));
      const allowRowIndex = rowTexts.length > 0 && !hasIndexLikeVal(rowTexts);
      const allowOptIndex = optTexts.length > 0 && !hasIndexLikeVal(optTexts);

      const makeBestCache = (list, allowIndex) => {
        const cache = new Map();
        return (s) => {
          const raw = String(s ?? '').trim();
          if (!raw) return -1;
          if (cache.has(raw)) return cache.get(raw);
          const idx = findBestOptionIndex(raw, list, undefined, { allowIndexFallback: allowIndex });
          cache.set(raw, idx);
          return idx;
        };
      };
      const bestRow = makeBestCache(rowTexts, allowRowIndex);
      const bestOpt = makeBestCache(optTexts, allowOptIndex);

      const splitBest = (tokens, seps) => {
        let bestSplit = 1;
        let bestHit = -1;
        const prefixLen = new Array(tokens.length);
        prefixLen[0] = tokens[0].length;
        for (let i = 1; i < tokens.length; i++) {
          prefixLen[i] = prefixLen[i - 1] + seps[i - 1].length + tokens[i].length;
        }
        const totalLen = prefixLen[tokens.length - 1];
        for (let s = 1; s < tokens.length; s++) {
          const lLen = prefixLen[s - 1];
          if (lLen > rowCap) break;
          const rLen = totalLen - lLen - seps[s - 1].length;
          if (rLen > optCap) continue;
          const lRaw = joinRange(tokens, seps, 0, s).trim();
          const rRaw = joinRange(tokens, seps, s, tokens.length).trim();
          let li = rowIdx.exact(lRaw) >= 0 ? 2 : 0;
          if (li === 0 && bestHit < 3) li = bestRow(lRaw) >= 0 ? 1 : 0;
          if (bestHit >= 2 && li === 0) continue;
          let ri = optIdx.exact(rRaw) >= 0 ? 2 : 0;
          if (ri === 0 && bestHit < 3 && !(bestHit === 2 && li === 1)) ri = bestOpt(rRaw) >= 0 ? 1 : 0;
          const hit = li + ri;
          if (hit > bestHit) {
            bestHit = hit;
            bestSplit = s;
            if (bestHit === 4) break;
          }
        }
        return [
          joinRange(tokens, seps, 0, bestSplit).trim(),
          joinRange(tokens, seps, bestSplit, tokens.length).trim()
        ];
      };

      const parsedRawPairs = [];
      for (const rawLine of lines) {
        const line = rawLine.replace(/^\|/, '').replace(/\|$/, '').trim();
        let parts = null;
        if (line.includes('|') && (rawLine.trim().startsWith('|') || rawLine.trim().endsWith('|') || !MATCH_SEP_RE.test(line))) {
          const { tokens, seps } = splitWithSeps(line, /(\s*\|\s*)/);
          let cTokens = tokens.map((c) => c.trim());
          let cSeps = seps;
          // Drop leading index column in 3+ column markdown tables: | 1 | Row | Option | or | A. | Row | Option |
          if (cTokens.length >= 3 && /^(?:\d+[.)]?|\(\d+\)|[A-Ha-h][.)]?)$/.test(toAsciiDigits(cTokens[0]))) {
            const c0Hit = rowIdx.exact(cTokens[0]) >= 0;
            const c1OptHit = optIdx.exact(cTokens[1]) >= 0;
            const c1RowHit = rowIdx.exact(cTokens[1]) >= 0;
            const c2OptHit = optIdx.exact(cTokens[2]) >= 0;
            // Never drop col 0 when [col0, col1] is already a valid [Row, Opt] pair (unless col1,col2 is a stronger 4-col pair)
            if (!c0Hit || (!c1OptHit && c1RowHit) || (cTokens.length >= 4 && c1RowHit && c2OptHit)) {
              cTokens = cTokens.slice(1);
              cSeps = cSeps.slice(1);
            }
          }
          if (cTokens.length === 2) {
            parts = cTokens;
          } else if (cTokens.length >= 3) {
            // Check for adjacent [Row, Option, ExtraNote] table columns (prefer longest exact option span for options containing "|")
            let adjPair = null;
            for (let ci = 0; ci < cTokens.length - 1; ci++) {
              if (cTokens[ci].length > rowCap) continue;
              if (rowIdx.exact(cTokens[ci]) >= 0) {
                for (let end = ci + 2; end <= cTokens.length; end++) {
                  const candOpt = joinRange(cTokens, cSeps, ci + 1, end).trim();
                  if (candOpt.length > optCap) break;
                  if (optIdx.exact(candOpt) >= 0) {
                    adjPair = [cTokens[ci], candOpt];
                  }
                }
                if (adjPair) break;
              }
            }
            parts = adjPair || splitBest(cTokens, cSeps);
          }
        } else if (MATCH_SEP_RE.test(line)) {
          const { tokens, seps } = splitWithSeps(line, MATCH_SEP_RE);
          parts = tokens.length > 2 ? splitBest(tokens, seps) : tokens;
          if (MATCH_FALLBACK_SEP_RE.test(line) && (parts.length !== 2 || rowIdx.exact(parts[0].trim()) < 0 || optIdx.exact(parts[1].trim()) < 0)) {
            const fb = splitWithSeps(line, MATCH_SPLIT_FALLBACK_RE);
            const fbParts = fb.tokens.length === 2 ? fb.tokens : (fb.tokens.length > 2 ? splitBest(fb.tokens, fb.seps) : null);
            if (fbParts && fbParts.length === 2) {
              const score = (pair) => (rowIdx.exact(pair[0].trim()) >= 0 ? 1 : 0) + (optIdx.exact(pair[1].trim()) >= 0 ? 1 : 0);
              if (score(fbParts) > score(parts)) parts = fbParts;
            }
          }
        } else if (MATCH_FALLBACK_SEP_RE.test(line)) {
          const { tokens, seps } = splitWithSeps(line, MATCH_SPLIT_FALLBACK_RE);
          if (tokens.length === 2) {
            parts = tokens;
          } else if (tokens.length > 2) {
            parts = splitBest(tokens, seps);
          }
        }
        if (parts && parts.length === 2) {
          const p0 = parts[0].trim();
          const p1 = parts[1].trim();
          const left = (rowIdx.hasLiteral(p0) || findLiteralMatchIndex(p0, rowTexts) >= 0) ? p0 : stripQuotesAndStyle(stripCitationsAndTrailingNoise(stripAnswerPrefixes(stripQuotesAndStyle(p0))));
          const rightLit = optIdx.hasLiteral(p1) || findLiteralMatchIndex(p1, optTexts) >= 0;
          const right = rightLit ? p1 : stripQuotesAndStyle(stripCitationsAndTrailingNoise(stripAnswerPrefixes(stripQuotesAndStyle(p1))));
          if (left && right) parsedRawPairs.push({ left, right });
        }
      }

      const pairs = new Array(rowTexts.length).fill(null);
      const usedRows = new Set();
      const usedOpts = new Set();
      const allowReuse = optTexts.length < rowTexts.length;

      if (parsedRawPairs.length) {
        // TRUE two-pass row matching: pass 1 exact ONLY (case, norm, combining marks, symbol parity)
        const matchedRows = [];
        const unmatchedRaw = [];
        for (const pr of parsedRawPairs) {
          const exactRow = rowIdx.exact(pr.left, usedRows);
          if (exactRow >= 0) {
            usedRows.add(exactRow);
            matchedRows.push({ rowIdx: exactRow, right: pr.right });
          } else {
            unmatchedRaw.push(pr);
          }
        }
        for (const pr of unmatchedRaw) {
          if (matchesAnyUsedExact(pr.left, rowTexts, usedRows)) continue;
          let fuzzyRow = findBestOptionIndex(pr.left, rowTexts, usedRows, { allowIndexFallback: allowRowIndex });
          if (fuzzyRow < 0) fuzzyRow = findFuzzyMatchIndex(pr.left, rowTexts, usedRows);
          if (fuzzyRow >= 0) {
            usedRows.add(fuzzyRow);
            matchedRows.push({ rowIdx: fuzzyRow, right: pr.right });
          }
        }

        // TRUE two-pass option matching: pass 1 exact ONLY (case, norm, negation, symbol parity)
        const pendingOpts = [];
        for (const item of matchedRows) {
          const exactOpt = optIdx.exact(item.right, usedOpts);
          if (exactOpt >= 0) {
            usedOpts.add(exactOpt);
            pairs[item.rowIdx] = {
              rowIndex: item.rowIdx,
              rowText: rowTexts[item.rowIdx],
              optionIndex: exactOpt,
              optionText: optTexts[exactOpt]
            };
          } else {
            pendingOpts.push(item);
          }
        }
        for (const item of pendingOpts) {
          if (!allowReuse && matchesAnyUsedExact(item.right, optTexts, usedOpts)) {
            throw new Error(`Duplicate option "${item.right}" for row "${rowTexts[item.rowIdx]}"`);
          }
          let matchedOptIdx = findBestOptionIndex(item.right, optTexts, usedOpts, { allowIndexFallback: allowOptIndex });
          if (matchedOptIdx < 0) matchedOptIdx = findFuzzyMatchIndex(item.right, optTexts, usedOpts);
          if (matchedOptIdx < 0 && allowReuse) {
            matchedOptIdx = findBestOptionIndex(item.right, optTexts, new Set(), { allowIndexFallback: allowOptIndex });
            if (matchedOptIdx < 0) matchedOptIdx = findFuzzyMatchIndex(item.right, optTexts, new Set());
          }
          if (matchedOptIdx < 0) throw new Error(`Could not match option "${item.right}" for row "${rowTexts[item.rowIdx]}"`);
          usedOpts.add(matchedOptIdx);
          pairs[item.rowIdx] = {
            rowIndex: item.rowIdx,
            rowText: rowTexts[item.rowIdx],
            optionIndex: matchedOptIdx,
            optionText: optTexts[matchedOptIdx]
          };
        }
        if (matchedRows.length === 0 && parsedRawPairs.length === rowTexts.length && rowTexts.length === optTexts.length) {
          const revPairs = new Array(rowTexts.length).fill(null);
          const revUsedRows = new Set();
          const revUsedOpts = new Set();
          let revOk = true;
          for (const pr of parsedRawPairs) {
            if (rowIdx.exact(pr.left) >= 0 || optIdx.exact(pr.right) >= 0) {
              revOk = false;
              break;
            }
            const oIdx = optIdx.exact(pr.left, revUsedOpts);
            const rIdx = rowIdx.exact(pr.right, revUsedRows);
            if (oIdx < 0 || rIdx < 0) {
              revOk = false;
              break;
            }
            revUsedOpts.add(oIdx);
            revUsedRows.add(rIdx);
            revPairs[rIdx] = {
              rowIndex: rIdx,
              rowText: rowTexts[rIdx],
              optionIndex: oIdx,
              optionText: optTexts[oIdx]
            };
          }
          if (revOk && revUsedRows.size === rowTexts.length && revUsedOpts.size === optTexts.length) {
            for (let ri = 0; ri < revPairs.length; ri++) pairs[ri] = revPairs[ri];
          }
        }
      }

      // Arrowless fallback: find best contiguous rowTexts.length window (ignores trailing "Would you like..." / "Source:")
      if (pairs.every((p) => p === null)) {
        const candidateLines = filterNoiseLines(lines)
          .map((l) => (findLiteralMatchIndex(l, optTexts) >= 0 ? l : stripQuotesAndStyle(stripCitationsAndTrailingNoise(stripAnswerPrefixes(l)))))
          .filter(Boolean);
        if (candidateLines.length >= rowTexts.length) {
          // Precompute per-line exact/fuzzy option match once instead of O(lines × rows²)
          const lineMatches = candidateLines.map((line) => ({
            ex: findExactMatchIndex(line, optTexts),
            fz: -1
          }));
          for (let i = 0; i < lineMatches.length; i++) {
            if (lineMatches[i].ex < 0) lineMatches[i].fz = findBestOptionIndex(candidateLines[i], optTexts, undefined, { allowIndexFallback: false });
          }
          let bestSlice = candidateLines.slice(-rowTexts.length);
          let bestScore = -1;
          for (let start = 0; start <= candidateLines.length - rowTexts.length; start++) {
            const tmpUsed = new Set();
            let score = 0;
            for (let r = 0; r < rowTexts.length; r++) {
              const cached = lineMatches[start + r];
              if (cached.ex >= 0 && !tmpUsed.has(cached.ex)) { tmpUsed.add(cached.ex); score += 2; continue; }
              if (cached.fz >= 0 && !tmpUsed.has(cached.fz)) { tmpUsed.add(cached.fz); score += 1; continue; }
              const ex = findExactMatchIndex(candidateLines[start + r], optTexts, tmpUsed);
              if (ex >= 0) { tmpUsed.add(ex); score += 2; continue; }
              const fz = findBestOptionIndex(candidateLines[start + r], optTexts, tmpUsed, { allowIndexFallback: false });
              if (fz >= 0) { tmpUsed.add(fz); score += 1; }
            }
            if (score >= bestScore) { bestScore = score; bestSlice = candidateLines.slice(start, start + rowTexts.length); }
          }
          const slice = bestSlice;
          const pending = [];
          for (let r = 0; r < rowTexts.length; r++) {
            const exactOpt = findExactMatchIndex(slice[r], optTexts, usedOpts);
            if (exactOpt >= 0) {
              usedOpts.add(exactOpt);
              pairs[r] = { rowIndex: r, rowText: rowTexts[r], optionIndex: exactOpt, optionText: optTexts[exactOpt] };
            } else {
              pending.push(r);
            }
          }
          for (const r of pending) {
            if (!allowReuse && matchesAnyUsedExact(slice[r], optTexts, usedOpts)) {
              throw new Error(`Duplicate option "${slice[r]}" for row "${rowTexts[r]}"`);
            }
            let matchedOptIdx = findBestOptionIndex(slice[r], optTexts, usedOpts, { allowIndexFallback: false });
            if (matchedOptIdx < 0 && allowReuse) matchedOptIdx = findBestOptionIndex(slice[r], optTexts, new Set(), { allowIndexFallback: false });
            if (matchedOptIdx < 0) matchedOptIdx = findFuzzyMatchIndex(slice[r], optTexts, usedOpts);
            if (matchedOptIdx >= 0) {
              usedOpts.add(matchedOptIdx);
              pairs[r] = { rowIndex: r, rowText: rowTexts[r], optionIndex: matchedOptIdx, optionText: optTexts[matchedOptIdx] };
            }
          }
        }
      }

      if (pairs.some((p) => p === null)) {
        const missing = pairs.map((p, i) => (p === null ? i + 1 : null)).filter(Boolean).join(', ');
        throw new Error(`Match answer missing row(s): ${missing}`);
      }
      return { type: 'match', pairs };
    }

    if (q.type === 'Reorder') {
      const items = q.items || [];
      const itemIds = q.itemIds || [];
      if (!items.length || itemIds.length < items.length) {
        throw new Error('Reorder items or IDs are missing.');
      }

      const asciiClean = toAsciiDigits(cleaned);
      const isValidOrder = (arr) =>
        arr.length === items.length &&
        arr.every((n) => n >= 1 && n <= items.length) &&
        new Set(arr).size === items.length;

      // The Auto prompt requests list positions, even when item text itself
      // consists of the numbers 1..N. Validate the entire numeric reply before
      // item matching or substring searches can discard a duplicate index.
      if (strictAuto) {
        let numeric = stripTrailingPunct(stripQuotesAndStyle(asciiClean.split('\n').map(line => line.trim().replace(ANSWER_LABEL_EN_RE, '')).join('\n')))
          .replace(ARROW_NORM_RE, '->');
        // Unwrap only a whole list of labelled indices. A trailing citation
        // or a second order must still fail the full permutation check.
        const wrapped = numeric.split(/\s*->\s*/);
        if (wrapped.length === items.length && wrapped.every(token => /^(?:\(\d+\)|\[\d+\]|step\s+\d+)$/i.test(token)) &&
            !wrapped.some(token => findLiteralMatchIndex(token, items) >= 0)) {
          numeric = wrapped.map(token => token.match(/\d+/)[0]).join('->');
        }
        if (/^[\d\s,;:\[\](){}|/<>.\-–—]+$/.test(numeric)) {
          const sequence = numeric.replace(/^\[([\s\S]*)\]$|^\(([\s\S]*)\)$|^\{([\s\S]*)\}$/, '$1$2$3').trim();
          const validSyntax = /^\d+(?:(?:\s*(?:->|[,;:|/–—-])\s*|\s+)\d+)*$/.test(sequence);
          const tokens = validSyntax ? sequence.match(/\d+/g) : [];
          const compact = tokens.length === 1 && items.length <= 9 && tokens[0].length === items.length;
          let order = compact ? [...tokens[0]].map(Number) : tokens.map(Number);
          // Preserve unambiguous literal years and decimals, but require a
          // complete exact match. Never discard an extra numeric token.
          if (!isValidOrder(order)) {
            const labels = items.map(it => toAsciiDigits(String(it).trim()));
            const literals = sequence.split(REORDER_ARROW_SPLIT_RE);
            if (literals.length === items.length && labels.every(label => /^\d+(?:[.,]\d+)?$/.test(label))) {
              order = literals.map(tok => labels.indexOf(tok.trim()) + 1);
            }
          }
          if (!isValidOrder(order)) {
            throw Object.assign(new Error('Invalid reorder sequence. Return each index exactly once.'), { conflicting: true });
          }
          return { type: 'order', orderNumbers: order, orderedIds: order.map(n => itemIds[n - 1]) };
        }
      }

      const matchItemsTwoPass = (rawParts) => {
        if (rawParts.length < items.length) return null;
        const allNumericItems = items.every((it) => /^\d+(?:[.,]\d+)?$/.test(toAsciiDigits(String(it ?? '')).trim()));
        const cleanedParts = rawParts
          .map((rawP) => {
            const p = rawP.trim();
            if (!p) return '';
            if (!allNumericItems && /^\d+$/.test(p)) return '';
            if (findLiteralMatchIndex(p, items) >= 0) return p;
            const noPrefix = stripQuotesAndStyle(stripAnswerPrefixes(p));
            if (findLiteralMatchIndex(noPrefix, items) >= 0) return noPrefix;
            return stripQuotesAndStyle(stripCitationsAndTrailingNoise(noPrefix.replace(REORDER_STEP_PREFIX_RE, '')));
          })
          .filter(Boolean);
        if (cleanedParts.length < items.length) return null;

        const used = new Set();
        const assigned = new Array(cleanedParts.length).fill(-1);
        const pending = [];

        // Pass 1: exact matches ONLY
        for (let i = 0; i < cleanedParts.length; i++) {
          const exactIdx = findExactMatchIndex(cleanedParts[i], items, used);
          if (exactIdx >= 0) {
            used.add(exactIdx);
            assigned[i] = exactIdx;
          } else {
            pending.push(i);
          }
        }
        // Pass 2: fuzzy matches (skipping already-used exact items)
        for (const i of pending) {
          if (matchesAnyUsedExact(cleanedParts[i], items, used)) continue;
          const fuzzyIdx = findBestOptionIndex(cleanedParts[i], items, used, { allowIndexFallback: false });
          if (fuzzyIdx >= 0) {
            used.add(fuzzyIdx);
            assigned[i] = fuzzyIdx;
          }
        }

        const matchedIndices = assigned.filter((idx) => idx >= 0);
        if (matchedIndices.length === items.length) {
          return {
            type: 'order',
            orderNumbers: matchedIndices.map((idx) => idx + 1),
            orderedIds: matchedIndices.map((idx) => itemIds[idx])
          };
        }
        return null;
      };

      // 1a. Line/semicolon item-text matching FIRST on raw asciiClean (preserves >, ->, => inside item text!)
      const lineParts = asciiClean.split(REORDER_LINE_SPLIT_RE).map((l) => l.trim()).filter(Boolean);
      const lineHit = matchItemsTwoPass(lineParts);
      if (lineHit) return lineHit;

      // 1b. Arrow-separated item-text matching (preserves digits like "Step 4, 3, 2, 1" inside item text!)
      const arrowParts = asciiClean.split(REORDER_ARROW_SPLIT_RE).map((l) => l.trim()).filter(Boolean);
      const arrowHit = matchItemsTwoPass(arrowParts);
      if (arrowHit) return arrowHit;

      // Do not salvage the last permutation from competing answers in prose.
      if (strictAuto && (asciiClean.match(/\d+/g) || []).length > items.length) {
        throw Object.assign(new Error('Ambiguous reorder sequence. Return only one order.'), { conflicting: true });
      }

      // 2. Explicit arrow / comma / dash / slash / space numeric sequence
      const arrowCleaned = asciiClean.replace(ARROW_NORM_RE, '->');
      const asciiItems = items.map((it) => toAsciiDigits(String(it ?? '')).replace(ARROW_NORM_RE, '->'));
      // 2a. Prefer bare standalone order lines (last non-negated bare line wins for self-corrections!)
      const nonEmptyLines = arrowCleaned.split(/\n/).map((l) => l.trim()).filter(Boolean);
      let bareOrderHit = null;
      const tryBareOrder = (text, allowCiteStrip = false) => {
        const cleaned = stripQuotesAndStyle(stripTrailingPunct(text));
        if (/^[\s\[\](){},;:\-\/>|→\d.\u2212]+$/.test(cleaned) && !/\d\.\d/.test(cleaned)) {
          const nums = (cleaned.match(/\d+/g) || []).map(Number);
          if (isValidOrder(nums)) return nums;
          if (allowCiteStrip && nums.length > items.length) {
            const deCited = cleaned.replace(/(?<=[)\]\d])\s*\[\s*\d+(?:\s*[,–—-]\s*\d+)*\s*\]\s*$/, '').trim();
            if (deCited !== cleaned && /(?:->|,|;|\||[([])/.test(deCited)) {
              const dNums = (deCited.match(/\d+/g) || []).map(Number);
              if (isValidOrder(dNums)) return dNums;
            }
          }
        }
        return null;
      };
      const bareOrderLine = (nl) => {
        const rawMatch = tryBareOrder(nl, true);
        if (rawMatch) return rawMatch;
        let labelStripped = nl.replace(ANSWER_LABEL_EN_RE, '');
        if (labelStripped === nl) labelStripped = nl.replace(ANSWER_LABEL_INDIC_RE, '');
        if (labelStripped !== nl) {
          const lblMatch = tryBareOrder(labelStripped, true);
          if (lblMatch) return lblMatch;
        }
        const stepSource = labelStripped !== nl ? labelStripped : nl;
        const stepStripped = stepSource.replace(/\bstep\s+(?=\d)/gi, '');
        if (stepStripped !== stepSource) {
          const stepMatch = tryBareOrder(stepStripped, true);
          if (stepMatch) return stepMatch;
        }
        return tryBareOrder(stripCitationsAndTrailingNoise(stripAnswerPrefixes(nl)), false);
      };
      for (let i = 0; i < nonEmptyLines.length; i++) {
        const nl = nonEmptyLines[i];
        const prev = i > 0 ? nonEmptyLines[i - 1] : '';
        const leadIdx = nl.search(/[\[\d(]/);
        const lead = leadIdx > 0 ? nl.slice(0, leadIdx) : '';
        if (NEG_BEFORE_RE.test(prev) || (lead && NEG_BEFORE_RE.test(lead))) continue;
        const hit = bareOrderLine(nl);
        if (hit) bareOrderHit = hit;
      }
      if (bareOrderHit) {
        return {
          type: 'order',
          orderNumbers: bareOrderHit,
          orderedIds: bareOrderHit.map((n) => itemIds[n - 1])
        };
      }
      let rejectedItemSubstring = false;
      for (const pat of REORDER_SEQ_PATTERNS) {
        pat.lastIndex = 0;
        let match;
        const found = [];
        while ((match = pat.exec(arrowCleaned)) !== null) {
          found.push({ text: match[1], index: match.index });
        }
        for (let i = found.length - 1; i >= 0; i--) {
          const item = found[i];
          const trimmed = item.text.trim();
          // Skip sequences that actually appear inside an item's text in the reply (prevents "Step 4, 3, 2, 1" hijack without blocking valid "1, 2, 3, 4"!)
          const isItemSubstring = asciiItems.some((it) => {
            const pos = it.toLowerCase().indexOf(trimmed.toLowerCase());
            if (pos < 0) return false;
            if (/\d/.test(it[pos + trimmed.length] || '')) return false;
            const start = item.index - pos;
            return start >= 0 && arrowCleaned.slice(start, start + it.length).toLowerCase() === it.toLowerCase();
          });
          if (isItemSubstring) {
            rejectedItemSubstring = true;
            continue;
          }
          // Skip negated sequences like "not 1 -> 2 -> 3 -> 4" or "(wrong order: 1 -> 2 -> 3 -> 4)"
          const before = arrowCleaned.slice(Math.max(0, item.index - 36), item.index);
          const after = arrowCleaned.slice(item.index + item.text.length, item.index + item.text.length + 12);
          if (NEG_BEFORE_RE.test(before) || ERA_AFTER_RE.test(after)) continue;
          const candidate = (trimmed.match(/\d+/g) || []).map(Number);
          if (isValidOrder(candidate)) {
            return {
              type: 'order',
              orderNumbers: candidate,
              orderedIds: candidate.map((n) => itemIds[n - 1])
            };
          }
        }
      }

      // 3. Compact digits like "4321" (scan right-to-left so "1324 is wrong; correct is 3124" picks 3124!)
      if (items.length <= 9 && !rejectedItemSubstring) {
        let compactRe = COMPACT_ORDER_RE_CACHE.get(items.length);
        if (!compactRe) {
          compactRe = new RegExp(`(?:^|\\b(?:answer|order|sequence|ans|correct)\\b.{0,24}?[:=\\s])(\\d{${items.length}})(?!\\d)`, 'gi');
          COMPACT_ORDER_RE_CACHE.set(items.length, compactRe);
        }
        compactRe.lastIndex = 0;
        const cMatches = [];
        let cm;
        while ((cm = compactRe.exec(arrowCleaned)) !== null) {
          cMatches.push(cm);
        }
        for (let i = cMatches.length - 1; i >= 0; i--) {
          const m = cMatches[i];
          const digitStart = m.index + m[0].length - items.length;
          const beforeDigits = arrowCleaned.slice(Math.max(0, digitStart - 36), digitStart);
          const afterDigits = arrowCleaned.slice(digitStart + items.length, digitStart + items.length + 16);
          if (YEAR_BEFORE_RE.test(beforeDigits) || NEG_BEFORE_RE.test(beforeDigits) || ERA_AFTER_RE.test(afterDigits)) continue;
          // A compact order must be one token, rather than part of a longer sequence.
          if (COMPACT_SINGLE_TOKEN_RE.test(afterDigits)) continue;
          const candidate = [...m[1]].map(Number);
          if (isValidOrder(candidate)) {
            return {
              type: 'order',
              orderNumbers: candidate,
              orderedIds: candidate.map((n) => itemIds[n - 1])
            };
          }
        }
        const wrapped = arrowCleaned.match(WRAPPED_COMPACT_RE);
        const wrappedDigits = wrapped && (wrapped[1] || wrapped[2] || wrapped[3] || wrapped[4]);
        if (wrappedDigits && wrappedDigits.length === items.length) {
          const candidate = [...wrappedDigits].map(Number);
          if (isValidOrder(candidate)) {
            return {
              type: 'order',
              orderNumbers: candidate,
              orderedIds: candidate.map((n) => itemIds[n - 1])
            };
          }
        }
      }

      throw new Error(`Could not parse reorder sequence from: "${cleaned.slice(0, 120)}"`);
    }

    throw new Error(`Unsupported question type: ${q.type}`);
  }

  function parseAnswer(q, rawAnswer, { strictAuto = false } = {}) {
    const parse = text => parseAnswerCore(q, text, strictAuto);
    const checkConflict = err => {
      if (strictAuto && err.conflicting) throw err;
    };
    const rawText = String(rawAnswer ?? '').trim();
    // Google AI Mode can return a list of links instead of an AI answer.
    // Do not infer a quiz answer from words in those search-result snippets.
    if (/^(?:\d+\s+sites?\s*\n+)?here are top web results for exploring this topic\s*:/i.test(rawText) &&
        !(Array.isArray(q.options) && q.options.some((option) => String(option ?? '').trim() === rawText))) {
      throw new Error('Google AI returned web results without an answer.');
    }
    const fences = String(rawAnswer ?? '').match(/`{3,}/g);
    if (fences && fences.length % 2) throw new Error('Incomplete code block. Return a complete answer.');
    const multiBlocks = extractCodeBlocks(rawAnswer);
    if (multiBlocks.length > 1) {
      const known = [q.options, q.rows, q.items].flat().filter(Boolean).map((x) => String(x).trim().toLowerCase());
      const preserved = extractCodeBlocks(rawAnswer, { preserveFenceInfo: true });
      const isSourceOnly = (block) => !known.includes(block.trim().toLowerCase()) &&
        /^(?:sources?|references?)\s*:\s*[^\n]+$/i.test(block.trim());
      const parseBlock = (index) => {
        try { return parse(multiBlocks[index]); } catch (err) {
          checkConflict(err);
          const full = preserved[index] || '';
          const first = full.split('\n')[0].trim().toLowerCase();
          if (known.includes(first) || known.includes(full.trim().toLowerCase())) {
            try { return parse(full); } catch (fallbackErr) { checkConflict(fallbackErr); }
          }
          throw err;
        }
      };
      let last = multiBlocks.length - 1;
      while (last >= 0 && isSourceOnly(multiBlocks[last])) last--;
      if (last < 0) throw new Error('No answer found in code blocks.');
      // Only a trailing source-only block can be skipped. An uncertain final
      // answer must never be replaced with an earlier guess.
      const result = parseBlock(last);
      const resultKey = (r) => {
        if (r.type === 'pick') return JSON.stringify([r.type, r.optionText]);
        if (r.type === 'fill') return JSON.stringify([r.type, r.picks.map((p) => [p.blankNumber, p.optionText]).sort((a, b) => a[0] - b[0])]);
        if (r.type === 'match') return JSON.stringify([r.type, r.pairs.map((p) => [p.rowIndex, p.optionText]).sort((a, b) => a[0] - b[0])]);
        return JSON.stringify([r.type, r.orderedIds]);
      };
      const finalKey = resultKey(result);
      for (let i = 0; i < last; i++) {
        if (isSourceOnly(multiBlocks[i])) continue;
        let earlier;
        try { earlier = parseBlock(i); } catch (err) { checkConflict(err); continue; }
        if (resultKey(earlier) !== finalKey) {
          throw Object.assign(new Error('Conflicting answers in code blocks. Return only one answer.'), { conflicting: true });
        }
      }
      return result;
    }
    const cleaned = stripCodeFence(rawAnswer);
    try {
      return parse(cleaned);
    } catch (err) {
      if (err.conflicting) throw err;
      const blocks = extractCodeBlocks(rawAnswer);
      // Retry with preserved fence info-string if first line matches an option/row/item (e.g. ```JSON\nSQL\n```).
      const known = [q.options, q.rows, q.items].flat().filter(Boolean).map((x) => String(x).trim().toLowerCase());
      if (blocks.length > 0 && known.length) {
        for (const b of extractCodeBlocks(rawAnswer, { preserveFenceInfo: true }).reverse()) {
          const first = b.split('\n')[0].trim().toLowerCase();
          const whole = b.trim().toLowerCase();
          if (known.includes(whole) || known.includes(first)) {
            try { return parse(b); } catch (fallbackErr) { checkConflict(fallbackErr); }
          }
        }
      }
      // On unfenced replies, retry without stripping CS/IT words (JSON, SQL, Copy, Download) as UI chrome.
      if (blocks.length === 0) {
        const preserved = stripCodeFence(rawAnswer, { preserveOptionLabels: true, preserveFenceInfo: true });
        if (preserved && preserved !== cleaned) {
          try {
            return parse(preserved);
          } catch (fallbackErr) {
            checkConflict(fallbackErr);
            // Surface original error below
          }
        }
      }
      throw err;
    }
  }

  root.G3QBridgeParser = {
    toAsciiDigits,
    SUBMIT_RE,
    DROP_RE,
    NEXT_RE,
    RESULT_RE,
    BLANK_TOKEN_RE,
    TF_PAIRS,
    stripTrailingIconText,
    norm,
    sameSymbols,
    countBlanksInQuestion,
    formatPrompt,
    formatFollowUpPrompt,
    tagQuizPrompt,
    formatParsedForVerify,
    buildVerifyPrompt,
    buildFallbackPrompt,
    isSameParsedAnswer,
    buildRetryPrompt,
    buildMasterPrompt,
    stripCodeFence,
    findBestOptionIndex,
    parseAnswer
  };
})(typeof self !== 'undefined' ? self : window);
