(() => {
  'use strict';

  // Allow clean re-injection after an extension reload without refreshing the tab.
  const RUNTIME_ID = (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id) || '';
  if (RUNTIME_ID && window.__g3qAiContentRuntimeId === RUNTIME_ID) return;
  window.__g3qAiContentRuntimeId = RUNTIME_ID;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  const isVisible = (el) => {
    if (!el || !el.isConnected) return false;
    if (el.closest('[hidden], [aria-hidden="true"], .sr-only, [data-testid*="screen-reader"]')) return false;
    if (typeof el.checkVisibility === 'function') {
      return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    }
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
    return true;
  };

  const stripInvisible = (s) => String(s || '').replace(/[\u200B-\u200D\uFEFF]/g, '');
  const normCompact = (s) => stripInvisible(s).replace(/\s+/g, ' ').trim();

  const getHostKind = () => {
    const h = String(location.hostname || '').toLowerCase();
    const p = String(location.pathname || '').toLowerCase();
    if (/(?:^|\.)google\.[a-z.]+$/.test(h) && (p.startsWith('/search') || /[?&]udm=50\b/.test(location.search) || /[?&#]udm=50\b/.test(location.hash))) {
      return 'google-ai';
    }
    if (h === 'chat.deepseek.com' || h.endsWith('.deepseek.com')) return 'deepseek';
    if (h === 'claude.ai' || h.endsWith('.claude.ai')) return 'claude';
    if (h === 'gemini.google.com') return 'gemini';
    if (h === 'www.perplexity.ai' || h === 'perplexity.ai' || h.endsWith('.perplexity.ai')) return 'perplexity';
    return 'generic';
  };

  // --- Shared exclusion & error patterns ---
  const STOP_EXCLUDE_RE = /(?:read|aloud|audio|voice|dictat|record|shar|screen|playback|video|camera|mic|copy|regen|retry|like|dislike|thumb|sidebar|new\s*chat|attach|upload|menu|more|edit)/i;
  const STOP_EXPLICIT_RE = /\b(?:stop|cancel|pause|abort)\b/i;
  const ICON_STOP_EXCLUDE_RE = /(?:search|think|reason|model|tools|canvas)/i;
  const SEND_EXCLUDE_RE = /(?:stop|voice|dictat|mic\b|microphone|audio|feedback|share|copy|resend|regenerate|upload|attach|file|add\s+files|plus|search\s+the\s+web|deep\s*think|think\b|reason|canvas|model|tools|image|clear|delete|close|cancel|menu|more|settings|focus|research|sources?|live\b|speak|lens)/i;

  const ERROR_BANNER_RE = /(?:you(?:['’]ve| have) (?:reached|hit|exceeded) (?:your |the )?(?:\w+ ){0,4}(?:limit|cap)\b|messages?\s+too\s+frequent\b|something went wrong|error in body stream|network error|there was an error generating|usage limit reached|too many requests|rate limit|connection lost|failed to generate|unable to generate|request timed out|temporarily unavailable|quota exceeded|server is busy|service is currently unavailable|try again later|verify you are human|session (?:has )?expired|log\s*in to continue|sign\s*in to continue)/i;
  const RATE_LIMIT_ERR_RE = /(?:messages?\s+too\s+frequent\b|too\s+many\s+requests|rate\s+limit|usage\s+limit\s+reached|quota\s+exceeded|you(?:['’]ve| have) (?:reached|hit|exceeded) (?:your |the )?(?:\w+ ){0,4}(?:limit|cap)\b)/i;
  const DEEPSEEK_INLINE_RATE_LIMIT_RE = /^\s*(?:messages?\s+too\s+frequent(?:\s*[.,!]?\s*(?:please\s+)?try\s+again\s+later\.?)?|you(?:\s+are|[’']re)\s+sending\s+messages?\s+too\s+fast(?:\s*[.,!]?\s*(?:please\s+)?try\s+again\s+later\.?)?|server\s+is\s+busy\.?\s*(?:please\s+)?try\s+again\s+later\.?)\s*$/i;
  const ALERT_BANNER_SEL = '[role="alert"], [role="alertdialog"], [data-testid*="error" i], [data-testid*="toast" i], [class*="error-banner" i], [class*="rate-limit" i], [class*="ds-toast" i], [class*="ds-notification" i], [class*="message-error" i], .ds-toast, .ds-notification, .ant-message-error';
  const CITATION_SUP_SEL = [
    'sup:has(a, button, [role="button"], [data-citation], [data-attrid*="source" i], [class*="citation" i], [class*="source" i])',
    'sup.citation',
    'sup[data-citation]',
    'sup[aria-label*="citation" i]',
    'sup[aria-label*="source" i]'
  ].join(', ');

  const BASE_SKIP_CHROME_SEL = [
    'button',
    '[role="button"]',
    '[role="toolbar"]',
    '[role="menu"]',
    'svg',
    'script',
    'style',
    'noscript',
    '[role="status"]',
    '[role="tablist"]',
    '[role="tab"]',
    '[role="complementary"]',
    '#rhs',
    '#botstuff',
    'nav',
    'header',
    'footer',
    'aside',
    '[aria-hidden="true"]',
    '.sr-only',
    '.visually-hidden',
    '[data-testid*="screen-reader" i]',
    '[data-code-block-controls="true"]',
    '[hidden]',
    '[data-citation]',
    '[data-testid*="thinking" i]',
    '[data-testid*="thought" i]',
    '[data-testid*="reasoning" i]',
    '[data-testid*="citation" i]',
    '[data-markdown-copy="exclude"]',
    CITATION_SUP_SEL,
    'details:not([open])'
  ].join(', ');

  const TERMINAL_TURN_STATES = new Set(['complete', 'completed', 'error', 'failed', 'stopped', 'cancelled', 'canceled', 'aborted', 'done', 'finished', 'idle']);
  const GENERIC_ROOT_IDS = new Set(['root', 'app', '__next', 'main', 'content', 'rcnt', 'center_col', 'rso', 'botstuff', 'rhs', 'search', 'wrapper', 'page', 'chat', 'messages', 'thread', 'conversation']);

  // Cached open Shadow DOM roots so Google AI Mode polling never walks '*' on every tick.
  let cachedShadowRoots = new Set();
  let lastShadowScanAt = 0;
  let lastShadowScanHref = '';

  const getOpenShadowRoots = (force = false) => {
    const now = Date.now();
    const href = location.href;
    if (force || lastShadowScanAt === 0 || href !== lastShadowScanHref || now - lastShadowScanAt >= 250) {
      lastShadowScanAt = now;
      lastShadowScanHref = href;
      const next = new Set();
      const walk = (node) => {
        if (!node || !node.querySelectorAll) return;
        const all = node.querySelectorAll('*');
        for (let i = 0; i < all.length; i++) {
          const sr = all[i].shadowRoot;
          if (!sr) continue;
          next.add(sr);
          walk(sr);
        }
      };
      walk(document);
      cachedShadowRoots = next;
    } else if (cachedShadowRoots.size > 0) {
      for (const sr of cachedShadowRoots) {
        if (!sr.host || !sr.host.isConnected) cachedShadowRoots.delete(sr);
      }
    }
    return cachedShadowRoots;
  };

  const queryAllDeep = (root, selector, forceShadow = false) => {
    let found = [];
    try {
      found = [...root.querySelectorAll(selector)];
    } catch {}
    // Traverse cached open Shadow DOMs only when searching document and needed.
    if (root === document && (!found.length || forceShadow)) {
      const srs = getOpenShadowRoots(false);
      for (const sr of srs) {
        try {
          const hits = sr.querySelectorAll(selector);
          for (let i = 0; i < hits.length; i++) found.push(hits[i]);
        } catch {}
      }
    }
    return found;
  };

  const BLOCK_SELECTOR = 'p, div, li, tr, blockquote, pre, h1, h2, h3, h4, h5, h6, ul, ol, table, tbody, thead, section, article';

  const STRICT_PLACEHOLDER_RE = /^(?:thinking|searching|analyzing|analysing|generating|loading|reasoning|looking\s+up|fetching|synthesizing)\b/i;
  const AMBIGUOUS_PLACEHOLDER_RE = /^(?:working|planning|reading|browsing|compiling|drafting|creating)(?:\s*(?:\.{2,}|…)|\s+(?:the|for|your|a|an|on\s+it|sources?|web|answer|response|result|information)\b)/i;
  const THOUGHT_FOR_RE = /^(?:thought|worked|reasoned|searched|analyzed|processed)\s+for\s+\d+/i;

  // --- Site-specific adapters ---
  const ADAPTERS = {
    'google-ai': {
      name: 'Google AI Mode',
      composerSel: [
        'textarea[placeholder*="Ask anything" i]',
        'textarea[placeholder*="follow" i]',
        'textarea[aria-label*="Ask anything" i]',
        'textarea[aria-label*="Ask" i]',
        'textarea[aria-label*="follow" i]',
        'input[placeholder*="Ask anything" i]',
        'input[placeholder*="follow" i]',
        'input[aria-label*="Ask" i]',
        '[contenteditable="true"][aria-label*="Ask" i]',
        '[contenteditable="plaintext-only"][aria-label*="Ask" i]',
        '[contenteditable="true"][data-placeholder*="Ask" i]',
        '[contenteditable="plaintext-only"][data-placeholder*="Ask" i]',
        'div[role="textbox"][contenteditable]',
        '[contenteditable="true"][role="textbox"]',
        'input[type="search"]',
        'input[type="text"]',
        'textarea[aria-label*="Search" i]',
        'textarea.gLFyf',
        'textarea'
      ].join(', '),
      sendSel: [
        'button[aria-label*="Send" i]',
        'button[aria-label*="Submit" i]',
        'button[aria-label*="Ask" i]',
        'button[aria-label*="Go" i]',
        'button[data-xid*="submit" i]',
        'button[data-xid*="send" i]',
        'div[role="button"][aria-label*="Send" i]',
        'div[role="button"][aria-label*="Submit" i]',
        'button[type="submit"]'
      ].join(', '),
      stopSel: [
        'button[aria-label*="Stop" i]',
        'button[aria-label*="Cancel" i]',
        'button[aria-label*="Pause" i]',
        'button[data-xid*="stop" i]',
        'div[role="button"][aria-label*="Stop" i]'
      ].join(', '),
      userMsgSel: [
        '[data-subtree*="aimq"]',
        '[data-attrid="aim_query"]',
        '[data-query-bubble]',
        '[data-user-query]',
        '.aim-user-query',
        '[role="heading"][aria-level="2"][data-ved]'
      ].join(', '),
      assistantMsgSel: [
        '[data-subtree*="aimc"]',
        '[data-mcpr]',
        '[data-attrid="aim_response"]',
        '[data-aim-response]',
        '[data-answer-container]',
        '.aim-response',
        '[role="main"] [data-md]',
        '[role="main"] [data-hveid] pre',
        '[role="main"] .markdown',
        '[role="main"] [jsname][data-ved] .markdown',
        'div[data-hveid]'
      ].join(', '),
      skipChromeSel: [
        BASE_SKIP_CHROME_SEL,
        '[data-attrid="source"]',
        '[data-attrid*="source" i]',
        '[data-attrid*="citation" i]',
        '[data-attrid*="carousel" i]',
        '[data-subtree*="aimq"]',
        '[data-subtree*="aims"]',
        '[data-subtree="aimf"]',
        '[data-subtree*="aimfooter"]',
        '[data-subtree*="aimfb"]',
        '[data-subtree*="source"]',
        '[role="list"][aria-label*="source" i]',
        '[data-source-card]',
        '[data-citation]',
        '[data-attrid="related_questions"]',
        '[data-attrid*="disclaimer" i]',
        '[data-attrid*="feedback" i]',
        '[role="region"][aria-label*="feedback" i]',
        '[data-ignore-copy]',
        '[style*="display: none" i]',
        '[style*="display:none" i]',
        '[style*="visibility: hidden" i]',
        '[style*="visibility:hidden" i]',
        '[data-xid*="copy" i]',
        '[class*="code-header" i]',
        '[class*="code-footer" i]',
        '.related-question-pair',
        '.source-card',
        '.citation-pill',
        'cite',
        'form'
      ].join(', '),
      proseNoiseLineRe: /^(?:show\s+more|show\s+less|view\s+all|see\s+more|read\s+more|copy(?:\s+code|\s+response|\s+link)?|good\s+response|bad\s+response|positive\s+feedback|negative\s+feedback|thank\s+you\s+for\s+your\s+feedback|google\s+may\s+use\s+account\s+and\s+system\s+data.*|share\s+some\s+details.*|try\s+without\s+personalization|export(?:\s+to\s+docs)?|share|sources?(?:\s*:.*)?|all\s+sources|\d+\s+sites?|learn\s+more|use\s+code\s+with\s+caution\.?|ai\s+(?:responses?|mode|overview)\s+(?:may\s+include|can\s+make)\s+mistakes.*|ai\s+overview|check\s+important\s+info.*|generative\s+ai\s+is\s+experimental.*|this\s+is\s+for\s+informational\s+purposes.*|ask\s+a\s+follow[- ]?up|dive\s+deeper|would\s+you\s+like\s+to\s+know\s+more\??)$/i,
      headingPrefixRe: /^(?:AI\s*(?:Mode|Overview)\s*(?::\s*|\n+)|(?:Thinking|Searching)\.{2,}\s*)/i,
      preferStableMs: 60,
      fallbackStableMs: 180,
      filterAssistantNodes(nodes) {
        const main = document.querySelector('[role="main"], #main, #rcnt, #center_col') || document.body;
        const navNoiseRe = /^(?:AI\s*Mode|All|Images|Videos|News|Forums|Shopping|Short\s+videos|More|Tools|Filters|Web|Maps|Books|Finance|Flights|Skip\s+to\s+main\s+content|Accessibility\s+help|Sign\s+in|Settings)$/i;
        const composer = getComposer();
        return nodes.filter((el) => {
          if (!el || !main.contains(el)) return false;
          if (composer && (el === composer || el.contains(composer) || composer.contains(el))) return false;
          if (el.closest('header, footer, nav, [role="navigation"], [role="tablist"], [role="search"], [role="complementary"], #rhs, #botstuff, #tads, #tadsb, form, [data-attrid="source"], [data-attrid*="people_also_ask" i], [data-attrid*="follow" i], [data-attrid*="refine" i], [data-attrid*="suggest" i], [data-subtree*="aimq"], [data-attrid="related_questions"], .related-question-pair')) return false;
          // Exclude bare nav/filter containers or huge page wrappers
          if (el.matches('div[data-hveid]')) {
            const txt = normCompact(el.textContent || '');
            if (!txt || navNoiseRe.test(txt)) return false;
            const nestedCount = el.querySelectorAll('div[data-hveid]').length;
            if (nestedCount > 10) return false;
          }
          if (el.tagName === 'PRE') {
            return true;
          }
          const rect = el.getBoundingClientRect();
          if (rect.width <= 0 && rect.height <= 0 && !el.querySelector('pre, code')) return false;
          const txt = normCompact(el.textContent || '');
          if (!txt || navNoiseRe.test(txt)) return false;
          // Reject obvious query bubbles inside generic containers
          if (el.matches('[data-attrid="aim_query"], [data-subtree*="aimq"]')) return false;
          return true;
        });
      },
      // For Google AI Mode, keep outermost distinct turn container unless a container wraps multiple turns.
      dedupeMode: 'innermost-code-or-turn'
    },

    deepseek: {
      name: 'DeepSeek',
      composerSel: [
        'textarea#chat-input',
        'textarea[placeholder*="DeepSeek" i]',
        'textarea[placeholder*="Message" i]',
        'textarea',
        'div[contenteditable="true"][role="textbox"]'
      ].join(', '),
      sendSel: [
        'div[role="button"]:has(svg)',
        'button[aria-label*="Send" i]',
        'button[type="submit"]',
        '[data-testid*="send" i]'
      ].join(', '),
      stopSel: [
        'button[aria-label*="Stop" i]',
        '[data-testid*="stop" i]',
        'div[role="button"][aria-label*="Stop" i]',
        'div[role="button"]:has(svg rect)',
        'button:has(svg rect)'
      ].join(', '),
      userMsgSel: [
        '.fbb737a4',
        '[data-role="user"]',
        '[data-message-author-role="user"]',
        '.ds-message--user'
      ].join(', '),
      assistantMsgSel: [
        '.ds-markdown',
        '[data-message-author-role="assistant"]'
      ].join(', '),
      skipChromeSel: [
        BASE_SKIP_CHROME_SEL,
        'details',
        '.ds-think-content',
        '.ds-think',
        '.ds-think-drawer',
        '.ds-think-header',
        '.ds-think-time',
        '.ds-reasoning',
        '.ds-reasoning-content',
        '[class*="ds-think" i]',
        '[class*="think-content" i]',
        '[class*="think-box" i]',
        '[class*="think-drawer" i]',
        '[class*="think-header" i]',
        '[class*="think-block" i]',
        '[class*="thinking-content" i]',
        '[class*="thinking-process" i]',
        '[class*="reasoning-content" i]',
        '[class*="reasoning-block" i]',
        '[class*="reasoning-drawer" i]',
        '[class*="reasoning-header" i]',
        '[role="region"][aria-label*="think" i]',
        '[role="region"][aria-label*="reason" i]',
        '.ds-flex[data-testid*="think" i]',
        '.md-code-block-banner',
        '.md-code-block-action',
        '[class*="code-block-banner" i]',
        '[class*="code-block-infostring" i]',
        '.ds-markdown-cite'
      ].join(', '),
      headingPrefixRe: /^DeepSeek\s*(?::\s*|\n+)/i,
      preferStableMs: 55,
      fallbackStableMs: 250,
      filterAssistantNodes(nodes) {
        const composer = getComposer();
        return nodes.filter((el) => {
          if (!el || !el.isConnected) return false;
          if (composer && (el === composer || el.contains(composer) || composer.contains(el))) return false;
          if (el.closest('.ds-think-content, .ds-think, .ds-think-drawer, .ds-reasoning, .ds-reasoning-content, [class*="ds-think" i], [class*="think-content" i], [class*="think-box" i], [class*="think-drawer" i], [class*="think-block" i], [class*="thinking-content" i], [class*="thinking-process" i], [class*="reasoning-content" i], [class*="reasoning-block" i], [class*="reasoning-drawer" i], [role="region"][aria-label*="think" i], [role="region"][aria-label*="reason" i], details, [data-role="user"], [data-message-author-role="user"], .ds-message--user')) {
            return false;
          }
          return true;
        });
      },
      dedupeMode: 'outermost'
    },

    claude: {
      name: 'Claude',
      composerSel: [
        'div.ProseMirror[contenteditable="true"]',
        '[data-testid="chat-input"][contenteditable="true"]',
        'div[contenteditable="true"][role="textbox"]',
        'textarea'
      ].join(', '),
      sendSel: [
        'button[aria-label*="Send Message" i]',
        'button[aria-label*="Send" i]',
        'button[data-testid="send-button"]',
        'button[type="submit"]'
      ].join(', '),
      stopSel: [
        'button[aria-label*="Stop Response" i]',
        'button[aria-label*="Stop" i]',
        'button[data-testid="stop-button"]'
      ].join(', '),
      userMsgSel: [
        '[data-testid="user-message"]',
        '[data-message-author-role="user"]'
      ].join(', '),
      assistantMsgSel: [
        '.font-claude-response',
        '.font-claude-message',
        '[data-testid="assistant-message"]',
        '[data-message-author-role="assistant"]'
      ].join(', '),
      skipChromeSel: [
        BASE_SKIP_CHROME_SEL,
        'details',
        '[class*="thinking-content" i]',
        '[class*="thinking-block" i]',
        '[class*="thinking-header" i]',
        '[class*="thinking-drawer" i]',
        '[class*="reasoning-content" i]',
        '[class*="reasoning-block" i]',
        '[class*="thought-content" i]',
        '[class*="thought-block" i]',
        '[class*="thought-header" i]',
        '[class*="thought-process" i]',
        '[class*="thoughts" i]',
        '.thought',
        '[role="region"][aria-label*="think" i]',
        '[role="region"][aria-label*="reason" i]',
        '[class*="code-block__header" i]',
        '[data-testid*="artifact" i]',
        '[class*="artifact-block" i]',
        '[class*="artifact-card" i]',
        '[class*="artifact-preview" i]',
        '[class*="citation" i]',
        '[data-testid*="source" i]',
        '[class*="source-card" i]',
        '[class*="source-pill" i]',
        '[class*="source-list" i]',
        '[class*="sources" i]'
      ].join(', '),
      headingPrefixRe: /^Claude\s*(?::\s*|\n+)/i,
      preferStableMs: 55,
      fallbackStableMs: 250,
      filterAssistantNodes(nodes) {
        const composer = getComposer();
        return nodes.filter((el) => {
          if (!el || !el.isConnected) return false;
          if (composer && (el === composer || el.contains(composer) || composer.contains(el))) return false;
          if (el.closest('[data-testid="user-message"], [data-message-author-role="user"]')) return false;
          if (el.closest('[data-testid*="thinking" i], [data-testid*="thought" i], [class*="thinking-content" i], [class*="thinking-block" i], [class*="reasoning-content" i], [class*="reasoning-block" i], [role="region"][aria-label*="think" i], [role="region"][aria-label*="reason" i], details')) return false;
          return true;
        });
      },
      dedupeMode: 'outermost'
    },

    gemini: {
      name: 'Gemini',
      composerSel: [
        'rich-textarea .ql-editor[contenteditable="true"]',
        'rich-textarea [contenteditable="true"]',
        '.ql-editor[contenteditable="true"]',
        'div[role="textbox"][contenteditable="true"]',
        'textarea'
      ].join(', '),
      sendSel: [
        'button.send-button',
        'button[aria-label*="Send message" i]',
        'button[aria-label="Send" i]',
        'button[aria-label="Send prompt" i]',
        'button[mattooltip="Send" i]',
        'button[mattooltip="Send message" i]'
      ].join(', '),
      stopSel: [
        'button[aria-label*="Stop response" i]',
        'button[aria-label="Stop" i]',
        'button.stop-button'
      ].join(', '),
      userMsgSel: [
        'user-query',
        '.user-query-container',
        '[data-message-author-role="user"]'
      ].join(', '),
      assistantMsgSel: [
        'model-response message-content',
        'model-response',
        'message-content',
        '.model-response-text',
        '[data-message-author-role="assistant"]'
      ].join(', '),
      skipChromeSel: [
        BASE_SKIP_CHROME_SEL,
        'details',
        'model-thoughts',
        '.thoughts-container',
        '.thoughts-content',
        '.thought-content',
        '.thinking-content',
        '.thought-header',
        '.code-block-decoration',
        '.header-formatted',
        '[data-test-id*="thought" i]',
        '[data-test-id*="thinking" i]',
        '[data-test-id*="source" i]',
        '[data-test-id*="citation" i]',
        'source-footnote',
        'sources-footer',
        'source-citation',
        'search-entry-point',
        'message-actions',
        'sources-carousel',
        'sources-carousel-inline',
        'source-inline-chip',
        '.sources-list',
        '.response-footer',
        '.disclaimer-container'
      ].join(', '),
      headingPrefixRe: /^(?:Gemini\s*(?::\s*|\n+)|Show\s+thinking(?:\s*:\s*|\s+))/i,
      preferStableMs: 55,
      fallbackStableMs: 250,
      filterAssistantNodes(nodes) {
        const composer = getComposer();
        return nodes.filter((el) => {
          if (!el || !el.isConnected) return false;
          if (composer && (el === composer || el.contains(composer) || composer.contains(el))) return false;
          if (el.closest('model-thoughts, .thoughts-container, user-query, details')) return false;
          return true;
        });
      },
      dedupeMode: 'outermost'
    },

    perplexity: {
      name: 'Perplexity',
      composerSel: [
        'textarea[placeholder*="Ask" i]',
        'textarea[placeholder*="Follow" i]',
        'div#ask-input[contenteditable="true"]',
        'div[contenteditable="true"][role="textbox"]',
        'textarea'
      ].join(', '),
      sendSel: [
        'button[aria-label*="Submit" i]',
        'button[aria-label*="Send" i]',
        'button[data-testid*="submit" i]',
        'button[type="submit"]'
      ].join(', '),
      stopSel: [
        'button[aria-label*="Stop" i]',
        'button[data-testid*="stop" i]'
      ].join(', '),
      userMsgSel: [
        '[data-testid*="query" i]',
        'h1.group\\/query',
        '[class*="query-text" i]'
      ].join(', '),
      assistantMsgSel: [
        '[data-testid*="answer" i]',
        '.prose',
        '[class*="markdown" i]',
        '[data-message-author-role="assistant"]'
      ].join(', '),
      skipChromeSel: [
        BASE_SKIP_CHROME_SEL,
        'details',
        'a.citation',
        '[data-testid*="query" i]',
        '[class*="query-text" i]',
        '[data-testid*="source" i]',
        '[data-testid*="related" i]',
        '[data-testid*="follow" i]',
        '[role="region"][aria-label*="source" i]',
        '[role="region"][aria-label*="related" i]',
        '[aria-label*="citation" i]',
        '[class*="source-card" i]',
        '[class*="source-pill" i]',
        '[class*="citation" i]'
      ].join(', '),
      proseNoiseLineRe: /^(?:sources?(?:\s*:.*)?|related|follow[- ]?ups?|ask\s+follow[- ]?up|show\s+more|show\s+less|view\s+all|see\s+more|read\s+more|copy(?:\s+code|\s+response)?|\d+\s+sites?|use\s+code\s+with\s+caution\.?|would\s+you\s+like\s+to\s+know\s+more\??)$/i,
      headingPrefixRe: /^(?:Answer|Perplexity)\s*(?::\s*|\n+)/i,
      preferStableMs: 60,
      fallbackStableMs: 160,
      filterAssistantNodes(nodes) {
        const composer = getComposer();
        return nodes.filter((el) => {
          if (!el || !el.isConnected) return false;
          if (composer && (el === composer || el.contains(composer) || composer.contains(el))) return false;
          if (el.matches('[data-testid*="tab" i], [data-testid*="header" i], [data-testid*="footer" i], [data-testid*="feedback" i], [data-testid*="action" i], [data-testid*="toolbar" i]')) return false;
          if (el.closest('header, nav, aside, footer, form, details, [data-testid*="query" i], [class*="query-text" i], [data-testid*="user" i], [data-role="user"], [data-message-author-role="user"], [data-testid*="source" i], [data-testid*="related" i], [data-testid*="follow" i], [data-testid*="thinking" i], [data-testid*="reasoning" i], [role="region"][aria-label*="source" i], [role="region"][aria-label*="related" i]')) return false;
          return true;
        });
      },
      dedupeMode: 'outermost'
    },

    generic: {
      name: 'Custom AI',
      composerSel: [
        'textarea[placeholder*="Ask" i]',
        'textarea[placeholder*="Message" i]',
        'textarea[placeholder*="Prompt" i]',
        'textarea[placeholder*="Type" i]',
        'div.ProseMirror[contenteditable="true"]',
        'div[contenteditable="true"][role="textbox"]',
        'div[contenteditable="plaintext-only"]',
        'div[contenteditable="true"]',
        'input[type="text"]',
        'input:not([type])',
        'textarea'
      ].join(', '),
      sendSel: [
        'button[data-testid="send-button"]',
        'button[data-testid*="send" i]',
        'button[data-testid*="submit" i]',
        'button[aria-label*="Send" i]',
        'button[aria-label*="Submit" i]',
        'button[type="submit"]'
      ].join(', '),
      stopSel: [
        'button[data-testid="stop-button"]',
        'button[data-testid*="stop" i]',
        'button[aria-label*="Stop" i]'
      ].join(', '),
      userMsgSel: [
        '[data-message-author-role="user"]',
        '[data-conversation-role="user"]',
        '[data-role="user"]',
        '[data-testid*="user-message" i]',
        '[class*="user-message" i]',
        '[class*="user_message" i]'
      ].join(', '),
      assistantMsgSel: [
        '[data-chatgpt-assistant-response]',
        '[data-turn-response="answer"]',
        '[data-message-author-role="assistant"]',
        '[data-role="assistant"]',
        '[data-testid*="assistant" i]',
        '[data-testid*="answer" i]',
        '[data-testid*="response" i]',
        '[class*="assistant-message" i]',
        '[class*="assistant_message" i]',
        '[class*="bot-message" i]',
        '[class*="model-response" i]',
        '.markdown',
        '.markdown-body',
        '.prose',
        '[role="article"]'
      ].join(', '),
      skipChromeSel: [
        BASE_SKIP_CHROME_SEL,
        'details',
        '[class*="thought-content" i]',
        '[class*="thought-block" i]',
        '[class*="thought-header" i]',
        '[class*="thought-process" i]',
        '[class*="thoughts" i]',
        '[class*="thinking-content" i]',
        '[class*="thinking-block" i]',
        '[class*="thinking-process" i]',
        '[class*="reasoning-content" i]',
        '[class*="reasoning-block" i]',
        '[role="region"][aria-label*="think" i]',
        '[role="region"][aria-label*="reason" i]',
        '[aria-label*="citation" i]',
        '[class*="citation" i]',
        '[class*="source-card" i]',
        '[class*="source-pill" i]'
      ].join(', '),
      headingPrefixRe: /^(?:(?:Assistant|Answer)\s*(?::\s*|\n+)|ChatGPT\s*said\s*:\s*)/i,
      preferStableMs: 110,
      fallbackStableMs: 260,
      filterAssistantNodes(nodes) {
        const composer = getComposer();
        return nodes.filter((el) => {
          if (!el || !el.isConnected) return false;
          if (composer && (el === composer || el.contains(composer) || composer.contains(el))) return false;
          if (el.matches('[data-testid*="avatar" i], [data-testid*="action" i], [data-testid*="toolbar" i], [data-testid*="feedback" i], [data-testid*="header" i], [data-testid*="footer" i]')) return false;
          if (el.closest('header, nav, aside, footer, form, details, [role="dialog"], [role="alert"], [data-message-author-role="user"], [data-conversation-role="user"], [data-role="user"], [data-author="user"], [data-testid*="user-message" i], [data-testid="user-prompt"], [data-testid="prompt"], [data-testid="query"], [data-testid*="human" i], [class*="user-message" i], [class*="user_message" i], [class*="user-msg" i], [class*="userMessage" i], [class*="human-message" i], [class*="query-bubble" i], [data-testid*="avatar" i], [data-testid*="action" i], [data-testid*="toolbar" i], [data-testid*="feedback" i]')) return false;
          if (!normCompact(el.textContent || '')) return false;
          return true;
        });
      },
      dedupeMode: 'outermost'
    }
  };

  let cachedStopBtn = null;
  let activeRequestId = 0;
  let activePairToken = null;
  let pendingRequestState = null;
  const googleEnterComposers = new WeakSet();
  let ownsActiveStream = false;

  const getAdapter = () => ADAPTERS[getHostKind()] || ADAPTERS.generic;

  const isDisabledControl = (btn) => {
    if (!btn) return true;
    if (btn.disabled || btn.getAttribute('aria-disabled') === 'true') return true;
    const cls = typeof btn.className === 'string' ? btn.className : String(btn.className?.baseVal || '');
    if (/(?:^|\s|[-_])disabled(?:\s|[-_]|$)/i.test(cls)) return true;
    try {
      if (getComputedStyle(btn).pointerEvents === 'none') return true;
    } catch {}
    return false;
  };

  const hasVisibleStopSquareRect = (btn) => {
    const svgs = btn.querySelectorAll('svg');
    for (let i = 0; i < svgs.length; i++) {
      const svg = svgs[i];
      const sr = svg.getBoundingClientRect();
      const rects = svg.querySelectorAll('rect');
      for (let j = 0; j < rects.length; j++) {
        const rect = rects[j];
        if (rect.closest('defs, clipPath, mask, pattern')) continue;
        const fill = (rect.getAttribute('fill') || '').trim().toLowerCase();
        if (fill === 'none' || fill === 'transparent') continue;
        try {
          const cs = getComputedStyle(rect);
          if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0 || cs.fill === 'none') continue;
        } catch {}
        const rr = rect.getBoundingClientRect();
        if (rr.width < 5 || rr.height < 5) continue;
        const ratio = rr.width / rr.height;
        if (ratio < 0.65 || ratio > 1.55) continue;
        const hasOtherShapes = !!svg.querySelector('path, circle, ellipse, polyline, polygon, line');
        if (hasOtherShapes && sr.width > 0 && sr.height > 0 && rr.width >= sr.width * 0.9 && rr.height >= sr.height * 0.9) continue;
        return true;
      }
    }
    return false;
  };

  const isDeepSeekRightmostIconBtn = (btn, scope) => {
    if (!scope || !scope.contains(btn)) return false;
    const br = btn.getBoundingClientRect();
    const icons = scope.querySelectorAll('div[role="button"], button');
    for (let i = 0; i < icons.length; i++) {
      const other = icons[i];
      if (other === btn || !isVisible(other) || !other.querySelector('svg')) continue;
      if ((other.textContent || '').trim()) continue;
      if (other.getBoundingClientRect().left > br.left + 4) return false;
    }
    return true;
  };

  const isRealStopButton = (btn, scope = null) => {
    if (!isVisible(btn)) return false;
    const hostKind = getHostKind();
    if (hostKind === 'deepseek' ? isDisabledControl(btn) : (btn.disabled || btn.getAttribute('aria-disabled') === 'true')) return false;
    const r = btn.getBoundingClientRect();
    if (r.width <= 2 || r.height <= 2) return false;
    const aria = btn.getAttribute('aria-label') || '';
    const title = btn.getAttribute('title') || btn.getAttribute('mattooltip') || '';
    // Gemini can reuse a control whose Stop class outlives its action label.
    if (hostKind === 'gemini' && /^send\b/i.test(`${aria} ${title}`.trim())) return false;
    const txt = (btn.textContent || '').trim();
    const meta = `${aria} ${title} ${btn.getAttribute('data-testid') || ''} ${btn.getAttribute('data-xid') || ''} ${txt}`;
    if (STOP_EXCLUDE_RE.test(meta)) return false;
    if (!STOP_EXPLICIT_RE.test(meta)) {
      if (ICON_STOP_EXCLUDE_RE.test(meta)) return false;
      // Require active composer scope when a candidate lacks an explicit stop label (protects DeepSeek's :has(svg rect)).
      if (!scope || !scope.contains(btn)) return false;
      if (hostKind === 'deepseek') {
        if (txt || btn.querySelector('input[type="file"]')) return false;
        if (!hasVisibleStopSquareRect(btn)) return false;
        if (!isDeepSeekRightmostIconBtn(btn, scope)) return false;
      }
    }
    return true;
  };

  const hasDeepSeekComposerSpinner = () => {
    if (getHostKind() !== 'deepseek') return false;
    const scope = getComposerScope(getComposer());
    if (!scope) return false;
    const icons = scope.querySelectorAll('div[role="button"], button');
    for (let i = 0; i < icons.length; i++) {
      const b = icons[i];
      if (!isVisible(b) || (b.textContent || '').trim() || b.querySelector('input[type="file"]')) continue;
      if (!isDeepSeekRightmostIconBtn(b, scope)) continue;
      const animEls = [b, ...b.querySelectorAll('svg, circle, path, div, span')];
      for (let j = 0; j < animEls.length; j++) {
        const ae = animEls[j];
        const cls = typeof ae.className === 'string' ? ae.className : String(ae.className?.baseVal || '');
        if (/\b(?:ds-loading|loading-spinner|spinner)\b/i.test(cls)) return true;
        try {
          const cs = getComputedStyle(ae);
          if (cs.animationName !== 'none' && cs.animationIterationCount === 'infinite' && cs.animationPlayState === 'running') {
            return true;
          }
        } catch {}
      }
      return false;
    }
    return false;
  };

  const hasDeepSeekDoneSignal = (msgEl) => {
    if (getHostKind() !== 'deepseek' || !msgEl || !msgEl.isConnected) return false;
    const composer = getComposer();
    const composerScope = getComposerScope(composer);
    const thinkExcl = '.ds-think-content, .ds-think, .ds-think-drawer, .ds-reasoning, .ds-reasoning-content, [class*="ds-think" i], [class*="think-content" i], [class*="thinking-content" i], [class*="thinking-process" i], [class*="reasoning-block" i], [class*="reasoning-drawer" i], details';
    let cur = msgEl;
    for (let depth = 0; depth < 8 && cur && cur !== document.body; depth++) {
      const parent = cur.parentElement;
      if (!parent || parent === document.body) break;
      if (composer && parent.contains(composer)) break;
      if (composerScope && parent.contains(composerScope)) break;
      const mdCount = parent.querySelectorAll('.ds-markdown').length;
      let nonThinkMd = 0;
      if (mdCount > 1) {
        const mds = parent.querySelectorAll('.ds-markdown');
        for (let i = 0; i < mds.length; i++) {
          if (!mds[i].closest(thinkExcl)) {
            nonThinkMd++;
          }
        }
      } else {
        nonThinkMd = mdCount;
      }
      if (nonThinkMd > 1) break;
      const btns = parent.querySelectorAll('div[role="button"], button');
      let actionCount = 0;
      for (let i = 0; i < btns.length; i++) {
        const b = btns[i];
        if (!isVisible(b) || !b.querySelector('svg')) continue;
        if ((b.textContent || '').trim()) continue;
        if (composerScope && composerScope.contains(b)) continue;
        if (b.closest(`.md-code-block-banner, .md-code-block-action, [class*="code-block-banner" i], ${thinkExcl}, textarea, form`)) continue;
        if (msgEl.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) {
          actionCount++;
          if (actionCount >= 2) return true;
        }
      }
      cur = parent;
    }
    return false;
  };

  const isReadySendButton = (btn) => {
    if (!isVisible(btn)) return false;
    if (getHostKind() === 'deepseek' ? isDisabledControl(btn) : (btn.disabled || btn.getAttribute('aria-disabled') === 'true')) return false;
    const testid = btn.getAttribute('data-testid') || '';
    const aria = btn.getAttribute('aria-label') || '';
    const title = btn.getAttribute('title') || btn.getAttribute('mattooltip') || '';
    const xid = btn.getAttribute('data-xid') || '';
    if (testid === 'send-button' || testid === 'composer-submit-button') return !/\bstop\b/i.test(`${aria} ${title}`);
    if (btn.getAttribute('aria-pressed') === 'true') return false;
    if (SEND_EXCLUDE_RE.test(`${aria} ${title} ${testid} ${xid} ${(btn.textContent || '').trim()}`)) return false;
    return true;
  };

  const getComposer = () => {
    const adapter = getAdapter();
    const isGoogleAi = getHostKind() === 'google-ai';
    const filterValid = (list) => list.filter((el) => {
      if (!isVisible(el)) return false;
      if (el.readOnly || el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
      const t = (el.getAttribute('type') || '').toLowerCase();
      if (t === 'hidden' || t === 'password' || (t === 'search' && !isGoogleAi)) return false;
      if (isGoogleAi) {
        if (el.closest('[role="region"][aria-label*="feedback" i], [style*="display: none" i], [style*="display:none" i]')) return false;
        const fbMeta = `${el.getAttribute('placeholder') || ''} ${el.getAttribute('aria-label') || ''}`;
        if (/share\s+some\s+details|feedback/i.test(fbMeta)) return false;
      }
      return true;
    });
    const isAskBox = (el) => {
      const meta = `${el.getAttribute('placeholder') || ''} ${el.getAttribute('aria-label') || ''} ${el.getAttribute('data-placeholder') || ''}`;
      return /\b(?:ask|follow[- ]?up)\b/i.test(meta);
    };
    let candidates = filterValid(queryAllDeep(document, adapter.composerSel));
    if (isGoogleAi && !candidates.some(isAskBox)) {
      const deep = filterValid(queryAllDeep(document, adapter.composerSel, true));
      if (deep.length) candidates = deep;
    }
    if (!candidates.length) return null;
    if (candidates.length === 1) return candidates[0];
    // Prefer explicit "Ask anything" / "Ask a follow-up" / "Ask" composers over generic search inputs (e.g. Google top bar).
    if (isGoogleAi) {
      const askBoxes = candidates.filter(isAskBox);
      if (askBoxes.length) {
        askBoxes.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom);
        return askBoxes[0];
      }
    }
    // Prefer the visible composer closest to the bottom of the viewport (standard chat UX).
    candidates.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom);
    return candidates[0];
  };

  const waitForComposer = async (timeoutMs = 3500, requestId = null) => {
    let el = getComposer();
    if (el) return el;
    const started = Date.now();
    const wake = createDomWake(60);
    try {
      while (Date.now() - started < timeoutMs) {
        if (requestId != null) checkNotCancelled(requestId);
        await wake.wait(Math.min(60, Math.max(10, timeoutMs - (Date.now() - started))));
        el = getComposer();
        if (el) return el;
      }
      return null;
    } finally {
      wake.disconnect();
    }
  };

  const getComposerScope = (composer) => {
    if (!composer) return null;
    return (
      composer.closest('form') ||
      composer.closest('[data-composer-layout]') ||
      composer.closest('[data-composer-body]') ||
      composer.closest('[role="search"]') ||
      composer.closest('[class*="input" i]') ||
      composer.parentElement?.parentElement?.parentElement ||
      composer.parentElement ||
      (typeof ShadowRoot !== 'undefined' && composer.getRootNode?.() instanceof ShadowRoot ? composer.getRootNode() : null) ||
      null
    );
  };

  const getSendButton = (composer) => {
    const adapter = getAdapter();
    const hostKind = getHostKind();
    const scope = getComposerScope(composer);
    if (hostKind === 'gemini') {
      // Gemini's composer also contains attachment and tool controls.
      // A generic submit button does not establish that it sends the prompt.
      const scopedSend = scope && [...scope.querySelectorAll(adapter.sendSel)].find(isReadySendButton);
      return scopedSend || [...queryAllDeep(document, adapter.sendSel)].find(isReadySendButton) || null;
    }
    const isDeepSeekIconSend = (b) => (
      hostKind === 'deepseek' &&
      (b.getAttribute('role') === 'button' || b.tagName === 'BUTTON') &&
      !isDisabledControl(b) &&
      !(b.textContent || '').trim() &&
      !b.querySelector('input[type="file"]') &&
      !!b.querySelector('svg') &&
      !isRealStopButton(b, scope)
    );
    if (scope) {
      const allMatches = [...scope.querySelectorAll(adapter.sendSel)].filter((b) => {
        const meta = `${b.getAttribute('aria-label') || ''} ${b.getAttribute('title') || ''} ${b.getAttribute('mattooltip') || ''} ${b.getAttribute('data-testid') || ''} ${b.getAttribute('data-xid') || ''} ${(b.textContent || '').trim()}`;
        const testid = b.getAttribute('data-testid') || '';
        if (testid === 'send-button' || testid === 'composer-submit-button') return !/\bstop\b/i.test(meta);
        if (isDeepSeekIconSend(b)) return !SEND_EXCLUDE_RE.test(meta) && !/^\s*search\s*$/i.test(meta);
        if (b.tagName !== 'BUTTON' && !/(?:send|submit|ask|go)/i.test(meta)) return false;
        return !SEND_EXCLUDE_RE.test(meta);
      });
      // DeepSeek icon-only action bar: pick the rightmost/last enabled non-excluded icon button (Send is always trailing!).
      if (hostKind === 'deepseek') {
        const dsReady = allMatches.filter((b) => isDeepSeekIconSend(b) && isReadySendButton(b));
        if (dsReady.length) {
          dsReady.sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right);
          return dsReady[0];
        }
      }
      // Priority 1: explicit send/submit buttons; Priority 2: generic type="submit" closest to composer
      const explicit = allMatches.filter((b) => b.getAttribute('type') !== 'submit' || /(?:send|submit|ask)/i.test(`${b.getAttribute('aria-label') || ''} ${b.getAttribute('data-testid') || ''}`));
      const readyExplicit = explicit.find(isReadySendButton);
      if (readyExplicit) return readyExplicit;
      const readyFallbacks = allMatches.filter(isReadySendButton);
      if (readyFallbacks.length === 1) return readyFallbacks[0];
      if (readyFallbacks.length > 1 && composer?.isConnected) {
        const cr = composer.getBoundingClientRect();
        const cy = (cr.top + cr.bottom) / 2;
        readyFallbacks.sort((a, b) => {
          const ar = a.getBoundingClientRect();
          const br = b.getBoundingClientRect();
          return Math.abs((ar.top + ar.bottom) / 2 - cy) - Math.abs((br.top + br.bottom) / 2 - cy);
        });
        return readyFallbacks[0];
      }
      if (explicit.some(isVisible)) return null;
    }
    const fallbackRoot = composer?.getRootNode?.() || document;
    return [...fallbackRoot.querySelectorAll('button[data-testid="send-button"], button[data-testid="composer-submit-button"], button[aria-label*="Send prompt" i], button[aria-label*="Send message" i], button[aria-label*="Submit" i][data-xid]')]
      .find(isReadySendButton) || null;
  };

  const getStopButton = (scopeHint = null) => {
    const adapter = getAdapter();
    const needsScope = (b) => {
      const meta = `${b.getAttribute('aria-label') || ''} ${b.getAttribute('title') || ''} ${b.getAttribute('mattooltip') || ''} ${b.getAttribute('data-testid') || ''} ${b.getAttribute('data-xid') || ''} ${(b.textContent || '').trim()}`;
      return !STOP_EXPLICIT_RE.test(meta);
    };
    let resolvedScope = scopeHint;
    const getScope = () => {
      if (resolvedScope === null) resolvedScope = getComposerScope(getComposer()) || undefined;
      return resolvedScope || null;
    };
    if (cachedStopBtn?.isConnected && cachedStopBtn.matches(adapter.stopSel)) {
      if (isRealStopButton(cachedStopBtn, needsScope(cachedStopBtn) ? getScope() : null)) return cachedStopBtn;
    }
    // Single deep lookup using cached open Shadow DOM roots (zero '*' DOM thrash per tick).
    const allStops = queryAllDeep(document, adapter.stopSel, getHostKind() === 'google-ai');
    cachedStopBtn = allStops.find((b) => isRealStopButton(b, needsScope(b) ? getScope() : null)) || null;
    return cachedStopBtn;
  };

  const filterOutNested = (nodes) => {
    if (nodes.length <= 1) return nodes;
    const out = [];
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      if (!out.some((kept) => kept.contains(el))) {
        for (let j = out.length - 1; j >= 0; j--) {
          if (el.contains(out[j])) out.splice(j, 1);
        }
        out.push(el);
      }
    }
    return out;
  };

  const getUserMessages = () => {
    const adapter = getAdapter();
    const hostKind = getHostKind();
    let raw = hostKind === 'google-ai'
      ? queryAllDeep(document, adapter.userMsgSel)
      : [...document.querySelectorAll(adapter.userMsgSel)];
    // DeepSeek rotates hashed class names like .fbb737a4 on deploys; fall back to .ds-message turns without assistant markers.
    if (!raw.length && hostKind === 'deepseek') {
      raw = [...document.querySelectorAll('.ds-message')].filter((el) => {
        if (el.querySelector('.ds-markdown, .ds-think-content, .ds-think, .ds-think-drawer, .ds-reasoning, .ds-loading, [class*="ds-think" i]')) return false;
        if (el.closest('form, textarea, [contenteditable="true"]')) return false;
        let txt = '';
        if (el.querySelector('button, [role="button"]')) {
          const clone = el.cloneNode(true);
          clone.querySelectorAll('button, [role="button"]').forEach((b) => b.remove());
          txt = normCompact(clone.textContent || '');
        } else {
          txt = normCompact(el.textContent || '');
        }
        return !!txt && !DEEPSEEK_INLINE_RATE_LIMIT_RE.test(txt);
      });
    }
    const nodes = raw.filter((el) => (
      el &&
      el.isConnected &&
      !el.closest('form, input, textarea, [contenteditable="true"], [role="textbox"]')
    ));
    return filterOutNested(nodes);
  };

  const getAssistantMessages = () => {
    const adapter = getAdapter();
    let nodes = [];
    try {
      nodes = [...document.querySelectorAll(adapter.assistantMsgSel)];
    } catch {
      nodes = [];
    }
    if (typeof adapter.filterAssistantNodes === 'function') {
      nodes = adapter.filterAssistantNodes(nodes);
    }
    // Generic fallback when custom sites don't use standard assistant classes: look at <pre><code> blocks in main
    if (!nodes.length && getHostKind() === 'generic') {
      const main = document.querySelector('main, [role="main"]') || document.body;
      nodes = adapter.filterAssistantNodes([...main.querySelectorAll('pre')]);
    }

    // A TreeWalker never filters its own root, including a code block in a source card.
    nodes = nodes.filter((el) => !el.closest(adapter.skipChromeSel));
    if (adapter.dedupeMode === 'innermost-code-or-turn') {
      // Only drop div[data-hveid] / pre when paired with a nested/enclosing specific node (never erase Q2!).
      const specific = nodes.filter((el) => !el.matches('div[data-hveid], [role="main"] pre'));
      const pool = nodes.filter((el) => !el.matches('div[data-hveid], [role="main"] pre') || !specific.some((s) => el.contains(s) || s.contains(el)));
      return filterOutNested(pool);
    }
    return filterOutNested(nodes);
  };

  const WRAPPER_ID_RE = /^(?:chat|thread|conversation|messages|turns|history|main|app|root|scroll)/i;
  const getMessageIdentity = (el) => {
    if (!el) return { key: '', explicitId: '' };
    const attrs = ['data-dil-message-id', 'data-message-id', 'data-turn-key', 'data-transcript-key', 'data-container-id', 'data-hveid', 'data-ved', 'id'];
    for (const a of attrs) {
      const hit = el.hasAttribute && el.hasAttribute(a) ? el : el.closest?.(`[${a}]`);
      const v = hit && hit.getAttribute(a);
      if (!v) continue;
      if (a === 'id' && (GENERIC_ROOT_IDS.has(String(v).toLowerCase()) || WRAPPER_ID_RE.test(String(v)) || (hit !== el && hit !== el.parentElement))) continue;
      return { key: `${a}:${v}`, explicitId: a === 'data-dil-message-id' || a === 'data-message-id' ? v : '' };
    }
    return { key: '', explicitId: '' };
  };

  const isDifferentId = (id, beforeId) => {
    if (beforeId?.explicitId && id?.explicitId) return id.explicitId !== beforeId.explicitId;
    if (beforeId?.key && id?.key) return id.key !== beforeId.key;
    return false;
  };

  const isDifferentTurn = (el, id, beforeEl, beforeId) => {
    if (!el) return false;
    if (!beforeEl && !beforeId?.key) return true;
    if (beforeId?.explicitId && id?.explicitId) {
      return id.explicitId !== beforeId.explicitId;
    }
    if (beforeId?.key && id?.key && id.key !== beforeId.key) {
      return true;
    }
    return !!beforeEl && el !== beforeEl;
  };

  const isTurnStillStreaming = (el, knownStop = null) => {
    if (knownStop === null ? getStopButton() : knownStop) return true;
    const active = '[data-is-streaming="true"], [data-streaming="true"], [data-status="in_progress"], .result-streaming, .streaming-animation, .ds-loading';
    if (el) {
      if (el.closest(active)) return true;
      const loaders = el.querySelectorAll(active);
      for (let i = 0; i < loaders.length; i++) {
        if (isVisible(loaders[i])) return true;
      }
    }
    const turn = el && el.closest?.('[data-talvt-turn-state]');
    if (turn) {
      const st = String(turn.getAttribute('data-talvt-turn-state') || '').toLowerCase();
      if (st && !TERMINAL_TURN_STATES.has(st)) return true;
    }
    if (getHostKind() === 'deepseek' && !hasDeepSeekDoneSignal(el) && hasDeepSeekComposerSpinner()) {
      return true;
    }
    return false;
  };

  const FAILURE_TURN_STATES = new Set(['error', 'failed', 'stopped', 'cancelled', 'canceled', 'aborted']);
  const NON_RETRYABLE_ERR_RE = /(?:reached|hit|exceeded)\s+(?:your\s+|the\s+)?(?:\w+\s+){0,4}(?:limit|cap)\b|messages?\s+too\s+frequent\b|too\s+many\s+requests|rate\s+limit|usage\s+limit\s+reached|quota\s+exceeded|verify\s+you\s+are\s+human|session\s+(?:has\s+)?expired|log\s*in\s+to\s+continue|sign\s+in\s+to\s+continue/i;
  const hasExplicitCompleteState = (el) => {
    if (!el) return false;
    const turn = el.closest?.('[data-talvt-turn-state]');
    const turnSt = turn ? String(turn.getAttribute('data-talvt-turn-state') || '').toLowerCase() : '';
    if (turnSt && !FAILURE_TURN_STATES.has(turnSt) && TERMINAL_TURN_STATES.has(turnSt)) return true;
    if (el.getAttribute('data-is-streaming') === 'false' || el.closest?.('[data-is-streaming="false"]')) return true;
    if (el.querySelector?.('[data-is-streaming="false"]') && !el.querySelector?.('[data-is-streaming="true"]')) return true;
    if (el.getAttribute('data-streaming') === 'false') return true;
    const st = String(el.getAttribute('data-status') || '').toLowerCase();
    return st === 'completed' || st === 'complete' || st === 'done';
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
      if (inner && !isPlaceholderOnly(inner, true)) hasValidInner = true;
    }
    return hasValidInner && count * 2 === allFences.length;
  };
  const hasUnclosedCodeFence = (text, fromCodeBlock) => {
    if (fromCodeBlock) return false;
    const fences = text.match(/(?:^|\r?\n)```/g);
    return !!fences && fences.length % 2 === 1;
  };
  const hasGoogleCodeBlockDoneSignal = (msgEl) => {
    if (!msgEl) return false;
    const scope = (msgEl.tagName === 'PRE' || msgEl.tagName === 'CODE')
      ? (msgEl.closest('[data-subtree*="aimc"], [data-attrid="aim_response"], [data-aim-response], [data-answer-container], .aim-response, [data-hveid]') || msgEl.parentElement || msgEl)
      : msgEl;
    if (scope && typeof scope.querySelectorAll === 'function') {
      const copyBtns = scope.querySelectorAll('button[aria-label*="Copy" i], button[title*="Copy" i]');
      for (let i = 0; i < copyBtns.length; i++) {
        if (isVisible(copyBtns[i])) return true;
      }
    }
    const text = String(scope?.textContent || '');
    return /use\s+code\s+with\s+caution/i.test(text);
  };
  const GOOGLE_WEB_RESULTS_FALLBACK_RE = /^(?:\d+\s+sites?\s*\n+)?here are top web results for exploring this topic\s*:/i;
  const isGoogleWebResultsFallback = (msgEl, extracted) => {
    if (getHostKind() !== 'google-ai' || !msgEl || extracted?.fromCodeBlock) return false;
    if (extracted?.text && GOOGLE_WEB_RESULTS_FALLBACK_RE.test(extracted.text.trim())) return true;
    const scope = msgEl.closest?.('[data-container-id*="fallback" i]') || msgEl;
    if (scope !== msgEl && !scope.querySelector?.('pre code, pre')) return true;
    return !!(msgEl.querySelector?.('[data-container-id*="fallback" i]') && !msgEl.querySelector?.('pre code, pre'));
  };

  const stripHeadingPrefix = (s) => {
    const adapter = getAdapter();
    let out = stripInvisible(s);
    // A provider name can itself be the quiz answer.
    const stripped = out.replace(adapter.headingPrefixRe, '').trim();
    if (stripped) return stripped;
    return out.trim();
  };

  const isPlaceholderOnly = (s, fromCodeBlock = false) => {
    const stripped = (fromCodeBlock ? stripInvisible(s) : stripHeadingPrefix(s)).trim();
    if (!stripped) return true;
    if (fromCodeBlock) {
      return (
        /^(?:thinking|searching|analyzing|analysing|generating|reasoning|working|planning)(?:\.{2,}|…)$/i.test(stripped) ||
        THOUGHT_FOR_RE.test(stripped)
      );
    }
    return (
      (STRICT_PLACEHOLDER_RE.test(stripped) && stripped.length < 70) ||
      (AMBIGUOUS_PLACEHOLDER_RE.test(stripped) && stripped.length < 70) ||
      (THOUGHT_FOR_RE.test(stripped) && stripped.length < 90)
    );
  };

  const collectCleanText = (root, skipSel) => {
    if (!root) return '';
    const out = [];
    let endsWithNl = true;
    let lastWasBr = false;
    let pendingBreak = false;
    let lastParent = null;
    let lastBlockEl = null;
    let lastCellEl = null;
    let lastRowEl = null;

    const getBlock = (el) => (el && el.closest(BLOCK_SELECTOR)) || root;

    const walker = document.createTreeWalker(
      root,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
      {
        acceptNode(node) {
          if (node.nodeType === Node.ELEMENT_NODE) {
            if (node.matches && node.matches(skipSel)) return NodeFilter.FILTER_REJECT;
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
          lastWasBr = true;
          pendingBreak = false;
          lastParent = null;
        }
        continue;
      }

      let val = n.nodeValue;
      if (!val) continue;
      if (lastWasBr) {
        lastWasBr = false;
        if (val.startsWith('\n')) val = val.slice(1);
        if (!val) continue;
      }

      const parent = n.parentElement;
      let blockEl = lastBlockEl;
      let cellEl = lastCellEl;
      let rowEl = lastRowEl;
      if (parent !== lastParent) {
        blockEl = getBlock(parent);
        cellEl = parent && parent.closest ? parent.closest('td, th') : null;
        rowEl = cellEl && cellEl.closest ? cellEl.closest('tr') : null;
        lastParent = parent;
        if (lastBlockEl !== null && blockEl !== lastBlockEl && !endsWithNl) {
          pendingBreak = true;
        }
      }

      // Separate distinct <td>/<th> cells in the same <tr> with ' | ' even when wrapped in <p>/<div>.
      const cellChangedSameRow = !!(cellEl && lastCellEl && cellEl !== lastCellEl && rowEl && rowEl === lastRowEl);
      if (cellChangedSameRow) {
        if (!val.trim()) continue;
        if (!endsWithNl) out.push(' | ');
        pendingBreak = false;
      } else if (pendingBreak) {
        if (!val.trim()) continue;
        if (!endsWithNl && !val.startsWith('\n')) out.push('\n');
        pendingBreak = false;
      } else if (!val.trim() && blockEl !== lastBlockEl && lastBlockEl !== null) {
        continue;
      }

      out.push(val);
      endsWithNl = val.endsWith('\n');
      if (val.trim()) {
        lastBlockEl = blockEl;
        lastCellEl = cellEl;
        lastRowEl = rowEl;
      }
    }

    return out.join('');
  };

  const DEFAULT_PROSE_NOISE_LINE_RE = /^(?:use\s+code\s+with\s+caution\.?|ai\s+(?:responses?|mode|overview)\s+(?:may\s+include|can\s+make)\s+mistakes.*|check\s+important\s+info.*|show\s+more|read\s+more|ask\s+a\s+follow[- ]?up|would\s+you\s+like\s+to\s+know\s+more\??|\d+\s+sites?|sources?|references?)$/i;
  const PROSE_DISCLAIMER_INLINE_RE = /(?:^|([.!?])\s*|[•·|]\s*|\s{2,})(?:use\s+code\s+with\s+caution\.?|ai\s+(?:responses?|mode|overview)\s+(?:may\s+include|can\s+make)\s+mistakes(?:,\s*[^.\n]+)?\.?|ai\s+can\s+make\s+mistakes(?:,\s*[^.\n]+)?\.?|generative\s+ai\s+is\s+experimental\.?|this\s+is\s+for\s+informational\s+purposes(?:\s+only)?\.?|check\s+important\s+info[^.\n]*\.?|would\s+you\s+like\s+to\s+know\s+more\??|ask\s+a\s+follow[- ]?up|dive\s+deeper)\s*$/i;
  const PROSE_CHROME_INLINE_RE = /(?:([.!?])\s+|[•·|]\s*|\s{2,})(?:copy\s+(?:code|response|link)|\d+\s+sites?|show\s+more|show\s+less|view\s+all|see\s+more|read\s+more|learn\s+more)\s*$/i;
  const PROSE_LIST_PREFIX_ONLY_RE = /^(?:\d+|[a-zA-Z])$/;
  const BARE_SITES_COUNT_RE = /^\d+\s+sites?$/i;

  const stripProseNoise = (prose, adapter) => {
    if (!prose) return '';
    const noiseLineRe = adapter.proseNoiseLineRe || DEFAULT_PROSE_NOISE_LINE_RE;
    const rawLines = prose.split(/\r?\n/).map((line) => {
      let s = line;
      let prev;
      do {
        prev = s;
        s = s.replace(PROSE_DISCLAIMER_INLINE_RE, (_, keep) => keep || '');
        const chromeMatch = s.match(PROSE_CHROME_INLINE_RE);
        if (chromeMatch) {
          const before = s.slice(0, chromeMatch.index).trim();
          // Preserve list answers like "1. Learn more" or "A. Show more"
          if (before && !PROSE_LIST_PREFIX_ONLY_RE.test(before)) {
            s = s.slice(0, chromeMatch.index) + (chromeMatch[1] || '');
          }
        }
      } while (s !== prev);
      return s;
    });
    const nonEmptyCount = rawLines.filter((l) => l.trim()).length;
    return rawLines
      .filter((line) => {
        const t = line.trim();
        if (!t) return true;
        // Keep bare "3 sites" if it is the sole content line of an answer.
        if (nonEmptyCount === 1 && BARE_SITES_COUNT_RE.test(t)) return true;
        return !noiseLineRe.test(t);
      })
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  };

  const extractAnswerFromMessage = (el) => {
    if (!el) return { text: '', fromCodeBlock: false };
    const adapter = getAdapter();
    const skipSel = adapter.skipChromeSel || BASE_SKIP_CHROME_SEL;

    // 1. If the matched container itself is a <pre> or <code>
    if (el.tagName === 'PRE' || el.tagName === 'CODE') {
      const codeTarget = el.tagName === 'PRE' ? (el.querySelector('code') || el) : el;
      const t = stripInvisible(collectCleanText(codeTarget, skipSel)).trim();
      if (t) return { text: t, fromCodeBlock: true };
    }

    // 2. Preserve multiple answer blocks so the parser can reject conflicts.
    const codeNodes = el.querySelectorAll('pre code, [data-code-block-source="true"] code, [data-code-block="true"] code, [data-code-block-source="true"], pre');
    const blocks = [];
    for (let i = codeNodes.length - 1; i >= 0; i--) {
      const node = codeNodes[i];
      if (node.closest(skipSel)) continue;
      if ((node.tagName === 'PRE' || node.matches?.('[data-code-block-source="true"]')) && node.querySelector('code')) continue;
      const t = stripInvisible(collectCleanText(node, skipSel)).trim();
      if (t) blocks.unshift(t);
    }
    if (blocks.length === 1) return { text: blocks[0], fromCodeBlock: true };
    if (blocks.length > 1) return { text: blocks.map((t) => '```\n' + t + '\n```').join('\n'), fromCodeBlock: true };

    // 3. Fallback to clean prose extraction (preserving newlines, skipping citations/sources/thinking).
    const prose = stripProseNoise(stripHeadingPrefix(collectCleanText(el, skipSel)), adapter);
    return { text: prose, fromCodeBlock: false };
  };

  const getVisibleAlertTexts = () => {
    const counts = new Map();
    const els = document.querySelectorAll(ALERT_BANNER_SEL);
    for (const el of els) {
      if (!isVisible(el)) continue;
      if (el.closest('pre, code, [data-code-block-source="true"], [data-code-block="true"]')) continue;
      const raw = normCompact(el.innerText || el.textContent || '');
      if (raw && raw.length < 300) counts.set(raw, (counts.get(raw) || 0) + 1);
    }
    return counts;
  };

  const getDeepSeekInlineRateLimitCounts = () => {
    const counts = new Map();
    if (getHostKind() !== 'deepseek') return counts;
    const composer = getComposer();
    const composerScope = getComposerScope(composer);
    const excl = '.ds-markdown, pre, code, textarea, form, [contenteditable="true"], .ds-think-content, .ds-think, .ds-think-drawer, .ds-reasoning, [class*="ds-think" i], .fbb737a4, [data-role="user"], [data-message-author-role="user"], .ds-message--user, nav, aside, header, [role="navigation"]';
    const els = document.querySelectorAll('div, p, span');
    for (let i = 0; i < els.length; i++) {
      const el = els[i];
      if (!el.isConnected) continue;
      if (composerScope && composerScope.contains(el)) continue;
      if (el.closest(excl)) continue;
      // Read direct text nodes only so sibling icons or a Retry button never break matching.
      let directText = '';
      for (let c = el.firstChild; c; c = c.nextSibling) {
        if (c.nodeType === Node.TEXT_NODE && c.nodeValue) directText += c.nodeValue;
      }
      const txt = normCompact(directText);
      if (!txt || txt.length > 160) continue;
      if (!DEEPSEEK_INLINE_RATE_LIMIT_RE.test(txt)) continue;
      if (!isVisible(el)) continue;
      counts.set(txt, (counts.get(txt) || 0) + 1);
    }
    return counts;
  };

  const detectDeepSeekInlineRateLimit = (snap) => {
    if (getHostKind() !== 'deepseek') return null;
    const beforeCounts = snap?.beforeDeepSeekErrorCounts;
    const counts = getDeepSeekInlineRateLimitCounts();
    for (const [txt, count] of counts.entries()) {
      const prevCount = beforeCounts instanceof Map ? (beforeCounts.get(txt) || 0) : 0;
      if (count > prevCount) return txt;
    }
    return null;
  };

  const detectErrorBanner = (el, fromCodeBlock, beforeAlertTexts, extractedText = null) => {
    const alerts = getVisibleAlertTexts();
    for (const [txt, count] of alerts.entries()) {
      const prevCount = beforeAlertTexts instanceof Map
        ? (beforeAlertTexts.get(txt) || 0)
        : (beforeAlertTexts && beforeAlertTexts.has?.(txt) ? 1 : 0);
      if (count > prevCount && ERROR_BANNER_RE.test(txt)) {
        return txt;
      }
    }
    if (!el || fromCodeBlock) return null;
    const text = normCompact(extractedText ?? extractAnswerFromMessage(el).text);
    if (text && text.length < 240 && ERROR_BANNER_RE.test(text)) {
      return text;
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
    if (stripInvisible(composer.textContent || '').replace(/\s+/g, '').length === 0) return true;
    return normCompact(getComposerText(composer)).replace(/\s+/g, '').length === 0;
  };

  const setNativeValue = (el, value) => {
    const proto = el.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (setter) setter.call(el, value);
    else el.value = value;
  };

  const insertPromptText = async (composer, text, requestId) => {
    if (!composer || !composer.isConnected) return false;
    composer.focus();
    const wanted = normCompact(text);
    const head = wanted.slice(0, 32);
    const tail = wanted.length > 32 ? wanted.slice(-24) : head;
    const matchesText = () => {
      if (composer.tagName !== 'TEXTAREA' && composer.tagName !== 'INPUT') {
        const tc = normCompact(composer.textContent || '');
        if (!tc) return !wanted;
        if (tc.length >= Math.min(wanted.length, 4) && Math.abs(tc.length - wanted.length) <= Math.max(2, wanted.length * 0.02) && tc.includes(head) && tc.includes(tail)) return true;
      }
      const cur = normCompact(getComposerText(composer));
      return cur.length >= Math.min(wanted.length, 4) && Math.abs(cur.length - wanted.length) <= Math.max(2, wanted.length * 0.02) && cur.includes(head) && cur.includes(tail);
    };

    if (composer.tagName === 'TEXTAREA' || composer.tagName === 'INPUT') {
      // Method 1: React/framework-compatible native value setter + InputEvent/change events.
      setNativeValue(composer, text);
      try {
        composer.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: text }));
      } catch {
        composer.dispatchEvent(new Event('input', { bubbles: true }));
      }
      composer.dispatchEvent(new Event('change', { bubbles: true }));
      if (matchesText()) return true;
      await sleep(25);
      if (matchesText()) return true;

      checkNotCancelled(requestId);
      // Method 2: execCommand('insertText') fallback for custom editors wrapping textarea.
      try {
        composer.focus();
        composer.select?.();
        document.execCommand('insertText', false, text);
        composer.dispatchEvent(new Event('input', { bubbles: true }));
        await sleep(25);
        if (matchesText()) return true;
      } catch {}
      return false;
    }

    // Contenteditable (ProseMirror / Quill / Google AI Mode rich input)
    try {
      const sel = window.getSelection();
      const selectAll = () => {
        const range = document.createRange();
        range.selectNodeContents(composer);
        sel.removeAllRanges();
        sel.addRange(range);
      };

      selectAll();

      // Method 1: Synthetic ClipboardEvent('paste')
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

      checkNotCancelled(requestId);
      // Method 2: execCommand('delete' + 'insertText')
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

  const stopActiveStream = async (timeoutMs = 2500, requestId = null) => {
    const stopBtn = getStopButton();
    if (!stopBtn) return true;
    stopBtn.click();
    cachedStopBtn = null;
    const started = Date.now();
    const wake = createDomWake(35);
    try {
      while (Date.now() - started < timeoutMs) {
        if (requestId != null && requestId !== activeRequestId) return false;
        if (!getStopButton()) return true;
        await wake.wait(Math.min(35, Math.max(10, timeoutMs - (Date.now() - started))));
      }
      return !getStopButton();
    } finally {
      wake.disconnect();
    }
  };

  const checkNotCancelled = (requestId) => {
    if (requestId !== activeRequestId) {
      const err = new Error('Cancelled by a newer question.');
      err.cancelled = true;
      throw err;
    }
  };

  // Some providers replace the conversation in place without reloading the
  // content script. Do not mistake a different conversation for a reply.
  const conversationPatterns = {
    deepseek: /^\/a\/chat\/s\/([^/]+)/i,
    claude: /^\/chat\/([^/]+)/i,
    gemini: /^\/app\/([^/]+)/i,
    perplexity: /^\/search\/([^/]+)/i
  };
  const getConversationKey = (href, kind) => {
    if (kind === 'google-ai') {
      try {
        const u = new URL(href);
        // Ignore live query-param churn (gs_lcrp, sxsrf, atvm, ei, ved, oq, mstk, q, client, sourceid, etc.)
        // while still protecting against leaving /search or switching origins.
        return u.pathname.startsWith('/search') ? `google-ai:${u.origin}/search` : null;
      } catch {
        return null;
      }
    }
    const pattern = conversationPatterns[kind];
    if (!pattern) return null;
    let pathname;
    try { pathname = new URL(href).pathname; } catch { return null; }
    const match = pattern.exec(pathname);
    return match ? `${kind}:${match[1]}` : null;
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
      beforeLastUserText: beforeLastUserEl ? normCompact(beforeLastUserEl.textContent || '') : '',
      beforeAlertTexts: getVisibleAlertTexts(),
      beforeDeepSeekErrorCounts: getDeepSeekInlineRateLimitCounts(),
      beforeUrl: location.href
    };
  };

  const confirmSent = async (composer, snap, timeoutMs = 1100, requestId = null) => {
    const started = Date.now();
    let emptySince = 0;
    let extraEmptyCheckDone = false;
    let lastErrCheckAt = 0;
    const wake = createDomWake(20);
    try {
      do {
        if (requestId != null) checkNotCancelled(requestId);
        const now = Date.now();
        if (now - lastErrCheckAt >= 80) {
          lastErrCheckAt = now;
          const dsErr = detectDeepSeekInlineRateLimit(snap);
          if (dsErr) {
            const e = new Error(`${getAdapter().name} error: ${dsErr}`);
            e.retryable = false;
            e.rateLimited = true;
            throw e;
          }
          const alertErr = detectErrorBanner(null, false, snap.beforeAlertTexts);
          if (alertErr && RATE_LIMIT_ERR_RE.test(alertErr)) {
            const e = new Error(`${getAdapter().name} error: ${alertErr}`);
            e.retryable = false;
            e.rateLimited = true;
            throw e;
          }
        }
        if (getStopButton()) return true;
        const userMsgs = getUserMessages();
        const lastUser = userMsgs[userMsgs.length - 1] || null;
        if (userMsgs.length > snap.beforeUserCount || isDifferentTurn(lastUser, getMessageIdentity(lastUser), snap.beforeLastUserEl, snap.beforeLastUserId)) {
          return true;
        }
        const assistMsgs = getAssistantMessages();
        const lastAssist = assistMsgs[assistMsgs.length - 1] || null;
        if (assistMsgs.length > snap.beforeCount || isDifferentTurn(lastAssist, getMessageIdentity(lastAssist), snap.beforeLastEl, snap.beforeLastId)) {
          return true;
        }
        if (isComposerEmpty(composer)) {
          if (!emptySince) emptySince = Date.now();
          else if (Date.now() - emptySince >= 40) return true;
          // Handle background-tab timer throttling: if we woke past timeout with an empty composer, do one brief confirm wait.
          if (Date.now() - started >= timeoutMs && !extraEmptyCheckDone) {
            extraEmptyCheckDone = true;
            await wake.wait(50);
            continue;
          }
        } else {
          emptySince = 0;
        }
        if (Date.now() - started >= timeoutMs) break;
        await wake.wait(Math.min(20, Math.max(8, timeoutMs - (Date.now() - started))), emptySince ? 40 : 0);
      } while (true);
      return false;
    } finally {
      wake.disconnect();
    }
  };

  // Throttled MutationObserver wake helper (18ms coalescing, instant flush on terminal state flips!)
  const createDomWake = (maxWaitMs = 50) => {
    let wakeFn = null;
    let timer = null;
    let throttle = null;
    const flush = () => {
      if (throttle) { clearTimeout(throttle); throttle = null; }
      if (timer) { clearTimeout(timer); timer = null; }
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
          if (!chrome.runtime.lastError && reply?.wake && needsRecheck && wakeFn) flush();
        });
      } catch {
        workerPending = false; // Page timer remains armed during extension reload.
      }
    };

    const obs = new MutationObserver((muts) => {
      if (!wakeFn) return;
      for (let i = 0; i < muts.length; i++) {
        const m = muts[i];
        if (m.type === 'attributes') {
          const v = m.target?.getAttribute?.(m.attributeName);
          if (
            v === 'complete' ||
            v === 'false' ||
            v === 'completed' ||
            v === 'done' ||
            v === 'finished' ||
            v === 'idle' ||
            (m.attributeName === 'aria-label' && /^send\b/i.test(v || '')) ||
            (v === null && (m.attributeName === 'disabled' || m.attributeName === 'aria-disabled'))
          ) {
            flush();
            return;
          }
        } else if (cachedStopBtn && m.removedNodes.length) {
          for (let j = 0; j < m.removedNodes.length; j++) {
            const rn = m.removedNodes[j];
            if (rn === cachedStopBtn || rn.contains?.(cachedStopBtn)) {
              flush();
              return;
            }
          }
        }
      }
      if (!throttle) {
        if (document.hidden) {
          throttle = true;
          queueMicrotask(() => { throttle = null; flush(); });
        } else {
          throttle = setTimeout(flush, 8);
        }
      }
    });
    const root = document.body || document.documentElement;
    if (root) obs.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['data-is-streaming', 'data-streaming', 'data-talvt-turn-state', 'data-status', 'hidden', 'aria-hidden', 'aria-label', 'data-testid', 'disabled', 'aria-disabled', 'class', 'style'] });
    return {
      wait(ms = maxWaitMs, recheckMs = 0) {
        return new Promise((resolve) => {
          wakeFn = resolve;
          timer = setTimeout(() => {
            if (wakeFn === resolve) wakeFn = null;
            timer = null;
            if (throttle && throttle !== true) clearTimeout(throttle);
            throttle = null;
            resolve();
          }, ms);
          armRecheck(recheckMs);
        });
      },
      disconnect() {
        wakeFn = null;
        if (timer) { clearTimeout(timer); timer = null; }
        if (throttle) { clearTimeout(throttle); throttle = null; }
        obs.disconnect();
      }
    };
  };

  const waitForNewAnswer = async (snap, requestId, timeoutMs = 45000) => {
    const adapter = getAdapter();
    const hostKind = getHostKind();
    let conversationKey = getConversationKey(snap.beforeUrl, hostKind);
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
    let lastSeenEl = null;
    let lastExtracted = { text: '', fromCodeBlock: false };
    let lastErrText = null;
    let sawStreaming = false;
    let sawCandidateStopButton = false;
    let lastPageErrCheckAt = 0;
    let lastCaptchaCheckAt = 0;
    let lastText = '';
    let lastChildCount = -1;
    let lastIsStreaming = null;
    let finalPassDone = false;
    const domWake = createDomWake(35);

    try {
      while (true) {
        const timedOut = expired();
        if (timedOut && finalPassDone) break;
        if (timedOut) finalPassDone = true;
        checkNotCancelled(requestId);

        const currentKey = getConversationKey(location.href, hostKind);
        if (conversationKey && currentKey !== conversationKey) {
          const e = new Error(`${adapter.name} conversation changed while waiting. Choose the correct chat and retry.`);
          e.retryable = false;
          throw e;
        }
        // Opening a new chat can create its first conversation URL after send.
        if (!conversationKey && currentKey) conversationKey = currentKey;

        const hasStopNow = !!getStopButton();
        const nowCheck = Date.now();
        // Non-retryable CAPTCHA / unusual-traffic check (Google /sorry/, reCAPTCHA, Cloudflare Turnstile)
        if (/^\/sorry(?:\/|$)/i.test(location.pathname) || (!hasStopNow && nowCheck - lastCaptchaCheckAt >= 500 && ((lastCaptchaCheckAt = nowCheck), document.querySelector('#captcha-form, #challenge-form, #cf-challenge-running, iframe[src*="recaptcha"], iframe[src*="challenges.cloudflare.com"]')))) {
          const e = new Error(`${adapter.name} asked for CAPTCHA / human verification. Solve it in the AI tab, then press Restart (Alt+C).`);
          e.retryable = false;
          throw e;
        }

        // Fast-fail on newly-appeared DeepSeek inline rate-limit errors (throttled to 250ms, matching alert check)
        if (hostKind === 'deepseek' && !hasStopNow && nowCheck - lastPageErrCheckAt >= 250) {
          const dsInlineErr = detectDeepSeekInlineRateLimit(snap);
          if (dsInlineErr) {
            lastPageErrCheckAt = nowCheck;
            const e = new Error(`${adapter.name} error: ${dsInlineErr}`);
            e.retryable = false;
            e.rateLimited = true;
            throw e;
          }
        }

        // Fast-fail on newly-appeared page-level error / rate-limit banners (throttled to 250ms)
        if (!hasStopNow && nowCheck - lastPageErrCheckAt >= 250) {
          lastPageErrCheckAt = nowCheck;
          const pageErr = detectErrorBanner(null, false, snap.beforeAlertTexts);
          if (pageErr) {
            const e = new Error(`${adapter.name} error: ${pageErr}`);
            e.rateLimited = RATE_LIMIT_ERR_RE.test(pageErr);
            e.retryable = !e.rateLimited && !NON_RETRYABLE_ERR_RE.test(pageErr);
            throw e;
          }
        }

        const msgs = getAssistantMessages();
        const last = msgs[msgs.length - 1] || null;
        const lastId = last ? getMessageIdentity(last) : null;
        const countGrew = msgs.length > snap.beforeCount;
        const nodeChanged = !!last && isDifferentTurn(last, lastId, snap.beforeLastEl, snap.beforeLastId);
        // Google AI Mode sometimes updates the existing response container in place when answering a follow-up.
        let cachedCurExtract = null;
        const inPlaceChanged = !!last && !countGrew && !nodeChanged && hostKind === 'google-ai' && snap.beforeCount > 0 && last === snap.beforeLastEl && (() => {
          cachedCurExtract = extractAnswerFromMessage(last);
          return !!cachedCurExtract.text && normCompact(cachedCurExtract.text) !== normCompact(snap.beforeLastText);
        })();

        // Lazy userMsgs lookup: only query user turns when an assistant node actually appeared or changed.
        let userMsgs = null;
        let userAdvanced = true;
        let userSameOnRemount = false;
        const rawCandidateNew = countGrew || nodeChanged || inPlaceChanged;
        if (rawCandidateNew && snap.beforeUserCount > 0) {
          const needGoogleUserCheck = hostKind === 'google-ai';
          const needRemountUserCheck = !needGoogleUserCheck && snap.beforeCount > 0 && !countGrew && !sawStreaming && !isDifferentId(lastId, snap.beforeLastId);
          if (needGoogleUserCheck || needRemountUserCheck) {
            userMsgs = getUserMessages();
            const lastUser = userMsgs[userMsgs.length - 1] || null;
            const lastUserId = getMessageIdentity(lastUser);
            const userCountGrew = userMsgs.length > snap.beforeUserCount;
            if (needGoogleUserCheck) {
              userAdvanced = userCountGrew || (!!snap.beforeLastUserEl && isDifferentTurn(lastUser, lastUserId, snap.beforeLastUserEl, snap.beforeLastUserId));
            } else if (!userCountGrew && !isDifferentId(lastUserId, snap.beforeLastUserId) && snap.beforeLastUserText) {
              const samePrompt = normCompact(lastUser?.textContent || '') === snap.beforeLastUserText;
              if (samePrompt) {
                if (hostKind === 'deepseek' && last !== snap.beforeLastEl) {
                  const curExt = cachedCurExtract || extractAnswerFromMessage(last);
                  userSameOnRemount = !curExt.text || normCompact(curExt.text) === normCompact(snap.beforeLastText);
                } else {
                  userSameOnRemount = true;
                }
              }
            }
          }
        }

        const hasNewNode = rawCandidateNew && userAdvanced && !userSameOnRemount;

        if (hasNewNode && last) {
          if (last !== lastSeenEl) {
            lastSeenEl = last;
            lastText = '';
            lastChildCount = -1;
            lastIsStreaming = null;
            candidate = '';
            stableSince = 0;
            sawCandidateStopButton = false;
          }

          const isStreaming = isTurnStillStreaming(last, hasStopNow);
          if (isStreaming) sawStreaming = true;
          const tc = last.textContent || '';
          const cc = last.childElementCount;
          if (tc !== lastText || cc !== lastChildCount || isStreaming !== lastIsStreaming) {
            lastText = tc;
            lastChildCount = cc;
            lastIsStreaming = isStreaming;
            lastExtracted = cachedCurExtract || extractAnswerFromMessage(last);
            lastErrText = isStreaming
              ? null
              : detectErrorBanner(last, lastExtracted.fromCodeBlock, snap.beforeAlertTexts, lastExtracted.text);
            if (!isStreaming) lastPageErrCheckAt = nowCheck;
          }

          // Never return the stale previous text from a reused/remounted node on follow-ups (allow identical answers on confirmed new turns).
          const isStaleText = !!snap.beforeLastText && normCompact(lastExtracted.text) === normCompact(snap.beforeLastText);
          if (isStaleText) {
            const userCountGrew = userMsgs ? userMsgs.length > snap.beforeUserCount : getUserMessages().length > snap.beforeUserCount;
            // On Google, a container may be reused even for two identical answers.
            // Require a fresh message ID, replaced code and the exact new prompt
            // before trusting such a reply. An ID change alone can precede rendering.
            const user = userMsgs?.at(-1);
            const repeatedGoogleReply = hostKind === 'google-ai' && last === snap.beforeLastEl &&
              userCountGrew && user && snap.prompt && normCompact(user.innerText || user.textContent) === snap.prompt &&
              user.compareDocumentPosition(last) === Node.DOCUMENT_POSITION_FOLLOWING &&
              snap.beforeLastId?.explicitId && lastId?.explicitId && isDifferentId(lastId, snap.beforeLastId) &&
              snap.previousCode && !snap.previousCode.isConnected && last.querySelector('pre') &&
              lastExtracted.fromCodeBlock && !isStreaming && hasExplicitCompleteState(last);
            if (!repeatedGoogleReply && (!(countGrew || userCountGrew) || last === snap.beforeLastEl || !isDifferentTurn(last, lastId, snap.beforeLastEl, snap.beforeLastId))) {
              if (finalPassDone) break;
              await domWake.wait(35);
              continue;
            }
          }

          if (lastErrText && !isStreaming) {
            const e = new Error(`${adapter.name} error: ${lastErrText}`);
            e.rateLimited = RATE_LIMIT_ERR_RE.test(lastErrText);
            e.retryable = !e.rateLimited && !NON_RETRYABLE_ERR_RE.test(lastErrText);
            throw e;
          }

          const turnEl = last.closest?.('[data-talvt-turn-state]');
          const turnSt = turnEl ? String(turnEl.getAttribute('data-talvt-turn-state') || '').toLowerCase() : '';
          if (!isStreaming && FAILURE_TURN_STATES.has(turnSt)) {
            const e = new Error(`${adapter.name} generation ${turnSt} before completing.`);
            e.retryable = true;
            throw e;
          }

          if (lastExtracted.text && !isPlaceholderOnly(lastExtracted.text, lastExtracted.fromCodeBlock)) {
            if (hostKind === 'google-ai' && !isStreaming && isGoogleWebResultsFallback(last, lastExtracted)) {
              const e = new Error('Google AI returned web results without an answer.');
              e.retryable = true;
              throw e;
            }
            const closedFence = !lastExtracted.fromCodeBlock && hasClosedFencedCodeBlock(lastExtracted.text);
            const googleCodeDone = hostKind === 'google-ai' && lastExtracted.fromCodeBlock && hasGoogleCodeBlockDoneSignal(last);
            const deepSeekDone = hostKind === 'deepseek' && hasDeepSeekDoneSignal(last);
            if (!isStreaming) {
              const completeCode = lastExtracted.fromCodeBlock || closedFence;
              const unclosedCode = hasUnclosedCodeFence(lastExtracted.text, lastExtracted.fromCodeBlock);
              const explicitComplete = hasExplicitCompleteState(last);
              if (unclosedCode && !explicitComplete) {
                if (finalPassDone) break;
                await domWake.wait(20);
                continue;
              }
              const geminiFinishedCode = hostKind === 'gemini' && sawCandidateStopButton &&
                lastExtracted.fromCodeBlock && lastExtracted.text === candidate;
              const explicitDone = explicitComplete || sawStreaming || geminiFinishedCode || deepSeekDone;
              const requiredStableMs = deepSeekDone
                ? (completeCode && !unclosedCode ? 20 : 35)
                : hostKind === 'deepseek'
                  ? Math.max(adapter.fallbackStableMs || 250, 500)
                  : closedFence
                    ? 10
                    : explicitComplete
                      ? (completeCode && !unclosedCode ? 10 : Math.min(adapter.preferStableMs || 35, 25))
                      : googleCodeDone
                        ? 15
                        : geminiFinishedCode
                          ? Math.min(adapter.preferStableMs || 35, 25)
                          : unclosedCode
                            ? Math.min(adapter.fallbackStableMs || 120, 120)
                            : (sawStreaming && completeCode)
                              ? 15
                              : explicitDone
                                ? Math.min(adapter.preferStableMs || 35, 35)
                                : Math.min(adapter.fallbackStableMs || 65, 65);
              if (lastExtracted.text === candidate) {
                if (Date.now() - stableSince >= requiredStableMs) {
                  // Recheck attribution after attribute-only DOM updates.
                  if (extractAnswerFromMessage(last).text !== candidate) {
                    lastText = '';
                    lastChildCount = -1;
                    candidate = '';
                    continue;
                  }
                  return lastExtracted.text;
                }
                if (finalPassDone) break;
                const remaining = Math.max(4, requiredStableMs - (Date.now() - stableSince));
                await domWake.wait(Math.min(remaining, 20), remaining);
                continue;
              }
              candidate = lastExtracted.text;
              stableSince = Date.now();
              if (finalPassDone) break;
              await domWake.wait(requiredStableMs <= 40 ? requiredStableMs : 20, requiredStableMs);
              continue;
            }
            if (hasStopNow) sawCandidateStopButton = true;
            // A closed block can be followed by a correction while the turn
            // is still streaming. Wait for streaming to stop before using it.
            candidate = lastExtracted.text;
            stableSince = Date.now();
          }
        }

        if (finalPassDone) break;
        await domWake.wait(20);
      }
    } finally {
      domWake.disconnect();
    }

    const e = new Error(`Timed out waiting for ${adapter.name} answer.`);
    e.retryable = false;
    e.awaitingReply = true;
    throw e;
  };

  // Recovery never sends input. The worker compares consecutive snapshots
  // for stability and allows a longer wait once the tagged prompt appears.
  const readRecoveredAnswer = (prompt) => {
    const bubble = getUserMessages().at(-1);
    const expected = normCompact(prompt);
    if (!expected || !bubble?.isConnected || normCompact(bubble.innerText || bubble.textContent) !== expected) {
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
    const state = reply.closest('[data-talvt-turn-state]')?.getAttribute('data-talvt-turn-state')?.toLowerCase();
    if (FAILURE_TURN_STATES.has(state)) {
      return { matched: true, failed: true, error: `${getAdapter().name} generation ${state}.`, rateLimited: false };
    }
    const extracted = extractAnswerFromMessage(reply);
    const { text, fromCodeBlock } = extracted;
    if (getHostKind() === 'google-ai' && isGoogleWebResultsFallback(reply, extracted)) {
      return { matched: true, failed: true, error: 'Google AI returned web results without an answer.', rateLimited: false };
    }
    if (!fromCodeBlock && text && text.length < 240) {
      const compact = text.replace(/\s+/g, ' ').trim();
      if ((getHostKind() === 'deepseek' && DEEPSEEK_INLINE_RATE_LIMIT_RE.test(compact)) || ERROR_BANNER_RE.test(compact)) {
        return { matched: true, failed: true, error: compact, rateLimited: RATE_LIMIT_ERR_RE.test(compact) || DEEPSEEK_INLINE_RATE_LIMIT_RE.test(compact) };
      }
    }
    if (!text || hasUnclosedCodeFence(text, fromCodeBlock) || isPlaceholderOnly(text, fromCodeBlock)) return pending;
    return { matched: true, answer: text };
  };

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (RUNTIME_ID && sender && sender.id && sender.id !== RUNTIME_ID) return;
    if (!msg || !msg.type) return;

    if (msg.type === 'PING_CHATGPT' || msg.type === 'PING_AI') {
      sendResponse({
        ok: true,
        hasComposer: !!getComposer(),
        provider: getHostKind(),
        providerName: getAdapter().name,
        url: location.href
      });
      return;
    }

    if (msg.type === 'STOP_CHATGPT' || msg.type === 'STOP_AI') {
      // A delayed stop must not interrupt a different request in this tab.
      if (msg.pairToken && msg.pairToken !== activePairToken) {
        sendResponse({ ok: false });
        return;
      }
      activePairToken = null;
      const stopReqId = ++activeRequestId;
      pendingRequestState = null;
      if (!ownsActiveStream) {
        sendResponse({ ok: true });
        return;
      }
      stopActiveStream(2500, stopReqId)
        .then((stopped) => {
          if (stopReqId === activeRequestId && (stopped || !getStopButton())) ownsActiveStream = false;
          sendResponse({ ok: true });
        })
        .catch(() => {
          if (stopReqId === activeRequestId && !getStopButton()) ownsActiveStream = false;
          sendResponse({ ok: false, error: 'Could not stop AI response.' });
        });
      return true;
    }

    if (msg.type === 'READ_RECOVERED_ANSWER') {
      sendResponse(readRecoveredAnswer(msg.prompt));
      return;
    }

    if (msg.type === 'GET_ENTER_TARGET') {
      if (msg.requestId != null && msg.requestId !== activeRequestId) {
        sendResponse({ ok: false, cancelled: true, error: 'Cancelled by a newer question.' });
        return;
      }
      const pending = pendingRequestState && (msg.requestId == null || pendingRequestState.requestId === msg.requestId)
        ? pendingRequestState
        : null;
      if (!pending) {
        sendResponse({ ok: false, error: 'The AI input changed before sending. Check the draft and retry.' });
        return;
      }
      let composer = pending?.composer?.isConnected ? pending.composer : null;
      if (!composer || !isVisible(composer)) {
        const fallback = getComposer();
        if (!fallback || (pending && isComposerEmpty(fallback))) {
          sendResponse({ ok: false, error: `${getAdapter().name} input box refreshed before sending.` });
          return;
        }
        composer = fallback;
      }
      if (getComposerText(composer) !== pending.composerText || !pending.composerText.trim() ||
          (pending.snap && getConversationKey(location.href, getHostKind()) !== getConversationKey(pending.snap.beforeUrl, getHostKind()))) {
        sendResponse({ ok: false, error: 'The AI input changed before sending. Check the draft and retry.' });
        return;
      }
      composer.focus();
      ownsActiveStream = true;
      const r = composer.getBoundingClientRect();
      sendResponse({ ok: true, x: r.left + r.width / 2, y: r.top + r.height / 2 });
      return;
    }

    if (msg.type === 'ASK_CHATGPT' || msg.type === 'ASK_AI') {
      activePairToken = msg.pairToken || null;
      const requestId = ++activeRequestId;
      pendingRequestState = null;
      (async () => {
        if (getStopButton()) {
          if (!ownsActiveStream) {
            const waitWake = createDomWake(60);
            try {
              const deadline = Date.now() + 2500;
              while (getStopButton() && Date.now() < deadline) {
                checkNotCancelled(requestId);
                await waitWake.wait(60);
              }
            } finally {
              waitWake.disconnect();
            }
            checkNotCancelled(requestId);
            if (getStopButton()) {
              throw new Error(`${getAdapter().name} is already replying. Wait for it to finish; Auto will continue when ready.`);
            }
          } else {
            const stopped = await stopActiveStream(2500, requestId);
            checkNotCancelled(requestId);
            if (!stopped) {
              const e = new Error(`${getAdapter().name} is still stopping the previous reply.`);
              e.retryable = true;
              throw e;
            }
          }
        }
        ownsActiveStream = false;
        checkNotCancelled(requestId);

        // Wait up to 5s on Google AI Mode (3.5s on other chat UIs) for composer to mount/animate after Q1->Q2 transitions.
        const composer = await waitForComposer(getHostKind() === 'google-ai' ? 5000 : 3500, requestId);
        if (!composer) {
          const e = new Error(`${getAdapter().name} input box not found — click the tab or sign in.`);
          e.retryable = true;
          throw e;
        }

        checkNotCancelled(requestId);
        const snap = captureSnapshot();
        if (getHostKind() === 'google-ai') {
          snap.prompt = normCompact(msg.prompt);
          snap.previousCode = snap.beforeLastEl?.querySelector('pre');
        }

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
          const e = new Error(`Could not enter prompt into ${getAdapter().name} input box.`);
          e.retryable = true;
          throw e;
        }

        // A successful Enter on this exact Google composer lets us avoid
        // waiting for a missing button again. Still prefer a mounted button.
        let sendBtn = null;
        const waitSendStart = Date.now();
        const waitSendLimit = getHostKind() === 'google-ai' ? (googleEnterComposers.has(activeComposer) ? 0 : 180) : 450;
        const sendWake = createDomWake(25);
        try {
          while (Date.now() - waitSendStart < waitSendLimit) {
            checkNotCancelled(requestId);
            sendBtn = getSendButton(activeComposer);
            if (sendBtn) break;
            await sendWake.wait(25);
          }
          if (!sendBtn) sendBtn = getSendButton(activeComposer);
        } finally {
          sendWake.disconnect();
        }

        checkNotCancelled(requestId);
        if (!activeComposer.isConnected) {
          const e = new Error(`${getAdapter().name} input box refreshed before sending.`);
          e.retryable = true;
          throw e;
        }
        if (getStopButton() && !ownsActiveStream) {
          throw new Error(`${getAdapter().name} is already replying. Wait for it to finish; Auto will continue when ready.`);
        }

        // Send controls may mount late. A user edit or navigation during
        // that wait must never be sent as the quiz prompt.
        const composerText = getComposerText(activeComposer);
        if (!composerText.trim() || normCompact(composerText) !== normCompact(msg.prompt) ||
            getConversationKey(location.href, getHostKind()) !== getConversationKey(snap.beforeUrl, getHostKind())) {
          throw new Error('The AI draft or conversation changed before sending. Check the chat and retry.');
        }
        let didSend = false;
        if (sendBtn) {
          ownsActiveStream = true;
          sendBtn.click();
          didSend = await confirmSent(activeComposer, snap, 900, requestId);
          checkNotCancelled(requestId);
          if (!didSend && activeComposer.isConnected && !isComposerEmpty(activeComposer)) {
            const retrySendBtn = getSendButton(activeComposer);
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
          ownsActiveStream = false;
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
          throw new Error('Could not confirm the AI prompt was sent. Check the AI chat before retrying.');
        }

        const answer = await waitForNewAnswer(snap, requestId, msg.timeoutMs || 45000);
        checkNotCancelled(requestId);
        ownsActiveStream = false;
        sendResponse({ ok: true, answer });
      })().catch((err) => {
        if (requestId === activeRequestId && !getStopButton()) ownsActiveStream = false;
        sendResponse({
          ok: false,
          error: String((err && err.message) || err),
          retryable: !!err?.retryable,
          awaitingReply: !!err?.awaitingReply,
          rateLimited: !!err?.rateLimited,
          cancelled: !!err?.cancelled
        });
      });
      return true;
    }

    if (msg.type === 'WAIT_CHATGPT_ANSWER' || msg.type === 'WAIT_AI_ANSWER') {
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
          beforeLastUserId: { key: '', explicitId: '' },
          beforeLastUserText: '',
          beforeAlertTexts: getVisibleAlertTexts(),
          beforeDeepSeekErrorCounts: getDeepSeekInlineRateLimitCounts(),
          beforeUrl: location.href
        };
      }
      (async () => {
        let enterConfirmed = false;
        const comp = (pendingComposer && pendingComposer.isConnected) ? pendingComposer : getComposer();
        if (comp) {
          const alreadySent = await confirmSent(comp, snap, 450, requestId);
          checkNotCancelled(requestId);
          enterConfirmed = alreadySent && comp === pendingComposer;
          if (!alreadySent && !isComposerEmpty(comp)) {
            if (comp !== pendingComposer || !comp.isConnected || getComposerText(comp) !== pendingText) {
              throw Object.assign(new Error('AI draft changed after Enter.'), { awaitingReply: true });
            }
            const btn = getSendButton(comp);
            if (btn) {
              ownsActiveStream = true;
              btn.click();
              await confirmSent(comp, snap, 800, requestId);
              checkNotCancelled(requestId);
            }
          }
        }
        const answer = await waitForNewAnswer(snap, requestId, msg.timeoutMs || 45000);
        if (enterConfirmed && pendingComposer?.isConnected && getHostKind() === 'google-ai' &&
            requestId === activeRequestId && isComposerEmpty(pendingComposer)) {
          googleEnterComposers.add(pendingComposer);
        }
        return answer;
      })()
        .then((answer) => {
          checkNotCancelled(requestId);
          ownsActiveStream = false;
          sendResponse({ ok: true, answer });
        })
        .catch((err) => {
          if (requestId === activeRequestId && !getStopButton()) ownsActiveStream = false;
          sendResponse({
            ok: false,
            error: String((err && err.message) || err),
            retryable: !!err?.retryable,
            awaitingReply: !!err?.awaitingReply,
            rateLimited: !!err?.rateLimited,
            cancelled: !!err?.cancelled
          });
        });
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
      if (RUNTIME_ID && window.__g3qAiContentRuntimeId !== RUNTIME_ID) return true;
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
