(() => {
  'use strict';

  // Allow clean re-injection after an extension reload without refreshing the tab.
  const RUNTIME_ID = (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id) || '';
  if (RUNTIME_ID && window.__g3qBridgeChatGptRuntimeId === RUNTIME_ID) return;
  if (!RUNTIME_ID && window.__g3qBridgeChatGptLoaded) return;
  window.__g3qBridgeChatGptRuntimeId = RUNTIME_ID;
  window.__g3qBridgeChatGptLoaded = true;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const isVisible = (el) => {
    if (!el || !el.isConnected) return false;
    if (el.closest('[hidden], [aria-hidden="true"]')) return false;
    if (typeof el.checkVisibility === 'function') {
      if (!el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return false;
    }
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    const style = getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) !== 0;
  };

  let cachedStopBtn = null;
  let activeRequestId = 0;
  let activePairToken = null;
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
    'button#composer-submit-button',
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

  const USER_TURN_SEL = '[data-conversation-role="user"], [data-user-message-bubble="true"], [data-message-author-role="user"], [data-turn-response="prompt"]';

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
    'details',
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

  const ERROR_BANNER_RE = /(?:you(?:['’]ve| have) (?:reached|hit|exceeded) (?:your |the )?(?:\w+ ){0,4}limit\b|something went wrong|error in body stream|network error|there was an error generating|usage limit reached|too many requests|rate limit|connection lost|failed to generate|unable to generate|request timed out|temporarily unavailable|quota exceeded)/i;
  // Tighter subset when matching full assistant prose (avoid false-positiving CS/networking quiz answers)
  const MESSAGE_ERROR_RE = /(?:something went wrong|error in body stream|there was an error generating|error generating(?: a)? response|you(?:['’]ve| have) (?:reached|hit|exceeded) (?:your |the )?(?:\w+ ){0,4}(?:limit|cap)\b|usage (?:limit|cap) reached|too many requests in\b|rate limit (?:reached|exceeded)|failed to generate a response|unable to generate a response|unable to load conversation)/i;
  // Non-retryable hard quota / billing / verification blockers (avoid wasting retries!)
  const QUOTA_BLOCK_RE = /(?:you(?:['’]ve| have) (?:reached|hit|exceeded) (?:your |the )?(?:\w+ ){0,4}(?:limit|cap)\b|usage (?:limit|cap) reached|quota exceeded|upgrade to plus|out of quota|billing|subscription required|resets at\b|try again after\b)/i;

  const ALERT_BANNER_SEL = '[role="alert"], [role="alertdialog"], [data-testid*="error" i], [data-testid*="toast" i], [class*="error-banner" i], [class*="rate-limit" i]';

  const TERMINAL_TURN_STATES = new Set(['complete', 'completed', 'error', 'failed', 'stopped', 'cancelled', 'canceled', 'aborted', 'done', 'finished', 'idle']);
  const FAILURE_TURN_STATES = new Set(['error', 'failed', 'stopped', 'cancelled', 'canceled', 'aborted']);
  const TERMINAL_ATTR_VALS = new Set(['complete', 'completed', 'done', 'finished', 'idle', 'stopped', 'error', 'failed', 'false']);

  const CODE_CHROME_RE = /^(?:plain\s*text|plaintext|copy(?:\s*code)?|copied!?|wrap|edit|run)$/i;

  // --- Shared throttled MutationObserver wake helper ---
  const WAKE_ATTR_FILTER = [
    'data-talvt-turn-state',
    'data-is-streaming',
    'data-streaming',
    'data-status',
    'data-code-block-source',
    'data-testid',
    'aria-label',
    'disabled',
    'aria-disabled',
    'hidden',
    'aria-hidden',
    'style',
    'class'
  ];

  const createWakeObserver = (root, options = {}) => {
    const throttleMs = options.throttleMs ?? 8;
    const watchStopRemoved = !!options.watchStopRemoved;
    let wakeFn = null;
    let wakeThrottle = null;

    const flushWake = () => {
      if (wakeThrottle) {
        clearTimeout(wakeThrottle);
        wakeThrottle = null;
      }
      if (wakeFn) {
        const fn = wakeFn;
        wakeFn = null;
        fn();
      }
    };

    // One worker timer per observer, only for a pending stability check.
    // DOM changes still wake immediately. A wake only rechecks the original
    // conditions, never accepts an answer or confirms a send on its own.
    let workerPending = false;
    let needsRecheck = false;
    const armRecheck = (delayMs) => {
      needsRecheck = delayMs > 0 && document.hidden;
      if (!needsRecheck || workerPending) return;
      workerPending = true;
      try {
        chrome.runtime.sendMessage({ type: 'AI_RECHECK', delayMs }, reply => {
          workerPending = false;
          if (!chrome.runtime.lastError && reply?.wake && needsRecheck && wakeFn) flushWake();
        });
      } catch {
        workerPending = false; // Page timer remains armed during extension reload.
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
          if (m.attributeName === 'class' && m.target && /(?:streaming|loading|spinner|typing)/i.test(m.oldValue || '') && !/(?:streaming|loading|spinner|typing)/i.test(v || '')) {
            isInstant = true; break;
          }
        } else if (watchStopRemoved && m.type === 'childList' && m.removedNodes.length && cachedStopBtn && !cachedStopBtn.isConnected) {
          isInstant = true; break;
        }
      }
      if (isInstant) {
        flushWake();
        return;
      }
      if (wakeThrottle) return;
      if (document.hidden) {
        wakeThrottle = true;
        queueMicrotask(() => { wakeThrottle = null; flushWake(); });
        return;
      }
      wakeThrottle = setTimeout(flushWake, throttleMs);
    });

    if (root) {
      mo.observe(root, {
        childList: true,
        subtree: true,
        characterData: options.characterData !== false,
        attributes: options.attributes !== false,
        attributeOldValue: options.attributes !== false,
        attributeFilter: options.attributeFilter || WAKE_ATTR_FILTER
      });
    }

    return {
      wait(ms, recheckMs = 0) {
        return new Promise((resolve) => {
          const t = setTimeout(() => { wakeFn = null; resolve(); }, ms);
          wakeFn = () => { clearTimeout(t); resolve(); };
          armRecheck(recheckMs);
        });
      },
      disconnect() {
        wakeFn = null;
        if (wakeThrottle && wakeThrottle !== true) {
          clearTimeout(wakeThrottle);
        }
        wakeThrottle = null;
        mo.disconnect();
      }
    };
  };

  // --- Blocker detection (Cloudflare / CAPTCHA / login gate) ---
  const detectPageBlocker = () => {
    const title = String(document.title || '');
    if (/just a moment|attention required|verify you are human|security check/i.test(title)) {
      return 'ChatGPT security check / CAPTCHA is open — complete it in the ChatGPT tab first.';
    }
    const cfChallenge = document.querySelector('#challenge-form, #cf-challenge-running');
    if (cfChallenge && isVisible(cfChallenge)) {
      return 'ChatGPT CAPTCHA challenge detected — complete it in the ChatGPT tab first.';
    }
    const cfFrame = document.querySelector('iframe[src*="challenges.cloudflare.com" i], iframe[src*="turnstile" i], iframe[src*="recaptcha" i]');
    if (cfFrame && isVisible(cfFrame)) {
      return 'ChatGPT CAPTCHA challenge detected — complete it in the ChatGPT tab first.';
    }
    const path = String(location.pathname || '');
    // Match exact auth route on ChatGPT host only (never match prose or unrelated paths)
    if (/^\/(?:auth\/login|login|signin)(?:\/|$)/i.test(path)) {
      return 'Please log in to ChatGPT in the ChatGPT tab first.';
    }
    return null;
  };

  const makeError = (message, { retryable = false, cancelled = false } = {}) => {
    const err = new Error(message);
    if (retryable) err.retryable = true;
    if (cancelled) err.cancelled = true;
    return err;
  };

  const makeChatGptError = (rawText) => {
    const clean = String(rawText || '').trim();
    const isQuota = QUOTA_BLOCK_RE.test(clean);
    return makeError(`ChatGPT error: ${clean}`, { retryable: !isQuota });
  };

  const isRealStopButton = (btn) => {
    if (!isVisible(btn)) return false;
    if (btn.disabled || btn.getAttribute('aria-disabled') === 'true') return false;
    const r = btn.getBoundingClientRect();
    if (r.width <= 2 || r.height <= 2) return false;
    const meta = `${btn.getAttribute('aria-label') || ''} ${btn.getAttribute('data-testid') || ''}`;
    return !STOP_EXCLUDE_RE.test(meta);
  };

  const isReadySendButton = (btn) => {
    if (!isVisible(btn) || btn.disabled || btn.getAttribute('aria-disabled') === 'true') return false;
    const testid = btn.getAttribute('data-testid') || '';
    const aria = btn.getAttribute('aria-label') || '';
    if (testid === 'send-button' || testid === 'composer-submit-button') return true;
    return !SEND_EXCLUDE_RE.test(`${aria} ${testid}`);
  };

  const getComposer = () => {
    for (const sel of COMPOSER_SELS) {
      const list = document.querySelectorAll(sel);
      for (let i = 0; i < list.length; i++) {
        const c = list[i];
        if (isVisible(c) && !c.readOnly && !c.disabled && c.getAttribute('aria-disabled') !== 'true') {
          return c;
        }
      }
    }
    return null;
  };

  const checkNotCancelled = (requestId) => {
    if (requestId !== activeRequestId) {
      throw makeError('Cancelled by a newer question.', { cancelled: true });
    }
  };

  const waitForComposer = async (timeoutMs = 3500, requestId = null) => {
    let el = getComposer();
    if (el) return el;
    const blocker = detectPageBlocker();
    if (blocker) throw makeError(blocker, { retryable: false });

    const wake = createWakeObserver(document.body || document.documentElement, {
      throttleMs: 25,
      characterData: false
    });
    const started = Date.now();
    try {
      while (Date.now() - started < timeoutMs) {
        if (requestId != null) checkNotCancelled(requestId);
        const remaining = timeoutMs - (Date.now() - started);
        if (remaining <= 0) break;
        await wake.wait(Math.min(120, remaining));
        if (requestId != null) checkNotCancelled(requestId);
        el = getComposer();
        if (el) return el;
      }
    } finally {
      wake.disconnect();
    }
    // Check login button only AFTER composer wait expires (avoids false positives on slow-mounting composers!)
    const loginBtn = document.querySelector('[data-testid="login-button"], a[href*="/auth/login" i]');
    if (loginBtn && isVisible(loginBtn)) {
      throw makeError('Please log in to ChatGPT in the ChatGPT tab first.', { retryable: false });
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
      // Priority 1: explicit send selectors inside composer scope
      const explicitMatches = scope.querySelectorAll(SEND_EXPLICIT_SEL);
      let hasVisExplicit = false;
      for (let i = 0; i < explicitMatches.length; i++) {
        const b = explicitMatches[i];
        if (!isVisible(b)) continue;
        hasVisExplicit = true;
        if (!b.disabled && b.getAttribute('aria-disabled') !== 'true') return b;
      }
      if (hasVisExplicit) return null;

      // Priority 2: fallback generic submit/send buttons inside composer scope
      const fallbackMatches = scope.querySelectorAll(SEND_FALLBACK_SEL);
      let hasVisFallback = false;
      for (let i = 0; i < fallbackMatches.length; i++) {
        const b = fallbackMatches[i];
        const meta = `${b.getAttribute('aria-label') || ''} ${b.getAttribute('data-testid') || ''}`;
        if (SEND_EXCLUDE_RE.test(meta)) continue;
        if (!isVisible(b)) continue;
        hasVisFallback = true;
        if (!b.disabled && b.getAttribute('aria-disabled') !== 'true') return b;
      }
      if (hasVisFallback) return null;
    }
    // Never query unrelated document-wide button[type="submit"] outside the composer scope
    const globalExplicit = document.querySelectorAll(SEND_EXPLICIT_SEL);
    for (let i = 0; i < globalExplicit.length; i++) {
      if (isReadySendButton(globalExplicit[i])) return globalExplicit[i];
    }
    return null;
  };

  const getStopButton = () => {
    if (cachedStopBtn?.matches(STOP_SEL) && isRealStopButton(cachedStopBtn)) return cachedStopBtn;
    const all = document.querySelectorAll(STOP_SEL);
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
    const v2026 = document.querySelectorAll('[data-conversation-role="user"]');
    if (v2026.length) return [...v2026];
    const bubbles = document.querySelectorAll('[data-user-message-bubble="true"]');
    if (bubbles.length) return [...bubbles];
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
    // Real 2026 ChatGPT DOM: answer container is [data-chatgpt-assistant-response]
    // or [data-turn-response="answer"] — [data-conversation-role="assistant"] is ONLY the <h4>ChatGPT said:</h4> heading!
    const v2026 = filterOutNested(document.querySelectorAll('[data-chatgpt-assistant-response], [data-turn-response="answer"]'));
    if (v2026.length) return v2026;

    const classic = filterOutNested(document.querySelectorAll('[data-message-author-role="assistant"]'));
    if (classic.length) return classic;

    // Fallback: climb from <h4>ChatGPT said:</h4> to its answer sibling/container without grabbing user turns
    const headings = [...document.querySelectorAll('[data-conversation-role="assistant"]')]
      .filter((h) => !h.closest(SKIP_CHROME_SEL));
    return headings.map((h) => {
      if (!/^(?:H[1-6]|SPAN|LABEL)$/.test(h.tagName)) return h;
      const transcript = h.closest('[data-transcript-key]');
      if (transcript && !transcript.querySelector(USER_TURN_SEL)) {
        return transcript;
      }
      let prev = h;
      let cur = h.parentElement;
      while (cur && cur !== document.body) {
        if (cur.querySelector(USER_TURN_SEL)) {
          // Prefer next sibling holding markdown/code/text over echoing the heading wrapper
          let sib = prev.nextElementSibling;
          let bestSib = null;
          let fallbackSib = null;
          while (sib) {
            if (sib.matches('[data-conversation-role="assistant"], [data-conversation-role="user"]') || sib.matches(USER_TURN_SEL) || sib.querySelector(USER_TURN_SEL)) break;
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
          if (bestSib) return bestSib;
          if (stripHeadingPrefix(prev.textContent || '').length > 0) return prev;
          return fallbackSib || prev;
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
    if (beforeId?.messageId && id?.messageId) {
      return id.messageId !== beforeId.messageId;
    }
    // Same turnKey / transcriptKey means same turn even if React remounted the DOM node
    if (beforeId?.turnKey && id?.turnKey) {
      return id.turnKey !== beforeId.turnKey;
    }
    if (beforeId?.transcriptKey && id?.transcriptKey) {
      return id.transcriptKey !== beforeId.transcriptKey;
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

  const isTurnStillStreaming = (el, knownHasStop = undefined, knownState = undefined) => {
    if (knownHasStop !== undefined ? knownHasStop : !!getStopButton()) return true;
    const st = knownState !== undefined ? knownState : getTurnState(el);
    if (st && !TERMINAL_TURN_STATES.has(st)) return true;
    if (!el) return false;
    if (el.getAttribute('data-is-streaming') === 'true' || el.getAttribute('data-streaming') === 'true') {
      return true;
    }
    const loaders = el.querySelectorAll('[data-is-streaming="true"], [data-streaming="true"], [data-status="in_progress"], [data-testid="thinking-indicator"], .result-streaming, .streaming-animation');
    for (let i = 0; i < loaders.length; i++) {
      if (isVisible(loaders[i])) return true;
    }
    return false;
  };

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

  const hasClosedFencedCodeBlock = (text) => {
    const s = String(text || '');
    if (!s.includes('```')) return false;
    const allFences = s.match(/(?:^|\r?\n)```/g);
    if (!allFences || allFences.length < 2 || allFences.length % 2 !== 0) return false;
    const blockRe = /(?:^|\r?\n)```[^\r\n]*\r?\n([\s\S]*?)\r?\n```(?=[ \t]*(?:\r?\n|$))/g;
    let count = 0;
    let hasValidInner = false;
    let m;
    while ((m = blockRe.exec(s)) !== null) {
      count++;
      const inner = stripInvisible(m[1]).trim();
      if (inner && !isPlaceholderOnly(inner, true, false)) hasValidInner = true;
    }
    return hasValidInner && count * 2 === allFences.length;
  };

  const hasUnclosedCodeFence = (text, fromCodeBlock) => {
    if (fromCodeBlock) return false;
    const fences = String(text || '').match(/(?:^|\r?\n)```/g);
    return !!fences && fences.length % 2 === 1;
  };

  const collectCleanText = (root, isProse = false) => {
    if (!root) return '';
    const out = [];
    let endsWithNl = true;
    let pendingBreak = false;
    let lastParent = null;
    let lastBlockEl = null;

    const getBlock = (el) => (el && el.closest(BLOCK_SELECTOR)) || root;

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
        if (!val.trim()) continue;
        if (!endsWithNl && !val.startsWith('\n')) out.push('\n');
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

  const extractAnswerFromMessage = (el) => {
    if (!el) return { text: '', fromCodeBlock: false };
    const tryNodes = (sel, skipIfHasCode) => {
      const nodes = el.querySelectorAll(sel);
      const blocks = [];
      for (let i = nodes.length - 1; i >= 0; i--) {
        const node = nodes[i];
        if (node.closest(SKIP_CHROME_SEL)) continue;
        if (skipIfHasCode && node.querySelector('code')) continue;
        const t = stripInvisible(collectCleanText(node, false)).trim();
        if (!t) continue;
        if (t.split('\n').every((l) => !l.trim() || CODE_CHROME_RE.test(l.trim()))) continue;
        blocks.unshift(t);
      }
      if (blocks.length === 1) return { text: blocks[0], fromCodeBlock: true };
      if (blocks.length > 1) return { text: blocks.map((t) => '```\n' + t + '\n```').join('\n'), fromCodeBlock: true };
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
    for (let i = 0; i < els.length; i++) {
      const el = els[i];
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

  const detectErrorBanner = (el, fromCodeBlock, beforeAlertTexts, extractedText = null) => {
    // 1. Newly-appeared page-level alert / error / rate-limit toast
    const alerts = getVisibleAlertTexts();
    for (const txt of alerts) {
      if ((!beforeAlertTexts || !beforeAlertTexts.has(txt)) && ERROR_BANNER_RE.test(txt)) {
        return txt;
      }
    }
    // 2. Assistant message / turn-level error text (never falsely match a real code-block quiz answer)
    if (!el || fromCodeBlock) return null;
    const text = String(extractedText ?? extractAnswerFromMessage(el).text).replace(/\s+/g, ' ').trim();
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

  const readComposerNormalized = (composer) => {
    if (composer.tagName === 'TEXTAREA' || composer.tagName === 'INPUT') {
      return String(composer.value || '');
    }
    // Zero-reflow extraction preserving <br> (incl. empty <p><br></p>) and block-element newlines (<p>/<div>/<li>/<pre>)
    const BLOCK_TAGS = 'p, div, li, blockquote, pre, h1, h2, h3, h4, h5, h6';
    const blocks = composer.querySelectorAll(BLOCK_TAGS);
    if (!blocks.length) return String(composer.textContent || '');
    const out = [];
    const walker = document.createTreeWalker(composer, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    let lastBlock = null;
    let endsWithNl = true;
    let pendingBlankLine = false;
    let n;
    while ((n = walker.nextNode())) {
      if (n.nodeType === Node.ELEMENT_NODE) {
        if (n.tagName === 'BR') {
          const parentBlock = n.parentElement?.closest(BLOCK_TAGS) || composer;
          // Ignore ProseMirror's sole trailing placeholder <br> inside an empty <p> when it's the only child
          const isPlaceholderBr = parentBlock.tagName === 'P' && parentBlock.childNodes.length === 1 && !parentBlock.textContent;
          if (isPlaceholderBr) {
            pendingBlankLine = true;
          } else {
            out.push('\n');
            endsWithNl = true;
          }
        }
        continue;
      }
      const val = n.nodeValue;
      if (!val) continue;
      const b = n.parentElement?.closest(BLOCK_TAGS) || composer;
      if (lastBlock && b !== lastBlock && !endsWithNl && val.trim()) {
        out.push(pendingBlankLine ? '\n\n' : '\n');
        endsWithNl = true;
        pendingBlankLine = false;
      } else if (pendingBlankLine && val.trim()) {
        if (lastBlock && !endsWithNl) out.push('\n');
        pendingBlankLine = false;
      }
      out.push(val);
      endsWithNl = val.endsWith('\n');
      if (val.trim()) lastBlock = b;
    }
    return out.join('');
  };

  const insertPromptText = async (composer, text, requestId) => {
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
    const isRichInput = composer.tagName !== 'TEXTAREA' && composer.tagName !== 'INPUT';

    const matchesText = () => {
      const zeroReflow = readComposerNormalized(composer);
      if (isRichInput && !zeroReflow.trim()) return !wanted;
      if (normCheck(zeroReflow) === wanted) return true;
      // ProseMirror may convert "- " / "1. " markdown lists into <ul>/<ol><li> (dropping markers into CSS ::marker)
      if (isRichInput && composer.querySelector('ul, ol, li, strong, em, code, blockquote, h1, h2, h3')) {
        if (canonRichCheck(zeroReflow) === wantedCanon) return true;
      }
      // Fallback check via innerText only when zero-reflow check disagrees
      if (isRichInput) {
        const raw = getComposerText(composer);
        if (normCheck(raw) === wanted) return true;
        if (composer.querySelector('ul, ol, li, strong, em, code, blockquote, h1, h2, h3')) {
          return canonRichCheck(raw) === wantedCanon;
        }
      }
      return false;
    };

    if (!isRichInput) {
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
        if (pasteEv.defaultPrevented) {
          const wake = createWakeObserver(composer, { throttleMs: 8, attributes: false });
          const start = Date.now();
          try {
            while (Date.now() - start < 200) {
              await wake.wait(Math.min(50, 200 - (Date.now() - start)));
              if (matchesText()) return true;
            }
          } finally {
            wake.disconnect();
          }
        }
      } catch {}

      checkNotCancelled(requestId);
      // Method 2: execCommand('insertText') only if selection is confirmed inside composer
      composer.focus();
      selectAll();
      if (sel.anchorNode && composer.contains(sel.anchorNode)) {
        document.execCommand('delete', false);
        document.execCommand('insertText', false, text);
        if (matchesText()) return true;
        const wake = createWakeObserver(composer, { throttleMs: 8, attributes: false });
        try {
          await wake.wait(40);
          if (matchesText()) return true;
        } finally {
          wake.disconnect();
        }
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
    const wake = createWakeObserver(document.body || document.documentElement, {
      throttleMs: 12,
      characterData: false,
      watchStopRemoved: true
    });
    const started = Date.now();
    try {
      while (Date.now() - started < timeoutMs) {
        if (requestId != null && requestId !== activeRequestId) return false;
        if (!getStopButton()) return true;
        await wake.wait(Math.min(60, Math.max(8, timeoutMs - (Date.now() - started))));
      }
    } finally {
      wake.disconnect();
    }
    return !getStopButton();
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
      beforeLastText: beforeLastEl ? extractAnswerFromMessage(beforeLastEl).text : '',
      beforeUserCount: beforeUserMsgs.length,
      beforeLastUserEl,
      beforeLastUserId: getMessageIdentity(beforeLastUserEl),
      beforeAlertTexts: getVisibleAlertTexts(),
      beforeUrl: location.pathname
    };
  };

  const confirmSent = async (composer, snap, timeoutMs = 1200, requestId = null) => {
    const wake = createWakeObserver(document.body || document.documentElement, {
      throttleMs: 10,
      watchStopRemoved: false
    });
    const started = Date.now();
    let emptySince = 0;
    try {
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
          else if (Date.now() - emptySince >= 15) return true;
        } else {
          emptySince = 0;
        }
        const remaining = timeoutMs - (Date.now() - started);
        if (remaining <= 0) break;
        await wake.wait(Math.min(emptySince ? 10 : 15, remaining), emptySince ? 15 : 0);
      }
      // Final check after timeout wake (handles background-tab timer throttling!)
      if (requestId != null) checkNotCancelled(requestId);
      if (getStopButton()) return true;
      const userMsgsFinal = getUserMessages();
      const lastUserFinal = userMsgsFinal[userMsgsFinal.length - 1] || null;
      if (userMsgsFinal.length > snap.beforeUserCount || isDifferentTurn(lastUserFinal, getMessageIdentity(lastUserFinal), snap.beforeLastUserEl, snap.beforeLastUserId)) {
        return true;
      }
      const assistMsgsFinal = getAssistantMessages();
      const lastAssistFinal = assistMsgsFinal[assistMsgsFinal.length - 1] || null;
      const lastAssistFinalId = getMessageIdentity(lastAssistFinal);
      const sameTurnKeyFinal = !!(snap.beforeLastId?.turnKey && lastAssistFinalId.turnKey && snap.beforeLastId.turnKey === lastAssistFinalId.turnKey);
      if (assistMsgsFinal.length > snap.beforeCount || (!sameTurnKeyFinal && isDifferentTurn(lastAssistFinal, lastAssistFinalId, snap.beforeLastEl, snap.beforeLastId))) {
        return true;
      }
      if (isComposerEmpty(composer) && emptySince && Date.now() - emptySince >= 35) return true;
    } finally {
      wake.disconnect();
    }
    return false;
  };

  const waitForSendButton = async (composer, scope, timeoutMs = 1200, requestId = null) => {
    let sendBtn = getSendButton(composer, scope);
    if (sendBtn) return sendBtn;
    const wake = createWakeObserver(scope || document.body || document.documentElement, {
      throttleMs: 10,
      characterData: false
    });
    const started = Date.now();
    try {
      while (Date.now() - started < timeoutMs) {
        if (requestId != null) checkNotCancelled(requestId);
        const remaining = timeoutMs - (Date.now() - started);
        if (remaining <= 0) break;
        await wake.wait(Math.min(Date.now() - started < 90 ? 15 : 35, remaining));
        if (requestId != null) checkNotCancelled(requestId);
        sendBtn = getSendButton(composer, scope);
        if (sendBtn) return sendBtn;
      }
    } finally {
      wake.disconnect();
    }
    return getSendButton(composer, scope);
  };

  const waitForNewAnswer = async (snap, requestId, timeoutMs = 45000) => {
    const started = Date.now();
    // Allow a visibly active reply one grace period without sending again.
    let deadline = started + timeoutMs;
    let extended = false;
    const expired = () => {
      if (Date.now() < deadline) return false;
      if (!getStopButton()) return true;
      if (extended || Date.now() >= deadline + Math.min(timeoutMs, 30000)) {
        throw Object.assign(new Error('AI is still replying.'), { retryable: false, awaitingReply: true });
      }
      extended = true;
      deadline += Math.min(timeoutMs, 30000);
      return Date.now() >= deadline;
    };
    let candidate = '';
    let stableSince = 0;
    let emptyCompleteSince = 0;
    let lastRawSig = '';
    let lastSeenEl = null;
    let verifiedUserForEl = null;
    let lastExtracted = { text: '', fromCodeBlock: false };
    let lastErrText = null;
    let errDirty = false;
    let lastPageErrCheckAt = 0;
    let emptyMsgsSince = 0;

    const wake = createWakeObserver(document.body || document.documentElement, {
      throttleMs: 8,
      watchStopRemoved: true
    });

    try {
      while (!expired()) {
        checkNotCancelled(requestId);

        if (isConversationNavigated(snap)) {
          throw makeError('ChatGPT conversation changed while waiting. Check the chat and retry.', { retryable: false });
        }

        const hasStopBtn = !!getStopButton();
        const now = Date.now();
        // Throttle page-level alert scans to 250ms (catches mid-stream aborts & quota errors!)
        if (!hasStopBtn && now - lastPageErrCheckAt >= 250) {
          lastPageErrCheckAt = now;
          const pageErr = detectErrorBanner(null, false, snap.beforeAlertTexts);
          if (pageErr) throw makeChatGptError(pageErr);
        }

        const msgs = getAssistantMessages();
        if (snap.beforeCount > 0 && msgs.length === 0) {
          if (!emptyMsgsSince) emptyMsgsSince = Date.now();
          else if (Date.now() - emptyMsgsSince > 1500) {
            throw makeError('ChatGPT conversation cleared while waiting. Check the chat and retry.', { retryable: false });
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
        let recheckMs = 0;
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

            // Guard against stale remounts without explicit messageId returning the previous turn's exact text
            // ONLY when the user turn itself has NOT provably advanced (so valid identical answers like Q1="True", Q2="True" ALWAYS pass!)
            if (
              snap.beforeLastText &&
              msgs.length <= snap.beforeCount &&
              !lastId.messageId &&
              lastExtracted.text === snap.beforeLastText &&
              !(snap.beforeLastId?.messageId && lastId?.messageId && snap.beforeLastId.messageId !== lastId.messageId) &&
              !(snap.beforeLastId?.turnKey && lastId?.turnKey && snap.beforeLastId.turnKey !== lastId.turnKey) &&
              !(getUserMessages().length > snap.beforeUserCount)
            ) {
              await wake.wait(nextSleepMs);
              continue;
            }

            // Always run error check when errDirty (even if streaming stopped between polls)
            if (errDirty && !isStreaming) {
              lastErrText = detectErrorBanner(last, lastExtracted.fromCodeBlock, snap.beforeAlertTexts, lastExtracted.text);
              errDirty = false;
            }

            if (lastErrText && !isStreaming) {
              throw makeChatGptError(lastErrText);
            }

            if (!isStreaming && FAILURE_TURN_STATES.has(turnState)) {
              throw makeError(`ChatGPT generation ${turnState} before completing.`, { retryable: true });
            }

        const isComplete = !isStreaming && (turnState === 'complete' || turnState === 'completed' || turnState === 'done' || turnState === 'finished');
        if (isComplete && !isStreaming && (!lastExtracted.text || isPlaceholderOnly(lastExtracted.text, lastExtracted.fromCodeBlock, true))) {
          if (!emptyCompleteSince) emptyCompleteSince = Date.now();
          else if (Date.now() - emptyCompleteSince >= 400) {
            throw makeError('ChatGPT returned an empty response after finishing.', { retryable: true });
          }
        } else {
          emptyCompleteSince = 0;
        }
            if (lastExtracted.text && !isPlaceholderOnly(lastExtracted.text, lastExtracted.fromCodeBlock, isComplete)) {
              const closedFence = !lastExtracted.fromCodeBlock && hasClosedFencedCodeBlock(lastExtracted.text);
              if (!isStreaming) {
                if (!isComplete && hasUnclosedCodeFence(lastExtracted.text, lastExtracted.fromCodeBlock)) {
                  await wake.wait(20);
                  continue;
                }
                const hasCodeControls = lastExtracted.fromCodeBlock && !!last.querySelector('[data-code-block-controls="true"], button[aria-label*="Copy" i]');
                const requiredStableMs = isComplete
                  ? ((hasCodeControls || closedFence) ? 10 : 20)
                  : closedFence
                    ? 10
                    : (hasCodeControls && !hasStopBtn ? 15 : 40);
                if (lastExtracted.text === candidate) {
                  const elapsed = Date.now() - stableSince;
                  if (elapsed >= requiredStableMs) {
                    if (extractAnswerFromMessage(last).text !== candidate) {
                      lastRawSig = '';
                      candidate = '';
                      errDirty = true;
                      continue;
                    }
                    const finalErr = detectErrorBanner(last, lastExtracted.fromCodeBlock, snap.beforeAlertTexts, candidate);
                    if (finalErr) throw makeChatGptError(finalErr);
                    return lastExtracted.text;
                  }
                  recheckMs = nextSleepMs = Math.max(4, requiredStableMs - elapsed);
                } else {
                  candidate = lastExtracted.text;
                  stableSince = Date.now();
                  recheckMs = nextSleepMs = requiredStableMs;
                }
              } else {
                // A closed block can be followed by a correction during streaming.
                candidate = lastExtracted.text;
                stableSince = Date.now();
              }
            }
          }
        } else {
          verifiedUserForEl = null;
        }

        await wake.wait(nextSleepMs, recheckMs);
      }
    } finally {
      wake.disconnect();
    }

    throw Object.assign(makeError('Timed out waiting for ChatGPT answer.'), { awaitingReply: true });
  };

  // Recovery never sends input. The worker compares consecutive snapshots
  // for stability and allows a longer wait once the tagged prompt appears.
  const readRecoveredAnswer = (prompt) => {
    const user = getUserMessages().at(-1);
    // The role marker may be a heading adjacent to the actual user bubble.
    const turn = user?.closest('article, [data-testid^="conversation-turn-"]');
    const bubble = turn?.querySelector('[data-user-message-bubble="true"]') || user;
    const normalize = value => stripInvisible(value).replace(/\s+/g, ' ').trim();
    const expected = normalize(prompt);
    if (!expected || !bubble?.isConnected || normalize(bubble.innerText || bubble.textContent) !== expected) {
      return { matched: false, answer: '' };
    }
    const pending = { matched: true, answer: '' };
    const reply = getAssistantMessages().at(-1);
    // A descendant or a disconnected tree may also carry FOLLOWING.
    // Neither establishes a new assistant turn. Ignore quoted transcripts.
    if (!reply?.isConnected || reply.closest('blockquote, q')) return pending;
    const position = bubble.compareDocumentPosition(reply);
    if (!(position & Node.DOCUMENT_POSITION_FOLLOWING) ||
        (position & (Node.DOCUMENT_POSITION_CONTAINED_BY | Node.DOCUMENT_POSITION_DISCONNECTED))) return pending;
    if (isTurnStillStreaming(reply)) return pending;
    const state = getTurnState(reply);
    if (FAILURE_TURN_STATES.has(state)) {
      return { matched: true, failed: true, error: `ChatGPT generation ${state}.`, rateLimited: false };
    }
    const extracted = extractAnswerFromMessage(reply);
    const { text, fromCodeBlock } = extracted;
    if (!fromCodeBlock && text) {
      const compact = text.replace(/\s+/g, ' ').trim();
      if (compact && compact.length < 240 && MESSAGE_ERROR_RE.test(compact)) {
        return { matched: true, failed: true, error: compact, rateLimited: QUOTA_BLOCK_RE.test(compact) || /too many requests|rate limit/i.test(compact) };
      }
    }
    const replyTurn = reply.closest('[data-turn-key]');
    if (replyTurn) {
      const errNode = replyTurn.querySelector(ALERT_BANNER_SEL);
      if (errNode && isVisible(errNode) && !errNode.closest('[data-code-block-source="true"], [data-code-block="true"], pre')) {
        const er = errNode.getBoundingClientRect();
        if (er.width >= 12 && er.height >= 12) {
          const et = stripHeadingPrefix(errNode.innerText || errNode.textContent || '').replace(/\s+/g, ' ').trim();
          if (et && et.length < 240 && ERROR_BANNER_RE.test(et)) {
            return { matched: true, failed: true, error: et, rateLimited: QUOTA_BLOCK_RE.test(et) || /too many requests|rate limit/i.test(et) };
          }
        }
      }
    }
    if (!text || hasUnclosedCodeFence(text, fromCodeBlock) ||
        isPlaceholderOnly(text, fromCodeBlock, TERMINAL_TURN_STATES.has(state))) return pending;
    return { matched: true, answer: text };
  };

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (RUNTIME_ID && sender && sender.id && sender.id !== RUNTIME_ID) return;
    if (!msg || !msg.type) return;

    if (msg.type === 'PING_CHATGPT') {
      sendResponse({ ok: true, hasComposer: !!getComposer(), url: location.href });
      return;
    }

    if (msg.type === 'STOP_CHATGPT') {
      // A delayed stop must not interrupt a different request in this tab.
      if (msg.pairToken && msg.pairToken !== activePairToken) {
        sendResponse({ ok: false });
        return;
      }
      activePairToken = null;
      // Bump activeRequestId FIRST so waitForNewAnswer cancels instead of returning a partial answer!
      const stopReqId = ++activeRequestId;
      pendingRequestState = null;
      stopActiveStream(2500, stopReqId)
        .then(() => sendResponse({ ok: true }))
        .catch(() => sendResponse({ ok: false, error: 'Could not stop ChatGPT response.' }));
      return true;
    }

    if (msg.type === 'READ_RECOVERED_ANSWER') {
      sendResponse(readRecoveredAnswer(msg.prompt));
      return;
    }

    if (msg.type === 'GET_ENTER_TARGET') {
      const pending = pendingRequestState;
      if (!pending || (msg.requestId != null && msg.requestId !== activeRequestId) ||
          (msg.requestId != null && msg.requestId !== pending.requestId)) {
        return sendResponse({ ok: false, error: 'The AI input changed before sending. Check the draft and retry.' });
      }
      const composer = getComposer();
      if (!composer || !composer.isConnected || !pending.composerText.trim() || getComposerText(composer) !== pending.composerText ||
          (pending.snap && location.pathname !== pending.snap.beforeUrl)) {
        return sendResponse({ ok: false, error: 'The AI input changed before sending. Check the draft and retry.' });
      }
      composer.focus();
      const r = composer.getBoundingClientRect();
      sendResponse({ ok: true, x: r.left + r.width / 2, y: r.top + r.height / 2 });
      return;
    }

    if (msg.type === 'ASK_CHATGPT') {
      activePairToken = msg.pairToken || null;
      const requestId = ++activeRequestId;
      pendingRequestState = null;
      (async () => {
        if (msg.stopFirst || getStopButton()) {
          const stopped = await stopActiveStream(3000, requestId);
          checkNotCancelled(requestId);
          if (!stopped) {
            throw makeError('ChatGPT is still stopping the previous reply.', { retryable: true });
          }
        }
        checkNotCancelled(requestId);

        const composer = await waitForComposer(3500, requestId);
        if (!composer) {
          throw makeError('ChatGPT input box not found. Log in and open a chat first.', { retryable: true });
        }

        checkNotCancelled(requestId);
        const snap = captureSnapshot();

        let activeComposer = composer;
        let inserted = await insertPromptText(activeComposer, msg.prompt, requestId);
        checkNotCancelled(requestId);
        if (!inserted) {
          await sleep(120);
          checkNotCancelled(requestId);
          const freshComposer = getComposer();
          if (freshComposer) activeComposer = freshComposer;
          inserted = await insertPromptText(activeComposer, msg.prompt, requestId);
          checkNotCancelled(requestId);
        }
        if (!inserted || !activeComposer.isConnected) {
          throw makeError('Could not paste prompt into ChatGPT input box.', { retryable: true });
        }

        const composerText = getComposerText(activeComposer);
        const composerScope = getComposerScope(activeComposer);
        const sendBtn = await waitForSendButton(activeComposer, composerScope, 1200, requestId);
        checkNotCancelled(requestId);

        const normDraft = (s) => stripInvisible(String(s || '')).replace(/\s+/g, ' ').trim();
        if (!activeComposer.isConnected || !composerText.trim() || normDraft(getComposerText(activeComposer)) !== normDraft(composerText) ||
            location.pathname !== snap.beforeUrl) {
          throw makeError('The AI draft or conversation changed before sending. Check the chat and retry.', { retryable: false });
        }
        let didSend = false;
        if (sendBtn) {
          sendBtn.click();
          didSend = await confirmSent(activeComposer, snap, 900, requestId);
          checkNotCancelled(requestId);
          if (!didSend && activeComposer.isConnected && !isComposerEmpty(activeComposer)) {
            const retrySendBtn = getSendButton(activeComposer, composerScope);
            if (retrySendBtn) {
              try {
                retrySendBtn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
                retrySendBtn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
              } catch {}
              retrySendBtn.click();
              didSend = await confirmSent(activeComposer, snap, 900, requestId);
              checkNotCancelled(requestId);
            }
          }
        }
        if (!didSend) {
          if (activeComposer.isConnected && !isComposerEmpty(activeComposer)) {
            activeComposer.focus();
            pendingRequestState = { requestId, snap, composer: activeComposer, composerText };
            sendResponse({
              ok: false,
              needRealEnter: true,
              requestId,
              beforeCount: snap.beforeCount,
              beforeUserCount: snap.beforeUserCount
            });
            return;
          }
          throw makeError('Could not confirm the AI prompt was sent. Check the AI chat before retrying.', { retryable: false });
        }

        const answer = await waitForNewAnswer(snap, requestId, msg.timeoutMs || 45000);
        checkNotCancelled(requestId);
        sendResponse({ ok: true, answer });
      })().catch((err) => {
        sendResponse({
          ok: false,
          error: String((err && err.message) || err),
          retryable: !!err?.retryable,
          awaitingReply: !!err?.awaitingReply,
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
      let pendingComposer = null;
      let pendingText = '';
      if (pendingRequestState && pendingRequestState.requestId === requestId) {
        snap = pendingRequestState.snap;
        pendingComposer = pendingRequestState.composer || null;
        pendingText = pendingRequestState.composerText;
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
          beforeLastText: beforeLastEl ? extractAnswerFromMessage(beforeLastEl).text : '',
          beforeUserCount,
          beforeLastUserEl: null,
          beforeLastUserId: { turnKey: '', messageId: '', transcriptKey: '', key: '' },
          beforeAlertTexts: getVisibleAlertTexts(),
          beforeUrl: location.pathname
        };
      }
      (async () => {
        const comp = (pendingComposer && pendingComposer.isConnected) ? pendingComposer : getComposer();
        if (comp) {
          const alreadySent = await confirmSent(comp, snap, 450, requestId);
          checkNotCancelled(requestId);
          if (!alreadySent && !isComposerEmpty(comp)) {
            if (comp !== pendingComposer || !comp.isConnected || getComposerText(comp) !== pendingText) {
              throw Object.assign(new Error('AI draft changed after Enter.'), { awaitingReply: true });
            }
            const btn = getSendButton(comp, getComposerScope(comp));
            if (btn) {
              btn.click();
              await confirmSent(comp, snap, 800, requestId);
              checkNotCancelled(requestId);
            }
          }
        }
        return waitForNewAnswer(snap, requestId, msg.timeoutMs || 45000);
      })()
        .then((answer) => { checkNotCancelled(requestId); sendResponse({ ok: true, answer }); })
        .catch((err) => sendResponse({
          ok: false,
          error: String((err && err.message) || err),
          retryable: !!err?.retryable,
          awaitingReply: !!err?.awaitingReply,
          cancelled: !!err?.cancelled
        }));
      return true;
    }
  });

  // --- Persistent keep-alive port (keeps MV3 service worker awake during long AI replies) ---
  (() => {
    let tornDown = false;
    let keepAlivePort = null;
    let pingTimer = null;
    let reconnectTimer = null;

    const clearKeepAliveTimers = () => {
      if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
      if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    };

    const isInvalidated = () => {
      if (tornDown) return true;
      if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.id) return true;
      if (RUNTIME_ID && window.__g3qBridgeChatGptRuntimeId !== RUNTIME_ID) return true;
      return false;
    };

    const teardownKeepAlive = () => {
      tornDown = true;
      clearKeepAliveTimers();
      if (keepAlivePort) {
        const p = keepAlivePort;
        keepAlivePort = null;
        try { p.disconnect(); } catch {}
      }
    };

    const scheduleReconnect = () => {
      if (isInvalidated() || reconnectTimer) return;
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        connectKeepAlive();
      }, 1500);
    };

    const connectKeepAlive = () => {
      if (isInvalidated() || keepAlivePort || typeof chrome?.runtime?.connect !== 'function') return;
      try {
        const port = chrome.runtime.connect({ name: 'g3q-bridge-port' });
        keepAlivePort = port;
        port.onDisconnect.addListener(() => {
          if (keepAlivePort === port) keepAlivePort = null;
          if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
          scheduleReconnect();
        });
        pingTimer = setInterval(() => {
          if (isInvalidated() || keepAlivePort !== port) {
            teardownKeepAlive();
            return;
          }
          try {
            port.postMessage({ type: 'ping' });
          } catch {
            if (keepAlivePort === port) keepAlivePort = null;
            if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
            scheduleReconnect();
          }
        }, 20000);
      } catch {
        keepAlivePort = null;
        scheduleReconnect();
      }
    };

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('pagehide', teardownKeepAlive, { once: true });
    }
    if (typeof chrome?.runtime?.connect === 'function' && !tornDown) {
      connectKeepAlive();
    }
  })();
})();
