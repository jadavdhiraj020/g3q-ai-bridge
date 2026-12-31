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
  const STOP_EXCLUDE_RE = /(?:read|aloud|audio|voice|dictat|record|shar|screen|playback|video|camera|mic)/i;
  const SEND_EXCLUDE_RE = /(?:stop|voice|dictat|mic\b|microphone|audio|feedback|share|copy|resend|regenerate|upload|attach|file|add\s+files|plus|search\s+the\s+web|deep\s*think|think\b|reason|canvas|model|tools|image|clear|delete|close|cancel|menu|more|settings|focus|research|sources?|live\b|speak|lens)/i;

  const ERROR_BANNER_RE = /(?:you(?:['’]ve| have) (?:reached|hit|exceeded) (?:your |the )?(?:\w+ ){0,4}limit\b|something went wrong|error in body stream|network error|there was an error generating|you've reached your (?:usage |daily |plan |free |plus |pro )?limit|usage limit reached|too many requests|rate limit|connection lost|failed to generate|unable to generate|request timed out|temporarily unavailable|quota exceeded|server is busy|service is currently unavailable|try again later)/i;
  const ALERT_BANNER_SEL = '[role="alert"], [role="alertdialog"], [data-testid*="error" i], [data-testid*="toast" i], [class*="error-banner" i], [class*="rate-limit" i], .ds-toast, .ant-message-error';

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
    '[data-testid*="screen-reader"]',
    '[data-code-block-controls="true"]',
    '[hidden]',
    '[data-citation]',
    '[data-testid*="thinking" i]',
    '[data-testid*="thought" i]',
    '[data-testid*="reasoning"]',
    '[data-testid*="citation"]',
    '[data-markdown-copy="exclude"]',
    'details:not([open])'
  ].join(', ');

  const TERMINAL_TURN_STATES = new Set(['complete', 'completed', 'error', 'failed', 'stopped', 'cancelled', 'canceled', 'aborted', 'done', 'finished', 'idle']);
  const GENERIC_ROOT_IDS = new Set(['root', 'app', '__next', 'main', 'content', 'rcnt', 'center_col', 'rso', 'botstuff', 'rhs', 'search', 'wrapper', 'page', 'chat', 'messages', 'thread', 'conversation']);

  const queryAllDeep = (root, selector, forceShadow = false) => {
    let found = [];
    try {
      found = [...root.querySelectorAll(selector)];
    } catch {}
    // Traverse open Shadow DOMs if present (used by some Google AI Mode / web-component chat widgets)
    const walkShadow = (node) => {
      if (!node || !node.querySelectorAll) return;
      const all = node.querySelectorAll('*');
      for (let i = 0; i < all.length; i++) {
        const sr = all[i].shadowRoot;
        if (!sr) continue;
        try {
          found.push(...sr.querySelectorAll(selector));
        } catch {}
        walkShadow(sr);
      }
    };
    if (!found.length || forceShadow) walkShadow(root);
    return found;
  };

  const BLOCK_SELECTOR = 'p, div, li, tr, blockquote, pre, h1, h2, h3, h4, h5, h6, ul, ol, table, tbody, thead, section, article';

  const PLACEHOLDER_RE = /^(?:thinking|searching|analyzing|analysing|generating|loading|reasoning|working|planning|looking\s+up|reading|browsing|compiling|fetching|synthesizing|drafting|creating)\b/i;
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
        '[data-subtree*="aimf"]',
        '[data-subtree*="source"]',
        '[role="list"][aria-label*="source" i]',
        '[data-source-card]',
        '[data-citation]',
        '[data-attrid="related_questions"]',
        '[data-attrid*="disclaimer" i]',
        '[data-attrid*="feedback" i]',
        '[data-xid*="copy" i]',
        '[class*="code-header" i]',
        '[class*="code-footer" i]',
        '.related-question-pair',
        '.source-card',
        '.citation-pill',
        'sup:has(a, button, [role="button"], [data-citation], [data-attrid*="source" i], [class*="citation" i], [class*="source" i])',
        'sup.citation',
        'sup[data-citation]',
        'cite',
        'form'
      ].join(', '),
      proseNoiseLineRe: /^(?:show\s+more|show\s+less|view\s+all|see\s+more|read\s+more|copy(?:\s+code|\s+response|\s+link)?|good\s+response|bad\s+response|positive\s+feedback|negative\s+feedback|thank\s+you\s+for\s+your\s+feedback|export(?:\s+to\s+docs)?|share|sources?(?:\s*:.*)?|all\s+sources|\d+\s+sites?|learn\s+more|use\s+code\s+with\s+caution\.?|ai\s+(?:responses?|mode|overview)\s+(?:may\s+include|can\s+make)\s+mistakes.*|ai\s+overview|check\s+important\s+info.*|generative\s+ai\s+is\s+experimental.*|this\s+is\s+for\s+informational\s+purposes.*|ask\s+a\s+follow[- ]?up|dive\s+deeper|would\s+you\s+like\s+to\s+know\s+more\??)$/i,
      headingPrefixRe: /^(?:AI\s*(?:Mode|Overview)\s*:?\s*|Thinking\.{0,3}\s*|Searching\.{0,3}\s*)/i,
      preferStableMs: 95,
      fallbackStableMs: 300,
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
        'div[role="button"]:has(svg rect)'
      ].join(', '),
      userMsgSel: [
        '.fbb737a4',
        '[data-role="user"]',
        '[data-message-author-role="user"]',
        '.ds-message--user'
      ].join(', '),
      assistantMsgSel: [
        '.ds-markdown',
        '.ds-markdown--block',
        '[data-role="assistant"] .ds-markdown',
        '[data-message-author-role="assistant"]'
      ].join(', '),
      skipChromeSel: [
        BASE_SKIP_CHROME_SEL,
        '.ds-think-content',
        '.ds-think',
        '.ds-think-drawer',
        '.ds-think-header',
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
        '.ds-flex[data-testid*="think" i]',
        '.md-code-block-banner',
        '.md-code-block-action',
        '[class*="code-block-banner" i]',
        '[class*="code-block-infostring" i]',
        '.ds-markdown-cite'
      ].join(', '),
      headingPrefixRe: /^(?:DeepSeek\s*:?\s*)/i,
      preferStableMs: 80,
      fallbackStableMs: 220,
      filterAssistantNodes(nodes) {
        const composer = getComposer();
        return nodes.filter((el) => {
          if (!el || !el.isConnected) return false;
          if (composer && (el === composer || el.contains(composer) || composer.contains(el))) return false;
          if (el.closest('.ds-think-content, .ds-think, .ds-think-drawer, .ds-reasoning-content, [class*="ds-think" i], [class*="think-content" i], [class*="think-box" i], [class*="think-drawer" i], [class*="think-block" i], [class*="thinking-content" i], [class*="thinking-process" i], [class*="reasoning-content" i], [class*="reasoning-block" i], details, [data-role="user"], [data-message-author-role="user"], .ds-message--user')) {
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
        '.font-claude-response[data-is-streaming]',
        '[data-testid="assistant-message"][data-is-streaming]',
        '[data-message-author-role="assistant"]'
      ].join(', '),
      skipChromeSel: [
        BASE_SKIP_CHROME_SEL,
        '[data-testid*="thinking" i]',
        '[class*="thinking-content" i]',
        '[class*="thought" i]',
        '[class*="code-block__header" i]',
        '[data-testid*="artifact" i]',
        '[class*="artifact" i]',
        '[class*="citation" i]',
        '[class*="source" i]',
        '[data-testid*="citation" i]',
        'sup:has(a, button, [role="button"], [data-citation])',
        'details'
      ].join(', '),
      headingPrefixRe: /^(?:Claude\s*:?\s*)/i,
      preferStableMs: 80,
      fallbackStableMs: 220,
      filterAssistantNodes(nodes) {
        return nodes.filter((el) => {
          if (!el || !el.isConnected) return false;
          if (el.closest('[data-testid="user-message"], [data-message-author-role="user"]')) return false;
          if (el.closest('[data-testid*="thinking" i], details')) return false;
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
        'button[aria-label*="Send" i]',
        'button[mattooltip*="Send" i]',
        'button[type="submit"]'
      ].join(', '),
      stopSel: [
        'button[aria-label*="Stop response" i]',
        'button[aria-label*="Stop" i]',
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
        'model-thoughts',
        '.thoughts-container',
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
        '.thoughts-content, .thought-content, .thinking-content, .thoughts-container',
        'sources-carousel',
        'sources-carousel-inline',
        'source-inline-chip',
        '.sources-list',
        '.response-footer',
        '.disclaimer-container'
      ].join(', '),
      headingPrefixRe: /^(?:Gemini\s*:?\s*|Show\s+thinking\s*)/i,
      preferStableMs: 80,
      fallbackStableMs: 220,
      filterAssistantNodes(nodes) {
        return nodes.filter((el) => {
          if (!el || !el.isConnected) return false;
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
        'a.citation',
        '[data-testid*="source" i]',
        '[class*="source-card" i]',
        '[class*="source-pill" i]',
        '[class*="citation" i]',
        'sup:has(a, button, [role="button"], [data-citation], [data-attrid*="source" i], [class*="citation" i], [class*="source" i])',
        'sup.citation',
        'sup[data-citation]'
      ].join(', '),
      proseNoiseLineRe: /^(?:sources?(?:\s*:.*)?|related|follow[- ]?ups?|ask\s+follow[- ]?up|show\s+more|show\s+less|view\s+all|see\s+more|read\s+more|copy(?:\s+code|\s+response)?|\d+\s+sites?|use\s+code\s+with\s+caution\.?|would\s+you\s+like\s+to\s+know\s+more\??)$/i,
      headingPrefixRe: /^(?:Answer\s*:?\s*|Perplexity\s*:?\s*)/i,
      preferStableMs: 85,
      fallbackStableMs: 230,
      filterAssistantNodes(nodes) {
        return nodes.filter((el) => {
          if (!el || !el.isConnected) return false;
          if (el.closest('header, nav, aside, [data-testid*="source" i], [data-testid*="related" i]')) return false;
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
        '[class*="thought" i]',
        '[class*="thinking" i]',
        '[class*="reasoning" i]',
        '[class*="citation" i]',
        '[class*="source-card" i]',
        'sup'
      ].join(', '),
      headingPrefixRe: /^(?:Assistant\s*:?\s*|Answer\s*:?\s*|ChatGPT\s*said\s*:\s*)/i,
      preferStableMs: 160,
      fallbackStableMs: 380,
      filterAssistantNodes(nodes) {
        const composer = getComposer();
        return nodes.filter((el) => {
          if (!el || !el.isConnected) return false;
          if (composer && (el === composer || el.contains(composer) || composer.contains(el))) return false;
          if (el.closest('header, nav, aside, footer, form, details, [data-message-author-role="user"], [data-conversation-role="user"], [data-role="user"], [data-testid*="user-message" i], [class*="user-message" i], [class*="user_message" i]')) return false;
          if (!normCompact(el.textContent || '')) return false;
          return true;
        });
      },
      dedupeMode: 'outermost'
    }
  };

  let cachedStopBtn = null;
  let activeRequestId = 0;
  let pendingRequestState = null;

  const getAdapter = () => ADAPTERS[getHostKind()] || ADAPTERS.generic;

  const STOP_ACTION_EXCLUDE_RE = /(?:read|aloud|audio|voice|dictat|record|shar|screen|playback|video|camera|mic|copy|regen|retry|like|dislike|thumb|sidebar|new\s*chat|attach|upload|think|search|menu|more|model|edit)/i;
  const isRealStopButton = (btn, scope = null) => {
    if (!isVisible(btn)) return false;
    if (btn.disabled || btn.getAttribute('aria-disabled') === 'true') return false;
    const r = btn.getBoundingClientRect();
    if (r.width <= 2 || r.height <= 2) return false;
    const meta = `${btn.getAttribute('aria-label') || ''} ${btn.getAttribute('data-testid') || ''} ${btn.getAttribute('data-xid') || ''} ${(btn.textContent || '').trim()}`;
    if (STOP_ACTION_EXCLUDE_RE.test(meta) || STOP_EXCLUDE_RE.test(meta)) return false;
    // Require explicit stop metadata unless inside the active composer bar (protects DeepSeek's :has(svg rect))
    if (!/\b(?:stop|cancel|pause|abort)\b/i.test(meta) && (!scope || !scope.contains(btn))) return false;
    return true;
  };

  const isReadySendButton = (btn) => {
    if (!isVisible(btn) || btn.disabled || btn.getAttribute('aria-disabled') === 'true') return false;
    const testid = btn.getAttribute('data-testid') || '';
    const aria = btn.getAttribute('aria-label') || '';
    const title = btn.getAttribute('title') || btn.getAttribute('mattooltip') || '';
    const xid = btn.getAttribute('data-xid') || '';
    if (testid === 'send-button' || testid === 'composer-submit-button') return true;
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
    const scope = getComposerScope(composer);
    const isDeepSeekIconSend = (b) => (
      getHostKind() === 'deepseek' &&
      b.getAttribute('role') === 'button' &&
      b.getAttribute('aria-disabled') === 'false' &&
      !!b.querySelector('svg')
    );
    if (scope) {
      const allMatches = [...scope.querySelectorAll(adapter.sendSel)].filter((b) => {
        const meta = `${b.getAttribute('aria-label') || ''} ${b.getAttribute('title') || ''} ${b.getAttribute('mattooltip') || ''} ${b.getAttribute('data-testid') || ''} ${b.getAttribute('data-xid') || ''} ${(b.textContent || '').trim()}`;
        const testid = b.getAttribute('data-testid') || '';
        if (testid === 'send-button' || testid === 'composer-submit-button') return true;
        if (isDeepSeekIconSend(b)) return !SEND_EXCLUDE_RE.test(meta) && !/^\s*search\s*$/i.test(meta);
        if (b.tagName !== 'BUTTON' && !/(?:send|submit|ask|go)/i.test(meta)) return false;
        return !SEND_EXCLUDE_RE.test(meta);
      });
      // DeepSeek icon-only action bar: pick the rightmost/last enabled non-excluded icon button (Send is always trailing!).
      if (getHostKind() === 'deepseek') {
        const dsReady = allMatches.filter((b) => isDeepSeekIconSend(b) && isReadySendButton(b));
        if (dsReady.length) {
          dsReady.sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right);
          return dsReady[0];
        }
      }
      // Priority 1: explicit send/submit buttons; Priority 2: generic type="submit" / DeepSeek trailing icon
      const explicit = allMatches.filter((b) => b.getAttribute('type') !== 'submit' || /(?:send|submit|ask)/i.test(`${b.getAttribute('aria-label') || ''} ${b.getAttribute('data-testid') || ''}`));
      const readyExplicit = explicit.find(isReadySendButton);
      if (readyExplicit) return readyExplicit;
      const readyFallback = allMatches.find(isReadySendButton);
      if (readyFallback) return readyFallback;
      if (explicit.some(isVisible)) return null;
    }
    const fallbackRoot = composer?.getRootNode?.() || document;
    return [...fallbackRoot.querySelectorAll('button[data-testid="send-button"], button[data-testid="composer-submit-button"], button[aria-label*="Send prompt" i], button[aria-label*="Send message" i], button[aria-label*="Submit" i][data-xid]')]
      .find(isReadySendButton) || null;
  };

  const getStopButton = (scopeHint = null) => {
    const adapter = getAdapter();
    if (cachedStopBtn?.isConnected && cachedStopBtn.matches(adapter.stopSel)) {
      const scope = scopeHint || (getHostKind() === 'deepseek' ? getComposerScope(getComposer()) : null);
      if (isRealStopButton(cachedStopBtn, scope)) return cachedStopBtn;
    }
    const allStops = document.querySelectorAll(adapter.stopSel);
    if (!allStops.length) {
      cachedStopBtn = null;
      return null;
    }
    const scope = scopeHint || getComposerScope(getComposer());
    cachedStopBtn = [...allStops].find((b) => isRealStopButton(b, scope)) || null;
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
    const nodes = [...document.querySelectorAll(adapter.userMsgSel)].filter((el) => el && el.isConnected);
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

  const getMessageIdentity = (el) => {
    if (!el) return { key: '', explicitId: '' };
    const attrs = ['data-dil-message-id', 'data-message-id', 'data-turn-key', 'data-transcript-key', 'data-hveid', 'data-ved', 'id'];
    for (const a of attrs) {
      const hit = el.hasAttribute && el.hasAttribute(a) ? el : el.closest?.(`[${a}]`);
      const v = hit && hit.getAttribute(a);
      if (!v) continue;
      if (a === 'id' && GENERIC_ROOT_IDS.has(String(v).toLowerCase())) continue;
      return { key: `${a}:${v}`, explicitId: a === 'data-dil-message-id' || a === 'data-message-id' ? v : '' };
    }
    return { key: '', explicitId: '' };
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
    return false;
  };

  const FAILURE_TURN_STATES = new Set(['error', 'failed', 'stopped', 'cancelled', 'canceled', 'aborted']);
  const NON_RETRYABLE_ERR_RE = /(?:reached|hit|exceeded)\s+(?:your\s+|the\s+)?(?:\w+\s+){0,4}(?:limit|cap)\b|usage\s+limit\s+reached|quota\s+exceeded|verify\s+you\s+are\s+human|session\s+(?:has\s+)?expired|log\s*in\s+to\s+continue|sign\s+in\s+to\s+continue/i;
  const hasExplicitCompleteState = (el) => {
    if (!el) return false;
    const turn = el.closest?.('[data-talvt-turn-state]');
    const turnSt = turn ? String(turn.getAttribute('data-talvt-turn-state') || '').toLowerCase() : '';
    if (turnSt && !FAILURE_TURN_STATES.has(turnSt) && TERMINAL_TURN_STATES.has(turnSt)) return true;
    if (el.getAttribute('data-is-streaming') === 'false' || el.closest?.('[data-is-streaming="false"]')) return true;
    if (el.getAttribute('data-streaming') === 'false') return true;
    const st = String(el.getAttribute('data-status') || '').toLowerCase();
    return st === 'completed' || st === 'complete' || st === 'done';
  };

  const hasCompleteCodeFence = (text, fromCodeBlock) => {
    if (fromCodeBlock) return true;
    const fences = text.match(/(?:^|\n)```/g);
    return !!fences && fences.length >= 2 && fences.length % 2 === 0;
  };
  const hasUnclosedCodeFence = (text, fromCodeBlock) => {
    if (fromCodeBlock) return false;
    const fences = text.match(/(?:^|\n)```/g);
    return !!fences && fences.length % 2 === 1;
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
      (PLACEHOLDER_RE.test(stripped) && stripped.length < 70) ||
      (THOUGHT_FOR_RE.test(stripped) && stripped.length < 90)
    );
  };

  const collectCleanText = (root, skipSel) => {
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
    const adapter = getAdapter();
    const skipSel = adapter.skipChromeSel || BASE_SKIP_CHROME_SEL;

    // 1. If the matched container itself is a <pre> or <code>
    if (el.tagName === 'PRE' || el.tagName === 'CODE') {
      const codeTarget = el.tagName === 'PRE' ? (el.querySelector('code') || el) : el;
      const t = stripInvisible(collectCleanText(codeTarget, skipSel)).trim();
      if (t) return { text: t, fromCodeBlock: true };
    }

    // 2. Scan backward for the last non-empty code block outside skipped chrome/thinking drawers.
    const codeNodes = el.querySelectorAll('pre code, [data-code-block-source="true"] code, [data-code-block="true"] code, [data-code-block-source="true"], pre');
    for (let i = codeNodes.length - 1; i >= 0; i--) {
      const node = codeNodes[i];
      if (node.closest(skipSel)) continue;
      // If we hit a <pre> that contains a <code> we already checked, skip duplicate empty/same text check cleanly.
      if (node.tagName === 'PRE' && node.querySelector('code')) continue;
      const t = stripInvisible(collectCleanText(node, skipSel)).trim();
      if (t) return { text: t, fromCodeBlock: true };
    }

    // 3. Fallback to clean prose extraction (preserving newlines, skipping citations/sources/thinking).
    let prose = stripHeadingPrefix(collectCleanText(el, skipSel));
    const noiseLineRe = adapter.proseNoiseLineRe || /^(?:use\s+code\s+with\s+caution\.?|ai\s+(?:responses?|mode|overview)\s+(?:may\s+include|can\s+make)\s+mistakes.*|check\s+important\s+info.*|show\s+more|read\s+more|ask\s+a\s+follow[- ]?up|would\s+you\s+like\s+to\s+know\s+more\??|\d+\s+sites?|sources?|references?)$/i;
    const inlineNoiseRe = /(?:^|[.!?•·|]\s*|\s{2,})(?:use\s+code\s+with\s+caution\.?|ai\s+(?:responses?|mode|overview)\s+(?:may\s+include|can\s+make)\s+mistakes\.?|ai\s+can\s+make\s+mistakes[^.]*\.?|generative\s+ai\s+is\s+experimental\.?|this\s+is\s+for\s+informational\s+purposes(?:\s+only)?\.?|would\s+you\s+like\s+to\s+know\s+more\??|ask\s+a\s+follow[- ]?up|dive\s+deeper|copy\s+(?:code|response)|\d+\s+sites?|show\s+more|show\s+less|view\s+all|see\s+more|read\s+more|learn\s+more)\s*$/i;
    if (prose) {
      prose = prose
        .split(/\r?\n/)
        .map((line) => {
          let s = line;
          let prev;
          do {
            prev = s;
            s = s.replace(inlineNoiseRe, '');
          } while (s !== prev);
          return s;
        })
        .filter((line) => {
          const t = line.trim();
          return !t || !noiseLineRe.test(t);
        })
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    }
    return { text: prose, fromCodeBlock: false };
  };

  const getVisibleAlertTexts = () => {
    const texts = new Set();
    const els = document.querySelectorAll(ALERT_BANNER_SEL);
    for (const el of els) {
      if (!isVisible(el)) continue;
      if (el.closest('pre, code, [data-code-block-source="true"], [data-code-block="true"]')) continue;
      const raw = normCompact(el.innerText || el.textContent || '');
      if (raw && raw.length < 300) texts.add(raw);
    }
    return texts;
  };

  const detectErrorBanner = (el, fromCodeBlock, beforeAlertTexts, extractedText = null) => {
    const alerts = getVisibleAlertTexts();
    for (const txt of alerts) {
      if ((!beforeAlertTexts || !beforeAlertTexts.has(txt)) && ERROR_BANNER_RE.test(txt)) {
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

  const insertPromptText = async (composer, text) => {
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
    while (Date.now() - started < timeoutMs) {
      if (requestId != null && requestId !== activeRequestId) return false;
      if (!getStopButton()) return true;
      await sleep(35);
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
      beforeLastText: beforeLastEl ? extractAnswerFromMessage(beforeLastEl).text : '',
      beforeUserCount: beforeUserMsgs.length,
      beforeLastUserEl,
      beforeLastUserId: getMessageIdentity(beforeLastUserEl),
      beforeAlertTexts: getVisibleAlertTexts(),
      beforeUrl: location.href
    };
  };

  const confirmSent = async (composer, snap, timeoutMs = 1100, requestId = null) => {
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
      if (assistMsgs.length > snap.beforeCount || isDifferentTurn(lastAssist, getMessageIdentity(lastAssist), snap.beforeLastEl, snap.beforeLastId)) {
        return true;
      }
      if (isComposerEmpty(composer)) {
        if (!emptySince) emptySince = Date.now();
        else if (Date.now() - emptySince >= 40) return true;
      } else {
        emptySince = 0;
      }
      await sleep(10);
    }
    return false;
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
    const obs = new MutationObserver((muts) => {
      if (!wakeFn) return;
      for (let i = 0; i < muts.length; i++) {
        const m = muts[i];
        if (m.type === 'attributes') {
          const v = m.target?.getAttribute?.(m.attributeName);
          if (v === 'complete' || v === 'false' || v === 'completed' || v === 'done' || v === 'finished' || v === 'idle' || (v === null && (m.attributeName === 'disabled' || m.attributeName === 'aria-disabled'))) {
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
      if (!throttle) throttle = setTimeout(flush, 8);
    });
    const root = document.body || document.documentElement;
    if (root) obs.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['data-is-streaming', 'data-streaming', 'data-talvt-turn-state', 'data-status', 'hidden', 'aria-hidden', 'disabled', 'aria-disabled'] });
    return {
      wait(ms = maxWaitMs) {
        return new Promise((resolve) => {
          wakeFn = resolve;
          timer = setTimeout(() => {
            if (wakeFn === resolve) wakeFn = null;
            timer = null;
            if (throttle) { clearTimeout(throttle); throttle = null; }
            resolve();
          }, ms);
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
    const started = Date.now();
    let candidate = '';
    let stableSince = 0;
    let lastRawSig = '';
    let lastSeenEl = null;
    let lastExtracted = { text: '', fromCodeBlock: false };
    let lastErrText = null;
    let sawStreaming = false;
    let lastPageErrCheckAt = 0;
    let lastCaptchaCheckAt = 0;
    let lastText = '';
    let lastChildCount = -1;
    let lastIsStreaming = null;
    const domWake = createDomWake(35);

    try {
      while (Date.now() - started < timeoutMs) {
        checkNotCancelled(requestId);

        const hasStopNow = !!getStopButton();
        const nowCheck = Date.now();
        // Non-retryable CAPTCHA / unusual-traffic check (Google /sorry/, reCAPTCHA, Cloudflare Turnstile)
        if (/^\/sorry(?:\/|$)/i.test(location.pathname) || (!hasStopNow && nowCheck - lastCaptchaCheckAt >= 500 && ((lastCaptchaCheckAt = nowCheck), document.querySelector('#captcha-form, #challenge-form, #cf-challenge-running, iframe[src*="recaptcha"], iframe[src*="challenges.cloudflare.com"]')))) {
          const e = new Error(`${adapter.name} asked for CAPTCHA / human verification. Solve it in the AI tab, then click Retry.`);
          e.retryable = false;
          throw e;
        }

        // Fast-fail on newly-appeared page-level error / rate-limit banners (throttled to 250ms)
        if (!hasStopNow && nowCheck - lastPageErrCheckAt >= 250) {
          lastPageErrCheckAt = nowCheck;
          const pageErr = detectErrorBanner(null, false, snap.beforeAlertTexts);
          if (pageErr) {
            const e = new Error(`${adapter.name} error: ${pageErr}`);
            e.retryable = true;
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
        const inPlaceChanged = !!last && hostKind === 'google-ai' && snap.beforeCount > 0 && last === snap.beforeLastEl && (() => {
          cachedCurExtract = extractAnswerFromMessage(last);
          return !!cachedCurExtract.text && normCompact(cachedCurExtract.text) !== normCompact(snap.beforeLastText);
        })();

        // Prevent re-reading the previous answer on follow-up sends in the same Google AI Mode thread.
        const needUserCheck = hostKind === 'google-ai' && snap.beforeUserCount > 0;
        let userMsgs = needUserCheck ? getUserMessages() : null;
        const lastUser = userMsgs ? (userMsgs[userMsgs.length - 1] || null) : null;
        const userAdvanced = !needUserCheck || userMsgs.length > snap.beforeUserCount || (!!snap.beforeLastUserEl && isDifferentTurn(lastUser, getMessageIdentity(lastUser), snap.beforeLastUserEl, snap.beforeLastUserId));

        const hasNewNode = (countGrew || nodeChanged || inPlaceChanged) && userAdvanced;

        if (hasNewNode && last) {
          if (last !== lastSeenEl) {
            lastSeenEl = last;
            lastRawSig = '';
            lastText = '';
            lastChildCount = -1;
            lastIsStreaming = null;
            candidate = '';
            stableSince = 0;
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

          // Never return the exact stale previous text from a reused/remounted node on follow-ups (allow identical answers on confirmed new turns).
          if (snap.beforeLastText && lastExtracted.text === snap.beforeLastText && (!(countGrew || (userMsgs ?? (userMsgs = getUserMessages())).length > snap.beforeUserCount) || last === snap.beforeLastEl || !isDifferentTurn(last, lastId, snap.beforeLastEl, snap.beforeLastId))) {
            await domWake.wait(35);
            continue;
          }

          if (lastErrText && !isStreaming) {
            const e = new Error(`${adapter.name} error: ${lastErrText}`);
            e.retryable = !NON_RETRYABLE_ERR_RE.test(lastErrText);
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
            if (!isStreaming) {
              const completeCode = hasCompleteCodeFence(lastExtracted.text, lastExtracted.fromCodeBlock);
              const unclosedCode = hasUnclosedCodeFence(lastExtracted.text, lastExtracted.fromCodeBlock);
              const explicitComplete = hasExplicitCompleteState(last);
              const explicitDone = explicitComplete || sawStreaming;
              const requiredStableMs = explicitComplete
                ? (completeCode && !unclosedCode ? 20 : Math.min(adapter.preferStableMs || 55, 40))
                : unclosedCode
                  ? (adapter.fallbackStableMs || 160)
                  : (sawStreaming && completeCode)
                    ? 40
                    : explicitDone
                      ? (adapter.preferStableMs || 55)
                      : (adapter.fallbackStableMs || 160);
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
                const remaining = Math.max(4, requiredStableMs - (Date.now() - stableSince));
                await domWake.wait(Math.min(remaining, requiredStableMs <= 60 ? requiredStableMs : 45));
                continue;
              }
              candidate = lastExtracted.text;
              stableSince = Date.now();
              await domWake.wait(requiredStableMs <= 60 ? requiredStableMs : 45);
              continue;
            }
            candidate = lastExtracted.text;
            stableSince = Date.now();
          }
        }

        await domWake.wait(45);
      }
    } finally {
      domWake.disconnect();
    }

    const e = new Error(`Timed out waiting for ${adapter.name} answer.`);
    e.retryable = true;
    throw e;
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
      const stopReqId = ++activeRequestId;
      pendingRequestState = null;
      stopActiveStream(2500, stopReqId)
        .then(() => sendResponse({ ok: true }))
        .catch(() => sendResponse({ ok: false, error: 'Could not stop AI response.' }));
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

    if (msg.type === 'ASK_CHATGPT' || msg.type === 'ASK_AI') {
      const requestId = ++activeRequestId;
      pendingRequestState = null;
      (async () => {
        if (msg.stopFirst || getStopButton()) {
          const stopped = await stopActiveStream(2500, requestId);
          checkNotCancelled(requestId);
          if (!stopped) {
            const e = new Error(`${getAdapter().name} is still stopping the previous reply.`);
            e.retryable = true;
            throw e;
          }
        }
        checkNotCancelled(requestId);

        // Wait up to 3.5s for composer to mount/animate after Q1->Q2 transition (especially Google AI Mode!)
        const composer = await waitForComposer(3500, requestId);
        if (!composer) {
          const e = new Error(`${getAdapter().name} input box not found — click the tab or sign in.`);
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
          const e = new Error(`Could not enter prompt into ${getAdapter().name} input box.`);
          e.retryable = true;
          throw e;
        }

        // Wait up to 400ms on Google AI Mode or 700ms on chat UIs before real-Enter handoff.
        let sendBtn = null;
        const waitSendStart = Date.now();
        const waitSendLimit = getHostKind() === 'google-ai' ? 400 : 700;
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

        const didSend = await confirmSent(activeComposer, snap, 1100, requestId);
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

    if (msg.type === 'WAIT_CHATGPT_ANSWER' || msg.type === 'WAIT_AI_ANSWER') {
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
          beforeLastText: beforeLastEl ? extractAnswerFromMessage(beforeLastEl).text : '',
          beforeUserCount,
          beforeLastUserEl: null,
          beforeLastUserId: { key: '', explicitId: '' },
          beforeAlertTexts: getVisibleAlertTexts(),
          beforeUrl: location.href
        };
      }
      waitForNewAnswer(snap, requestId, msg.timeoutMs || 45000)
        .then((answer) => {
          checkNotCancelled(requestId);
          sendResponse({ ok: true, answer });
        })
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
