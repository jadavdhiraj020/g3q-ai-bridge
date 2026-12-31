(() => {
  'use strict';

  if (window.__g3qBridgeChatGptLoaded) return;
  window.__g3qBridgeChatGptLoaded = true;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const isVisible = (el) => {
    if (!el || !el.isConnected) return false;
    if (typeof el.checkVisibility === 'function') {
      return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    }
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    const style = getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) !== 0;
  };

  let cachedStopBtn = null;
  let activeRequestId = 0;
  let pendingRequestState = null;

  const STOP_SEL = [
    'button[data-testid="stop-button"]',
    'button[data-testid="cancel-button"]',
    'button[data-testid*="stop" i]',
    'button[aria-label*="Stop generating" i]',
    'button[aria-label*="Stop streaming" i]',
    'button[aria-label*="Stop response" i]',
    'button[aria-label*="Stop answering" i]',
    'button[aria-label*="Stop thinking" i]',
    'button[aria-label="Stop" i]'
  ].join(', ');

  const STOP_EXCLUDE_RE = /(?:read|aloud|audio|voice|dictat|speech|speak|listen|live|talk|tts|narrat|transcri|record|shar|screen|playback)/i;

  const SEND_EXPLICIT_SEL = [
    'button[data-testid="send-button"]',
    'button[data-testid="composer-submit-button"]',
    'button[aria-label*="Send prompt" i]',
    'button[aria-label*="Send message" i]'
  ].join(', ');

  const SEND_FALLBACK_SEL = [
    'button[aria-label="Send" i]',
    'button[type="submit"]'
  ].join(', ');

  const SEND_EXCLUDE_RE = /(?:stop|voice|dictat|feedback|share|copy|resend|upload|attach|file|add\s+files|search|web|reason|tools?|think|deep|canvas|model|mic|live|talk|speak|image|create|menu|more|cancel|close|edit)/i;

  const COMPOSER_SELS = [
    '[data-composer-markdown][contenteditable="true"]',
    '[data-composer-markdown][contenteditable="plaintext-only"]',
    'div.ProseMirror[contenteditable="true"][role="textbox"]',
    '#prompt-textarea',
    'textarea[placeholder*="Message" i]',
    'textarea[placeholder*="Ask" i]',
    'div[contenteditable="true"][role="textbox"]',
    'div[contenteditable="plaintext-only"][role="textbox"]',
    'div[contenteditable="true"]'
  ];

  const SKIP_CHROME_SEL = [
    'button',
    'svg',
    'script',
    'style',
    'noscript',
    '[role="status"]',
    '[data-code-block-controls="true"]',
    '[hidden]',
    '[aria-hidden="true"]',
    '[data-testid*="reasoning" i]',
    '[data-testid*="citation" i]',
    '[data-testid*="webpage" i]',
    '[data-testid*="source" i]',
    '[data-testid*="canvas" i]',
    '[data-testid*="artifact" i]',
    '[data-testid*="follow" i]',
    '[data-citation]',
    '[data-testid*="thinking" i]',
    '[data-testid*="thought" i]',
    '[data-testid*="code-header" i]',
    '[class*="code-header" i]',
    '[data-conversation-role="user"]',
    '[data-user-message-bubble="true"]',
    '[data-message-author-role="user"]',
    '[data-turn-response="prompt"]',
    'details:not([open])',
    '[data-markdown-copy="exclude"]'
  ].join(', ');

  const PROSE_HEADING_SEL = [
    'h1[data-conversation-role="assistant"]',
    'h2[data-conversation-role="assistant"]',
    'h3[data-conversation-role="assistant"]',
    'h4[data-conversation-role="assistant"]',
    'h5[data-conversation-role="assistant"]',
    'h6[data-conversation-role="assistant"]',
    '[data-testid*="screen-reader"]',
    '.sr-only'
  ].join(', ');

  const BLOCK_SELECTOR = 'p, div, li, tr, blockquote, pre, h1, h2, h3, h4, h5, h6, ul, ol, table, tbody, thead, section, article';

  const ERROR_BANNER_RE = /(?:you(?:['’]ve| have) (?:reached|hit|exceeded) (?:your |the )?(?:\w+ ){0,4}limit\b|something went wrong|error in body stream|network error|there was an error generating|you(?:'|’)ve (?:reached|hit) (?:your |the )?(?:usage |daily |plan |free |plus |pro |team )?limit|usage limit reached|too many requests|rate limit|connection lost|failed to generate|unable to generate|request timed out|temporarily unavailable|quota exceeded)/i;
  // Tighter subset when matching full assistant prose (avoid false-positiving CS/networking quiz answers)
  const MESSAGE_ERROR_RE = /(?:something went wrong|error in body stream|there was an error generating|error generating(?: a)? response|you(?:['’]ve| have) (?:reached|hit|exceeded) (?:your |the )?(?:\w+ ){0,4}(?:limit|cap)\b|usage (?:limit|cap) reached|too many requests in\b|rate limit (?:reached|exceeded)|failed to generate a response|unable to generate a response|unable to load conversation)/i;

  const ALERT_BANNER_SEL = '[role="alert"], [role="alertdialog"], [data-testid*="error" i], [data-testid*="toast" i], [class*="error-banner" i], [class*="rate-limit" i]';

  const isRealStopButton = (btn) => {
    if (!isVisible(btn)) return false;
    if (btn.disabled || btn.getAttribute('aria-disabled') === 'true') return false;
    const r = btn.getBoundingClientRect();
    if (r.width <= 2 || r.height <= 2) return false;
    const meta = `${btn.getAttribute('aria-label') || ''} ${btn.getAttribute('data-testid') || ''}`;
    if (STOP_EXCLUDE_RE.test(meta)) return false;
    return true;
  };

  const isReadySendButton = (btn) => {
    if (!isVisible(btn) || btn.disabled || btn.getAttribute('aria-disabled') === 'true') return false;
    const testid = btn.getAttribute('data-testid') || '';
    const aria = btn.getAttribute('aria-label') || '';
    if (testid === 'send-button' || testid === 'composer-submit-button') return true;
    if (SEND_EXCLUDE_RE.test(`${aria} ${testid}`)) return false;
    return true;
  };

  const getComposer = () => {
    for (const sel of COMPOSER_SELS) {
      const el = [...document.querySelectorAll(sel)].find((c) => (
        isVisible(c) && !c.readOnly && !c.disabled && c.getAttribute('aria-disabled') !== 'true'
      ));
      if (el) return el;
    }
    return null;
  };

  const waitForComposer = async (timeoutMs = 3500, requestId = null) => {
    const started = Date.now();
    let el = getComposer();
    if (el) return el;
    while (Date.now() - started < timeoutMs) {
      if (requestId != null) checkNotCancelled(requestId);
      await sleep(90);
      el = getComposer();
      if (el) return el;
    }
    return null;
  };

  const getComposerScope = (composer) => {
    if (!composer) return null;
    return (
      composer.closest('form') ||
      composer.closest('[data-composer-layout]') ||
      composer.closest('[data-composer-body]') ||
      composer.closest('[data-composer-surface-variant]') ||
      composer.parentElement?.parentElement?.parentElement ||
      composer.parentElement ||
      null
    );
  };

  const getSendButton = (composer, knownScope = null) => {
    const scope = knownScope || getComposerScope(composer);
    if (scope) {
      // Priority 1: explicit send selectors inside composer scope (cache visibility once)
      const explicitMatches = [...scope.querySelectorAll(SEND_EXPLICIT_SEL)];
      let hasVisExplicit = false;
      for (const b of explicitMatches) {
        if (!isVisible(b)) continue;
        hasVisExplicit = true;
        if (!b.disabled && b.getAttribute('aria-disabled') !== 'true') return b;
      }
      if (hasVisExplicit) return null;
      // Priority 2: fallback generic submit/send buttons inside composer scope
      const fallbackMatches = [...scope.querySelectorAll(SEND_FALLBACK_SEL)].filter((b) => {
        const meta = `${b.getAttribute('aria-label') || ''} ${b.getAttribute('data-testid') || ''}`;
        return !SEND_EXCLUDE_RE.test(meta);
      });
      let hasVisFallback = false;
      for (const b of fallbackMatches) {
        if (!isVisible(b)) continue;
        hasVisFallback = true;
        if (!b.disabled && b.getAttribute('aria-disabled') !== 'true') return b;
      }
      if (hasVisFallback) return null;
    }
    // Never query unrelated document-wide button[type="submit"] outside the composer scope
    return [...document.querySelectorAll(SEND_EXPLICIT_SEL)].find(isReadySendButton) || null;
  };

  const getStopButton = () => {
    if (cachedStopBtn?.matches(STOP_SEL) && isRealStopButton(cachedStopBtn)) return cachedStopBtn;
    const all = document.querySelectorAll(STOP_SEL);
    if (!all.length) {
      cachedStopBtn = null;
      return null;
    }
    for (let i = 0; i < all.length; i++) {
      if (isRealStopButton(all[i])) {
        cachedStopBtn = all[i];
        return cachedStopBtn;
      }
    }
    cachedStopBtn = null;
    return null;
  };

  const getUserMessages = () => {
    const v2026 = [...document.querySelectorAll('[data-conversation-role="user"]')];
    if (v2026.length) return v2026;
    const bubbles = [...document.querySelectorAll('[data-user-message-bubble="true"]')];
    if (bubbles.length) return bubbles;
    return [...document.querySelectorAll('[data-message-author-role="user"]')];
  };

  const filterOutNested = (nodeList) => {
    const out = [];
    let lastKept = null;
    for (let i = 0; i < nodeList.length; i++) {
      const el = nodeList[i];
      if (el.closest(SKIP_CHROME_SEL)) continue;
      if (lastKept && lastKept.contains(el)) continue;
      out.push(el);
      lastKept = el;
    }
    return out;
  };

  const getAssistantMessages = () => {
    // Real 2026 ChatGPT DOM: the actual answer container is [data-chatgpt-assistant-response]
    // or [data-turn-response="answer"] — [data-conversation-role="assistant"] is ONLY the <h4>ChatGPT said:</h4> heading!
    const v2026 = filterOutNested(document.querySelectorAll('[data-chatgpt-assistant-response], [data-turn-response="answer"]'));
    if (v2026.length) return v2026;

    const classic = filterOutNested(document.querySelectorAll('[data-message-author-role="assistant"]'));
    if (classic.length) return classic;

    // Fallback: climb from <h4>ChatGPT said:</h4> to its parent response container without grabbing user turns
    const USER_SEL = '[data-conversation-role="user"], [data-user-message-bubble="true"], [data-message-author-role="user"], [data-turn-response="prompt"]';
    const headings = [...document.querySelectorAll('[data-conversation-role="assistant"]')]
      .filter((h) => !h.closest(SKIP_CHROME_SEL));
    return headings.map((h) => {
      if (!/^(?:H[1-6]|SPAN|LABEL)$/.test(h.tagName)) return h;
      const transcript = h.closest('[data-transcript-key]');
      if (transcript && !transcript.querySelector(USER_SEL)) {
        return transcript;
      }
      let prev = h;
      let cur = h.parentElement;
      while (cur && cur !== document.body) {
        if (cur.querySelector(USER_SEL)) {
          if (stripHeadingPrefix(prev.textContent || '').length > 0) return prev;
          let sib = prev.nextElementSibling;
          let bestSib = null;
          let fallbackSib = null;
          while (sib) {
            if (sib.matches('[data-conversation-role="assistant"], [data-conversation-role="user"]') || sib.matches(USER_SEL) || sib.querySelector(USER_SEL)) break;
            if (!sib.matches(SKIP_CHROME_SEL)) {
              if (sib.querySelector('.markdown, pre, [data-code-block-source], [data-code-block]')) return sib;
              const rawSib = stripHeadingPrefix(sib.textContent || '');
              if (rawSib.length > 0 && !isPlaceholderOnly(rawSib, false, false)) {
                if (!bestSib) bestSib = sib;
              } else if (!fallbackSib) {
                fallbackSib = sib;
              }
            }
            sib = sib.nextElementSibling;
          }
          return bestSib || fallbackSib || prev;
        }
        const raw = stripHeadingPrefix(cur.textContent || '');
        if (raw.length > 0 || cur.querySelector('.markdown, pre, [data-code-block-source], [data-message-id]')) return cur;
        prev = cur;
        cur = cur.parentElement;
      }
      return prev;
    }).filter((el, idx, arr) => arr.indexOf(el) === idx);
  };

  const getMessageIdentity = (el) => {
    if (!el) return { turnKey: '', messageId: '', transcriptKey: '', key: '' };
    const turnEl = el.closest('[data-turn-key]');
    const transcriptEl = el.closest('[data-transcript-key]');
    const turnKey = (turnEl && turnEl.getAttribute('data-turn-key')) || '';
    const transcriptKey = (transcriptEl && transcriptEl.getAttribute('data-transcript-key')) || '';
    const msgIdEl = el.matches('[data-dil-message-id], [data-message-id], [data-chatgpt-selection-message-id]')
      ? el
      : el.querySelector('[data-dil-message-id], [data-message-id], [data-chatgpt-selection-message-id]');
    const messageId = (msgIdEl && (
      msgIdEl.getAttribute('data-dil-message-id') ||
      msgIdEl.getAttribute('data-message-id') ||
      msgIdEl.getAttribute('data-chatgpt-selection-message-id')
    )) || '';
    const key = [turnKey, messageId, transcriptKey].filter(Boolean).join('|');
    return { turnKey, messageId, transcriptKey, key };
  };

  const isDifferentTurn = (el, id, beforeEl, beforeId) => {
    if (!el) return false;
    if (!beforeEl && !beforeId?.key) return true;
    // If both carry explicit message IDs, messageId is authoritative (handles regenerated responses & reused nodes!)
    if (beforeId?.messageId && id.messageId) {
      return id.messageId !== beforeId.messageId;
    }
    // If both carry explicit turn keys and no differing messageId, same turnKey means same turn even if React remounted the node
    if (beforeId?.turnKey && id.turnKey) {
      if (id.turnKey !== beforeId.turnKey) return true;
      return false;
    }
    if (beforeId?.transcriptKey && id.transcriptKey) {
      if (id.transcriptKey !== beforeId.transcriptKey) return true;
      return false;
    }
    return !!beforeEl && el !== beforeEl;
  };

  const getConversationId = (pathname) => {
    if (!pathname) return null;
    const m = String(pathname).match(/(?:^|\/)c\/([^/?#]+)/);
    return m ? m[1] : null;
  };

  const isConversationNavigated = (snap) => {
    const beforeUrl = typeof snap === 'string' ? snap : snap?.beforeUrl;
    if (!beforeUrl) return false;
    const curId = getConversationId(location.pathname);
    const beforeId = getConversationId(beforeUrl);
    if (beforeId) {
      return !curId || curId !== beforeId;
    }
    // Transition from "/" (new chat) -> "/c/<id>" is expected; lock onto that new ID once seen
    if (snap && typeof snap === 'object') {
      if (!snap.lockedConvId && curId) {
        snap.lockedConvId = curId;
        return false;
      }
      if (snap.lockedConvId) {
        return !curId || curId !== snap.lockedConvId;
      }
    }
    return false;
  };

  const getTurnState = (el) => {
    const turn = el && el.closest('[data-talvt-turn-state]');
    return turn ? String(turn.getAttribute('data-talvt-turn-state') || '').toLowerCase() : '';
  };

  const TERMINAL_TURN_STATES = new Set(['complete', 'completed', 'error', 'failed', 'stopped', 'cancelled', 'canceled', 'aborted', 'done', 'finished', 'idle']);

  const isTurnStillStreaming = (el, knownHasStop = undefined, knownState = undefined) => {
    if (knownHasStop !== undefined ? knownHasStop : !!getStopButton()) return true;
    const st = knownState !== undefined ? knownState : getTurnState(el);
    if (st && !TERMINAL_TURN_STATES.has(st)) return true;
    if (!el) return false;
    if (el.getAttribute('data-is-streaming') === 'true' || el.getAttribute('data-streaming') === 'true') {
      return true;
    }
    if (el) {
      const loaders = el.querySelectorAll('[data-is-streaming="true"], [data-streaming="true"], [data-status="in_progress"], [data-testid="thinking-indicator"], .result-streaming, .streaming-animation');
      for (let i = 0; i < loaders.length; i++) {
        if (isVisible(loaders[i])) return true;
      }
    }
    return false;
  };

  const hasExplicitCompleteState = (el) => getTurnState(el) === 'complete';

  const stripInvisible = (s) => String(s || '').replace(/[\u200B-\u200D\uFEFF]/g, '');

  const LEADING_STATUS_RE = /^(?:ChatGPT\s*said\s*:\s*|(?:Thought|Worked|Reasoned|Searched)\s+for\s+(?:\d+\s*(?:s|sec|secs|second|seconds|m|min|mins|minute|minutes)(?:\s+\d+\s*(?:s|sec|secs|second|seconds))?|a\s+(?:moment|few\s+seconds|couple\s+of\s+seconds)|less\s+than\s+a\s+second)(?:\s*[•·\-|]\s*\d+\s*(?:sources?|sites?|webpages?|results?))?\s*|Searched\s+\d+\s+(?:sources?|sites?|webpages?|results?)\s*|Searching\s+the\s+web(?:\.{2,}|…)?\s*)/i;
  const stripHeadingPrefix = (s) => {
    let out = stripInvisible(s).trimStart();
    for (let i = 0; i < 4; i++) {
      const next = out.replace(LEADING_STATUS_RE, '');
      if (next === out) break;
      out = next.trimStart();
    }
    return out.replace(/^\s*ChatGPT\s*$/i, '').trim();
  };

  const isPlaceholderOnly = (s, fromCodeBlock = false, isComplete = false) => {
    const stripped = (fromCodeBlock ? stripInvisible(s) : stripHeadingPrefix(s)).trim();
    if (!stripped) return true;
    if (/^[•·\-|]\s*\d+\s*(?:sources?|sites?|webpages?|results?)$/i.test(stripped)) return true;
    const hasProgressCue = /(?:\.{2,}|…|\s+(?:the\s+web|longer|on\s+it|answer|response|images?|files?|sources?))$/i.test(stripped);
    if (/^(?:thinking|searching|analyzing|generating|reasoning|working|planning|preparing|drafting|processing)(?:\.{2,}|…|\s+(?:the\s+web|longer|on\s+it|answer|response|images?|files?|sources?))?(?:\.{2,}|…)?$/i.test(stripped) && stripped.length < 60) {
      if (fromCodeBlock) return hasProgressCue;
      return !isComplete || hasProgressCue;
    }
    if (/^(?:thought|worked|reasoned|searched)\s+for\s+(?:\d+\s*(?:s|sec|secs|second|seconds|m|min|mins|minute|minutes)|a\s+(?:moment|few\s+seconds|couple\s+of\s+seconds)|less\s+than\s+a\s+second)\b/i.test(stripped) && stripped.length < 80) {
      return true;
    }
    if (isComplete || fromCodeBlock) return false;
    return /^(?:loading)$/i.test(stripped);
  };

  const collectCleanText = (root, isProse = false) => {
    if (!root) return '';
    const out = [];
    let endsWithNl = true;
    let pendingBreak = false;
    let lastParent = null;
    let lastBlockEl = null;

    const getBlock = (el) => {
      if (!el) return root;
      return el.closest(BLOCK_SELECTOR) || root;
    };

    const walker = document.createTreeWalker(
      root,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
      {
        acceptNode(node) {
          if (node.nodeType === Node.ELEMENT_NODE) {
            if (node.matches && (node.matches(SKIP_CHROME_SEL) || (isProse && node.matches(PROSE_HEADING_SEL)))) {
              return NodeFilter.FILTER_REJECT;
            }
            return NodeFilter.FILTER_ACCEPT;
          }
          return NodeFilter.FILTER_ACCEPT;
        }
      }
    );

    let n;
    while ((n = walker.nextNode())) {
      if (n.nodeType === Node.ELEMENT_NODE) {
        if (n.tagName === 'BR') {
          out.push('\n');
          endsWithNl = true;
          pendingBreak = false;
          lastParent = null;
        }
        continue;
      }

      const val = n.nodeValue;
      if (!val) continue;

      const parent = n.parentElement;
      let blockEl = lastBlockEl;
      if (parent !== lastParent) {
        blockEl = getBlock(parent);
        lastParent = parent;
        if (lastBlockEl !== null && blockEl !== lastBlockEl && !endsWithNl) {
          pendingBreak = true;
        }
      }

      if (pendingBreak) {
        if (!val.trim()) {
          // Pure whitespace between block nodes — avoid double newlines or trailing spaces
          continue;
        }
        if (!endsWithNl && !val.startsWith('\n')) {
          out.push('\n');
        }
        pendingBreak = false;
      } else if (!val.trim() && blockEl !== lastBlockEl && lastBlockEl !== null) {
        continue;
      }

      out.push(val);
      endsWithNl = val.endsWith('\n');
      if (val.trim()) lastBlockEl = blockEl;
    }

    return out.join('');
  };

  const CODE_CHROME_RE = /^(?:plain\s*text|plaintext|copy(?:\s*code)?|copied!?|wrap|edit|run)$/i;
  const extractAnswerFromMessage = (el) => {
    if (!el) return { text: '', fromCodeBlock: false };
    const tryNodes = (sel, skipIfHasCode) => {
      const nodes = el.querySelectorAll(sel);
      for (let i = nodes.length - 1; i >= 0; i--) {
        const node = nodes[i];
        if (node.closest(SKIP_CHROME_SEL)) continue;
        if (skipIfHasCode && node.querySelector('code')) continue;
        const t = stripInvisible(collectCleanText(node, false)).trim();
        if (!t) continue;
        if (skipIfHasCode && t.split('\n').every((l) => !l.trim() || CODE_CHROME_RE.test(l.trim()))) continue;
        return { text: t, fromCodeBlock: true };
      }
      return null;
    };
    return (
      tryNodes('[data-code-block-source="true"] code, [data-code-block="true"] code', false) ||
      tryNodes('pre code', false) ||
      tryNodes('[data-code-block-source="true"], [data-code-block="true"], pre', true) ||
      { text: stripHeadingPrefix(collectCleanText(el, true)), fromCodeBlock: false }
    );
  };

  const getVisibleAlertTexts = () => {
    const texts = new Set();
    const els = document.querySelectorAll(ALERT_BANNER_SEL);
    for (const el of els) {
      if (!isVisible(el)) continue;
      // Ignore 1x1 visually-hidden sr-only alert regions
      const r = el.getBoundingClientRect();
      if (r.width < 12 || r.height < 12) continue;
      if (el.closest('[data-code-block-source="true"], [data-code-block="true"], pre')) continue;
      const raw = stripHeadingPrefix(el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
      if (raw && raw.length < 300) texts.add(raw);
    }
    return texts;
  };

  const detectErrorBanner = (el, fromCodeBlock, beforeAlertTexts) => {
    // 1. Newly-appeared page-level alert / error / rate-limit toast (even if no assistant message mounted yet!)
    const alerts = getVisibleAlertTexts();
    for (const txt of alerts) {
      if ((!beforeAlertTexts || !beforeAlertTexts.has(txt)) && ERROR_BANNER_RE.test(txt)) {
        return txt;
      }
    }
    // 2. Assistant message / turn-level error text (never falsely match a real code-block quiz answer or bare HTTP/network terms)
    if (!el || fromCodeBlock) return null;
    const text = extractAnswerFromMessage(el).text.replace(/\s+/g, ' ').trim();
    if (text && text.length < 240 && MESSAGE_ERROR_RE.test(text)) {
      return text;
    }
    const turn = el.closest('[data-turn-key]');
    if (turn) {
      const errNode = turn.querySelector(ALERT_BANNER_SEL);
      if (errNode && isVisible(errNode) && !errNode.closest('[data-code-block-source="true"], [data-code-block="true"], pre')) {
        const er = errNode.getBoundingClientRect();
        if (er.width >= 12 && er.height >= 12) {
          const et = stripHeadingPrefix(errNode.innerText || errNode.textContent || '').replace(/\s+/g, ' ').trim();
          if (et && et.length < 240 && ERROR_BANNER_RE.test(et)) return et;
        }
      }
    }
    return null;
  };

  const getComposerText = (composer) => {
    if (!composer) return '';
    if (composer.tagName === 'TEXTAREA' || composer.tagName === 'INPUT') {
      return String(composer.value || '');
    }
    return String(composer.innerText ?? composer.textContent ?? '');
  };

  const isComposerEmpty = (composer) => {
    if (!composer) return true;
    if (composer.tagName === 'TEXTAREA' || composer.tagName === 'INPUT') {
      return stripInvisible(composer.value || '').replace(/\s+/g, '').length === 0;
    }
    // Zero-reflow fast path via textContent before falling back to innerText
    if (stripInvisible(composer.textContent || '').replace(/\s+/g, '').length === 0) return true;
    return stripInvisible(getComposerText(composer)).replace(/\s+/g, '').length === 0;
  };

  const insertPromptText = async (composer, text) => {
    if (!composer || !composer.isConnected) return false;
    composer.focus();
    const normCheck = (s) => stripInvisible(s).replace(/[\u00AD\u2060]/g, '').replace(/\s+/g, ' ').trim();
    const canonRichCheck = (s) => stripInvisible(s)
      .replace(/[\u00AD\u2060]/g, '')
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/[\u2013\u2014]/g, '-')
      .replace(/(?:^|\n)\s*(?:[-*+]|\d+[.)])\s+/g, '\n')
      .replace(/\s+/g, ' ')
      .trim();
    const wanted = normCheck(text);
    const wantedCanon = canonRichCheck(text);
    const matchesText = () => {
      if (composer.tagName !== 'TEXTAREA' && composer.tagName !== 'INPUT') {
        const tc = composer.textContent || '';
        if (!tc.trim()) return !wanted;
        if (normCheck(tc) === wanted) return true;
      }
      const raw = getComposerText(composer);
      if (normCheck(raw) === wanted) return true;
      // ProseMirror may convert "- " / "1. " markdown lists into <ul>/<ol><li> (dropping markers into CSS ::marker)
      if (composer.tagName !== 'TEXTAREA' && composer.tagName !== 'INPUT' && composer.querySelector('ul, ol, li, strong, em, code, blockquote, h1, h2, h3')) {
        return canonRichCheck(raw) === wantedCanon;
      }
      return false;
    };

    if (composer.tagName === 'TEXTAREA' || composer.tagName === 'INPUT') {
      const proto = composer.tagName === 'INPUT' ? window.HTMLInputElement.prototype : window.HTMLTextAreaElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      if (setter) setter.call(composer, text);
      else composer.value = text;
      composer.dispatchEvent(new Event('input', { bubbles: true }));
      composer.dispatchEvent(new Event('change', { bubbles: true }));
      return matchesText();
    }

    // Contenteditable (ProseMirror / ChatGPT composer)
    try {
      const sel = window.getSelection();
      const selectAll = () => {
        const range = document.createRange();
        range.selectNodeContents(composer);
        sel.removeAllRanges();
        sel.addRange(range);
      };

      selectAll();

      // Method 1: Synthetic ClipboardEvent('paste') — ProseMirror handles multiline natively!
      try {
        const dt = new DataTransfer();
        dt.setData('text/plain', text);
        const pasteEv = new ClipboardEvent('paste', {
          clipboardData: dt,
          bubbles: true,
          cancelable: true
        });
        composer.dispatchEvent(pasteEv);
        if (matchesText()) return true;
        // If ProseMirror accepted the paste, wait via MutationObserver up to 200ms; else fall through immediately!
        if (pasteEv.defaultPrevented) {
          const ok = await new Promise((resolve) => {
            let done = false;
            const finish = (v) => { if (!done) { done = true; clearTimeout(t); obs.disconnect(); resolve(v); } };
            const obs = new MutationObserver(() => { if (matchesText()) finish(true); });
            obs.observe(composer, { childList: true, subtree: true, characterData: true });
            const t = setTimeout(() => finish(matchesText()), 200);
            if (matchesText()) finish(true);
          });
          if (ok) return true;
        }
      } catch {}

      // Method 2: execCommand('insertText') only if selection is confirmed inside composer
      composer.focus();
      selectAll();
      if (sel.anchorNode && composer.contains(sel.anchorNode)) {
        document.execCommand('delete', false);
        document.execCommand('insertText', false, text);
        if (matchesText()) return true;
        await sleep(30);
        if (matchesText()) return true;
      }
      return false;
    } catch {
      return false;
    }
  };

  const stopActiveStream = async (timeoutMs = 3000, requestId = null) => {
    const stopBtn = getStopButton();
    if (!stopBtn) return true;
    stopBtn.click();
    cachedStopBtn = null;
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      if (requestId != null && requestId !== activeRequestId) return false;
      if (!getStopButton()) return true;
      await sleep(40);
    }
    return !getStopButton();
  };

  const checkNotCancelled = (requestId) => {
    if (requestId !== activeRequestId) {
      const err = new Error('Cancelled by a newer question.');
      err.cancelled = true;
      throw err;
    }
  };

  const captureSnapshot = () => {
    const beforeMsgs = getAssistantMessages();
    const beforeLastEl = beforeMsgs[beforeMsgs.length - 1] || null;
    const beforeUserMsgs = getUserMessages();
    const beforeLastUserEl = beforeUserMsgs[beforeUserMsgs.length - 1] || null;
    return {
      beforeCount: beforeMsgs.length,
      beforeLastEl,
      beforeLastId: getMessageIdentity(beforeLastEl),
      beforeUserCount: beforeUserMsgs.length,
      beforeLastUserEl,
      beforeLastUserId: getMessageIdentity(beforeLastUserEl),
      beforeAlertTexts: getVisibleAlertTexts(),
      beforeUrl: location.pathname
    };
  };

  const confirmSent = async (composer, snap, timeoutMs = 1200, requestId = null) => {
    const started = Date.now();
    let emptySince = 0;
    while (Date.now() - started < timeoutMs) {
      if (requestId != null) checkNotCancelled(requestId);
      if (getStopButton()) return true;
      const userMsgs = getUserMessages();
      const lastUser = userMsgs[userMsgs.length - 1] || null;
      if (userMsgs.length > snap.beforeUserCount || isDifferentTurn(lastUser, getMessageIdentity(lastUser), snap.beforeLastUserEl, snap.beforeLastUserId)) {
        return true;
      }
      const assistMsgs = getAssistantMessages();
      const lastAssist = assistMsgs[assistMsgs.length - 1] || null;
      const lastAssistId = getMessageIdentity(lastAssist);
      const sameTurnKey = !!(snap.beforeLastId?.turnKey && lastAssistId.turnKey && snap.beforeLastId.turnKey === lastAssistId.turnKey);
      if (assistMsgs.length > snap.beforeCount || (!sameTurnKey && isDifferentTurn(lastAssist, lastAssistId, snap.beforeLastEl, snap.beforeLastId))) {
        return true;
      }
      if (isComposerEmpty(composer)) {
        if (!emptySince) emptySince = Date.now();
        else if (Date.now() - emptySince >= 35) return true;
      } else {
        emptySince = 0;
      }
      await sleep(10);
    }
    return false;
  };

  const waitForNewAnswer = async (snap, requestId, timeoutMs = 45000) => {
    const started = Date.now();
    let candidate = '';
    let stableSince = 0;
    let lastRawSig = '';
    let lastSeenEl = null;
    let verifiedUserForEl = null;
    let lastExtracted = { text: '', fromCodeBlock: false };
    let lastErrText = null;
    let errDirty = false;
    let lastPageErrCheckAt = 0;
    let emptyMsgsSince = 0;

    // Throttled MutationObserver-assisted wake helper (bypasses throttle on terminal flips & stop-button removal!)
    const TERMINAL_ATTR_VALS = new Set(['complete', 'completed', 'done', 'finished', 'idle', 'stopped', 'error', 'failed', 'false']);
    let wakeFn = null;
    let wakeThrottle = null;
    const flushWake = () => {
      if (wakeThrottle) { clearTimeout(wakeThrottle); wakeThrottle = null; }
      if (wakeFn) {
        const fn = wakeFn;
        wakeFn = null;
        fn();
      }
    };
    const mo = new MutationObserver((muts) => {
      if (!wakeFn) return;
      let isInstant = false;
      for (let i = 0; i < muts.length; i++) {
        const m = muts[i];
        if (m.type === 'attributes') {
          const v = m.target?.getAttribute?.(m.attributeName);
          if (v === null && (m.attributeName === 'disabled' || m.attributeName === 'aria-disabled' || m.attributeName === 'hidden' || m.attributeName === 'aria-hidden')) {
            isInstant = true; break;
          }
          if (v != null && TERMINAL_ATTR_VALS.has(String(v).toLowerCase())) {
            isInstant = true; break;
          }
          if (m.attributeName === 'style' && /display\s*:\s*none|visibility\s*:\s*hidden/i.test(v || '')) {
            isInstant = true; break;
          }
        } else if (m.type === 'childList' && m.removedNodes.length && cachedStopBtn && !cachedStopBtn.isConnected) {
          isInstant = true; break;
        }
      }
      if (isInstant) {
        flushWake();
        return;
      }
      if (wakeThrottle) return;
      wakeThrottle = setTimeout(flushWake, 8);
    });
    if (document.body) {
      mo.observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['data-talvt-turn-state', 'data-is-streaming', 'data-streaming', 'data-status', 'data-code-block-source', 'disabled', 'aria-disabled', 'hidden', 'aria-hidden', 'style']
      });
    }
    const waitWakeOrTimeout = (ms) => new Promise((resolve) => {
      const t = setTimeout(() => { wakeFn = null; resolve(); }, ms);
      wakeFn = () => { clearTimeout(t); resolve(); };
    });

    try {
      while (Date.now() - started < timeoutMs) {
        checkNotCancelled(requestId);

        if (isConversationNavigated(snap)) {
          const e = new Error('ChatGPT conversation changed while waiting.');
          e.retryable = true;
          throw e;
        }

        const hasStopBtn = !!getStopButton();
        const now = Date.now();
        // Throttle page-level alert scans to 250ms (keep checking even after candidate starts to catch mid-stream aborts!)
        if (!hasStopBtn && now - lastPageErrCheckAt >= 250) {
          lastPageErrCheckAt = now;
          const pageErr = detectErrorBanner(null, false, snap.beforeAlertTexts);
          if (pageErr) {
            const e = new Error(`ChatGPT error: ${pageErr}`);
            e.retryable = true;
            throw e;
          }
        }

        const msgs = getAssistantMessages();
        if (snap.beforeCount > 0 && msgs.length === 0) {
          if (!emptyMsgsSince) emptyMsgsSince = Date.now();
          else if (Date.now() - emptyMsgsSince > 1500) {
            const e = new Error('ChatGPT conversation cleared while waiting.');
            e.retryable = true;
            throw e;
          }
        } else {
          emptyMsgsSince = 0;
        }

        const last = msgs[msgs.length - 1] || null;
        const lastId = last ? getMessageIdentity(last) : null;
        const hasNewNode = !!last && (
          msgs.length > snap.beforeCount ||
          isDifferentTurn(last, lastId, snap.beforeLastEl, snap.beforeLastId)
        );

        let nextSleepMs = 50;
        if (hasNewNode) {
          let userAdvanced = verifiedUserForEl === last;
          if (!userAdvanced) {
            const userMsgs = getUserMessages();
            const lastUser = userMsgs[userMsgs.length - 1] || null;
            const sameTurnKey = !!(snap.beforeLastId?.turnKey && lastId?.turnKey && snap.beforeLastId.turnKey === lastId.turnKey);
            userAdvanced = (
              snap.beforeUserCount === 0 ||
              userMsgs.length > snap.beforeUserCount ||
              isDifferentTurn(lastUser, getMessageIdentity(lastUser), snap.beforeLastUserEl, snap.beforeLastUserId) ||
              (!sameTurnKey && snap.beforeLastId?.messageId && lastId.messageId && snap.beforeLastId.messageId !== lastId.messageId)
            );
            if (userAdvanced) verifiedUserForEl = last;
          }

          if (userAdvanced) {
            if (last !== lastSeenEl) {
              lastSeenEl = last;
              lastRawSig = '';
              candidate = '';
              stableSince = 0;
              errDirty = true;
            }

            const turnState = getTurnState(last);
            const isStreaming = isTurnStillStreaming(last, hasStopBtn, turnState);
            const curSig = `${last.textContent || ''}\0${last.childElementCount}\0${last.querySelectorAll('[data-code-block-source="true"], [data-code-block="true"], pre, [data-markdown-copy="exclude"], details[open]').length}`;
            if (curSig !== lastRawSig || !lastExtracted.text) {
              lastRawSig = curSig;
              lastExtracted = extractAnswerFromMessage(last);
              errDirty = true;
            }

            if (!isStreaming && errDirty) {
              lastErrText = detectErrorBanner(last, lastExtracted.fromCodeBlock, snap.beforeAlertTexts);
              errDirty = false;
            }

            if (lastErrText && !isStreaming) {
              const e = new Error(`ChatGPT error: ${lastErrText}`);
              e.retryable = true;
              throw e;
            }

            const FAILURE_TURN_STATES = new Set(['error', 'failed', 'stopped', 'cancelled', 'canceled', 'aborted']);
            if (!isStreaming && FAILURE_TURN_STATES.has(turnState)) {
              const e = new Error(`ChatGPT generation ${turnState} before completing.`);
              e.retryable = true;
              throw e;
            }
            const isComplete = !isStreaming && (turnState === 'complete' || turnState === 'completed' || turnState === 'done' || turnState === 'finished');
            if (lastExtracted.text && !isPlaceholderOnly(lastExtracted.text, lastExtracted.fromCodeBlock, isComplete)) {
              if (!isStreaming) {
                const hasCodeControls = lastExtracted.fromCodeBlock && !!last.querySelector('[data-code-block-controls="true"], button[aria-label*="Copy" i]');
                const requiredStableMs = isComplete
                  ? (hasCodeControls ? 20 : 40)
                  : (hasCodeControls && !hasStopBtn ? 45 : 100);
                if (lastExtracted.text === candidate) {
                  const elapsed = Date.now() - stableSince;
                  if (elapsed >= requiredStableMs) {
                    if (extractAnswerFromMessage(last).text !== candidate) {
                      lastRawSig = '';
                      candidate = '';
                      continue;
                    }
                    const finalErr = detectErrorBanner(last, lastExtracted.fromCodeBlock, snap.beforeAlertTexts);
                    if (finalErr) {
                      const e = new Error(`ChatGPT error: ${finalErr}`);
                      e.retryable = true;
                      throw e;
                    }
                    return lastExtracted.text;
                  }
                  nextSleepMs = Math.max(4, Math.min(requiredStableMs, requiredStableMs - elapsed));
                } else {
                  candidate = lastExtracted.text;
                  stableSince = Date.now();
                  nextSleepMs = requiredStableMs;
                }
              } else {
                candidate = lastExtracted.text;
                stableSince = Date.now();
              }
            }
          }
        } else {
          verifiedUserForEl = null;
        }

        await waitWakeOrTimeout(nextSleepMs);
      }
    } finally {
      wakeFn = null;
      if (wakeThrottle) clearTimeout(wakeThrottle);
      mo.disconnect();
    }

    const e = new Error('Timed out waiting for ChatGPT answer.');
    e.retryable = true;
    throw e;
  };

  const RUNTIME_ID = (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id) || '';
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (RUNTIME_ID && sender && sender.id && sender.id !== RUNTIME_ID) return;
    if (!msg || !msg.type) return;
    if (msg.type === 'PING_CHATGPT') {
      sendResponse({ ok: true, hasComposer: !!getComposer(), url: location.href });
      return;
    }

    if (msg.type === 'STOP_CHATGPT') {
      // Bump activeRequestId FIRST so waitForNewAnswer cancels instead of returning a partial answer!
      const stopReqId = ++activeRequestId;
      pendingRequestState = null;
      stopActiveStream(2500, stopReqId)
        .then(() => sendResponse({ ok: true }))
        .catch(() => sendResponse({ ok: false, error: 'Could not stop ChatGPT response.' }));
      return true;
    }

    if (msg.type === 'GET_ENTER_TARGET') {
      const composer = getComposer();
      if (!composer) return sendResponse({ ok: false });
      composer.focus();
      const r = composer.getBoundingClientRect();
      sendResponse({ ok: true, x: r.left + r.width / 2, y: r.top + r.height / 2 });
      return;
    }

    if (msg.type === 'ASK_CHATGPT') {
      const requestId = ++activeRequestId;
      pendingRequestState = null;
      (async () => {
        if (msg.stopFirst || getStopButton()) {
          const stopped = await stopActiveStream(3000, requestId);
          checkNotCancelled(requestId);
          if (!stopped) {
            const e = new Error('ChatGPT is still stopping the previous reply.');
            e.retryable = true;
            throw e;
          }
        }
        checkNotCancelled(requestId);

        const composer = await waitForComposer(3500, requestId);
        if (!composer) {
          const e = new Error('ChatGPT input box not found. Log in and open a chat first.');
          e.retryable = true;
          throw e;
        }

        const snap = captureSnapshot();

        let activeComposer = composer;
        let inserted = await insertPromptText(activeComposer, msg.prompt);
        checkNotCancelled(requestId);
        if (!inserted) {
          await sleep(120);
          const freshComposer = getComposer();
          if (freshComposer) activeComposer = freshComposer;
          inserted = await insertPromptText(activeComposer, msg.prompt);
          checkNotCancelled(requestId);
        }
        if (!inserted || !activeComposer.isConnected) {
          const e = new Error('Could not paste prompt into ChatGPT input box.');
          e.retryable = true;
          throw e;
        }

        // Wait up to 1.2s for ChatGPT's scoped Send button to appear/enable after inserting text
        const composerScope = getComposerScope(activeComposer);
        let sendBtn = null;
        const waitSendStart = Date.now();
        while (Date.now() - waitSendStart < 1200) {
          checkNotCancelled(requestId);
          sendBtn = getSendButton(activeComposer, composerScope);
          if (sendBtn) break;
          await sleep(Date.now() - waitSendStart < 90 ? 10 : 25);
        }
        if (!sendBtn) sendBtn = getSendButton(activeComposer, composerScope);

        if (sendBtn) {
          sendBtn.click();
        } else {
          activeComposer.focus();
          pendingRequestState = { requestId, snap };
          sendResponse({
            ok: false,
            needRealEnter: true,
            requestId,
            beforeCount: snap.beforeCount,
            beforeUserCount: snap.beforeUserCount
          });
          return;
        }

        const didSend = await confirmSent(activeComposer, snap, 1200, requestId);
        checkNotCancelled(requestId);
        if (!didSend) {
          activeComposer.focus();
          pendingRequestState = { requestId, snap };
          sendResponse({
            ok: false,
            needRealEnter: true,
            requestId,
            beforeCount: snap.beforeCount,
            beforeUserCount: snap.beforeUserCount
          });
          return;
        }

        const answer = await waitForNewAnswer(snap, requestId, msg.timeoutMs || 45000);
        checkNotCancelled(requestId);
        sendResponse({ ok: true, answer });
      })().catch((err) => {
        sendResponse({
          ok: false,
          error: String((err && err.message) || err),
          retryable: !!err?.retryable,
          cancelled: !!err?.cancelled
        });
      });
      return true;
    }

    if (msg.type === 'WAIT_CHATGPT_ANSWER') {
      if (msg.requestId != null && msg.requestId !== activeRequestId) {
        sendResponse({ ok: false, error: 'Cancelled by a newer question.', cancelled: true });
        return;
      }
      const requestId = msg.requestId != null ? msg.requestId : activeRequestId;
      let snap;
      if (pendingRequestState && pendingRequestState.requestId === requestId) {
        snap = pendingRequestState.snap;
        pendingRequestState = null;
      } else {
        const beforeCount = Number(msg.beforeCount || 0);
        const beforeUserCount = Number(msg.beforeUserCount || 0);
        const beforeMsgs = getAssistantMessages();
        const beforeLastEl = beforeCount > 0 ? (beforeMsgs[beforeCount - 1] || null) : null;
        snap = {
          beforeCount,
          beforeLastEl,
          beforeLastId: getMessageIdentity(beforeLastEl),
          beforeUserCount,
          beforeLastUserEl: null,
          beforeLastUserId: { turnKey: '', messageId: '', transcriptKey: '', key: '' },
          beforeAlertTexts: getVisibleAlertTexts(),
          beforeUrl: location.pathname
        };
      }
      waitForNewAnswer(snap, requestId, msg.timeoutMs || 45000)
        .then((answer) => { checkNotCancelled(requestId); sendResponse({ ok: true, answer }); })
        .catch((err) => sendResponse({
          ok: false,
          error: String((err && err.message) || err),
          retryable: !!err?.retryable,
          cancelled: !!err?.cancelled
        }));
      return true;
    }
  });
})();
