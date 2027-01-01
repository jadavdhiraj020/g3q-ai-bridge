(() => {
  'use strict';

  const RUNTIME_ID = (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id) || 'loaded';
  if (window.__g3qBridgeRuntimeId === RUNTIME_ID) return;
  if (typeof window.__g3qBridgeTeardown === 'function') {
    try { window.__g3qBridgeTeardown(); } catch {}
  }
  window.__g3qBridgeRuntimeId = RUNTIME_ID;
  let tornDown = false;
  let pollIntervalId = null;
  let startObserverTimer = null;

  const P = window.G3QBridgeParser;

  let lastSignature = '';
  let lastQKey = '';
  let currentQuestion = null;
  let settings = {
    enabled: false,
    mode: 'auto-chatgpt',
    provider: 'chatgpt',
    customAiUrl: '',
    autoCopy: true,
    autoSubmit: true,
    autoNext: true,
    delaySec: 0
  };
  const PROVIDER_LABELS = {
    'google-ai': 'Google AI',
    'chatgpt': 'ChatGPT',
    'deepseek': 'DeepSeek',
    'claude': 'Claude',
    'gemini': 'Gemini',
    'perplexity': 'Perplexity',
    'custom': 'Custom AI',
    'clipboard': 'Clipboard'
  };
  const clipboardMode = () => settings.mode === 'clipboard-only' || settings.provider === 'clipboard';
  const readyText = () => clipboardMode() ? 'Copy a prompt or fill an answer' : settings.enabled ? 'Watching questions…' : 'Ready (Alt+Z to Start)';
  const activeAiName = () => PROVIDER_LABELS[settings.provider] || 'AI';
  const ALLOWED_PROVIDERS = new Set(Object.keys(PROVIDER_LABELS));
  const sanitizeSettingsPatch = (raw) => {
    if (!raw || typeof raw !== 'object') return {};
    const out = { ...raw };
    if (typeof out.provider === 'string' && !ALLOWED_PROVIDERS.has(out.provider)) {
      delete out.provider;
    }
    if (typeof out.customAiUrl !== 'string' && out.customAiUrl !== undefined) {
      delete out.customAiUrl;
    }
    return out;
  };
  let settingsLoadedFromMessage = false;
  let hudCollapsed = false;
  let hudPos = null;
  let errorDismissed = false;
  let lastErrorText = '';
  let lastFillKey = '';
  let scoreCorrect = 0;
  let scoreIncorrect = 0;
  const scoredKeys = new Set();
  let maxSeenQNum = 0;

  let statusObj = {
    step: 'idle',
    text: 'Ready (Alt+Z to Start)',
    error: '',
    progress: '',
    qType: '',
    result: '',
    scoreCorrect: 0,
    scoreIncorrect: 0,
    startedAt: null,
    frozenMs: null,
    aiMs: null,
    fillMs: null,
    lastTotalMs: null,
    qDone: 0,
    avgMs: null
  };

  const STEP_LABELS = {
    idle: 'Idle',
    copying: 'Copying',
    asking: 'Asking AI',
    retrying: 'Retrying',
    filling: 'Filling',
    checking: 'Checking',
    done: 'Done',
    error: 'Error'
  };

  const TYPE_BADGES = {
    'Multiple choice': 'MCQ',
    'True/False': 'T/F',
    'Fill in the blank': 'Fill',
    'Match': 'Match',
    'Reorder': 'Order'
  };

  const CONTROLS_SPLIT_RE = /\n[ \t]*(?:Select (?:a word|an option)|Choose (?:a word|an option)|Tap (?:a word|an option|to)|Drag (?:to rearrange|and drop)|Submit(?:\s+answer)?|સબમિટ|નીચેમાંથી\s*(?:પસંદ|વિકલ્પ)|નીચેથી\s*પસંદ|ખેંચીને|ક્રમમાં\s*ગોઠવો|सबमिट|नीचे से\s*(?:चुनें|विकल्प)|खींचकर|क्रम\s*में\s*लगाएं)/i;
  const INSTRUCTION_RE = /^(?:Select (?:a word|an option|the correct)|Choose (?:a word|an option|the correct)|Tap (?:a word|an option|on the left|to\b)|Match\s+(?:the\s+following|columns|pairs)|Drop here|Drag (?:to rearrange|and drop|\b)|Submit(?:\s+answer)?|સબમિટ|નીચેમાંથી\s*(?:પસંદ|વિકલ્પ)|નીચેથી\s*પસંદ|ડાબી બાજુ|જોડકાં\s*જોડો|અહીં\s*(?:મૂકો|ડ્રોપ)|ખેંચીને|सबमिट|नीचे से\s*(?:चुनें|विकल्प)|बाईं ओर|सही\s*जोड़ी|यहा[ँं]\s*(?:छोड़ें|डालें|रखें)|खींचकर)/i;
  const CHECKING_RE = /(?:Checking Answer\.\.\.|જવાબ\s*ચકાસી|उत्तर\s*जांच)/i;
  const FEEDBACK_RE = /^(?:\s*(?:Correct|Incorrect)(?:\s*Answer)?[!.:]?\s*$|\s*(?:Your answer is|સાચો\s*જવાબ|ખોટો\s*જવાબ|सही\s*उत्तर|गलत\s*उत्तर|સાચું\s*!|ખોટું\s*!))/im;
  const BADGE_ONLY_RE = /^(?:[\d૦-૯०-९]{1,3}[.)]?|[⋮⠿☰≡⇅↕]+)$/;
  const BADGE_CLASS_RE = /\b(?:badge|index|idx|num|step-?num|rank)\b/i;
  const HANDLE_ONLY_RE = /^[⋮⠿☰≡⇅↕]+$/;
  const REORDER_NUM_LABEL_RE = /(?:^|[\s(\-:/])(?:phase|step|part|stage|level|tier|version|ver\.?|v|round|chapter|ch\.?|unit|module|section|sec\.?|article|art\.?|rule|grade|class|gen|generation|year|fig\.?|figure|no\.?|#|item|rank|priority|quarter|week|day|month|semester|sem\.?|term|act|scene|volume|vol\.?|book|type|group|batch|set|rev\.?|release|iteration|cycle|era|age|period|wave|sprint|floor|block|ward|zone|sector|track|lane|port|channel|tab|તબક્કો|ભાગ|અધ્યાય|કલમ|चरण|भाग|अध्याय|धारा)$/i;
  const BLOCK_CHILD_TAGS = new Set(['DIV', 'P', 'UL', 'OL', 'LI', 'TABLE', 'TBODY', 'THEAD', 'TR', 'TD', 'TH', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'BUTTON', 'H1', 'H2', 'H3']);
  const SR_ONLY_SEL = '.sr-only, [class*="sr-only" i], [class*="visually-hidden" i]';
  const SR_EXCLUDE_SEL = `svg, [aria-hidden="true"], [hidden], [role="status"], .feedback, [data-feedback], ${SR_ONLY_SEL}`;
  const NON_LABEL_SEL = `button, ${SR_EXCLUDE_SEL}`;
  const BLANK_BTN_RE = /^(?:(?:\(?[\d૦-૯०-९]+\)?[.)]?\s*)?_{2,}(?:\s*\(?[\d૦-૯०-९]+\)?)?|\[blank(?:\s*#?\s*[\d૦-૯०-९]+)?\]|\(blank(?:\s*#?\s*[\d૦-૯०-९]+)?\)|blank\s*#?\s*[\d૦-૯०-९]+)$/i;
  const BLANK_ARIA_RE = /^(?:fill\s+)?blank(?:\s*#?\s*[\d૦-૯०-९]+)?$/i;
  const BLANK_PLACEHOLDER_RE = /^(?:[?_…—–\-\s]*)$/;
  const BLANK_INLINE_SRC = '(?:(?<![\\p{L}\\p{M}])_{2,}(?:\\s*\\(?[\\d૦-૯०-९]+\\)?|(?![\\p{L}\\p{M}_]))|\\[blank(?:\\s*#?\\s*[\\d૦-૯०-९]+)?\\]|\\(blank(?:\\s*#?\\s*[\\d૦-૯०-९]+)?\\))';
  const BLANK_INLINE_RE = new RegExp(BLANK_INLINE_SRC, 'iu');
  const BLANK_INLINE_GLOBAL_RE = new RegExp(BLANK_INLINE_SRC, 'giu');
  const BLANK_STEM_RE = /(?:(?:\(?[\d૦-૯०-९]+\)?[.)]?\s*)?(?<![\p{L}\p{M}])_{2,}(?:\s*\(?[\d૦-૯०-९]+\)?|(?![\p{L}\p{M}_]))|\[blank(?:\s*#?\s*[\d૦-૯०-९]+)?\]|\(blank(?:\s*#?\s*[\d૦-૯०-९]+)?\))/giu;
  const RESULT_PATH_RE = /\/results?(?:\/|$)/;
  const RESULT_SUMMARY_RE = /(?:Time\s*Taken|Quiz\s*Complete)/i;
  const RESULT_BODY_RE = /(?:\b\d{1,3}(?:\.\d+)?%|\bScore\b|\bCorrect\b|\bIncorrect\b|સાચા\s*જવાબ|ખોટા\s*જવાબ|સ્કોર|પરિણામ|सही\s*उत्तर|गलत\s*उत्तर|स्कोर|अंक|परिणाम)/i;
  const CLOCK_SEL = '[data-question-timer],[data-quiz-timer],[role="timer"]';
  const HEADER_DEDICATED_SEL = '[data-question-progress], [data-question-counter], [data-quiz-header]';
  const HIDDEN_DESCENDANT_SEL = '[hidden], [aria-hidden="true"], [style*="display:none"], [style*="display: none"]';
  const ACTIVE_BG_STEPS = new Set(['asking', 'retrying', 'filling', 'checking']);
  const isSendingText = (t) => /^Sending to /i.test(String(t || ''));
  let cachedHeaderEl = null;
  let lastBgStatusSeq = 0;
  let lastBgStatusProgress = '';
  let lastBgStatusStep = '';

  const getText = (el) => {
    if (!el) return '';
    if (!el.firstElementChild) return el.textContent || '';
    const visibleText = el.innerText;
    return typeof visibleText === 'string' ? visibleText : (el.textContent || '');
  };
  const getHeaderTextFast = (el) => {
    if (!el) return '';
    if (!el.firstElementChild || !el.querySelector(HIDDEN_DESCENDANT_SEL)) return el.textContent || '';
    return getText(el);
  };
  const cleanText = (s) => String(s || '').replace(/[\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
  const getVisibleTextNoSrOnly = (el, excludeButtons = true) => {
    if (!el) return '';
    if (!el.firstElementChild) return cleanText(el.textContent);
    if (!el.querySelector(SR_ONLY_SEL)) return cleanText(getText(el));
    const sel = excludeButtons ? NON_LABEL_SEL : SR_EXCLUDE_SEL;
    const out = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const p = node.parentElement;
        if (!p || p.closest(sel)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let n;
    while ((n = walker.nextNode())) out.push(n.nodeValue);
    return cleanText(out.join(' '));
  };
  const isVisible = (el) => {
    if (!el || el.offsetParent === null) return false;
    return !el.closest || !el.closest('[aria-hidden="true"]');
  };
  const btnLabel = (b) => P.stripTrailingIconText(b && b.firstElementChild && b.querySelector(SR_ONLY_SEL) ? getVisibleTextNoSrOnly(b, false) : getText(b));
  const isTfOptions = (opts) => {
    if (opts.length !== 2) return false;
    const a = cleanText(opts[0]).normalize('NFC').toLowerCase();
    const b = cleanText(opts[1]).normalize('NFC').toLowerCase();
    return P.TF_PAIRS.some(([t, f]) => (a === t && b === f) || (a === f && b === t));
  };
  const isUtilityBtn = (b, cachedText) => {
    const aria = cleanText(b.getAttribute('aria-label') || '').toLowerCase();
    const t = cachedText !== undefined ? cachedText : cleanText(getText(b));
    if (!t) return true;
    return /^(?:hint|show\s*hint|hide\s*hint|audio|sound|mute|unmute|speaker|flag|report|bookmark|reset|clear|close|help|સંકેત(?:\s*બતાવો|\s*છુપાવો)?|संकेत(?:\s*दिखा[एंएँ]|\s*छुपा[एंएँ])?|રીસેટ|रीसेट|સાફ(?:\s*કરો)?|सा[फफ़](?:\s*करें)?|મદદ|मदद|સાંભળો|सुनें)$/i.test(t)
      || /^(?:toggle\s+|show\s+|hide\s+)?(?:mute|unmute|sound|audio|speaker|report(?:\s+question)?|flag(?:\s+question)?|bookmark|hint|close|reset|clear|help)$/i.test(aria);
  };

  const getVisibleCard = () => {
    const cards = document.querySelectorAll('[data-quiz-question-card]');
    for (let i = 0; i < cards.length; i++) {
      if (isVisible(cards[i])) return cards[i];
    }
    return null;
  };

  const getQuestionNumber = () => {
    const parseHeader = (el) => {
      if (!el) return null;
      // An adjacent countdown can concatenate with the counter as "1/500:04".
      // Exclude the clock from progress without changing the shared text reader.
      let text = getHeaderTextFast(el);
      if (el.firstElementChild && /\d/.test(text)) {
        const clock = el.querySelector(CLOCK_SEL);
        if (clock && clock !== el && clock.textContent && text === el.textContent && text.endsWith(clock.textContent)) {
          text = text.slice(0, -clock.textContent.length);
        }
      }
      const ascii = P.toAsciiDigits(cleanText(text));
      let m = ascii.match(/(?:Question|Q|પ્રશ્ન|प्रश्न)\s*[:.\-]?\s*(\d+)\s*(?:\/|of|માંથી|में\s*से)\s*(\d+)/i);
      if (!m && el.matches && el.matches(HEADER_DEDICATED_SEL)) {
        const sanitized = ascii
          .replace(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g, '')
          .replace(/(?:score|pts?|points?|સ્કોર|अंक)\s*[:=-]?\s*\d+\s*\/\s*\d+/gi, '');
        m = sanitized.match(/\b(\d+)\s*\/\s*(\d+)\b/);
      }
      if (!m) return null;
      const current = Number(m[1]), total = Number(m[2]);
      return (current >= 1 && total >= current && total <= 200) ? { current, total } : null;
    };
    if (cachedHeaderEl && cachedHeaderEl.isConnected && isVisible(cachedHeaderEl)) {
      const cachedHit = parseHeader(cachedHeaderEl);
      if (cachedHit) return cachedHit;
    }
    cachedHeaderEl = null;
    const dedicated = [...document.querySelectorAll(HEADER_DEDICATED_SEL)].find(isVisible);
    const hit = parseHeader(dedicated);
    if (hit) {
      cachedHeaderEl = dedicated;
      return hit;
    }
    const generic = [...document.querySelectorAll('header, [role="banner"]')].find(isVisible);
    return parseHeader(generic);
  };

  const getReorderItemParts = (li) => {
    const textNodes = [];
    const walker = document.createTreeWalker(li, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const p = node.parentElement;
        if (!p || p.closest(NON_LABEL_SEL)) return NodeFilter.FILTER_REJECT;
        const val = cleanText(node.nodeValue);
        if (!val || HANDLE_ONLY_RE.test(val)) return NodeFilter.FILTER_REJECT;
        if (p !== li && p.childNodes.length > 1 && HANDLE_ONLY_RE.test(cleanText(p.textContent))) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let n;
    while ((n = walker.nextNode())) {
      textNodes.push({ val: cleanText(n.nodeValue), parent: n.parentElement });
    }
    return textNodes;
  };

  const getReorderItemsClean = (liItems) => {
    const allParts = liItems.map(getReorderItemParts);
    const isExactPerm = (vals) => {
      if (vals.length !== liItems.length || vals.length < 2) return false;
      const seen = new Set();
      for (const v of vals) {
        if (!/^\d+$/.test(v)) return false;
        const num = Number(v);
        if (num < 1 || num > liItems.length || seen.has(num)) return false;
        seen.add(num);
      }
      return seen.size === liItems.length;
    };
    const isLeadNumContinue = (parts, firstHasBadgeClass) => {
      if (parts.length <= 1) return false;
      const p0 = P.toAsciiDigits(parts[0].val);
      const p1 = P.toAsciiDigits(parts[1].val);
      const p2 = parts.length > 2 ? P.toAsciiDigits(parts[2].val) : '';
      return (
        (/^(?:st|nd|rd|th)\b/i.test(p1) && !/[.)]$/.test(p0)) ||
        (/^[.,]\d+/.test(p1) && !/[.)]$/.test(p0)) ||
        ((p1 === '.' || p1 === ',') && parts.length > 2 && /^\d/.test(p2) && !/[.)]$/.test(p0)) ||
        (!firstHasBadgeClass && /\.$/.test(p0) && /^\d/.test(p1))
      );
    };
    const isTrailNumContinue = (parts, lastHasBadgeClass) => {
      // A separate position badge after a year ("2026.") is not a decimal.
      if (parts.length < 2 || lastHasBadgeClass) return false;
      const last = parts[parts.length - 1];
      const prev = parts[parts.length - 2];
      const prevVal = P.toAsciiDigits(prev.val);
      const prevPrevVal = parts.length >= 3 ? P.toAsciiDigits(parts[parts.length - 3].val) : '';
      // Unstyled list badges follow complete sentences, including years.
      // Preserve split decimals unless every row has a separate position number.
      if (/\d[.,]$/.test(prevVal) && !/\s\d{3,4}\.$/.test(prevVal)) return true;
      if ((prevVal === '.' || prevVal === ',') && parts.length >= 3 && /\d$/.test(prevPrevVal)) return true;
      if (!lastHasBadgeClass && /^\d+$/.test(P.toAsciiDigits(last.val)) && REORDER_NUM_LABEL_RE.test(prev.val)) return true;
      return false;
    };
    const isTrailDecimalRow = (parts) => {
      if (parts.length < 2) return false;
      const prevVal = P.toAsciiDigits(parts[parts.length - 2].val);
      const prevPrevVal = parts.length >= 3 ? P.toAsciiDigits(parts[parts.length - 3].val) : '';
      if (/\d[.,]$/.test(prevVal) && !/[A-Za-z]-?\d+\.$/.test(prevVal) && !/(?:^|\s)\d{3,4}\.$/.test(prevVal)) return true;
      if ((prevVal === '.' || prevVal === ',') && parts.length >= 3 && /\d$/.test(prevPrevVal) && !/\b\d{3,4}$/.test(prevPrevVal)) return true;
      return false;
    };
    const isBadgeNode = (part, li) => (
      part.parent !== li &&
      BADGE_ONLY_RE.test(part.val) &&
      BADGE_ONLY_RE.test(cleanText(part.parent.textContent))
    );
    const rawLeadNums = allParts.map((parts, idx) => {
      if (parts.length <= 1 || !isBadgeNode(parts[0], liItems[idx])) return '';
      return P.toAsciiDigits(parts[0].val).replace(/[.)]$/, '');
    });
    const rawTrailNums = allParts.map((parts, idx) => {
      if (parts.length <= 1 || !isBadgeNode(parts[parts.length - 1], liItems[idx])) return '';
      return P.toAsciiDigits(parts[parts.length - 1].val).replace(/[.)]$/, '');
    });
    const origSet = new Set(allParts.map((ps) => cleanText(ps.map((p) => p.val).join(' '))));
    const strippedLeadSet = new Set(allParts.map((ps) => cleanText(ps.slice(1).map((p) => p.val).join(' '))));
    const strippedTrailSet = new Set(allParts.map((ps) => cleanText(ps.slice(0, -1).map((p) => p.val).join(' '))));
    const allLeadSafe = allParts.every((ps) => ps.length > 1 && !/^[.,]\d/.test(P.toAsciiDigits(ps[1].val)) && !/^\d+$/.test(P.toAsciiDigits(ps[1].val)));
    const allTrailDecimals = allParts.every(isTrailDecimalRow);
    const stripAllLead = isExactPerm(rawLeadNums) && strippedLeadSet.size === origSet.size && allLeadSafe;
    const stripAllTrail = isExactPerm(rawTrailNums) && strippedTrailSet.size === origSet.size && !allTrailDecimals;

    return liItems.map((li, idx) => {
      const textNodes = allParts[idx].slice();
      if (textNodes.length > 1) {
        const first = textNodes[0];
        const firstCls = first.parent !== li ? String(first.parent.className || '') : '';
        const firstHasBadgeClass = BADGE_CLASS_RE.test(firstCls);
        const firstIsBadge = (stripAllLead && first.parent !== li) || (first.parent !== li && !isLeadNumContinue(textNodes, firstHasBadgeClass) && (firstHasBadgeClass || /[.)]$/.test(first.val)));
        if (firstIsBadge && BADGE_ONLY_RE.test(first.val) && BADGE_ONLY_RE.test(cleanText(first.parent.textContent))) {
          textNodes.shift();
        } else {
          const last = textNodes[textNodes.length - 1];
          const lastCls = last.parent !== li ? String(last.parent.className || '') : '';
          const lastHasBadgeClass = BADGE_CLASS_RE.test(lastCls);
          const lastIsBadge = last.parent !== li && (stripAllTrail || (!isTrailNumContinue(textNodes, lastHasBadgeClass) && lastHasBadgeClass));
          if (lastIsBadge && BADGE_ONLY_RE.test(last.val) && BADGE_ONLY_RE.test(cleanText(last.parent.textContent))) {
            textNodes.pop();
          }
        }
      }
      const noSpaceBefore = /^(?:[.,;:!?%)\]]|[.,]\d+|(?:st|nd|rd|th)\b)/i;
      const joined = cleanText(textNodes.reduce((acc, x, i) => {
        if (!i) return x.val;
        const prev = textNodes[i - 1].val;
        const prevPrev = i >= 2 ? textNodes[i - 2].val : '';
        const xAscii = P.toAsciiDigits(x.val);
        const glueRight = (noSpaceBefore.test(xAscii) && (xAscii[0] !== '.' || /^\d+$/.test(P.toAsciiDigits(prev))) && (xAscii[0] !== ',' || /^\d+$/.test(P.toAsciiDigits(prev))))
          || ((prev === '.' || prev === ',') && /^\d+$/.test(P.toAsciiDigits(prevPrev)) && /^\d/.test(xAscii))
          || (/^\d+\.$/.test(P.toAsciiDigits(prev)) && /^\d/.test(xAscii));
        return acc + (glueRight ? '' : ' ') + x.val;
      }, ''));
      if (joined) return joined;
      const clone = li.cloneNode(true);
      clone.querySelectorAll(NON_LABEL_SEL).forEach((el) => el.remove());
      return cleanText(clone.textContent || '');
    });
  };

  const getCardQuestionText = (card, excludeButtonSet) => {
    const out = [];
    let lastBlock = null;
    const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const p = node.parentElement;
        if (!p || p.closest(SR_EXCLUDE_SEL)) {
          return NodeFilter.FILTER_REJECT;
        }
        const btn = p.closest('button');
        if (btn && (!excludeButtonSet || excludeButtonSet.has(btn))) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let n;
    while ((n = walker.nextNode())) {
      const p = n.parentElement;
      const block = p ? p.closest('div, p, h1, h2, h3, h4, h5, h6, li, tr, td, th, section, header, footer') : card;
      if (out.length && block !== lastBlock) out.push('\n');
      else if (out.length) out.push(' ');
      lastBlock = block;
      out.push(n.nodeValue);
    }
    return out.join('');
  };

  const getMatchRowLabel = (dropBtn, dropSet, card) => {
    let cur = dropBtn.parentElement;
    while (cur && cur !== card) {
      if (dropSet.some((b) => b !== dropBtn && cur.contains(b))) break;
      const out = [];
      const walker = document.createTreeWalker(cur, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          const p = node.parentElement;
          if (!p || p.closest(NON_LABEL_SEL)) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
      });
      let n;
      while ((n = walker.nextNode())) out.push(n.nodeValue);
      const txt = cleanText(out.join(' '));
      if (txt) return txt;
      cur = cur.parentElement;
    }
    return '';
  };

  const hasBlockChild = (el) => {
    for (let c = el.firstElementChild; c; c = c.nextElementSibling) {
      if (BLOCK_CHILD_TAGS.has(c.tagName)) return true;
    }
    return false;
  };

  const pairMatchRowsByY = (dropButtons, card) => {
    // Batch cheap DOM/text checks BEFORE layout/style/innerText reads!
    const rawCands = [];
    const styleCache = new Map();
    const dirCache = new Map();
    const STACK_TAGS = new Set(['DIV', 'P', 'LABEL', 'TD', 'TH', 'SPAN', 'LI', 'DT', 'DD']);
    const getIsRtl = (dropBtn) => {
      const container = dropBtn.parentElement || card;
      if (dirCache.has(container)) return dirCache.get(container);
      const rtl = getComputedStyle(container).direction === 'rtl' || getComputedStyle(card).direction === 'rtl';
      dirCache.set(container, rtl);
      return rtl;
    };

    const dropInfos = dropButtons.map((db, idx) => {
      const dr = db.getBoundingClientRect();
      return { idx, dr, dy: dr.top + dr.height / 2, isRtl: getIsRtl(db) };
    }).filter((d) => d.dr.width > 0 && d.dr.height > 0).sort((a, b) => a.dy - b.dy);
    if (!dropInfos.length) return new Array(dropButtons.length).fill('');

    let minPitch = Infinity;
    for (let i = 1; i < dropInfos.length; i++) {
      const pitch = dropInfos[i].dy - dropInfos[i - 1].dy;
      if (pitch > 8 && pitch < minPitch) minPitch = pitch;
    }

    const isMultiRowStack = (parentEl) => {
      if (styleCache.has(parentEl)) return styleCache.get(parentEl);
      const ps = getComputedStyle(parentEl);
      const isStackLayout = ((ps.display === 'flex' || ps.display === 'inline-flex') && ps.flexDirection.startsWith('column'))
        || ps.display === 'grid' || ps.display === 'inline-grid';
      if (!isStackLayout) {
        styleCache.set(parentEl, false);
        return false;
      }
      // Only split a flex-column/grid container when it actually spans multiple drop rows
      // (keeps a single stacked cell like "Water" + "H2O" intact as one row label!)
      const pr = parentEl.getBoundingClientRect();
      let covered = 0;
      for (let i = 0; i < dropInfos.length; i++) {
        if (dropInfos[i].dy >= pr.top - 12 && dropInfos[i].dy <= pr.bottom + 12) covered++;
      }
      const multi = covered > 1 || (Number.isFinite(minPitch) && pr.height > minPitch * 1.4);
      styleCache.set(parentEl, multi);
      return multi;
    };

    const singleRowBoxCache = new Map();
    const isSingleRowCell = (el) => {
      if (singleRowBoxCache.has(el)) return singleRowBoxCache.get(el);
      if (el === card || el.querySelector(`button, h1, h2, h3, header, ${HEADER_DEDICATED_SEL}`)) {
        singleRowBoxCache.set(el, false);
        return false;
      }
      const er = el.getBoundingClientRect();
      if (er.width === 0 || er.height === 0) {
        singleRowBoxCache.set(el, false);
        return false;
      }
      let covered = 0;
      let minDropH = Infinity;
      for (let i = 0; i < dropInfos.length; i++) {
        const d = dropInfos[i];
        if (d.dr.height < minDropH) minDropH = d.dr.height;
        if (d.dy >= er.top - 12 && d.dy <= er.bottom + 12) covered++;
      }
      const maxH = Number.isFinite(minPitch) ? Math.min(minPitch * 1.15, Math.max(88, minDropH * 2.2)) : Math.max(88, minDropH * 2.2);
      const ok = covered === 1 && er.height <= maxH;
      singleRowBoxCache.set(el, ok);
      return ok;
    };

    const nodes = card.querySelectorAll('div, span, p, label, td, th, li, dt, dd');
    const candExcludeSel = `button, h1, h2, h3, header, ${HEADER_DEDICATED_SEL}, ${SR_EXCLUDE_SEL}`;
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      if (el.closest(candExcludeSel)) continue;
      if (hasBlockChild(el)) {
        // Keep a single-row stacked block cell (e.g. <div>Water</div><div>H2O</div>) intact!
        if (!isVisible(el) || !isSingleRowCell(el)) continue;
        const tcBlock = getVisibleTextNoSrOnly(el);
        if (!tcBlock || INSTRUCTION_RE.test(tcBlock)) continue;
        rawCands.push({ el, p: el.parentElement, tc: tcBlock, needStack: false, isBlockCell: true });
        continue;
      }
      const tc = getVisibleTextNoSrOnly(el);
      if (!tc || INSTRUCTION_RE.test(tc)) continue;
      const p = el.parentElement;
      const needStack = p && p !== card && !p.closest('button, h1, h2, h3') && STACK_TAGS.has(p.tagName)
        && !hasBlockChild(p) && getVisibleTextNoSrOnly(p) !== tc;
      rawCands.push({ el, p, tc, needStack, isBlockCell: false });
    }
    const filtered = rawCands.filter(({ el, p, needStack, isBlockCell }) => {
      if (!isBlockCell && !isVisible(el)) return false;
      if (!needStack) return true;
      return isMultiRowStack(p);
    });
    const blockCells = filtered.filter((c) => c.isBlockCell);
    const innerOnly = filtered.filter((c, i) => {
      // If a single-row stacked block cell wraps this element (and isn't identical text), prefer the full block cell!
      if (!c.isBlockCell && blockCells.some((bc) => bc.el !== c.el && bc.el.contains(c.el))) return false;
      if (c.isBlockCell && blockCells.some((bc) => bc.el !== c.el && bc.el.contains(c.el))) return false;
      return !c.el.firstElementChild || !filtered.some((other, j) => i !== j && !other.isBlockCell && c.el.contains(other.el) && (other.tc === c.tc || other.needStack));
    });
    const uniqueCandidates = innerOnly
      .map(({ el, tc }) => ({ el, text: tc, r: el.getBoundingClientRect() }))
      .filter((c) => c.text && c.r.width > 0 && c.r.height > 0 && !INSTRUCTION_RE.test(c.text));

    const pairs = [];
    for (const d of dropInfos) {
      for (const c of uniqueCandidates) {
        const er = c.r;
        if (d.isRtl ? er.left < d.dr.right - 8 : er.right > d.dr.left + 8) continue;
        const baseMax = Math.max(48, Math.max(d.dr.height, er.height) * 1.15);
        const maxDist = Number.isFinite(minPitch) ? Math.min(baseMax, Math.max(24, minPitch * 0.65)) : baseMax;
        const dist = Math.abs((er.top + er.height / 2) - d.dy);
        const gap = d.isRtl ? Math.max(0, er.left - d.dr.right) : Math.max(0, d.dr.left - er.right);
        if (dist <= maxDist) pairs.push({ dIdx: d.idx, c, dist, gap });
      }
    }
    pairs.sort((a, b) => (Math.abs(a.dist - b.dist) > 2 ? a.dist - b.dist : a.gap - b.gap));

    const result = new Array(dropButtons.length).fill('');
    const usedDrops = new Set();
    const usedEls = new Set();
    for (const p of pairs) {
      if (usedDrops.has(p.dIdx) || usedEls.has(p.c.el)) continue;
      usedDrops.add(p.dIdx);
      usedEls.add(p.c.el);
      result[p.dIdx] = p.c.text;
    }
    return result;
  };

  const isBlankBtn = (lbl, btn) => {
    if (P.BLANK_TOKEN_RE.test(lbl) || BLANK_BTN_RE.test(lbl)) return true;
    if (btn && BLANK_PLACEHOLDER_RE.test(lbl)) {
      const aria = cleanText(btn.getAttribute('aria-label') || '');
      if (aria && BLANK_ARIA_RE.test(aria)) return true;
    }
    return false;
  };
  const countSafeInlineBlanks = (text) => {
    const matches = String(text || '').match(BLANK_INLINE_GLOBAL_RE);
    return matches ? matches.length : 0;
  };

  const isChoice = (type) => type === 'Multiple choice' || type === 'True/False';

  const extractQuestion = (card, prefetchedQNum) => {
    if (!card) return null;
    if (card.getAttribute('aria-busy') === 'true' || card.querySelector('[aria-busy="true"], [data-loading="true"], [data-skeleton], .skeleton')) return null;
    const buttons = [...card.querySelectorAll('button')].filter(isVisible);
    const rawBtnCache = new Map();
    const labelCache = new Map();
    for (const b of buttons) {
      const raw = getText(b);
      rawBtnCache.set(b, raw);
      labelCache.set(b, P.stripTrailingIconText(raw));
    }
    const cachedLabel = (b) => labelCache.get(b) || '';

    if (buttons.some((b) => P.NEXT_RE.test(cachedLabel(b)))) return null;
    if (!buttons.some((b) => P.SUBMIT_RE.test(cachedLabel(b)))) return null;
    const feedbackBanner = [...card.querySelectorAll('[role="status"], .feedback, [data-feedback]')].some((el) => {
      if (!FEEDBACK_RE.test(el.textContent || '')) return false;
      return isVisible(el) && FEEDBACK_RE.test(getText(el));
    });
    if (feedbackBanner) return null;
    const rawText = getText(card);
    if (CHECKING_RE.test(rawText)) return null;

    const liItems = [...card.querySelectorAll('li[data-item-id]')].filter(isVisible);
    const dropButtons = buttons.filter((b) => P.DROP_RE.test(cachedLabel(b)));
    const blankButtons = buttons.filter((b) => isBlankBtn(cachedLabel(b), b));
    const draggables = buttons.filter((b) => b.getAttribute('draggable') === 'true');

    const isReorder = liItems.length > 0;
    const isMatch = !isReorder && (
      dropButtons.length > 0 ||
      (draggables.length > 0 && /(?:Drop here|અહીં\s*(?:મૂકો|ડ્રોપ\s*કરો)|यहा[ँं]\s*(?:छोड़ें|डालें|रखें)|tap on the left side|ડાબી બાજુ પર ટૅપ|बाईं ओर टैप)/i.test(rawText))
    );
    const isFill = !isReorder && !isMatch && (
      blankButtons.length > 0 ||
      (draggables.length > 0 && (BLANK_INLINE_RE.test(rawText) || /(?:Select a word|tap the blank|ખાલી જગ્યા|रिक्त स्थान)/i.test(rawText)))
    );

    const GENERIC_HEADING_RE = /^(?:(?:question|q\.?|#)\s*[\d૦-૯०-९]+(?:\s*(?:\/|of)\s*[\d૦-૯०-९]+)?\s*[:.\-]?|multiple\s*choice|single\s*choice|true\s*(?:\/|or)\s*false|match(?:\s+the\s+following|\s+columns|\s+pairs)?|reorder(?:\s+the\s+steps|\s+in\s+order)?|arrange\s+in\s+order|put\s+in\s+order|complete\s+the\s+sentence|choose\s+the\s+correct\s+(?:answer|option)|select\s+the\s+correct\s+(?:answer|option)|fill\s+in\s+the\s+blanks?|પ્રશ્ન\s*[\d૦-૯०-९]+(?:\s*(?:\/|માંથી)\s*[\d૦-૯०-९]+)?\s*[:.\-]?|જોડકાં\s*જોડો|ખાલી\s*જગ્યા\s*પૂરો|ક્રમમાં\s*ગોઠવો|યોગ્ય\s*ક્રમમાં\s*ગોઠવો|જવાબ\s*પસંદ\s*કરો|प्रश्न\s*[\d૦-૯०-९]+(?:\s*(?:\/|में से)\s*[\d૦-૯०-९]+)?\s*[:.\-]?|सही\s*जोड़ी\s*मिलाएं|रिक्त\s*स्थान\s*भरें|सही\s*उत्तर\s*चुनें|क्रम\s*में\s*लगाएं)$/i;
    let stemHCache;
    const getVisibleStemHeading = () => {
      if (stemHCache !== undefined) return stemHCache;
      for (const h of card.querySelectorAll('h1, h2, h3')) {
        if (!isVisible(h)) continue;
        const ht = cleanText(getText(h));
        if (!ht || GENERIC_HEADING_RE.test(ht)) continue;
        return (stemHCache = ht);
      }
      return (stemHCache = '');
    };

    let type = 'Multiple choice';
    let rows = [];
    let options = [];
    let items = [];
    let itemIds = [];
    let question = '';
    let expectedBlankCount = 0;

    const textBeforeControls = rawText.split(CONTROLS_SPLIT_RE)[0] || '';
    const lines = textBeforeControls.split('\n').map(cleanText).filter(Boolean);
    const firstStemLine = () => lines.find((l) => !GENERIC_HEADING_RE.test(l) && !INSTRUCTION_RE.test(l)) || '';

    if (isReorder) {
      type = 'Reorder';
      items = getReorderItemsClean(liItems);
      itemIds = liItems.map((li) => li.dataset.itemId || '');
      question = getVisibleStemHeading() || firstStemLine() || lines[0] || 'Reorder';
    } else if (isMatch) {
      type = 'Match';
      const rawRows = dropButtons.map((db) => getMatchRowLabel(db, dropButtons, card));
      if (rawRows.length && rawRows.every(Boolean)) {
        rows = rawRows;
      } else {
        // Fallback for 2-column CSS Grid/Flexbox layouts: pair each Drop button by visual Y height!
        const yRows = pairMatchRowsByY(dropButtons, card);
        if (yRows.length && yRows.every(Boolean)) {
          rows = yRows;
        } else {
          const allCardLines = rawText.split('\n').map(cleanText).filter(Boolean);
          rows = allCardLines.filter((l, i) => !INSTRUCTION_RE.test(l) && P.DROP_RE.test(P.stripTrailingIconText(allCardLines[i + 1] || '')));
        }
      }
      const poolButtons = draggables.length
        ? draggables
        : buttons.filter((b) => !P.SUBMIT_RE.test(cachedLabel(b)) && !P.DROP_RE.test(cachedLabel(b)) && !isBlankBtn(cachedLabel(b), b) && !isUtilityBtn(b, cachedLabel(b)));
      options = poolButtons.map((b) => cleanText(cachedLabel(b))).filter(Boolean);
      question = getVisibleStemHeading() || firstStemLine() || lines[0] || 'Match';
    } else if (isFill) {
      type = 'Fill in the blank';
      const poolButtons = draggables.length
        ? draggables
        : buttons.filter((b) => !P.SUBMIT_RE.test(cachedLabel(b)) && !P.DROP_RE.test(cachedLabel(b)) && !isBlankBtn(cachedLabel(b), b) && !isUtilityBtn(b, cachedLabel(b)));
      options = poolButtons.map((b) => cleanText(cachedLabel(b))).filter(Boolean);
      const poolSet = new Set([...poolButtons, ...buttons.filter((b) => P.SUBMIT_RE.test(cachedLabel(b)) || isUtilityBtn(b, cachedLabel(b)))]);
      const fullFillQ = getCardQuestionText(card, poolSet);
      const splitFillQ = fullFillQ.split(CONTROLS_SPLIT_RE)[0] || '';
      const rawQ = BLANK_INLINE_RE.test(splitFillQ) ? splitFillQ : (fullFillQ || textBeforeControls);
      question = cleanText(rawQ.replace(/\n+/g, ' ')) || cleanText(textBeforeControls.replace(/\n+/g, ' '));
      const inlineBlanks = countSafeInlineBlanks(question);
      expectedBlankCount = blankButtons.length ? Math.max(blankButtons.length, inlineBlanks) : Math.max(1, inlineBlanks);
    } else {
      const optButtons = buttons.filter((b) => !P.SUBMIT_RE.test(cachedLabel(b)) && !P.DROP_RE.test(cachedLabel(b)) && !isBlankBtn(cachedLabel(b), b) && !isUtilityBtn(b, cachedLabel(b)));
      options = optButtons.map((b) => cleanText(cachedLabel(b))).filter(Boolean);
      type = isTfOptions(options) ? 'True/False' : 'Multiple choice';
      const stemH = getVisibleStemHeading();
      if (stemH) {
        question = stemH;
      } else {
        const optSet = new Set(buttons);
        const nonBtnQ = getCardQuestionText(card, optSet).split(CONTROLS_SPLIT_RE)[0] || '';
        const optLineSet = new Set(
          optButtons.flatMap((b) => (rawBtnCache.get(b) || '').split('\n').map(cleanText).filter(Boolean))
        );
        question = cleanText(nonBtnQ) || cleanText(lines.filter((l) => !optLineSet.has(l)).join(' '));
      }
    }

    // Reject hydrating / loading / empty skeleton cards so they never poison lastQKey!
    if (type === 'Reorder' && (items.length < 2 || items.some(item => !item) ||
        itemIds.some(id => !id.trim()) || new Set(itemIds).size !== items.length)) return null;
    if (type === 'Match' && (rows.length < 2 || !rows.every(Boolean) || options.length < 2 || (dropButtons.length > 0 && rows.length !== dropButtons.length))) return null;
    if (type !== 'Reorder' && type !== 'Match' && (!cleanText(question) || (isChoice(type) ? options.length < 2 : !options.length))) return null;

    const qNum = prefetchedQNum !== undefined ? prefetchedQNum : getQuestionNumber();
    // A partial drag changes the DOM order. Keep numbers tied to the prompt
    // already copied or sent, but only while every ID still has its original label.
    if (type === 'Reorder' && currentQuestion?.type === 'Reorder' &&
        Array.isArray(currentQuestion.itemIds) &&
        currentQuestion.questionNumber?.current === qNum?.current &&
        currentQuestion.questionNumber?.total === qNum?.total &&
        currentQuestion.itemIds.length === itemIds.length) {
      const labels = new Map(itemIds.map((id, index) => [id, items[index]]));
      const sameItems = currentQuestion.itemIds.every((id, index) => labels.get(id) === currentQuestion.items[index]);
      const firstItemAsStem = !getVisibleStemHeading() &&
        question === items[0] && currentQuestion.question === currentQuestion.items[0];
      if (sameItems && (question === currentQuestion.question || firstItemAsStem)) {
        question = currentQuestion.question;
        items = currentQuestion.items;
        itemIds = currentQuestion.itemIds;
      }
    }
    // Choice labels and order are immutable while answering. Include them in
    // full so a reused counter or a long common prefix cannot match an old run.
    let signature;
    if (isChoice(type)) {
      signature = JSON.stringify([qNum?.current, qNum?.total, type, question, options]);
    } else if (type === 'Reorder') {
      signature = JSON.stringify([qNum?.current, qNum?.total, type, question, itemIds, items]);
    } else if (qNum) {
      signature = `${qNum.current}/${qNum.total}::${P.norm(question).slice(0, 48)}`;
    } else {
      const listDigest = (type === 'Reorder' ? items : (type === 'Match' ? rows : options))
        .map((x) => P.norm(x).slice(0, 16)).join('|').slice(0, 80);
      signature = `${type}::${P.norm(question).slice(0, 96)}::${listDigest}`;
    }

    const payload = {
      hasMedia: !!card.querySelector('img, video, audio, canvas, iframe, [role="img"]'),
      practiceQuiz: /^\/practice-quiz\/?$/.test(location.pathname),
      pageId: performance.timeOrigin,
      type,
      question,
      rows,
      options,
      items,
      itemIds,
      expectedBlankCount,
      questionNumber: qNum,
      signature
    };
    payload.prompt = P.formatPrompt(payload);
    return payload;
  };

  // --- Shadow DOM Live Status HUD ---
  let hudHost = null;
  let hudRefs = null;
  let timerInterval = null;

  const formatDuration = (ms) => {
    if (ms == null || ms < 0) return '';
    if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
    const totalSec = Math.floor(ms / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return `${min}:${String(sec).padStart(2, '0')}`;
  };

  const inferStatusFromText = (text) => {
    const t = String(text || '');
    if (/Extension reloaded|Error:|Fill error:|Copy failed/i.test(t)) return { step: 'error', error: t };
    if (/Retrying/i.test(t)) return { step: 'retrying', error: '' };
    if (/Asking |Waiting for |sending to /i.test(t)) return { step: 'asking', error: '' };
    if (/Copying|Copied:/i.test(t)) return { step: 'copying', error: '' };
    if (/Got answer|filling|Parsing clipboard/i.test(t)) return { step: 'filling', error: '' };
    if (/Submitted|Checking answer|Clicked/i.test(t)) return { step: 'checking', error: '' };
    if (/Quiz complete|Filled! Review/i.test(t)) return { step: 'done', error: '' };
    return { step: 'idle', error: '' };
  };

  const isContextInvalidated = (err) => /context invalidated/i.test(String((err && err.message) || err || ''));

  let bridgePort = null;
  let portPingTimer = null;
  let portReconnectTimer = null;

  const stopBridgePort = () => {
    if (portPingTimer) { clearInterval(portPingTimer); portPingTimer = null; }
    if (portReconnectTimer) { clearTimeout(portReconnectTimer); portReconnectTimer = null; }
    if (bridgePort) {
      const p = bridgePort;
      bridgePort = null;
      try { p.disconnect(); } catch {}
    }
  };

  const connectBridgePort = () => {
    if (tornDown || bridgePort) return;
    if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.id || typeof chrome.runtime.connect !== 'function') return;
    try {
      const port = chrome.runtime.connect({ name: 'g3q-bridge-port' });
      bridgePort = port;
      port.onDisconnect.addListener(() => {
        if (bridgePort === port) bridgePort = null;
        if (portPingTimer) { clearInterval(portPingTimer); portPingTimer = null; }
        if (tornDown || !chrome.runtime?.id) return;
        if (!portReconnectTimer) {
          portReconnectTimer = setTimeout(() => {
            portReconnectTimer = null;
            connectBridgePort();
          }, 1500);
        }
      });
      portPingTimer = setInterval(() => {
        if (tornDown || !chrome.runtime?.id || bridgePort !== port) {
          if (portPingTimer) { clearInterval(portPingTimer); portPingTimer = null; }
          return;
        }
        try { port.postMessage({ type: 'ping' }); } catch {}
      }, 20000);
    } catch {}
  };

  const teardownOnInvalidated = () => {
    if (tornDown) return;
    stopBridgePort();
    if (checkTimer) { clearTimeout(checkTimer); checkTimer = null; }
    checkQueued = false; checkPending = false;
    if (pollIntervalId) { clearInterval(pollIntervalId); pollIntervalId = null; }
    if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
    if (startObserverTimer) { clearTimeout(startObserverTimer); startObserverTimer = null; }
    try { observer.disconnect(); } catch {}
    try { chrome.runtime.onMessage.removeListener(onMessage); } catch {}
    window.removeEventListener('click', freezeOnSubmit, true);
    try { window.removeEventListener('keydown', onShortcutKeyDown, true); } catch {}
    try { window.removeEventListener('resize', onHudResize); } catch {}
    if (hudHost && hudHost.isConnected) {
      updateStatus({ step: 'error', text: 'Extension reloaded', error: 'Open the extension and press Start to reconnect.' });
    }
    tornDown = true;
  };
  window.__g3qBridgeTeardown = () => {
    if (tornDown) return;
    tornDown = true;
    stopBridgePort();
    if (checkTimer) { clearTimeout(checkTimer); checkTimer = null; }
    checkQueued = false; checkPending = false;
    if (pollIntervalId) { clearInterval(pollIntervalId); pollIntervalId = null; }
    if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
    if (startObserverTimer) { clearTimeout(startObserverTimer); startObserverTimer = null; }
    try { observer.disconnect(); } catch {}
    try { chrome.runtime.onMessage.removeListener(onMessage); } catch {}
    window.removeEventListener('click', freezeOnSubmit, true);
    try { window.removeEventListener('keydown', onShortcutKeyDown, true); } catch {}
    try { window.removeEventListener('resize', onHudResize); } catch {}
    try { hudHost?.remove(); } catch {}
    hudHost = null;
    hudRefs = null;
  };
  connectBridgePort();

  const applyHudPos = (pos, forceNarrow = false) => {
    if (!hudHost) return;
    if (!pos || !Number.isFinite(pos.left) || !Number.isFinite(pos.top) || (!forceNarrow && window.innerWidth <= 1024)) {
      hudHost.style.left = '';
      hudHost.style.top = '';
      hudHost.style.right = '';
      hudHost.style.bottom = '';
      hudHost.style.transform = '';
      return;
    }
    const rect = hudHost.getBoundingClientRect();
    const maxLeft = Math.max(8, window.innerWidth - (rect.width || 352) - 8);
    const maxTop = Math.max(8, window.innerHeight - (rect.height || 140) - 8);
    const clampedLeft = Math.min(maxLeft, Math.max(8, Math.round(pos.left)));
    const clampedTop = Math.min(maxTop, Math.max(8, Math.round(pos.top)));
    if (forceNarrow || window.innerWidth > 1024) hudPos = { left: clampedLeft, top: clampedTop };
    hudHost.style.left = `${clampedLeft}px`;
    hudHost.style.top = `${clampedTop}px`;
    hudHost.style.right = 'auto';
    hudHost.style.bottom = 'auto';
    hudHost.style.transform = 'none';
  };
  const onHudResize = () => {
    if (tornDown || !hudPos || !hudHost || !hudHost.isConnected) return;
    applyHudPos(hudPos);
  };
  window.addEventListener('resize', onHudResize);

  // Simple 2-key shortcuts that override page keyboard handlers on the quiz tab.
  const onShortcutKeyDown = (e) => {
    if (tornDown || e.repeat || clipboardMode()) return;
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const code = e.code;
    if (code !== 'KeyZ' && code !== 'KeyX' && code !== 'KeyC') return;
    e.preventDefault();
    e.stopPropagation();
    if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
    if (code === 'KeyZ') {
      if (!settings.enabled) safeSend({ type: 'SET_ENABLED', enabled: true });
    } else if (code === 'KeyX') {
      if (settings.enabled) safeSend({ type: 'SET_ENABLED', enabled: false });
    } else if (code === 'KeyC') {
      safeSend({ type: 'RESTART_AUTO' });
    }
  };
  window.addEventListener('keydown', onShortcutKeyDown, true);

  const safeSend = (msg) => {
    if (tornDown) return;
    try {
      if (!chrome.runtime || !chrome.runtime.id) {
        teardownOnInvalidated();
        return;
      }
      const ret = chrome.runtime.sendMessage(msg, () => {
        const le = chrome.runtime?.lastError;
        if (le && isContextInvalidated(le)) {
          teardownOnInvalidated();
        }
      });
      if (ret && typeof ret.catch === 'function') {
        ret.catch((err) => {
          if (isContextInvalidated(err)) {
            teardownOnInvalidated();
          }
        });
      }
    } catch {
      teardownOnInvalidated();
    }
  };

  const HUD_CSS = `
    :host {
      all: initial;
      position: fixed;
      top: 16px;
      right: 16px;
      z-index: 2147483647;
      color-scheme: dark;
      -webkit-font-smoothing: antialiased;
      -moz-osx-font-smoothing: grayscale;
      font-family: "Inter", "SF Pro Text", "Segoe UI Variable Text", "Segoe UI", system-ui, -apple-system, sans-serif;
    }
    @media (max-width: 1024px) {
      :host { top: auto; bottom: 12px; left: 50%; right: auto; transform: translateX(-50%); }
    }
    /* Move the panel off the answer area during input, including the wait
       for Next. Never let the status strip intercept a click or drag. */
    :host([data-quiz-input]) {
      top: 4px !important;
      right: 4px !important;
      left: auto !important;
      bottom: auto !important;
      transform: none !important;
      pointer-events: none !important;
    }
    :host([data-quiz-input]) .hud {
      width: fit-content;
      max-width: min(240px, calc(100vw - 8px));
      transition: none;
      box-shadow: none;
    }
    :host([data-quiz-input]) .hud-header { padding: 5px 10px; }
    :host([data-quiz-input]) .hud-body,
    :host([data-quiz-input]) .provider-pill,
    :host([data-quiz-input]) .chevron,
    :host([data-quiz-input]) .progress-track { display: none; }
    :host([data-quiz-input]) .pill-meta { display: block; }
    :host([data-quiz-input]) .hud:has(#hudStopBtn:enabled) .hud-header::after {
      content: 'Alt+X Stop';
      font-size: 11px;
      white-space: nowrap;
      color: #ddd;
    }
    *, *::before, *::after { box-sizing: border-box; }
    .hud {
      --accent: #cbd5e1;
      --accent-soft: rgba(203, 213, 225, 0.14);
      --accent-border: rgba(255, 255, 255, 0.13);
      --accent-glow: rgba(148, 163, 184, 0.18);
      --bar-grad: linear-gradient(90deg, #94a3b8, #cbd5e1);
      position: relative;
      width: min(364px, calc(100vw - 24px));
      max-height: calc(100vh - 32px);
      overflow: auto;
      background: #141416;
      color: #fafafa;
      border: 1px solid #414145;
      border-radius: 16px;
      box-shadow: 0 10px 32px rgba(0, 0, 0, 0.24);
      font-size: 14px;
      line-height: 1.38;
      letter-spacing: -0.006em;
      transition: border-color 220ms cubic-bezier(.22,1,.36,1), box-shadow 260ms cubic-bezier(.22,1,.36,1), width 200ms cubic-bezier(.22,1,.36,1);
      contain: layout style;
    }
    .hud[data-step="retrying"] { --accent: #fcd34d; --accent-soft: rgba(251,191,36,0.16);  --accent-border: rgba(252,211,77,0.38);  --accent-glow: rgba(245,158,11,0.40);  --bar-grad: linear-gradient(90deg, #f59e0b, #fde68a); }
    .hud[data-step="done"]     { --accent: #6ee7b7; --accent-soft: rgba(52,211,153,0.16);  --accent-border: rgba(110,231,183,0.36); --accent-glow: rgba(16,185,129,0.36);  --bar-grad: linear-gradient(90deg, #10b981, #6ee7b7); }
    .hud[data-step="error"]    { --accent: #fda4af; --accent-soft: rgba(244,63,94,0.18);   --accent-border: rgba(253,164,175,0.46); --accent-glow: rgba(244,63,94,0.42);   --bar-grad: linear-gradient(90deg, #e11d48, #fda4af); }
    .hud[data-collapsed="true"] { width: auto; max-width: min(340px, calc(100vw - 24px)); border-radius: 999px; }
    .hud[data-collapsed="true"] .hud-body,
    .hud[data-collapsed="true"] .progress-track { display: none; }
    .hud[data-collapsed="true"] .hud-header { padding: 8px 13px; }
    .hud[data-collapsed="true"] .chevron { transform: rotate(-45deg); margin-top: -1px; }
    .hud[data-collapsed="false"] .pill-meta { display: none; }
    .hud[data-collapsed="true"] .provider-pill { display: none; }

    .hud-header {
      display: flex;
      align-items: center;
      gap: 9px;
      padding: 11px 14px 10px;
      cursor: grab;
      user-select: none;
      touch-action: none;
      transition: background-color 160ms ease;
    }
    .hud-header.is-dragging { cursor: grabbing; }
    .hud-header:hover { background: rgba(255, 255, 255, 0.045); }
    .hud-header:focus-visible, .btn:focus-visible { outline: 2px solid rgba(165, 180, 252, 0.75); outline-offset: -2px; }

    .status-orb {
      position: relative;
      width: 16px;
      height: 16px;
      flex: 0 0 16px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    .dot {
      position: relative;
      width: 8px;
      height: 8px;
      border-radius: 50%;
      background: var(--accent);
      box-shadow: 0 0 10px var(--accent-glow), 0 0 0 2px rgba(255, 255, 255, 0.06);
      flex: 0 0 auto;
      contain: layout style;
    }
    .hud[data-step="asking"] .dot {
      width: 14px;
      height: 14px;
      background: transparent;
      box-shadow: none;
      border: 2px solid rgba(165, 180, 252, 0.22);
      border-top-color: #a5b4fc;
      border-right-color: #38bdf8;
      animation: spin 0.72s linear infinite;
      will-change: transform;
    }
    .hud[data-step="asking"] .status-orb::before {
      content: '';
      position: absolute;
      inset: 4px;
      border-radius: 50%;
      background: radial-gradient(circle, rgba(165, 180, 252, 0.65) 0%, rgba(56, 189, 248, 0) 75%);
      animation: corePulse 1.4s ease-in-out infinite;
    }
    .hud[data-step="copying"] .status-orb::after,
    .hud[data-step="retrying"] .status-orb::after,
    .hud[data-step="filling"] .status-orb::after,
    .hud[data-step="checking"] .status-orb::after {
      content: '';
      position: absolute;
      inset: 1px;
      border-radius: 50%;
      border: 1.5px solid var(--accent);
      opacity: 0;
      animation: beacon 1.35s cubic-bezier(.16,1,.3,1) infinite;
    }
    .hud[data-step="copying"] .dot,
    .hud[data-step="retrying"] .dot,
    .hud[data-step="filling"] .dot,
    .hud[data-step="checking"] .dot {
      animation: corePulse 1.2s ease-in-out infinite;
    }

    .step-label {
      font-weight: 650;
      font-size: 15px;
      letter-spacing: -0.012em;
      color: #f8fafc;
      white-space: nowrap;
    }
    .provider-pill {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      padding: 2px 7px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 600;
      letter-spacing: 0.01em;
      color: rgba(226, 232, 240, 0.88);
      background: rgba(255, 255, 255, 0.075);
      border: 1px solid rgba(255, 255, 255, 0.11);
      white-space: nowrap;
      flex: 0 1 auto;
    }
    .provider-pill:empty { display: none; }
    .pill-meta {
      font-size: 13px;
      color: rgba(226, 232, 240, 0.78);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      min-width: 0;
    }
    .clocks { margin-left: auto; display: grid; justify-items: end; line-height: 1.15; }
    .quiz-total { color: #cbd5e1; font-size: 12px; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .quiz-total:empty { display: none; }
    .step-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
    .timer {
      margin-left: auto;
      min-width: 3.4ch;
      text-align: right;
      font-size: 14px;
      font-weight: 650;
      color: var(--accent);
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      text-shadow: 0 0 12px var(--accent-glow);
    }
    .timer.is-last { color: rgba(148, 163, 184, 0.9); font-weight: 500; text-shadow: none; }
    .timer:empty { display: none; min-width: 0; }
    .chevron {
      width: 6px;
      height: 6px;
      margin-left: 2px;
      margin-top: -3px;
      border-right: 1.7px solid rgba(226, 232, 240, 0.72);
      border-bottom: 1.7px solid rgba(226, 232, 240, 0.72);
      transform: rotate(45deg);
      flex: 0 0 6px;
      transition: transform 180ms cubic-bezier(.22,1,.36,1), margin-top 180ms ease;
    }

    .progress-track {
      position: relative;
      height: 2.5px;
      width: 100%;
      background: rgba(255, 255, 255, 0.065);
      overflow: hidden;
    }
    .progress-fill {
      height: 100%;
      width: 0%;
      background: var(--bar-grad);
      border-radius: 0 999px 999px 0;
      box-shadow: 0 0 10px var(--accent-glow);
      transition: width 320ms cubic-bezier(.22,1,.36,1);
    }
    .progress-shimmer {
      position: absolute;
      inset: 0;
      background: linear-gradient(90deg, transparent 0%, rgba(255, 255, 255, 0.14) 35%, var(--accent) 52%, rgba(255, 255, 255, 0.14) 68%, transparent 100%);
      opacity: 0;
      transform: translateX(-100%);
      pointer-events: none;
    }
    .hud[data-step="asking"] .progress-shimmer,
    .hud[data-step="retrying"] .progress-shimmer,
    .hud[data-step="filling"] .progress-shimmer,
    .hud[data-step="checking"] .progress-shimmer,
    .hud[data-step="copying"] .progress-shimmer {
      opacity: 0.72;
      animation: shimmer 1.35s cubic-bezier(.4,0,.2,1) infinite;
    }

    .hud-body {
      padding: 10px 14px 12px;
      display: flex;
      flex-direction: column;
      gap: 9px;
    }
    .meta-row {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 5px;
      min-width: 0;
    }
    .chip {
      padding: 2.5px 8px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 650;
      letter-spacing: 0.01em;
      white-space: nowrap;
      flex: 0 0 auto;
    }
    .chip:empty { display: none; }
    .chip.progress {
      background: rgba(255, 255, 255, 0.10);
      border: 1px solid rgba(255, 255, 255, 0.12);
      color: #f8fafc;
      font-variant-numeric: tabular-nums;
    }
    .chip.qtype {
      background: var(--accent-soft);
      border: 1px solid var(--accent-border);
      color: var(--accent);
    }
    .chip.result { font-weight: 650; }
    .chip.result.is-correct {
      background: rgba(16, 185, 129, 0.18);
      color: #6ee7b7;
      border: 1px solid rgba(110, 231, 183, 0.34);
    }
    .chip.result.is-incorrect {
      background: rgba(244, 63, 94, 0.20);
      color: #fda4af;
      border: 1px solid rgba(253, 164, 175, 0.36);
    }
    .chip.score {
      margin-left: auto;
      background: rgba(255, 255, 255, 0.065);
      color: #e2e8f0;
      border: 1px solid rgba(255, 255, 255, 0.11);
      font-variant-numeric: tabular-nums;
    }

    .status-panel {
      display: flex;
      flex-direction: column;
      gap: 7px;
      padding: 8px 10px;
      border-radius: 11px;
      background: rgba(255, 255, 255, 0.042);
      border: 1px solid rgba(255, 255, 255, 0.08);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05);
    }
    .status-panel:has(.subtext:empty):has(.answer-preview:empty):has(.timing-row:empty) { display: none; }
    .subtext {
      font-size: 14px;
      font-weight: 500;
      color: rgba(241, 245, 249, 0.90);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      min-width: 0;
    }
    .answer-preview {
      color: #6ee7b7;
      font-size: 13px;
      font-weight: 600;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      min-width: 0;
    }
    .subtext, .answer-preview {
      white-space: normal;
      overflow-wrap: anywhere;
      display: -webkit-box;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
    }
    .answer-preview:empty, .subtext:empty { display: none; }
    .timing-row {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 5px;
      padding-top: 6px;
      border-top: 1px solid rgba(255, 255, 255, 0.07);
    }
    .timing-row:empty { display: none; }
    .stat-tile {
      display: flex;
      flex-direction: column;
      gap: 1px;
      padding: 4px 6px;
      border-radius: 7px;
      background: rgba(15, 23, 42, 0.38);
      border: 1px solid rgba(255, 255, 255, 0.06);
      min-width: 0;
    }
    .stat-label {
      font-size: 11px;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.06em;
      color: #c1c1c6;
    }
    .stat-value {
      font-size: 13px;
      font-weight: 650;
      color: #e2e8f0;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .error-box {
      background: linear-gradient(180deg, rgba(136, 19, 55, 0.30) 0%, rgba(76, 5, 25, 0.40) 100%);
      border: 1px solid rgba(253, 164, 175, 0.34);
      border-radius: 10px;
      padding: 8px 10px 8px 12px;
      box-shadow: inset 2.5px 0 0 rgba(251, 113, 133, 0.90), inset 0 1px 0 rgba(255, 255, 255, 0.05);
      display: flex;
      flex-direction: column;
      gap: 4px;
    }
    .error-box[hidden] { display: none; }
    .error-text {
      margin: 0;
      font-size: 13px;
      line-height: 1.4;
      color: #ffe4e6;
      max-height: 76px;
      overflow-y: auto;
      word-break: break-word;
    }

    .controls {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 6px;
      padding-top: 1px;
    }
    .controls[hidden] { display: none; }
    .controls.manual { grid-template-columns: repeat(2, 1fr); }
    .btn {
      appearance: none;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 2px;
      border-radius: 10px;
      padding: 6px 6px;
      min-height: 46px;
      font-family: inherit;
      line-height: 1.2;
      color: #f8fafc;
      cursor: pointer;
      white-space: nowrap;
      text-align: center;
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.14);
      transition: background 160ms ease, border-color 160ms ease, transform 90ms ease, opacity 160ms ease, box-shadow 160ms ease;
    }
    .btn-title { display: block; font-size: 13px; font-weight: 650; letter-spacing: -0.005em; }
    .btn-kbd {
      display: inline-block;
      padding: 1px 4px;
      border-radius: 4px;
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.02em;
      color: rgba(248, 250, 252, 0.72);
      background: rgba(255, 255, 255, 0.09);
      line-height: 1.25;
    }
    .btn:hover:not(:disabled) { transform: translateY(-0.5px); }
    .btn:not(:disabled):active { transform: translateY(0.5px) scale(0.985); }
    .btn {
      background: #29292d;
      border: 1px solid #48484e;
    }
    .btn-start:enabled, .btn-stop:enabled {
      background: #fafafa;
      color: #161616;
    }
    .btn-start:enabled .btn-kbd, .btn-stop:enabled .btn-kbd {
      background: #e4e4e7;
      color: #353539;
    }
    .btn:hover:enabled { filter: brightness(1.15); border-color: #aaa; }
    .btn:disabled {
      background: rgba(255, 255, 255, 0.045);
      border: 1px solid rgba(255, 255, 255, 0.075);
      color: #a1a1aa;
      box-shadow: none;
      cursor: not-allowed;
    }
    .btn:disabled .btn-kbd {
      color: #99999f;
      background: rgba(255, 255, 255, 0.04);
    }

    @keyframes spin { to { transform: rotate(360deg); } }
    @keyframes corePulse { 0%,100% { opacity: 1; transform: scale(1); } 50% { opacity: 0.52; transform: scale(0.84); } }
    @keyframes beacon { 0% { opacity: 0.75; transform: scale(0.65); } 100% { opacity: 0; transform: scale(1.65); } }
    @keyframes shimmer { 0% { transform: translateX(-100%); } 100% { transform: translateX(100%); } }
    @media (prefers-reduced-motion: reduce) {
      .hud, .hud-header, .chevron, .btn, .progress-fill { transition: none !important; }
      .dot, .status-orb::before, .status-orb::after, .progress-shimmer { animation: none !important; }
      .hud[data-step="asking"] .dot { width: 8px; height: 8px; background: var(--accent); border: 0; }
      .progress-shimmer { opacity: 0 !important; }
    }
  `;

  const ensureWidget = () => {
    if (tornDown) return;
    if (hudHost && hudHost.isConnected) return;
    if (!document.body || !document.querySelector('[data-quiz-question-card]')) return;
    // Remove any orphaned HUD left behind by a reloaded extension world before re-injecting
    const existing = document.getElementById('g3q-ai-bridge-widget');
    if (existing) existing.remove();
    hudHost = document.createElement('div');
    hudHost.id = 'g3q-ai-bridge-widget';
    const shadow = hudHost.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = HUD_CSS;

    const root = document.createElement('div');
    root.className = 'hud';
    root.dataset.step = 'idle';
    root.dataset.collapsed = String(hudCollapsed);
    root.setAttribute('role', 'region');
    root.setAttribute('aria-label', 'G3Q AI Bridge');

    const makeEl = (tag, attrs, text) => {
      const node = document.createElement(tag);
      if (attrs) {
        for (const [k, v] of Object.entries(attrs)) {
          if (v !== undefined && v !== null) node.setAttribute(k, String(v));
        }
      }
      if (text !== undefined) node.textContent = text;
      return node;
    };

    const toggle = makeEl('div', {
      class: 'hud-header',
      id: 'hudToggle',
      role: 'button',
      tabindex: '0',
      'aria-expanded': String(!hudCollapsed),
      'aria-controls': 'hudBody',
      title: 'Click to expand/collapse · Drag to move · Double-click to reset position'
    });
    const orb = makeEl('span', { class: 'status-orb', 'aria-hidden': 'true' });
    const dot = makeEl('span', { class: 'dot' });
    orb.append(dot);
    const step = makeEl('span', { class: 'step-label', id: 'hudStep', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' }, 'Idle');
    const providerPill = makeEl('span', { class: 'provider-pill', id: 'hudProvider' }, activeAiName());
    const pillMeta = makeEl('span', { class: 'pill-meta', id: 'hudPillMeta' });
    const timer = makeEl('span', { class: 'timer', id: 'hudTimer', 'aria-hidden': 'true' });
    const chevron = makeEl('span', { class: 'chevron', 'aria-hidden': 'true' });
    const clocks = makeEl('span', { class: 'clocks' });
    const quizTotal = makeEl('span', { class: 'quiz-total', id: 'hudQuizTotal', title: 'Quiz time in seconds. ≈ means estimated from observed questions.' });
    clocks.append(timer, quizTotal);
    toggle.append(orb, step, providerPill, pillMeta, clocks, chevron);

    const progressTrack = makeEl('div', { class: 'progress-track', 'aria-hidden': 'true' });
    const progressFill = makeEl('div', { class: 'progress-fill', id: 'hudProgressBar' });
    const progressShimmer = makeEl('div', { class: 'progress-shimmer' });
    progressTrack.append(progressFill, progressShimmer);

    const body = makeEl('div', { class: 'hud-body', id: 'hudBody' });
    const metaRow = makeEl('div', { class: 'meta-row' });
    const progress = makeEl('span', { class: 'chip progress', id: 'hudProgress' });
    const qType = makeEl('span', { class: 'chip qtype', id: 'hudQType' });
    const resultBadge = makeEl('span', { class: 'chip result', id: 'hudResult' });
    const scoreChip = makeEl('span', { class: 'chip score', id: 'hudScore' });
    metaRow.append(progress, qType, resultBadge, scoreChip);

    const statusPanel = makeEl('div', { class: 'status-panel' });
    const subtext = makeEl('div', { class: 'subtext', id: 'hudSubtext' });
    const answerPreview = makeEl('div', { class: 'answer-preview', id: 'hudAnswer' });
    const timing = makeEl('div', { class: 'timing-row', id: 'hudTiming' });
    statusPanel.append(subtext, answerPreview, timing);

    const errorBox = makeEl('div', { class: 'error-box', id: 'hudErrorBox', hidden: '' });
    const errorText = makeEl('p', { class: 'error-text', id: 'hudErrorText', role: 'alert', 'aria-atomic': 'true' });
    errorBox.append(errorText);

    const makeActionBtn = (cls, id, label, kbd, ariaLabel, keyShortcut, titleText) => {
      const btn = makeEl('button', {
        class: `btn ${cls}`,
        id,
        type: 'button',
        'aria-label': ariaLabel,
        'aria-keyshortcuts': keyShortcut,
        title: titleText
      });
      const t = makeEl('span', { class: 'btn-title' }, label);
      const k = makeEl('span', { class: 'btn-kbd', 'aria-hidden': 'true' }, kbd);
      btn.append(t, k);
      return btn;
    };

    const controls = makeEl('div', { class: 'controls', role: 'group', 'aria-label': 'Auto controls' });
    const startBtn = makeActionBtn('btn-start', 'hudStartBtn', 'Start', 'Alt+Z', 'Start G3Q Auto (Alt+Z)', 'Alt+Z', 'Start Auto (Alt+Z)');
    const stopBtn = makeActionBtn('btn-stop', 'hudStopBtn', 'Stop', 'Alt+X', 'Stop G3Q Auto (Alt+X)', 'Alt+X', 'Stop Auto (Alt+X)');
    const restartBtn = makeActionBtn('btn-restart', 'hudRestartBtn', 'Restart', 'Alt+C', 'Restart G3Q Auto (Alt+C)', 'Alt+C', 'Restart Auto on current question (Alt+C)');
    controls.append(startBtn, stopBtn, restartBtn);

    const manual = makeEl('div', { class: 'controls manual', hidden: '', role: 'group', 'aria-label': 'Clipboard controls' });
    const copyBtn = makeEl('button', { class: 'btn btn-restart', id: 'hudCopyBtn', type: 'button' }, 'Copy Prompt');
    const fillBtn = makeEl('button', { class: 'btn btn-start', id: 'hudFillBtn', type: 'button' }, 'Fill Answer');
    manual.append(copyBtn, fillBtn);
    body.append(metaRow, statusPanel, errorBox, controls, manual);
    root.append(toggle, progressTrack, body);

    shadow.append(style, root);
    document.body.appendChild(hudHost);

    hudRefs = {
      root,
      toggle,
      step,
      providerPill,
      pillMeta,
      quizTotal,
      timer,
      progressBar: progressFill,
      progress,
      qType,
      resultBadge,
      scoreChip,
      subtext,
      answerPreview,
      timing,
      errorBox,
      errorText,
      controls, manual, copyBtn, fillBtn,
      startBtn,
      stopBtn,
      restartBtn
    };

    let dragState = null;
    let suppressNextClick = false;
    const toggleCollapse = () => {
      const hasError = statusObj.step === 'error';
      const isQuizComplete = statusObj.step === 'done' && (lastSignature === 'RESULT_PAGE' || /Quiz complete/i.test(statusObj.text || ''));
      if (hasError) {
        // Temporary error dismiss/re-expand never overwrites the persisted collapse preference
        errorDismissed = !errorDismissed;
        hudRefs.root.dataset.collapsed = String(errorDismissed);
        hudRefs.toggle.setAttribute('aria-expanded', String(!errorDismissed));
        if (hudPos) requestAnimationFrame(() => applyHudPos(hudPos));
        return;
      }
      if (isQuizComplete) {
        resultExpanded = !resultExpanded;
        hudRefs.root.dataset.collapsed = String(!resultExpanded);
        hudRefs.toggle.setAttribute('aria-expanded', String(resultExpanded));
        if (hudPos) requestAnimationFrame(() => applyHudPos(hudPos));
        return;
      }
      errorDismissed = false;
      hudCollapsed = !hudCollapsed;
      hudRefs.root.dataset.collapsed = String(hudCollapsed);
      hudRefs.toggle.setAttribute('aria-expanded', String(!hudCollapsed));
      if (hudPos) requestAnimationFrame(() => applyHudPos(hudPos));
      if (!tornDown) {
        try { chrome.storage.local.set({ g3qHudCollapsed: hudCollapsed }); } catch {}
      }
    };
    hudRefs.toggle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !hudHost) return;
      const rect = hudHost.getBoundingClientRect();
      dragState = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        originLeft: rect.left,
        originTop: rect.top,
        moved: false
      };
      try { hudRefs.toggle.setPointerCapture(e.pointerId); } catch {}
    });
    hudRefs.toggle.addEventListener('pointermove', (e) => {
      if (!dragState || e.pointerId !== dragState.pointerId) return;
      const dx = e.clientX - dragState.startX;
      const dy = e.clientY - dragState.startY;
      if (!dragState.moved && Math.hypot(dx, dy) < 4) return;
      if (!dragState.moved) {
        dragState.moved = true;
        hudRefs.toggle.classList.add('is-dragging');
      }
      applyHudPos({ left: dragState.originLeft + dx, top: dragState.originTop + dy }, true);
    });
    const endDrag = (e) => {
      if (!dragState || (e && e.pointerId !== dragState.pointerId)) return;
      try { hudRefs.toggle.releasePointerCapture(dragState.pointerId); } catch {}
      hudRefs.toggle.classList.remove('is-dragging');
      if (dragState.moved) {
        suppressNextClick = e.type !== 'pointercancel';
        if (!tornDown && hudPos && e.type !== 'pointercancel' && window.innerWidth > 1024) {
          try { chrome.storage.local.set({ g3qHudPos: hudPos }); } catch {}
        }
      }
      dragState = null;
    };
    hudRefs.toggle.addEventListener('pointerup', endDrag);
    hudRefs.toggle.addEventListener('pointercancel', endDrag);
    hudRefs.toggle.addEventListener('click', () => {
      if (suppressNextClick) {
        suppressNextClick = false;
        return;
      }
      toggleCollapse();
    });
    hudRefs.toggle.addEventListener('dblclick', (e) => {
      e.preventDefault();
      hudPos = null;
      applyHudPos(null);
      if (!tornDown) {
        try { chrome.storage.local.remove('g3qHudPos'); } catch {}
      }
    });
    hudRefs.toggle.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleCollapse(); }
    });
    if (hudPos) requestAnimationFrame(() => applyHudPos(hudPos));
    copyBtn.addEventListener('click', () => copyCurrentPrompt(true));
    fillBtn.addEventListener('click', () => {
      if (!clipboardMode() || !currentQuestion || fillBtn.disabled) return;
      safeSend({ type: 'FILL_FROM_CLIPBOARD', expected: {
        signature: currentQuestion.signature, pageId: currentQuestion.pageId, prompt: currentQuestion.prompt
      } });
    });
    hudRefs.startBtn.addEventListener('click', () => {
      if (!settings.enabled) safeSend({ type: 'SET_ENABLED', enabled: true });
    });
    hudRefs.stopBtn.addEventListener('click', () => {
      if (settings.enabled) safeSend({ type: 'SET_ENABLED', enabled: false });
    });
    hudRefs.restartBtn.addEventListener('click', () => safeSend({ type: 'RESTART_AUTO' }));
    lastTimerKey = '';
    renderHud();
  };

  const setHudText = (el, val) => { if (el.textContent !== val) el.textContent = val; };
  let lastTimerKey = '';

  // The site's clock can pause during grading. Keep it separate from AI latency
  // and wall time. Only a labelled site total is authoritative.
  let quizClock = null;
  let resultTimePending = false;
  const durationPattern = String.raw`(?:\d{1,4}:[0-5]\d(?::[0-5]\d)?(?:\.\d+)?|(?:\d+\s*m(?:in(?:ute)?s?)?\s*)?\d+(?:\.\d+)?\s*s(?:ec(?:ond)?s?)?\b)`;
  const totalLabel = String.raw`(?:total\s*time|time\s*taken|કુલ\s*સમય|कुल\s*समय)`;
  const totalAfter = new RegExp(totalLabel + String.raw`\s*[:–-]?\s*(` + durationPattern + ')', 'i');
  const totalBefore = new RegExp('(' + durationPattern + String.raw`)\s*` + totalLabel, 'i');
  const timerValue = new RegExp('(?:^|\\s|:)(' + durationPattern + ')$', 'i');
  const secondsFrom = value => {
    if (!value) return null;
    const parts = value.match(/\d+(?:\.\d+)?/g).map(Number);
    const seconds = parts.reduce((sum, n) => sum * 60 + n, 0);
    return Number.isFinite(seconds) ? seconds : null;
  };
  const siteTotal = text => secondsFrom(totalAfter.exec(text)?.[1] || totalBefore.exec(text)?.[1]);
  const clockSeconds = c => c.total ?? (c.previous + c.elapsed);
  const showQuizTotal = () => {
    if (!hudRefs) return;
    const c = quizClock;
    const value = c && clockSeconds(c);
    setHudText(hudRefs.quizTotal, c ? `Total ${c.total == null ? '≈' : ''}${Math.floor(value)}s` : '');
  };
  const sampleQuizClock = (freeze = false) => {
    const c = quizClock;
    if (!c || c.stopped) return;
    const now = performance.now();
    if (!c.node?.isConnected && now >= c.searchAt) {
      c.searchAt = now + 1000;
      const header = cachedHeaderEl?.closest('[data-quiz-header],header,[role="banner"]') ||
        document.querySelector('[data-quiz-header],header,[role="banner"]');
      const visibleClock = el => isVisible(el) && !el.closest('[data-quiz-question-card]');
      const explicit = [...document.querySelectorAll(CLOCK_SEL)].find(visibleClock);
      c.node = header && visibleClock(header) && /total\s*time|કુલ\s*સમય|कुल\s*समय/i.test(header.textContent)
        ? header : explicit || (header && visibleClock(header) ? header : null);
    }
    const node = c.node;
    const text = node?.isConnected ? cleanText(P.toAsciiDigits(node.textContent)) : '';
    const total = node?.matches('[data-question-timer]') || /time\s*taken/i.test(text) ? null : siteTotal(text);
    if (total != null) c.total = total;
    const raw = timerValue.exec(text)?.[1] || text.match(/\b\d{1,3}:[0-5]\d(?::[0-5]\d)?\b/)?.[0] ||
      (node?.matches(CLOCK_SEL) && /^\d+$/.test(text) ? text : null);
    const value = secondsFrom(raw);
    const local = (now - c.start) / 1000;
    if (value != null && total == null) {
      if (c.initial == null) {
        c.initial = value;
        c.cumulative = !node.matches('[data-question-timer]') && c.previous > 0 && value >= c.previous - 1 && value > 0;
      }
      if (c.cumulative && value === 0) {
        c.cumulative = false;
        c.initial = 0;
      }
      if (value < c.initial || /remaining|time left|countdown/i.test(text)) c.countdown = true;
      // A cumulative header without a label must not be added once per question.
      if (c.countdown) c.elapsed = Math.max(0, c.initial - value);
      else if (c.cumulative) c.elapsed = Math.max(0, value - c.previous);
      else c.elapsed = value;
    } else if (c.initial == null) c.elapsed = local;
    c.stopped = freeze;
    showQuizTotal();
  };
  const readFinalClock = () => {
    const num = getQuestionNumber();
    if (!num || num.current !== num.total || quizClock?.key !== `${num.current}/${num.total}` ||
        quizClock.stopped || !getVisibleCard()) return null;
    sampleQuizClock();
    return clockSeconds(quizClock);
  };
  const startQuizClock = q => {
    const key = q.questionNumber ? `${q.questionNumber.current}/${q.questionNumber.total}` : q.signature;
    if (quizClock?.key === key) return;
    const prev = quizClock;
    const previous = prev && q.questionNumber?.current !== 1 ? clockSeconds(prev) : 0;
    quizClock = { key, previous, start: performance.now(), elapsed: 0, searchAt: 0 };
    sampleQuizClock();
  };
  const freezeOnSubmit = event => {
    if (!quizClock || quizClock.stopped) return;
    const button = event.target?.closest?.('[data-quiz-question-card] button');
    if (button && P.SUBMIT_RE.test(P.stripTrailingIconText(cleanText(button.textContent)))) sampleQuizClock(true);
  };
  const finishQuizClock = text => {
    const total = siteTotal(cleanText(P.toAsciiDigits(text)));
    if (total != null) quizClock = { total, stopped: true, final: true };
    else if (quizClock) quizClock.stopped = true;
    showQuizTotal();
  };

  const syncTimer = () => {
    const isWorking = !!(statusObj.startedAt && !['idle', 'done', 'error'].includes(statusObj.step));
    const key = `${isWorking ? 1 : 0}|${statusObj.frozenMs ?? ''}|${statusObj.lastTotalMs ?? ''}|${isWorking ? statusObj.startedAt : ''}`;
    if (key === lastTimerKey && hudRefs) return;
    lastTimerKey = key;
    if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
    if (!hudRefs) return;
    if (statusObj.frozenMs != null) {
      hudRefs.timer.classList.remove('is-last');
      setHudText(hudRefs.timer, formatDuration(statusObj.frozenMs));
      return;
    }
    if (isWorking) {
      hudRefs.timer.classList.remove('is-last');
      const tick = () => {
        if (!tornDown && hudRefs && !document.hidden) setHudText(hudRefs.timer, formatDuration(Date.now() - statusObj.startedAt));
      };
      tick();
      timerInterval = setInterval(tick, 250);
      return;
    }
    if (statusObj.lastTotalMs != null) {
      hudRefs.timer.classList.add('is-last');
      setHudText(hudRefs.timer, formatDuration(statusObj.lastTotalMs));
      return;
    }
    hudRefs.timer.classList.remove('is-last');
    setHudText(hudRefs.timer, '');
  };

  const renderHud = () => {
    ensureWidget();
    if (!hudRefs) return;
    const s = statusObj;
    const label = s.step === 'idle' && !settings.enabled && /Paused/i.test(s.text) ? 'Paused' : (STEP_LABELS[s.step] || 'Idle');
    const shortType = s.qType ? (TYPE_BADGES[s.qType] || s.qType) : '';
    // Retain the compact strip on a placement retry, but keep Stop clickable
    // while retrying a slow provider. The user's collapse preference is separate.
    if (s.step !== 'retrying') {
      hudHost.toggleAttribute('data-quiz-input', s.step === 'filling' || s.step === 'checking');
    }
    const prevStep = hudRefs.root.dataset.step;
    if (prevStep !== s.step) hudRefs.root.dataset.step = s.step;
    const waitingForTotal = s.step === 'filling' && s.text?.startsWith('Last answer filled.');
    setHudText(hudRefs.step, waitingForTotal ? 'Wait to 60s' : label);
    if (hudRefs.providerPill) setHudText(hudRefs.providerPill, activeAiName());
    if (hudRefs.progressBar) {
      const m = String(s.progress || '').match(/(\d+)\s*\/\s*(\d+)/);
      const pct = m && Number(m[2]) > 0
        ? Math.max(0, Math.min(100, Math.round((Number(m[1]) / Number(m[2])) * 100)))
        : (s.step === 'done' ? 100 : 0);
      const widthStr = `${pct}%`;
      if (hudRefs.progressBar.style.width !== widthStr) hudRefs.progressBar.style.width = widthStr;
    }
    const showResult = s.step === 'checking' || (s.step === 'done' && lastSignature !== 'RESULT_PAGE' && !/Quiz complete/i.test(s.text || ''));
    const resultText = showResult ? (s.result === 'correct' ? '✓ Correct' : (s.result === 'incorrect' ? '✗ Incorrect' : '')) : '';
    const sc = Number.isFinite(s.scoreCorrect) ? s.scoreCorrect : 0;
    const si = Number.isFinite(s.scoreIncorrect) ? s.scoreIncorrect : 0;
    const scoreText = (sc + si) > 0 ? `✓ ${sc} · ✗ ${si}` : '';
    setHudText(hudRefs.pillMeta, s.step === 'error'
      ? [s.progress, 'View error'].filter(Boolean).join(' · ')
      : [s.progress, resultText || shortType, scoreText].filter(Boolean).join(' · '));
    setHudText(hudRefs.progress, s.progress || '');
    setHudText(hudRefs.qType, shortType);
    setHudText(hudRefs.resultBadge, resultText);
    hudRefs.resultBadge.classList.toggle('is-correct', showResult && s.result === 'correct');
    hudRefs.resultBadge.classList.toggle('is-incorrect', showResult && s.result === 'incorrect');
    setHudText(hudRefs.scoreChip, scoreText);
    setHudText(hudRefs.subtext, s.text || '');
    if (hudRefs.subtext.title !== (s.text || '')) hudRefs.subtext.title = s.text || '';
    const preview = s.answerLine || '';
    setHudText(hudRefs.answerPreview, preview);
    if (hudRefs.answerPreview.title !== preview) hudRefs.answerPreview.title = preview;
    if (hudRefs.timing) {
      const tiles = [];
      if (typeof s.aiMs === 'number' && s.aiMs >= 0) tiles.push(['AI', formatDuration(s.aiMs)]);
      if (typeof s.fillMs === 'number' && s.fillMs >= 0) tiles.push(['Fill', formatDuration(s.fillMs)]);
      if (!tiles.length && typeof s.lastTotalMs === 'number' && s.lastTotalMs >= 0 && (s.step === 'idle' || s.step === 'done')) {
        tiles.push(['Last', formatDuration(s.lastTotalMs)]);
      }
      if (s.qDone > 0 && typeof s.avgMs === 'number' && s.avgMs >= 0) tiles.push(['Avg', formatDuration(s.avgMs)]);
      if (tiles.length && tiles.length < 3 && s.qDone > 0 && typeof s.lastTotalMs === 'number' && s.lastTotalMs >= 0 && !tiles.some(([k]) => k === 'Last')) {
        tiles.push(['Last', formatDuration(s.lastTotalMs)]);
      }
      const tilesKey = tiles.map(([k, v]) => `${k}:${v}`).join('|');
      if (hudRefs.timing.dataset.key !== tilesKey) {
        hudRefs.timing.dataset.key = tilesKey;
        hudRefs.timing.replaceChildren();
        hudRefs.timing.style.gridTemplateColumns = tiles.length ? `repeat(${tiles.length}, minmax(0, 1fr))` : '';
        for (const [k, v] of tiles) {
          const tile = document.createElement('div');
          tile.className = 'stat-tile';
          const lbl = document.createElement('span');
          lbl.className = 'stat-label';
          lbl.textContent = k;
          const val = document.createElement('span');
          val.className = 'stat-value';
          val.textContent = v;
          tile.append(lbl, val);
          hudRefs.timing.append(tile);
        }
      }
      const tipParts = [];
      if (typeof s.lastTotalMs === 'number' && s.lastTotalMs >= 0) tipParts.push(`Last: ${formatDuration(s.lastTotalMs)}`);
      if (s.qDone > 0) tipParts.push(`${s.qDone} done`);
      const timingTitle = tipParts.join(' · ');
      if (hudRefs.timing.title !== timingTitle) hudRefs.timing.title = timingTitle;
    }

    const hasError = s.step === 'error';
    const errDisplay = hasError ? (s.error || s.text || 'Something went wrong') : '';
    if (hasError) {
      if (prevStep !== 'error' || errDisplay !== lastErrorText) errorDismissed = false;
      lastErrorText = errDisplay;
    } else {
      errorDismissed = false;
      lastErrorText = '';
    }
    const prevCollapsed = hudRefs.root.dataset.collapsed;
    const prevErrHidden = hudRefs.errorBox.hidden;
    if (hudRefs.errorBox.hidden !== !hasError) hudRefs.errorBox.hidden = !hasError;
    setHudText(hudRefs.errorText, errDisplay);
    const isOn = !!settings.enabled;
    const isQuizComplete = s.step === 'done' && (lastSignature === 'RESULT_PAGE' || /Quiz complete/i.test(s.text || ''));
    if (!isQuizComplete) resultExpanded = false;
    const collapsedNow = hasError ? errorDismissed : (isQuizComplete ? !resultExpanded : hudCollapsed);
    if (hudRefs.root.dataset.collapsed !== String(collapsedNow)) hudRefs.root.dataset.collapsed = String(collapsedNow);
    if (hudRefs.toggle.getAttribute('aria-expanded') !== String(!collapsedNow)) hudRefs.toggle.setAttribute('aria-expanded', String(!collapsedNow));
    hudRefs.controls.hidden = clipboardMode();
    hudRefs.manual.hidden = !clipboardMode();
    hudRefs.copyBtn.disabled = hudRefs.fillBtn.disabled = isQuizComplete || !currentQuestion ||
      ['filling', 'checking', 'copying'].includes(s.step);
    hudRefs.startBtn.disabled = isOn || isQuizComplete;
    hudRefs.stopBtn.disabled = !isOn || isQuizComplete;
    hudRefs.restartBtn.disabled = isQuizComplete;
    syncTimer();
    showQuizTotal();
    if (hudPos && window.innerWidth > 1024 && (prevCollapsed !== String(collapsedNow) || prevErrHidden !== !hasError)) {
      requestAnimationFrame(() => { if (!tornDown && hudHost) applyHudPos(hudPos); });
    }
  };

  const updateStatus = (patch) => {
    if (tornDown) return;
    const nextStep = patch.step ?? statusObj.step;
    const clearResult = patch.result === undefined && /^(?:idle|copying|asking|retrying|filling|error)$/.test(nextStep);
    if (patch.answerLine === undefined && (['asking', 'copying', 'idle', 'error'].includes(nextStep) ||
        (patch.progress !== undefined && patch.progress !== statusObj.progress) || /^Quiz complete/.test(patch.text || ''))) {
      statusObj.answerLine = '';
    }
    statusObj = { ...statusObj, ...patch, ...(clearResult ? { result: '' } : {}) };
    renderHud();
  };

  const setStatus = (msg) => {
    const inferred = inferStatusFromText(msg);
    const qNum = currentQuestion?.questionNumber;
    const isWorking = ['copying', 'asking', 'retrying', 'filling', 'checking'].includes(inferred.step);
    const startedAt = isWorking
      ? (statusObj.startedAt && ['copying', 'asking', 'retrying', 'filling', 'checking'].includes(statusObj.step) ? statusObj.startedAt : Date.now())
      : null;
    const frozenMs = (inferred.step === 'done' || inferred.step === 'error') && statusObj.startedAt
      ? Date.now() - statusObj.startedAt
      : null;
    updateStatus({
      step: inferred.step,
      text: msg,
      error: inferred.error,
      progress: qNum ? `Q${qNum.current}/${qNum.total}` : statusObj.progress,
      qType: currentQuestion?.type || statusObj.qType,
      startedAt,
      frozenMs
    });
  };

  const writeClipboard = async (text) => {
    const execCopy = () => {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none;top:-999px;';
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        return ok;
      } catch {
        return false;
      }
    };
    try {
      const ok = await new Promise((resolve) => {
        let settled = false;
        const t = setTimeout(() => {
          if (!settled) { settled = true; resolve(false); }
        }, 150);
        navigator.clipboard.writeText(text).then(
          () => { if (!settled) { settled = true; clearTimeout(t); resolve(true); } },
          () => { if (!settled) { settled = true; clearTimeout(t); resolve(false); } }
        );
      });
      return ok || execCopy();
    } catch {
      return execCopy();
    }
  };

  const copyCurrentPrompt = async (notifyBg) => {
    if (tornDown) return null;
    const card = getVisibleCard();
    const q = extractQuestion(card);
    if (!q) {
      updateStatus({ step: 'idle', text: 'No active question found', error: '', startedAt: null, frozenMs: null });
      return null;
    }
    const myCopyGen = ++copyGen;
    currentQuestion = q;
    const copied = await writeClipboard(q.prompt);
    if (tornDown || myCopyGen !== copyGen || currentQuestion !== q) return null;
    updateStatus({
      step: copied ? 'done' : 'error',
      text: copied ? `Copied ${q.type}` : 'Copy failed',
      error: copied ? '' : 'Click inside the quiz page and try Copy again.',
      progress: q.questionNumber ? `Q${q.questionNumber.current}/${q.questionNumber.total}` : '',
      qType: q.type,
      startedAt: null,
      frozenMs: null
    });
    if (notifyBg) {
      safeSend({ type: 'MANUAL_COPY', question: q, copied });
    }
    return { q, copied };
  };

  let settingsReady = false;
  let copyGen = 0;
  let lastCardEl = null;
  let lastResultPath = '';

  const getFillStabilityKey = (q) => {
    if (!q) return '';
    if (q.type === 'Match' && q.rows && q.rows.length) {
      return `Match::${q.rows.map((r) => P.norm(r)).join('|')}`;
    }
    if (q.type === 'Fill in the blank') {
      return `Fill::${P.norm(String(q.question || '').replace(BLANK_STEM_RE, 'BLANK'))}`;
    }
    return '';
  };

  const getStemKey = (q) => P.norm(String(q?.question || '').replace(BLANK_STEM_RE, 'BLANK'));

  const hasAdvancedBgStatus = (progress) => {
    if (!ACTIVE_BG_STEPS.has(statusObj.step) || isSendingText(statusObj.text)) return false;
    if (progress && statusObj.progress && progress !== statusObj.progress) return false;
    return lastBgStatusSeq > 0 && lastBgStatusStep === statusObj.step
      && (!progress || !lastBgStatusProgress || lastBgStatusProgress === progress);
  };

  const RESULT_BTN_UI_RE = /^(?:view\s*result|see\s*result|પરિણામ\s*જુઓ|પરિણામ|परिणाम\s*देखें|परिणाम)$/i;
  const NEXT_OR_RESULT_BTN_RE = /^(?:next\s*question|view\s*result|see\s*result|આગળ(?:નો\s*પ્રશ્ન)?|પરિણામ\s*જુઓ|પરિણામ|अगला\s*प्रश्न|परिणाम\s*देखें|अगला|परिणाम)$/i;
  const CORRECT_BADGE_RE = /^(?:(?:correct|right)(?:\s+answer)?|સાચો\s*જવાબ|સાચું|सही\s*उत्तर|सही)[!.:]?$/i;
  const INCORRECT_BADGE_RE = /^(?:(?:incorrect|wrong)(?:\s+answer)?|ખોટો\s*જવાબ|ખોટું|गलत\s*उत्तर|गलत)[!.:]?$/i;
  const ANSWER_FEEDBACK_HINT_RE = /(?:correct\s*answer|your\s*answer\s*is|did\s*you\s*know|સાચો\s*જવાબ|सही\s*उत्तर)/i;
  let resultModalSeenAt = 0;

  const detectQuestionFeedback = () => {
    if (!document.body) return { result: '', hasResultBtn: false, hasNextBtn: false };
    const btns = document.querySelectorAll('button');
    let hasNextOrResult = false;
    let hasNextBtn = false;
    let hasResultBtn = false;
    let hasModalResultBtn = false;
    let hasCardResultBtn = false;
    for (let i = 0; i < btns.length; i++) {
      const b = btns[i];
      if (!isVisible(b)) continue;
      const label = cleanText(P.stripTrailingIconText(getHeaderTextFast(b)));
      if (NEXT_OR_RESULT_BTN_RE.test(label)) {
        hasNextOrResult = true;
        const enabled = !b.disabled && b.getAttribute('aria-disabled') !== 'true';
        if (RESULT_BTN_UI_RE.test(label) && enabled) {
          if (b.closest('[data-quiz-question-card]')) hasCardResultBtn = true;
          else hasModalResultBtn = true;
        } else if (enabled) {
          hasNextBtn = true;
        }
      }
    }
    if (!hasNextOrResult && !ANSWER_FEEDBACK_HINT_RE.test(getText(document.body).slice(0, 4000))) {
      return { result: '', hasResultBtn: false, hasNextBtn: false };
    }
    const candidates = document.querySelectorAll('p, div, span, h1, h2, h3, h4, strong, b');
    let result = '';
    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      if (el.children.length > 0 || !isVisible(el)) continue;
      if (hudHost && hudHost.contains(el)) continue;
      if (el.closest('button, li[data-item-id]')) continue;
      const txt = cleanText(el.textContent || '');
      if (!txt || txt.length > 24) continue;
      if (/^correct\s+answer:$/i.test(txt)) continue;
      if (INCORRECT_BADGE_RE.test(txt)) { result = 'incorrect'; break; }
      if (CORRECT_BADGE_RE.test(txt)) { result = 'correct'; }
    }
    hasResultBtn = hasModalResultBtn || (hasCardResultBtn && !!result);
    return { result, hasResultBtn, hasNextBtn };
  };

  let resultScoreReconciled = false;
  let resultExpanded = false;
  const resetQuizScore = (notify = false) => {
    quizClock = null;
    scoreCorrect = 0;
    scoreIncorrect = 0;
    resultScoreReconciled = false;
    scoredKeys.clear();
    maxSeenQNum = 0;
    lastBgStatusProgress = '';
    statusObj = { ...statusObj, result: '', progress: '', scoreCorrect: 0, scoreIncorrect: 0, qDone: 0, avgMs: null, lastTotalMs: null };
    if (notify) {
      safeSend({ type: 'QUIZ_SCORE_UPDATE', scoreCorrect: 0, scoreIncorrect: 0, reset: true });
    }
  };

  const reconcileResultScore = (rawText = null) => {
    const bodyTxt = rawText != null ? rawText : getText(document.body);
    finishQuizClock(bodyTxt);
    const mCorBefore = bodyTxt.match(/\b(\d{1,3})\s*(?:Correct\b|સાચા(?![\p{L}\p{M}])|सही(?![\p{L}\p{M}]))/iu);
    const mCorAfter = bodyTxt.match(/(?:\bCorrect|(?<![\p{L}\p{M}])(?:સાચા|सही))\s*[:\-]?\s*(\d{1,3})\b/iu);
    const mIncBefore = bodyTxt.match(/\b(\d{1,3})\s*(?:(?:Incorrect|Wrong)\b|ખોટા(?![\p{L}\p{M}])|गलत(?![\p{L}\p{M}]))/iu);
    const mIncAfter = bodyTxt.match(/(?:\b(?:Incorrect|Wrong)|(?<![\p{L}\p{M}])(?:ખોટા|गलत))\s*[:\-]?\s*(\d{1,3})\b/iu);
    const mCor = mCorBefore || mCorAfter;
    const mInc = mIncBefore || mIncAfter;
    if (!mCor || !mInc) return false;
    const rc = Number(mCor[1]);
    const ri = Number(mInc[1]);
    if (!Number.isFinite(rc) || !Number.isFinite(ri) || rc + ri <= 0 || rc + ri > 200) return false;
    resultScoreReconciled = true;
    if (rc !== scoreCorrect || ri !== scoreIncorrect) {
      scoreCorrect = rc;
      scoreIncorrect = ri;
      statusObj = { ...statusObj, scoreCorrect, scoreIncorrect };
      safeSend({ type: 'QUIZ_SCORE_UPDATE', scoreCorrect, scoreIncorrect });
      renderHud();
    }
    return true;
  };

  const recordQuizScore = (result, explicitKey = '') => {
    if (result !== 'correct' && result !== 'incorrect') return;
    const hdr = getQuestionNumber();
    if (hdr && hdr.current > maxSeenQNum) maxSeenQNum = hdr.current;
    const hdrKey = hdr ? `${hdr.current}/${hdr.total}` : '';
    let key = String(explicitKey || lastQKey || hdrKey || statusObj.progress || lastSignature || '').trim().replace(/^Q(?=\d+\/\d+$)/i, '');
    if (!key || scoredKeys.has(key)) return;
    scoredKeys.add(key);
    if (result === 'correct') scoreCorrect++;
    else scoreIncorrect++;
    statusObj = { ...statusObj, scoreCorrect, scoreIncorrect };
    safeSend({ type: 'QUIZ_SCORE_UPDATE', scoreCorrect, scoreIncorrect });
  };

  const checkForNewQuestion = (forceNotify = false) => {
    if (tornDown) return;
    if (!forceNotify && !settingsReady) return;
    const liveHdr = getQuestionNumber();
    if (liveHdr?.current === 1 && maxSeenQNum > 1) {
      resetQuizScore(true);
      updateStatus({ result: '', scoreCorrect: 0, scoreIncorrect: 0 });
    } else if (liveHdr && liveHdr.current > maxSeenQNum) {
      maxSeenQNum = liveHdr.current;
    }
    // Detect visible Correct/Incorrect feedback modal and recover if View Result gets stuck on Checking.
    // Never scrape stale feedback badges while actively asking/filling/retrying; on error only score if Next/View Result confirms manual submit.
    const canScrapeFeedback = !['asking', 'copying', 'retrying', 'filling'].includes(statusObj.step);
    if (lastSignature !== 'RESULT_PAGE' && canScrapeFeedback) {
      const fb = detectQuestionFeedback();
      const allowErrorScore = statusObj.step !== 'error' || fb.hasResultBtn || fb.hasNextBtn;
      if (fb.result && allowErrorScore) {
        sampleQuizClock(true);
        recordQuizScore(fb.result);
        if (statusObj.step !== 'error' && (statusObj.result !== fb.result || statusObj.scoreCorrect !== scoreCorrect || statusObj.scoreIncorrect !== scoreIncorrect)) {
          updateStatus({ result: fb.result, scoreCorrect, scoreIncorrect });
        } else if (statusObj.step === 'error' && (statusObj.scoreCorrect !== scoreCorrect || statusObj.scoreIncorrect !== scoreIncorrect)) {
          updateStatus({ scoreCorrect, scoreIncorrect });
        }
      }
      if (fb.hasResultBtn && fb.result && statusObj.step === 'checking' && /Loading next|Opening result/i.test(statusObj.text || '')) {
        if (!resultModalSeenAt) {
          resultModalSeenAt = Date.now();
        } else if (Date.now() - resultModalSeenAt >= 2500) {
          resultModalSeenAt = 0;
          const frozenMs = statusObj.startedAt ? Date.now() - statusObj.startedAt : statusObj.frozenMs;
          updateStatus({ step: 'done', text: 'Click View Result', error: '', startedAt: null, frozenMs, result: fb.result || statusObj.result, scoreCorrect, scoreIncorrect });
        }
      } else {
        resultModalSeenAt = 0;
      }
    } else if (!canScrapeFeedback) {
      resultModalSeenAt = 0;
    }
    const QUIZ_OR_RESULT_PATH_RE = /\/(?:practice-quiz|quiz|results?)(?:\/|$)/i;
    const hideStaleHudIfOutsideQuiz = () => {
      if (document.querySelector('[data-quiz-question-card]')) return false;
      if (QUIZ_OR_RESULT_PATH_RE.test(location.pathname)) return false;
      if (hudHost && hudHost.isConnected) {
        try { hudHost.remove(); } catch {}
        hudHost = null;
        hudRefs = null;
      }
      if (scoreCorrect || scoreIncorrect || maxSeenQNum || lastSignature === 'RESULT_PAGE') {
        lastSignature = '';
        lastResultPath = '';
        lastQKey = '';
        lastFillKey = '';
        lastCardEl = null;
        cachedHeaderEl = null;
        currentQuestion = null;
        resetQuizScore(true);
        statusObj = { ...statusObj, step: 'idle', text: readyText(), error: '', progress: '', qType: '', result: '', scoreCorrect: 0, scoreIncorrect: 0, startedAt: null, frozenMs: null };
      }
      return true;
    };
    if (hideStaleHudIfOutsideQuiz()) return;
    if (lastSignature === 'RESULT_PAGE') {
      const hasAnyCard = !!document.querySelector('[data-quiz-question-card]');
      if (!hasAnyCard) {
        if (lastResultPath && location.pathname !== lastResultPath && !RESULT_PATH_RE.test(location.pathname)) {
          lastSignature = '';
          lastResultPath = '';
          cachedHeaderEl = null;
          resetQuizScore(true);
          updateStatus({ step: 'idle', text: readyText(), error: '', progress: '', qType: '', result: '', scoreCorrect: 0, scoreIncorrect: 0, startedAt: null, frozenMs: null });
        } else if (!resultScoreReconciled) {
          reconcileResultScore();
        } else if (resultTimePending && !quizClock?.final) {
          // The result time may arrive after the score.
          resultTimePending = false;
          finishQuizClock(getText(document.body));
        }
        return;
      }
      resultScoreReconciled = false;
    }
    const card = getVisibleCard();
    if (!card) {
      if (lastSignature === 'RESULT_PAGE') return;
      // Result-page early exit: read document.body text ONCE (avoids double layout flush!)
      let isResultPage = RESULT_PATH_RE.test(location.pathname);
      const bodyTxt = (!isResultPage && (lastQKey || lastSignature)) || isResultPage ? getText(document.body) : '';
      if (!isResultPage && (lastQKey || lastSignature)) {
        isResultPage = (P.RESULT_RE.test(bodyTxt) || RESULT_SUMMARY_RE.test(bodyTxt)) && RESULT_BODY_RE.test(bodyTxt);
      }
      if (isResultPage) {
        resultScoreReconciled = false;
        reconcileResultScore(bodyTxt);
        const frozenMs = statusObj.startedAt ? Date.now() - statusObj.startedAt : statusObj.frozenMs;
        lastSignature = 'RESULT_PAGE';
        lastResultPath = location.pathname;
        lastQKey = '';
        lastFillKey = '';
        lastCardEl = null;
        cachedHeaderEl = null;
        currentQuestion = null;
        updateStatus({ step: 'done', text: 'Quiz complete!', error: '', result: '', scoreCorrect, scoreIncorrect, startedAt: null, frozenMs });
        safeSend({ type: 'QUIZ_RESULT_PAGE', frozenMs });
      } else if (lastQKey || lastSignature) {
        // Left a quiz mid-way back to lobby/loading screen — reset so Q1 of next quiz runs!
        lastSignature = '';
        lastResultPath = '';
        lastQKey = '';
        lastFillKey = '';
        lastCardEl = null;
        cachedHeaderEl = null;
        currentQuestion = null;
        safeSend({ type: 'QUIZ_CARD_GONE' });
        if (statusObj.step !== 'idle' && statusObj.step !== 'done') {
          updateStatus({ step: 'idle', text: readyText(), error: '', progress: '', qType: '', result: '', startedAt: null, frozenMs: null });
        }
      }
      return;
    }

    // Cheap header short-circuit before expensive extractQuestion(card) innerText reads.
    // Trust the header counter across mid-question Fill/Match/Reorder card DOM replacements!
    let hdrNum;
    if (!forceNotify && lastQKey && card === lastCardEl && !isChoice(currentQuestion?.type) && currentQuestion?.type !== 'Reorder') {
      hdrNum = getQuestionNumber();
      if (hdrNum && `${hdrNum.current}/${hdrNum.total}` === lastQKey) return;
    }

    const q = extractQuestion(card, hdrNum);
    if (!q) return;
    const curQKey = q.questionNumber ? `${q.questionNumber.current}/${q.questionNumber.total}` : '';
    const curFillKey = getFillStabilityKey(q);
    if (!forceNotify) {
      if (q.signature === lastSignature) return;
      // Some pages replace the entire card after each partial fill. The
      // question counter remains authoritative through those replacements.
      if (curQKey && curQKey === lastQKey) {
        if (!isChoice(currentQuestion?.type) && currentQuestion?.type !== 'Reorder') return;
        // Some quizzes append feedback to the stem before showing Next.
        if (isChoice(q.type) && q.question.startsWith(currentQuestion.question) &&
            JSON.stringify(q.options) === JSON.stringify(currentQuestion.options) &&
            /^(?:correct\b|incorrect\b|your answer is|સાચો જવાબ|ખોટો જવાબ|સાચું|ખોટું|सही उत्तर|गलत उत्तर)/i
              .test(q.question.slice(currentQuestion.question.length).trim())) return;
      }
      // Mid-fill stability guard when no header counter is present (only when stem matches!)
      if (!curQKey && curFillKey && curFillKey === lastFillKey) return;
      const sameStem = currentQuestion && getStemKey(q) === getStemKey(currentQuestion);
      if (!curQKey && sameStem && q.type === 'Fill in the blank' && currentQuestion?.type === 'Fill in the blank'
          && (q.expectedBlankCount < currentQuestion.expectedBlankCount || q.options.length < currentQuestion.options.length)) {
        return;
      }
      // Guard click-to-fill cards where filling the last blank drops blankButtons to 0 and flips type to MCQ
      if (!curQKey && sameStem && currentQuestion?.type === 'Fill in the blank' && q.type === 'Multiple choice'
          && q.options.length > 0 && q.options.length <= currentQuestion.options.length) {
        const prevSet = new Set(currentQuestion.options.map((o) => P.norm(o)));
        if (q.options.every((o) => prevSet.has(P.norm(o)))) return;
      }
    }

    if ((q.questionNumber?.current === 1 && maxSeenQNum > 1) || lastSignature === 'RESULT_PAGE') {
      resetQuizScore(true);
    }
    if (q.questionNumber?.current > maxSeenQNum) {
      maxSeenQNum = q.questionNumber.current;
    }
    if (q.signature !== lastSignature) statusObj.answerLine = '';
    lastSignature = q.signature;
    lastResultPath = '';
    lastQKey = curQKey;
    lastFillKey = curFillKey;
    lastCardEl = card;
    currentQuestion = q;
    resultModalSeenAt = 0;
    const progress = curQKey ? `Q${curQKey}` : '';

    // Dispatch NEW_QUESTION immediately ahead of Shadow DOM HUD paint for ~1-15ms faster IPC!
    const bgSeqBefore = lastBgStatusSeq;
    const detectedAt = Date.now();
    safeSend({ type: 'NEW_QUESTION', question: { ...q, detectedAt }, copied: false });

    startQuizClock(q);
    const isAutoActive = settings.enabled && settings.mode === 'auto-chatgpt' && settings.provider !== 'clipboard';
    if (isAutoActive) {
      // Never overwrite an active background step (e.g. "Waiting for ChatGPT…") that already arrived for this question!
      if (lastBgStatusSeq === bgSeqBefore && !hasAdvancedBgStatus(progress)) {
        updateStatus({
          step: 'asking',
          text: `Sending to ${activeAiName()}…`,
          error: '',
          progress,
          qType: q.type,
          result: '',
          startedAt: Date.now(),
          frozenMs: null,
          aiMs: null,
          fillMs: null
        });
      }
    } else if (settings.autoCopy) {
      updateStatus({
        step: 'copying',
        text: 'Copying prompt…',
        error: '',
        progress,
        qType: q.type,
        result: '',
        startedAt: Date.now(),
        frozenMs: null,
        aiMs: null,
        fillMs: null
      });
    } else {
      updateStatus({ step: 'idle', text: 'Detected', error: '', progress, qType: q.type, result: '', startedAt: null, frozenMs: null, aiMs: null, fillMs: null });
    }

    if (settings.autoCopy && !isAutoActive) {
      const myCopyGen = ++copyGen;
      writeClipboard(q.prompt).then((copied) => {
        if (tornDown) return;
        if (myCopyGen === copyGen && statusObj.step === 'copying') {
          updateStatus({
            step: copied ? 'idle' : 'error',
            text: copied ? 'Prompt copied' : 'Copy failed',
            error: copied ? '' : 'Click quiz page to allow clipboard copy.',
            progress,
            qType: q.type,
            startedAt: null,
            frozenMs: null
          });
        }
      });
    }
  };

  // Recheck earlier placements in the same DOM snapshot as the Submit hit test.
  // A later chip click or framework render can undo a previously verified slot.
  const placementChanged = (card, blanks, pairs) => {
    const text = value => cleanText(value).normalize('NFC');
    const matches = (slot, expected) => text(getText(slot)) === text(expected) ||
      text(btnLabel(slot)) === text(expected);
    if (blanks) {
      const buttons = [...card.querySelectorAll('button')];
      const slots = buttons.filter(b => b.classList.contains('blank-btn'));
      if (buttons.some(b => isVisible(b) && /^___\s*[\d૦-૯०-९]+$/.test(text(getText(b))))) return true;
      const seen = new Set();
      for (const { identity, text: expected } of blanks) {
        if (!identity) continue;
        let candidates;
        if (identity.kind === 'ordinal') {
          if (slots.length !== identity.count) return true;
          candidates = [slots[identity.index]];
        } else if (identity.kind === 'id') candidates = buttons.filter(b => b.id === identity.value);
        else if (identity.kind === 'data') candidates = buttons.filter(b => b.getAttribute('data-blank') === identity.value);
        else return true;
        const slot = candidates[0];
        if (candidates.length !== 1 || !isVisible(slot) || seen.has(slot) || !matches(slot, expected)) return true;
        seen.add(slot);
      }
    }
    if (pairs) {
      const slots = [...card.querySelectorAll('button.drop-slot, button[data-drop]')].filter(isVisible);
      if (!slots.length) return false;
      const labels = [...card.querySelectorAll('div, span, p, label, td, th, li, dt, dd')].filter(el =>
        isVisible(el) && !el.closest('button, [role="status"], .feedback, [data-feedback]') && !el.querySelector('button'));
      const boxes = slots.map(slot => slot.getBoundingClientRect());
      for (const pair of pairs) {
        const found = labels.filter(el => text(getText(el)) === text(pair.rowText));
        if (found.length !== 1) continue;
        const row = found[0].getBoundingClientRect();
        const targets = slots.filter((_, i) => {
          const box = boxes[i];
          const distance = Math.abs(row.top + row.height / 2 - box.top - box.height / 2);
          return row.right <= box.left + 8 && distance <= Math.max(5, Math.min(row.height, box.height) * 0.65);
        });
        if (targets.length === 1 && !matches(targets[0], pair.optionText)) return true;
      }
    }
    return false;
  };

  const onMessage = (msg, sender, sendResponse) => {
    if (tornDown) return;
    if (!msg || typeof msg !== 'object') return;
    if (sender && sender.id && chrome.runtime?.id && sender.id !== chrome.runtime.id) return;
    if (msg.type === 'SETTINGS_UPDATED') {
      const wasEnabled = settings.enabled;
      const wasMode = settings.mode;
      const wasProvider = settings.provider;
      const wasCustomUrl = settings.customAiUrl;
      settingsLoadedFromMessage = true;
      settingsReady = true;
      settings = { ...settings, ...sanitizeSettingsPatch(msg.settings) };
      const providerChanged = settings.provider !== wasProvider || settings.customAiUrl !== wasCustomUrl;
      const isProtectedStep = ['copying', 'asking', 'retrying', 'filling', 'checking', 'done', 'error'].includes(statusObj.step);
      if ((lastSignature === 'RESULT_PAGE' && !document.querySelector('[data-quiz-question-card]')
          && (!lastResultPath || location.pathname === lastResultPath || RESULT_PATH_RE.test(location.pathname)))
          || (statusObj.step === 'done' && /Quiz complete/i.test(statusObj.text || ''))) {
        updateStatus({ step: 'done', text: 'Quiz complete!', error: '', startedAt: null });
      } else if (statusObj.step === 'error' && !settings.enabled && wasEnabled && !providerChanged) {
        // Auto just stopped on error: keep the error message visible while flipping Start/Stop button states.
        renderHud();
      } else if (settings.enabled !== wasEnabled || providerChanged || (!isProtectedStep && settings.enabled)) {
        lastBgStatusStep = 'idle';
        updateStatus({
          step: 'idle',
          text: readyText(),
          error: '',
          startedAt: null,
          frozenMs: null
        });
      }
      if (!msg.skipCheck && settings.enabled && (!wasEnabled || ((providerChanged || wasMode !== 'auto-chatgpt') && settings.mode === 'auto-chatgpt'))) {
        lastQKey = '';
        lastFillKey = '';
        checkForNewQuestion(true);
      }
      sendResponse({ ok: true });
      return;
    }
    if (msg.type === 'BRIDGE_STATUS') {
      const hasObj = msg.status && typeof msg.status === 'object';
      const incomingStep = hasObj ? (msg.status.step || '') : inferStatusFromText(msg.text || '').step;
      const incomingText = hasObj ? (msg.status.text || '') : (msg.text || '');
      const incomingProgress = hasObj ? (msg.status.progress ?? statusObj.progress ?? '') : (statusObj.progress || '');
      if (incomingStep === 'asking' && isSendingText(incomingText) && hasAdvancedBgStatus(incomingProgress)) {
        sendResponse({ ok: true });
        return;
      }
      if (hasObj) {
        const patch = { ...msg.status };
        if (patch.result === undefined) {
          const sameProg = !patch.progress || !statusObj.progress || patch.progress === statusObj.progress;
          if (!sameProg || /^(?:idle|copying|asking|retrying|filling|error)$/.test(patch.step || '')) {
            patch.result = '';
          }
        }
        if ((patch.result === 'correct' || patch.result === 'incorrect') &&
            (patch.step === 'checking' || (patch.step === 'done' && !/Quiz complete/i.test(patch.text || ''))) &&
            !(patch.scoreCorrect === 0 && patch.scoreIncorrect === 0 && patch.progress === '')) {
          recordQuizScore(patch.result, patch.progress || statusObj.progress || '');
        }
        if (patch.scoreCorrect === undefined) patch.scoreCorrect = scoreCorrect;
        if (patch.scoreIncorrect === undefined) patch.scoreIncorrect = scoreIncorrect;
        updateStatus(patch);
      } else {
        setStatus(msg.text || '');
      }
      lastBgStatusSeq++;
      lastBgStatusProgress = statusObj.progress || '';
      lastBgStatusStep = statusObj.step || '';
      sendResponse({ ok: true });
      return;
    }
    if (msg.type === 'READ_FINAL_CLOCK') {
      const same = currentQuestion && currentQuestion.pageId === msg.pageId && currentQuestion.signature === msg.signature;
      sendResponse({ seconds: same ? readFinalClock() : null });
      return;
    }
    if (msg.type === 'GET_CURRENT_QUESTION') {
      // The worker awaits this check before measuring any target. Status
      // messages alone are asynchronous and may still be in transit.
      if (msg.prepareInput) hudHost?.setAttribute('data-quiz-input', '');
      const card = getVisibleCard();
      let q = extractQuestion(card);
      // A final drop can consume every option. Check the stable counter
      // on the same page instead of requiring an intact unanswered card.
      if (msg.afterFill && card && currentQuestion && !isChoice(currentQuestion.type)) {
        const num = getQuestionNumber();
        if (num && lastQKey === `${num.current}/${num.total}`) {
          const original = currentQuestion;
          const knownOptions = !q || q.options.every(option => original.options.includes(option));
          if (original.type === 'Fill in the blank' && knownOptions &&
              (!q || isChoice(q.type) || q.type === original.type)) {
            q = original;
          } else if (original.type === 'Match') {
            // With no unused chips or empty drops, filled slots look like
            // choice buttons. Require the original rows to still be visible.
            const text = cleanText(getText(card));
            if (original.rows.every(row => text.includes(cleanText(row))) &&
                (!q || (q.question === original.question && (q.type === 'Match' ||
                  (isChoice(q.type) && knownOptions))))) q = original;
          }
        }
      }
      let unsafeSubmit = false;
      let unsafeChoice = false;
      let unsafePlacement = false;
      let submitMoved = false;
      if (msg.submitPos && card) {
        if (msg.expectedBlanks || msg.expectedPairs) unsafePlacement = placementChanged(card, msg.expectedBlanks, msg.expectedPairs);
        const { x, y } = msg.submitPos;
        const hitEl = document.elementFromPoint(x, y);
        const button = hitEl?.closest('button');
        const hitHud = !!(hudHost && hitEl && (hitEl === hudHost || hudHost.contains(hitEl)));
        const hitValidSubmit = !!(button && card.contains(button) && !button.disabled &&
          button.getAttribute('aria-disabled') !== 'true' &&
          P.SUBMIT_RE.test(P.stripTrailingIconText(getText(button))));
        if (!hitValidSubmit) {
          // If the window resized or HUD overlapped stale coords, signal submitMoved when the card's live Submit is still enabled.
          const liveSubmit = [...card.querySelectorAll('button')].find((b) =>
            isVisible(b) && !b.disabled && b.getAttribute('aria-disabled') !== 'true' &&
            P.SUBMIT_RE.test(P.stripTrailingIconText(getText(b)))
          );
          if (liveSubmit && (hitHud || !button || !card.contains(button))) {
            submitMoved = true;
          } else {
            unsafeSubmit = true;
          }
        }
        if (msg.expectedChoice != null) {
          const selected = [...card.querySelectorAll('button.selected,button[aria-pressed="true"],button[data-selected="true"]')]
            .filter(isVisible);
          if (selected.length) unsafeChoice = selected.length !== 1 ||
            cleanText(P.stripTrailingIconText(getText(selected[0]))) !== cleanText(msg.expectedChoice);
        }
        if (unsafeSubmit || unsafeChoice) submitMoved = false;
      }
      // extractQuestion preserves prompt order across drags. Independently read
      // current rows, rejecting reversed CSS layout and overlapping animations.
      let liveOrder;
      if (msg.afterFill && q?.type === 'Reorder' && card) {
        const rows = [...card.querySelectorAll('li[data-item-id]')].filter(isVisible);
        const boxes = rows.map(row => row.getBoundingClientRect());
        const aligned = boxes.every((box, i) => {
          if (!box.width || !box.height || getComputedStyle(rows[i]).visibility !== 'visible') return false;
          if (!i) return true;
          const prev = boxes[i - 1];
          return box.top >= prev.bottom - 2 ||
            (Math.abs(box.top - prev.top) <= 2 && box.left >= prev.right - 2);
        });
        if (aligned) liveOrder = rows.map(row => row.dataset.itemId);
      }
      const finalSeconds = msg.checkFinalClock ? readFinalClock() : undefined;
      sendResponse({ question: q, unsafeSubmit, unsafeChoice, unsafePlacement, submitMoved, liveOrder, finalSeconds });
      return;
    }
    if (msg.type === 'COPY_CURRENT_QUESTION') {
      copyCurrentPrompt(true)
        .then((res) => { if (!tornDown) try { sendResponse({ ok: !!res, question: res?.q || null, copied: !!res?.copied }); } catch {} })
        .catch(() => { if (!tornDown) try { sendResponse({ ok: false, question: null, copied: false }); } catch {} });
      return true;
    }
    if (msg.type === 'READ_CLIPBOARD') {
      navigator.clipboard.readText()
        .then((text) => { if (!tornDown) try { sendResponse({ ok: true, text }); } catch {} })
        .catch((err) => { if (!tornDown) try { sendResponse({ ok: false, error: String(err && err.message || err) }); } catch {} });
      return true;
    }
  };
  chrome.runtime.onMessage.addListener(onMessage);

  chrome.storage.local.get(['g3qBridgeSettings', 'g3qHudCollapsed', 'g3qHudPos'], (res) => {
    if (tornDown) return;
    settingsReady = true;
    if (chrome.runtime?.lastError) {
      ensureWidget();
      checkForNewQuestion(false);
      return;
    }
    if (!settingsLoadedFromMessage && res && res.g3qBridgeSettings) {
      settings = { ...settings, ...sanitizeSettingsPatch(res.g3qBridgeSettings) };
    }
    if (res && typeof res.g3qHudCollapsed === 'boolean') {
      hudCollapsed = res.g3qHudCollapsed;
    }
    if (res && res.g3qHudPos && Number.isFinite(res.g3qHudPos.left) && Number.isFinite(res.g3qHudPos.top)) {
      hudPos = { left: res.g3qHudPos.left, top: res.g3qHudPos.top };
    }
    ensureWidget();
    if (!settingsLoadedFromMessage && statusObj.step === 'idle') {
      updateStatus({
        step: 'idle',
        text: readyText(),
        error: '',
        startedAt: null,
        frozenMs: null
      });
    }
    checkForNewQuestion(false);
  });

  // Zero-alloc mutation filter ignoring Shadow DOM host and its direct add/remove
  const isOnlyHudMutation = (m) => {
    if (!hudHost) return false;
    if (m.target === hudHost) return true;
    const hasLightChildren = hudHost.firstChild !== null;
    if (hasLightChildren && m.target !== document.body && hudHost.contains(m.target)) return true;
    if (m.type === 'childList' && (m.addedNodes.length || m.removedNodes.length)) {
      const isHud = (n) => n === hudHost || (hasLightChildren && n.nodeType === 1 && hudHost.contains(n));
      for (let i = 0; i < m.addedNodes.length; i++) if (!isHud(m.addedNodes[i])) return false;
      for (let i = 0; i < m.removedNodes.length; i++) if (!isHud(m.removedNodes[i])) return false;
      return true;
    }
    return false;
  };

  let checkTimer = null;
  let checkQueued = false;
  let checkPending = false;
  const runCheck = () => {
    if (tornDown) return;
    if (!hudHost || !hudHost.isConnected) ensureWidget();
    checkForNewQuestion(false);
  };
  const scheduleCheck = () => {
    if (tornDown) return;
    if (checkTimer) { checkPending = true; return; }
    if (!checkQueued) {
      checkQueued = true;
      queueMicrotask(() => {
        checkQueued = false;
        if (tornDown) return;
        runCheck();
        checkTimer = setTimeout(() => {
          checkTimer = null;
          if (!tornDown && checkPending) { checkPending = false; runCheck(); }
        }, 12);
      });
    }
  };

  const observer = new MutationObserver((mutations) => {
    if (tornDown) return;
    if (mutations.some((m) => !isOnlyHudMutation(m))) {
      if (lastSignature === 'RESULT_PAGE' && !quizClock?.final) resultTimePending = true;
      scheduleCheck();
    }
  });

  const startObserver = () => {
    if (tornDown) return;
    if (!document.body) {
      startObserverTimer = setTimeout(startObserver, 25);
      return;
    }
    startObserverTimer = null;
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'hidden', 'aria-hidden', 'draggable']
    });
    // Catch any Q1 card that mounted while document.body was still null (avoids up to 1s poll wait)
    if (settingsReady) runCheck();
    pollIntervalId = setInterval(() => {
      if (tornDown || (document.hidden && !settings.enabled)) return;
      runCheck();
      if (currentQuestion) sampleQuizClock();
    }, 350);
  };
  window.addEventListener('click', freezeOnSubmit, { capture: true, passive: true });
  startObserver();
})();
