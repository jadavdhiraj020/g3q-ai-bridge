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
  let errorDismissed = false;
  let lastErrorText = '';
  let lastFillKey = '';

  let statusObj = {
    step: 'idle',
    text: 'Ready (click Start)',
    error: '',
    progress: '',
    qType: '',
    startedAt: null,
    frozenMs: null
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

  const CONTROLS_SPLIT_RE = /\n(?:Select (?:a word|an option)|Choose (?:a word|an option)|Tap (?:a word|an option|to)|Drag (?:to rearrange|and drop)|Submit(?:\s+answer)?|સબમિટ|નીચેમાંથી\s*(?:પસંદ|વિકલ્પ)|નીચેથી\s*પસંદ|ખેંચીને|ક્રમમાં\s*ગોઠવો|सबमिट|नीचे से\s*(?:चुनें|विकल्प)|खींचकर|क्रम\s*में\s*लगाएं)/i;
  const INSTRUCTION_RE = /^(?:Select (?:a word|an option|the correct)|Choose (?:a word|an option|the correct)|Tap (?:a word|an option|on the left|to\b)|Match\s+(?:the\s+following|columns|pairs)|Drop here|Drag (?:to rearrange|and drop|\b)|Submit(?:\s+answer)?|સબમિટ|નીચેમાંથી\s*(?:પસંદ|વિકલ્પ)|નીચેથી\s*પસંદ|ડાબી બાજુ|જોડકાં\s*જોડો|અહીં\s*(?:મૂકો|ડ્રોપ)|ખેંચીને|सबमिट|नीचे से\s*(?:चुनें|विकल्प)|बाईं ओर|सही\s*जोड़ी|यहा[ँं]\s*(?:छोड़ें|डालें|रखें)|खींचकर)/i;
  const CHECKING_RE = /(?:Checking Answer\.\.\.|જવાબ\s*ચકાસી|उत्तर\s*जांच)/i;
  const FEEDBACK_RE = /^(?:\s*(?:Correct|Incorrect)(?:\s*Answer)?[!.:]?\s*$|\s*(?:Your answer is|સાચો\s*જવાબ|ખોટો\s*જવાબ|सही\s*उत्तर|गलत\s*उत्तर|સાચું\s*!|ખોટું\s*!))/im;
  const BADGE_ONLY_RE = /^(?:[\d૦-૯०-९]{1,3}[.)]?|[⋮⠿☰≡⇅↕]+)$/;
  const HANDLE_ONLY_RE = /^[⋮⠿☰≡⇅↕]+$/;
  const BLOCK_CHILD_TAGS = new Set(['DIV', 'P', 'UL', 'OL', 'LI', 'TABLE', 'TBODY', 'THEAD', 'TR', 'TD', 'TH', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER', 'BUTTON', 'H1', 'H2', 'H3']);

  const getText = (el) => {
    if (!el) return '';
    return typeof el.innerText === 'string' ? el.innerText : (el.textContent || '');
  };
  const cleanText = (s) => String(s || '').replace(/[\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
  const isVisible = (el) => {
    if (!el || el.offsetParent === null) return false;
    return !el.closest || !el.closest('[aria-hidden="true"]');
  };
  const btnLabel = (b) => P.stripTrailingIconText(getText(b));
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
    return /^(?:hint|show\s*hint|hide\s*hint|audio|sound|mute|unmute|speaker|flag|report|bookmark|સંકેત(?:\s*બતાવો|\s*છુપાવો)?|संकेत(?:\s*दिखाएं|\s*छुपाएं)?|રીસેટ|रीसेट)$/i.test(t)
      || /^(?:toggle\s+|show\s+|hide\s+)?(?:mute|unmute|sound|audio|speaker|report(?:\s+question)?|flag(?:\s+question)?|bookmark|hint|close|reset|clear|help)$/i.test(aria);
  };

  const getVisibleCard = () => {
    const cards = [...document.querySelectorAll('[data-quiz-question-card]')];
    return cards.find(isVisible) || null;
  };

  const getQuestionNumber = () => {
    const parseHeader = (el) => {
      if (!el) return null;
      const ascii = P.toAsciiDigits(cleanText(getText(el)));
      let m = ascii.match(/(?:Question|Q|પ્રશ્ન|प्रश्न)\s*[:.\-]?\s*(\d+)\s*(?:\/|of)\s*(\d+)/i);
      if (!m && el.matches && el.matches('[data-question-progress], [data-question-counter], [data-quiz-header]')) {
        const sanitized = ascii
          .replace(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g, '')
          .replace(/(?:score|pts?|points?|સ્કોર|अंक)\s*[:=-]?\s*\d+\s*\/\s*\d+/gi, '');
        m = sanitized.match(/\b(\d+)\s*\/\s*(\d+)\b/);
      }
      if (!m) return null;
      const current = Number(m[1]), total = Number(m[2]);
      return (current >= 1 && total >= current && total <= 200) ? { current, total } : null;
    };
    const dedicated = [...document.querySelectorAll('[data-question-progress], [data-question-counter], [data-quiz-header]')].find(isVisible);
    const hit = parseHeader(dedicated);
    if (hit) return hit;
    const generic = [...document.querySelectorAll('header, [role="banner"]')].find(isVisible);
    return parseHeader(generic);
  };

  const getReorderItemParts = (li) => {
    const textNodes = [];
    const walker = document.createTreeWalker(li, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const p = node.parentElement;
        if (!p || p.closest('svg, button, [aria-hidden="true"]')) return NodeFilter.FILTER_REJECT;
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
    const BADGE_CLASS_RE = /\b(?:badge|index|idx|num|step-?num|rank)\b/i;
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
    const leadNums = allParts.map((parts) => (parts.length > 1 && parts[0].parent !== liItems[allParts.indexOf(parts)] && BADGE_ONLY_RE.test(parts[0].val) ? P.toAsciiDigits(parts[0].val).replace(/[.)]$/, '') : ''));
    const trailNums = allParts.map((parts) => (parts.length > 1 && parts[parts.length - 1].parent !== liItems[allParts.indexOf(parts)] && BADGE_ONLY_RE.test(parts[parts.length - 1].val) ? P.toAsciiDigits(parts[parts.length - 1].val).replace(/[.)]$/, '') : ''));
    const stripAllLead = isExactPerm(leadNums);
    const stripAllTrail = isExactPerm(trailNums);

    return liItems.map((li, idx) => {
      const textNodes = allParts[idx].slice();
      if (textNodes.length > 1) {
        const first = textNodes[0];
        const firstCls = first.parent !== li ? String(first.parent.className || '') : '';
        const firstIsBadge = stripAllLead || (first.parent !== li && (BADGE_CLASS_RE.test(firstCls) || /[.)]$/.test(first.val)));
        if (firstIsBadge && BADGE_ONLY_RE.test(first.val) && BADGE_ONLY_RE.test(cleanText(first.parent.textContent))) {
          textNodes.shift();
        } else {
          const last = textNodes[textNodes.length - 1];
          const lastCls = last.parent !== li ? String(last.parent.className || '') : '';
          const lastIsBadge = stripAllTrail || (last.parent !== li && BADGE_CLASS_RE.test(lastCls));
          if (lastIsBadge && BADGE_ONLY_RE.test(last.val) && BADGE_ONLY_RE.test(cleanText(last.parent.textContent))) {
            textNodes.pop();
          }
        }
      }
      const joined = cleanText(textNodes.map((x) => x.val).join(' '));
      if (joined) return joined;
      const clone = li.cloneNode(true);
      clone.querySelectorAll('svg, button, [aria-hidden="true"]').forEach((el) => el.remove());
      return cleanText(clone.textContent || '');
    });
  };

  const getCardQuestionText = (card, excludeButtonSet) => {
    const out = [];
    let lastBlock = null;
    const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const p = node.parentElement;
        if (!p || p.closest('svg, [role="status"], .feedback, [data-feedback], [aria-hidden="true"]')) {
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
      const block = p ? p.closest('div, p, h1, h2, h3, li, section, header, footer') : card;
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
          if (!p || p.closest('button, svg, [aria-hidden="true"]')) return NodeFilter.FILTER_REJECT;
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
    // Filter cheap DOM checks BEFORE layout/innerText reads, and materialize rects/text once!
    const rawCands = [];
    const nodes = card.querySelectorAll('div, span, p, label, td, th, li, dt, dd');
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      if (el.closest('button, svg, h1, h2, h3, [role="status"], .feedback, [data-feedback], [aria-hidden="true"]')) continue;
      if (hasBlockChild(el)) continue;
      if (!isVisible(el)) continue;
      const p = el.parentElement;
      if (p && p !== card && !p.closest('button, h1, h2, h3') && ['DIV', 'P', 'LABEL', 'TD', 'TH', 'SPAN', 'LI', 'DT', 'DD'].includes(p.tagName)) {
        if (!hasBlockChild(p) && cleanText(p.textContent) !== cleanText(el.textContent)) {
          // Keep vertically stacked <span> labels inside a flex-direction:column container
          const ps = getComputedStyle(p);
          const isStackedCol = (ps.display === 'flex' || ps.display === 'inline-flex') && ps.flexDirection.startsWith('column');
          if (!isStackedCol && ps.display !== 'grid') continue;
        }
      }
      const text = cleanText(getText(el));
      if (!text || INSTRUCTION_RE.test(text)) continue;
      rawCands.push({ el, text, r: el.getBoundingClientRect() });
    }
    // Deduplicate ancestor wrappers with identical text (keep innermost regardless of padding)
    const uniqueCandidates = rawCands.filter((c, i) => !rawCands.some((other, j) => (
      i !== j && c.el.contains(other.el) && other.text === c.text
    )));

    const dropInfos = dropButtons.map((db, idx) => {
      const dr = db.getBoundingClientRect();
      return { idx, dr, dy: dr.top + dr.height / 2 };
    }).sort((a, b) => a.dy - b.dy);
    let minPitch = Infinity;
    for (let i = 1; i < dropInfos.length; i++) {
      const pitch = dropInfos[i].dy - dropInfos[i - 1].dy;
      if (pitch > 8 && pitch < minPitch) minPitch = pitch;
    }

    const pairs = [];
    for (const d of dropInfos) {
      for (const c of uniqueCandidates) {
        const er = c.r;
        if (er.right > d.dr.left + 8) continue;
        const baseMax = Math.max(48, Math.max(d.dr.height, er.height) * 1.15);
        const maxDist = Number.isFinite(minPitch) ? Math.min(baseMax, Math.max(24, minPitch * 0.65)) : baseMax;
        const dist = Math.abs((er.top + er.height / 2) - d.dy);
        const gap = Math.max(0, d.dr.left - er.right);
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

  const extractQuestion = (card) => {
    if (!card) return null;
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
    const feedbackBanner = [...card.querySelectorAll('[role="status"], .feedback, [data-feedback]')].some(
      (el) => isVisible(el) && FEEDBACK_RE.test(getText(el))
    );
    if (feedbackBanner) return null;
    const rawText = getText(card);
    if (CHECKING_RE.test(rawText)) return null;

    const liItems = [...card.querySelectorAll('li[data-item-id]')].filter(isVisible);
    const dropButtons = buttons.filter((b) => P.DROP_RE.test(cachedLabel(b)));
    const blankButtons = buttons.filter((b) => P.BLANK_TOKEN_RE.test(cachedLabel(b)));
    const draggables = buttons.filter((b) => b.getAttribute('draggable') === 'true');

    const isReorder = liItems.length > 0;
    const isMatch = !isReorder && (
      dropButtons.length > 0 ||
      (draggables.length > 0 && /(?:Drop here|અહીં\s*(?:મૂકો|ડ્રોપ\s*કરો)|यहा[ँं]\s*(?:छोड़ें|डालें|रखें)|tap on the left side|ડાબી બાજુ પર ટૅપ|बाईं ओर टैप)/i.test(rawText))
    );
    const isFill = !isReorder && !isMatch && (
      blankButtons.length > 0 ||
      (draggables.length > 0 && (/___/.test(rawText) || /(?:Select a word|tap the blank|ખાલી જગ્યા|रिक्त स्थान)/i.test(rawText)))
    );

    const getVisibleStemHeading = () => {
      const h = [...card.querySelectorAll('h1, h2, h3')].find(isVisible);
      if (!h) return '';
      const ht = cleanText(getText(h));
      if (!ht) return '';
      if (/^(?:question\s*\d+(?:\s*(?:\/|of)\s*\d+)?|match(?:\s+the\s+following|\s+columns|\s+pairs)?|reorder(?:\s+the\s+steps|\s+in\s+order)?|arrange\s+in\s+order|put\s+in\s+order|complete\s+the\s+sentence|choose\s+the\s+correct\s+(?:answer|option)|select\s+the\s+correct\s+(?:answer|option)|fill\s+in\s+the\s+blanks?|પ્રશ્ન\s*\d+(?:\s*(?:\/|માંથી)\s*\d+)?|જોડકાં\s*જોડો|ખાલી\s*જગ્યા\s*પૂરો|ક્રમમાં\s*ગોઠવો|યોગ્ય\s*ક્રમમાં\s*ગોઠવો|જવાબ\s*પસંદ\s*કરો|प्रश्न\s*\d+(?:\s*(?:\/|में से)\s*\d+)?|सही\s*जोड़ी\s*मिलाएं|रिक्त\s*स्थान\s*भरें|सही\s*उत्तर\s*चुनें|क्रम\s*में\s*लगाएं)$/i.test(ht)) return '';
      return ht;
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

    if (isReorder) {
      type = 'Reorder';
      items = getReorderItemsClean(liItems);
      itemIds = liItems.map((li) => li.dataset.itemId || '');
      question = getVisibleStemHeading() || lines[0] || textBeforeControls;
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
        : buttons.filter((b) => !P.SUBMIT_RE.test(cachedLabel(b)) && !P.DROP_RE.test(cachedLabel(b)) && !P.BLANK_TOKEN_RE.test(cachedLabel(b)) && !isUtilityBtn(b, cachedLabel(b)));
      options = poolButtons.map((b) => cleanText(cachedLabel(b)));
      question = getVisibleStemHeading() || lines[0] || textBeforeControls;
    } else if (isFill) {
      type = 'Fill in the blank';
      const poolButtons = draggables.length
        ? draggables
        : buttons.filter((b) => !P.SUBMIT_RE.test(cachedLabel(b)) && !P.DROP_RE.test(cachedLabel(b)) && !P.BLANK_TOKEN_RE.test(cachedLabel(b)) && !isUtilityBtn(b, cachedLabel(b)));
      options = poolButtons.map((b) => cleanText(cachedLabel(b)));
      const poolSet = new Set([...poolButtons, ...buttons.filter((b) => P.SUBMIT_RE.test(cachedLabel(b)) || isUtilityBtn(b, cachedLabel(b)))]);
      const rawQ = getCardQuestionText(card, poolSet).split(CONTROLS_SPLIT_RE)[0] || textBeforeControls;
      question = cleanText(rawQ.replace(/\n+/g, ' ')) || cleanText(textBeforeControls.replace(/\n+/g, ' '));
      expectedBlankCount = blankButtons.length ? Math.max(blankButtons.length, P.countBlanksInQuestion({ question })) : P.countBlanksInQuestion({ question });
    } else {
      const optButtons = buttons.filter((b) => !P.SUBMIT_RE.test(cachedLabel(b)) && !P.DROP_RE.test(cachedLabel(b)) && !P.BLANK_TOKEN_RE.test(cachedLabel(b)) && !isUtilityBtn(b, cachedLabel(b)));
      options = optButtons.map((b) => cleanText(cachedLabel(b)));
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
    if (type === 'Match' && (!rows.length || !rows.every(Boolean) || !options.length)) return null;
    if (type !== 'Reorder' && type !== 'Match' && (!options.length || !cleanText(question))) return null;

    const qNum = getQuestionNumber();
    // A partial drag changes the DOM order. Keep numbers tied to the prompt
    // already copied or sent, but only while every ID still has its original label.
    if (type === 'Reorder' && currentQuestion?.type === 'Reorder' &&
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
    const listDigest = (type === 'Reorder' ? items : (type === 'Match' ? rows : options))
      .map((x) => P.norm(x).slice(0, 16)).join('|').slice(0, 80);
    const signature = qNum
      ? `${qNum.current}/${qNum.total}::${P.norm(question).slice(0, 48)}`
      : `${type}::${P.norm(question).slice(0, 96)}::${listDigest}`;

    const payload = {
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

  const teardownOnInvalidated = () => {
    if (tornDown) return;
    if (checkTimer) { clearTimeout(checkTimer); checkTimer = null; }
    if (pollIntervalId) { clearInterval(pollIntervalId); pollIntervalId = null; }
    if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
    if (startObserverTimer) { clearTimeout(startObserverTimer); startObserverTimer = null; }
    try { observer.disconnect(); } catch {}
    try { chrome.runtime.onMessage.removeListener(onMessage); } catch {}
    if (hudHost && hudHost.isConnected) {
      updateStatus({ step: 'error', text: 'Extension reloaded', error: 'Extension reloaded — press F5!' });
    }
    tornDown = true;
  };
  window.__g3qBridgeTeardown = () => {
    if (tornDown) return;
    tornDown = true;
    if (checkTimer) { clearTimeout(checkTimer); checkTimer = null; }
    if (pollIntervalId) { clearInterval(pollIntervalId); pollIntervalId = null; }
    if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
    if (startObserverTimer) { clearTimeout(startObserverTimer); startObserverTimer = null; }
    try { observer.disconnect(); } catch {}
    try { chrome.runtime.onMessage.removeListener(onMessage); } catch {}
  };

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
    :host { all: initial; position: fixed; left: 12px; bottom: 12px; z-index: 2147483647; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
    *, *::before, *::after { box-sizing: border-box; }
    .hud {
      --accent: #cbd5e1; --accent-bg: rgba(148,163,184,0.2);
      width: min(268px, calc(100vw - 24px));
      background: rgba(15, 23, 42, 0.96); color: #f8fafc;
      border: 1px solid rgba(148, 163, 184, 0.28); border-radius: 12px;
      box-shadow: 0 10px 28px rgba(2, 6, 23, 0.44); backdrop-filter: blur(10px);
      overflow: hidden; font-size: 12px; line-height: 1.35;
      transition: border-color 160ms ease;
    }
    .hud[data-step="idle"]     { --accent: #cbd5e1; --accent-bg: rgba(148,163,184,0.2); }
    .hud[data-step="copying"]  { --accent: #7dd3fc; --accent-bg: rgba(56,189,248,0.2); }
    .hud[data-step="asking"]   { --accent: #c7d2fe; --accent-bg: rgba(129,140,248,0.24); }
    .hud[data-step="retrying"] { --accent: #fde68a; --accent-bg: rgba(251,191,36,0.22); }
    .hud[data-step="filling"]  { --accent: #bfdbfe; --accent-bg: rgba(96,165,250,0.24); }
    .hud[data-step="checking"] { --accent: #67e8f9; --accent-bg: rgba(34,211,238,0.22); }
    .hud[data-step="done"]     { --accent: #86efac; --accent-bg: rgba(74,222,128,0.22); }
    .hud[data-step="error"]    { --accent: #fecaca; --accent-bg: rgba(248,113,113,0.22); border-color: rgba(248,113,113,0.65); }
    .hud[data-collapsed="true"] { width: auto; max-width: min(224px, calc(100vw - 24px)); border-radius: 999px; }
    .hud[data-collapsed="true"] .hud-body { display: none; }
    .hud[data-collapsed="true"] .chevron { transform: rotate(-90deg); }
    .hud[data-collapsed="false"] .pill-meta { display: none; }
    .hud-header { display: flex; align-items: center; gap: 7px; padding: 8px 10px; cursor: pointer; user-select: none; }
    .hud-header:hover { background: rgba(255,255,255,0.05); }
    .hud-header:focus-visible, .btn:focus-visible { outline: 2px solid #93c5fd; outline-offset: -2px; }
    .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--accent); flex: 0 0 auto; }
    .hud[data-step="asking"] .dot { background: transparent; border: 2px solid rgba(199,210,254,0.32); border-top-color: var(--accent); width: 10px; height: 10px; animation: spin .8s linear infinite; }
    .hud[data-step="copying"] .dot, .hud[data-step="retrying"] .dot, .hud[data-step="filling"] .dot, .hud[data-step="checking"] .dot { animation: pulse 1.2s ease-in-out infinite; }
    .step-label { font-weight: 700; white-space: nowrap; }
    .pill-meta { font-size: 11px; color: #cbd5e1; font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
    .timer { margin-left: auto; font-size: 11px; font-weight: 600; color: var(--accent); font-variant-numeric: tabular-nums; white-space: nowrap; }
    .timer:empty { display: none; }
    .chevron { font-size: 11px; color: #cbd5e1; transition: transform 140ms ease; }
    .hud-body { padding: 0 10px 9px; display: flex; flex-direction: column; gap: 8px; border-top: 1px solid rgba(148,163,184,0.16); }
    .meta-row { display: flex; align-items: center; gap: 5px; padding-top: 7px; min-width: 0; }
    .chip { padding: 2px 6px; border-radius: 6px; font-size: 10.5px; font-weight: 700; white-space: nowrap; flex: 0 0 auto; }
    .chip:empty { display: none; }
    .chip.progress { background: rgba(255,255,255,0.12); color: #f1f5f9; font-variant-numeric: tabular-nums; }
    .chip.qtype { background: var(--accent-bg); color: var(--accent); }
    .subtext { font-size: 11px; color: #cbd5e1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
    .error-box { background: rgba(127,29,29,0.48); border: 1px solid rgba(248,113,113,0.45); border-radius: 8px; padding: 7px 8px; display: flex; flex-direction: column; gap: 6px; }
    .error-box[hidden] { display: none; }
    .error-text { margin: 0; font-size: 11px; color: #fee2e2; max-height: 76px; overflow-y: auto; word-break: break-word; }
    .controls { display: grid; grid-template-columns: 1.25fr 1fr 1fr; gap: 6px; }
    .btn { appearance: none; border: 0; border-radius: 7px; padding: 6px 8px; font: 600 11px/1 system-ui, sans-serif; color: #fff; cursor: pointer; white-space: nowrap; }
    .btn-toggle { background: #15803d; }
    .btn-toggle:hover { background: #166534; }
    .btn-toggle.on { background: #b91c1c; }
    .btn-toggle.on:hover { background: #991b1b; }
    .btn-copy { background: #334155; }
    .btn-copy:hover { background: #475569; }
    .btn-fill { background: #1d4ed8; }
    .btn-fill:hover { background: #1e40af; }
    .btn-retry { align-self: flex-start; background: #b91c1c; padding: 5px 10px; }
    .btn-retry:hover { background: #991b1b; }
    @keyframes pulse { 0%,100% { opacity: 1; transform: scale(1); } 50% { opacity: .45; transform: scale(.85); } }
    @keyframes spin { to { transform: rotate(360deg); } }
    @media (prefers-reduced-motion: reduce) { .dot { animation: none !important; } }
  `;

  const ensureWidget = () => {
    if (tornDown) return;
    if (hudHost && hudHost.isConnected) return;
    if (!document.body) return;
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

    root.innerHTML = `
      <div class="hud-header" id="hudToggle" role="button" tabindex="0" aria-expanded="${!hudCollapsed}" aria-controls="hudBody" title="Expand/collapse HUD">
        <span class="dot" aria-hidden="true"></span>
        <span class="step-label" id="hudStep" role="status" aria-live="polite">Idle</span>
        <span class="pill-meta" id="hudPillMeta"></span>
        <span class="timer" id="hudTimer" aria-hidden="true"></span>
        <span class="chevron" aria-hidden="true">▾</span>
      </div>
      <div class="hud-body" id="hudBody">
        <div class="meta-row">
          <span class="chip progress" id="hudProgress"></span>
          <span class="chip qtype" id="hudQType"></span>
          <span class="subtext" id="hudSubtext" aria-live="polite"></span>
        </div>
        <div class="error-box" id="hudErrorBox" hidden>
          <p class="error-text" id="hudErrorText" role="alert"></p>
          <button class="btn btn-retry" id="hudRetryBtn" type="button" aria-label="Retry current question">↻ Retry</button>
        </div>
        <div class="controls">
          <button class="btn btn-toggle" id="hudAutoBtn" type="button" aria-label="Start or pause G3Q Auto">Start</button>
          <button class="btn btn-copy" id="hudCopyBtn" type="button" aria-label="Copy quiz prompt">Copy</button>
          <button class="btn btn-fill" id="hudFillBtn" type="button" aria-label="Fill answer from clipboard">Fill</button>
        </div>
      </div>
    `;

    shadow.append(style, root);
    document.body.appendChild(hudHost);

    hudRefs = {
      root,
      toggle: shadow.getElementById('hudToggle'),
      step: shadow.getElementById('hudStep'),
      pillMeta: shadow.getElementById('hudPillMeta'),
      timer: shadow.getElementById('hudTimer'),
      progress: shadow.getElementById('hudProgress'),
      qType: shadow.getElementById('hudQType'),
      subtext: shadow.getElementById('hudSubtext'),
      errorBox: shadow.getElementById('hudErrorBox'),
      errorText: shadow.getElementById('hudErrorText'),
      retryBtn: shadow.getElementById('hudRetryBtn'),
      autoBtn: shadow.getElementById('hudAutoBtn'),
      copyBtn: shadow.getElementById('hudCopyBtn'),
      fillBtn: shadow.getElementById('hudFillBtn')
    };

    const toggleCollapse = () => {
      const hasError = statusObj.step === 'error' && !!statusObj.error;
      if (hasError) {
        // Temporary error dismiss/re-expand never overwrites the persisted collapse preference
        errorDismissed = !errorDismissed;
        hudRefs.root.dataset.collapsed = String(errorDismissed);
        hudRefs.toggle.setAttribute('aria-expanded', String(!errorDismissed));
        return;
      }
      errorDismissed = false;
      hudCollapsed = !hudCollapsed;
      hudRefs.root.dataset.collapsed = String(hudCollapsed);
      hudRefs.toggle.setAttribute('aria-expanded', String(!hudCollapsed));
      try { chrome.storage.local.set({ g3qHudCollapsed: hudCollapsed }); } catch {}
    };
    hudRefs.toggle.addEventListener('click', toggleCollapse);
    hudRefs.toggle.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleCollapse(); }
    });
    hudRefs.autoBtn.addEventListener('click', () => safeSend({ type: 'SET_ENABLED', enabled: !settings.enabled }));
    hudRefs.copyBtn.addEventListener('click', () => copyCurrentPrompt(true));
    hudRefs.fillBtn.addEventListener('click', () => safeSend({ type: 'FILL_FROM_CLIPBOARD' }));
    hudRefs.retryBtn.addEventListener('click', () => {
      if (statusObj.step === 'error' && /copy failed/i.test(statusObj.text || '')) {
        copyCurrentPrompt(true);
        return;
      }
      safeSend({ type: 'RETRY_CURRENT_QUESTION' });
    });

    renderHud();
  };

  const setHudText = (el, val) => { if (el.textContent !== val) el.textContent = val; };
  let lastTimerKey = '';

  const syncTimer = () => {
    const isWorking = !!(statusObj.startedAt && !['idle', 'done', 'error'].includes(statusObj.step));
    const key = `${statusObj.frozenMs ?? ''}|${isWorking ? statusObj.startedAt : ''}`;
    if (key === lastTimerKey && hudRefs) return;
    lastTimerKey = key;
    if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
    if (!hudRefs) return;
    if (statusObj.frozenMs != null) {
      setHudText(hudRefs.timer, formatDuration(statusObj.frozenMs));
      return;
    }
    if (isWorking) {
      const tick = () => {
        if (hudRefs) setHudText(hudRefs.timer, formatDuration(Date.now() - statusObj.startedAt));
      };
      tick();
      timerInterval = setInterval(tick, 1000);
      return;
    }
    setHudText(hudRefs.timer, '');
  };

  const renderHud = () => {
    ensureWidget();
    if (!hudRefs) return;
    const s = statusObj;
    const label = s.step === 'idle' && !settings.enabled && /Paused/i.test(s.text) ? 'Paused' : (STEP_LABELS[s.step] || 'Idle');
    const shortType = s.qType ? (TYPE_BADGES[s.qType] || s.qType) : '';
    const prevStep = hudRefs.root.dataset.step;
    if (prevStep !== s.step) hudRefs.root.dataset.step = s.step;
    setHudText(hudRefs.step, label);
    setHudText(hudRefs.pillMeta, s.step === 'error'
      ? [s.progress, 'View error'].filter(Boolean).join(' · ')
      : [s.progress, shortType].filter(Boolean).join(' · '));
    setHudText(hudRefs.progress, s.progress || '');
    setHudText(hudRefs.qType, shortType);
    setHudText(hudRefs.subtext, s.text || '');
    if (hudRefs.subtext.title !== (s.text || '')) hudRefs.subtext.title = s.text || '';

    const hasError = s.step === 'error';
    const errDisplay = hasError ? (s.error || s.text || 'Something went wrong') : '';
    if (hasError) {
      if (prevStep !== 'error' || errDisplay !== lastErrorText) errorDismissed = false;
      lastErrorText = errDisplay;
    } else {
      errorDismissed = false;
      lastErrorText = '';
    }
    if (hudRefs.errorBox.hidden !== !hasError) hudRefs.errorBox.hidden = !hasError;
    setHudText(hudRefs.errorText, errDisplay);
    if (hasError) {
      setHudText(hudRefs.retryBtn, /copy failed/i.test(s.text || '') ? '↻ Copy Again' : '↻ Retry');
    }
    const collapsedNow = hasError ? errorDismissed : hudCollapsed;
    if (hudRefs.root.dataset.collapsed !== String(collapsedNow)) hudRefs.root.dataset.collapsed = String(collapsedNow);
    if (hudRefs.toggle.getAttribute('aria-expanded') !== String(!collapsedNow)) hudRefs.toggle.setAttribute('aria-expanded', String(!collapsedNow));

    const quizDone = !!settings.enabled && s.step === 'done' && /Quiz complete/i.test(s.text || '');
    setHudText(hudRefs.autoBtn, settings.enabled ? (quizDone ? 'Stop' : 'Pause') : 'Start');
    const nextTitle = quizDone ? 'Auto is still on for the next quiz — click to pause' : '';
    if (hudRefs.autoBtn.title !== nextTitle) hudRefs.autoBtn.title = nextTitle;
    const nextAria = settings.enabled ? (quizDone ? 'Stop G3Q Auto' : 'Pause G3Q Auto') : 'Start G3Q Auto';
    if (hudRefs.autoBtn.getAttribute('aria-label') !== nextAria) hudRefs.autoBtn.setAttribute('aria-label', nextAria);
    hudRefs.autoBtn.classList.toggle('on', !!settings.enabled);
    syncTimer();
  };

  const updateStatus = (patch) => {
    if (tornDown) return;
    statusObj = { ...statusObj, ...patch };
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
    const card = getVisibleCard();
    const q = extractQuestion(card);
    if (!q) {
      updateStatus({ step: 'idle', text: 'No active question found', error: '', startedAt: null, frozenMs: null });
      return null;
    }
    currentQuestion = q;
    const copied = await writeClipboard(q.prompt);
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

  const getFillStabilityKey = (q) => {
    if (!q) return '';
    if (q.type === 'Match' && q.rows && q.rows.length) {
      return `Match::${q.rows.map((r) => P.norm(r)).join('|')}`;
    }
    if (q.type === 'Fill in the blank') {
      return `Fill::${P.norm(String(q.question || '').replace(/___\s*[\d૦-૯०-९]+/g, 'BLANK'))}`;
    }
    return '';
  };

  const checkForNewQuestion = async (forceNotify = false) => {
    if (tornDown) return;
    if (!forceNotify && !settingsReady) return;
    const card = getVisibleCard();
    if (!card) {
      if (lastSignature === 'RESULT_PAGE') return;
      // Result-page early exit: read document.body text ONCE (avoids double layout flush!)
      let isResultPage = /\/results?(?:\/|$)/.test(location.pathname);
      if (!isResultPage && (lastQKey || lastSignature)) {
        const bodyText = getText(document.body);
        isResultPage = (P.RESULT_RE.test(bodyText) || /(?:Time\s*Taken|Quiz\s*Complete)/i.test(bodyText))
          && /(?:\b\d{1,3}(?:\.\d+)?%|\bScore\b|\bCorrect\b|\bIncorrect\b|સાચા\s*જવાબ|ખોટા\s*જવાબ|સ્કોર|પરિણામ|सही\s*उत्तर|गलत\s*उत्तर|स्कोर|अंक|परिणाम)/i.test(bodyText);
      }
      if (isResultPage) {
        const frozenMs = statusObj.startedAt ? Date.now() - statusObj.startedAt : statusObj.frozenMs;
        lastSignature = 'RESULT_PAGE';
        lastQKey = '';
        lastFillKey = '';
        currentQuestion = null;
        updateStatus({ step: 'done', text: 'Quiz complete!', error: '', startedAt: null, frozenMs });
        safeSend({ type: 'QUIZ_RESULT_PAGE', frozenMs });
      } else if (lastQKey || lastSignature) {
        // Left a quiz mid-way back to lobby/loading screen — reset so Q1 of next quiz runs!
        lastSignature = '';
        lastQKey = '';
        lastFillKey = '';
        currentQuestion = null;
        if (statusObj.step !== 'idle' && statusObj.step !== 'done') {
          updateStatus({ step: 'idle', text: settings.enabled ? 'Watching questions…' : 'Ready (click Start)', error: '', startedAt: null, frozenMs: null });
        }
      }
      return;
    }

    // Cheap header short-circuit before expensive extractQuestion(card) innerText reads
    if (!forceNotify && lastQKey) {
      const hdrNum = getQuestionNumber();
      if (hdrNum && `${hdrNum.current}/${hdrNum.total}` === lastQKey) return;
    }

    const q = extractQuestion(card);
    if (!q) return;
    const curQKey = q.questionNumber ? `${q.questionNumber.current}/${q.questionNumber.total}` : '';
    const curFillKey = getFillStabilityKey(q);
    if (!forceNotify) {
      if (q.signature === lastSignature) return;
      if (curQKey && curQKey === lastQKey) return;
      // Mid-fill stability guard when no header counter is present
      if (!curQKey && curFillKey && curFillKey === lastFillKey) return;
      if (!curQKey && q.type === 'Fill in the blank' && currentQuestion?.type === 'Fill in the blank'
          && (q.expectedBlankCount < currentQuestion.expectedBlankCount || q.options.length < currentQuestion.options.length)) {
        return;
      }
      // Guard click-to-fill cards where filling the last blank drops blankButtons to 0 and flips type to MCQ
      if (!curQKey && currentQuestion?.type === 'Fill in the blank' && q.type === 'Multiple choice'
          && q.options.length > 0 && q.options.length <= currentQuestion.options.length) {
        const prevSet = new Set(currentQuestion.options.map((o) => P.norm(o)));
        if (q.options.every((o) => prevSet.has(P.norm(o)))) return;
      }
    }

    lastSignature = q.signature;
    lastQKey = curQKey;
    lastFillKey = curFillKey;
    currentQuestion = q;
    const progress = curQKey ? `Q${curQKey}` : '';

    const isAutoActive = settings.enabled && settings.mode === 'auto-chatgpt' && settings.provider !== 'clipboard';
    if (isAutoActive) {
      updateStatus({
        step: 'asking',
        text: `Sending to ${activeAiName()}…`,
        error: '',
        progress,
        qType: q.type,
        startedAt: Date.now(),
        frozenMs: null
      });
    } else if (settings.autoCopy) {
      updateStatus({
        step: 'copying',
        text: 'Copying prompt…',
        error: '',
        progress,
        qType: q.type,
        startedAt: Date.now(),
        frozenMs: null
      });
    } else {
      updateStatus({ step: 'idle', text: 'Detected', error: '', progress, qType: q.type, startedAt: null, frozenMs: null });
    }

    safeSend({ type: 'NEW_QUESTION', question: q, copied: false });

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

  const onMessage = (msg, sender, sendResponse) => {
    if (tornDown) return;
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
      if (settings.enabled !== wasEnabled || providerChanged || !isProtectedStep) {
        updateStatus({
          step: 'idle',
          text: settings.enabled ? 'Watching questions…' : 'Paused',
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
      if (msg.status && typeof msg.status === 'object') {
        updateStatus(msg.status);
      } else {
        setStatus(msg.text || '');
      }
      sendResponse({ ok: true });
      return;
    }
    if (msg.type === 'GET_CURRENT_QUESTION') {
      const q = extractQuestion(getVisibleCard());
      sendResponse({ question: q });
      return;
    }
    if (msg.type === 'COPY_CURRENT_QUESTION') {
      copyCurrentPrompt(true).then((res) => { if (!tornDown) try { sendResponse({ ok: !!res, question: res?.q || null, copied: !!res?.copied }); } catch {} });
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

  chrome.storage.local.get(['g3qBridgeSettings', 'g3qHudCollapsed'], (res) => {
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
    ensureWidget();
    if (!settingsLoadedFromMessage && statusObj.step === 'idle') {
      updateStatus({
        step: 'idle',
        text: settings.enabled ? 'Watching questions…' : 'Ready (click Start)',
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
  const scheduleCheck = () => {
    if (tornDown || checkTimer) return;
    checkTimer = setTimeout(() => {
      checkTimer = null;
      if (tornDown) return;
      if (!hudHost || !hudHost.isConnected) ensureWidget();
      checkForNewQuestion(false);
    }, 25);
  };

  const observer = new MutationObserver((mutations) => {
    if (tornDown) return;
    if (mutations.some((m) => !isOnlyHudMutation(m))) scheduleCheck();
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
      attributeFilter: ['class', 'style', 'hidden', 'aria-hidden', 'disabled', 'draggable']
    });
    pollIntervalId = setInterval(scheduleCheck, 1000);
  };
  startObserver();
})();
