/* Shared multi-provider AI registry and URL/permission helpers.
 * Loaded in background.js via importScripts, in popup.html via <script>,
 * and in ai-content.js as a content script.
 */
(function (root) {
  'use strict';

  const PROVIDERS = Object.freeze([
    Object.freeze({
      id: 'google-ai',
      label: 'Google AI Mode (Fast)',
      short: 'Google AI',
      launchUrl: 'https://www.google.com/search?udm=50',
      matchPatterns: Object.freeze([
        'https://www.google.com/search*',
        'https://google.com/search*',
        'https://www.google.co.in/search*',
        'https://google.co.in/search*'
      ]),
      builtIn: true,
      hostRegex: /^https:\/\/(?:www\.)?google\.(?:com|co\.in)\/search(?:[/?#]|$)/i
    }),
    Object.freeze({
      id: 'chatgpt',
      label: 'ChatGPT',
      short: 'ChatGPT',
      launchUrl: 'https://chatgpt.com/',
      matchPatterns: Object.freeze([
        'https://chatgpt.com/*',
        'https://chat.openai.com/*'
      ]),
      builtIn: true,
      useLegacyChatGptScript: true,
      hostRegex: /^https:\/\/(?:chatgpt\.com|chat\.openai\.com)(?:[/?#]|$)/i
    }),
    Object.freeze({
      id: 'deepseek',
      label: 'DeepSeek',
      short: 'DeepSeek',
      launchUrl: 'https://chat.deepseek.com/',
      matchPatterns: Object.freeze([
        'https://chat.deepseek.com/*'
      ]),
      builtIn: false,
      hostRegex: /^https:\/\/chat\.deepseek\.com(?:[/?#]|$)/i
    }),
    Object.freeze({
      id: 'claude',
      label: 'Claude',
      short: 'Claude',
      launchUrl: 'https://claude.ai/new',
      matchPatterns: Object.freeze([
        'https://claude.ai/*'
      ]),
      builtIn: false,
      hostRegex: /^https:\/\/claude\.ai(?:[/?#]|$)/i
    }),
    Object.freeze({
      id: 'gemini',
      label: 'Gemini',
      short: 'Gemini',
      launchUrl: 'https://gemini.google.com/app',
      matchPatterns: Object.freeze([
        'https://gemini.google.com/*'
      ]),
      builtIn: false,
      hostRegex: /^https:\/\/gemini\.google\.com(?:[/?#]|$)/i
    }),
    Object.freeze({
      id: 'perplexity',
      label: 'Perplexity',
      short: 'Perplexity',
      launchUrl: 'https://www.perplexity.ai/',
      matchPatterns: Object.freeze([
        'https://www.perplexity.ai/*',
        'https://perplexity.ai/*'
      ]),
      builtIn: false,
      hostRegex: /^https:\/\/(?:www\.)?perplexity\.ai(?:[/?#]|$)/i
    }),
    Object.freeze({
      id: 'custom',
      label: 'Custom AI URL…',
      short: 'Custom AI',
      launchUrl: '',
      matchPatterns: Object.freeze([]),
      builtIn: false,
      isCustom: true
    }),
    Object.freeze({
      id: 'clipboard',
      label: 'Clipboard / AI Sidebar',
      short: 'Clipboard',
      launchUrl: '',
      matchPatterns: Object.freeze([]),
      builtIn: true,
      isClipboard: true
    })
  ]);

  const PROVIDER_BY_ID = new Map(PROVIDERS.map((p) => [p.id, p]));
  const BLOCKED_SCHEME_RE = /^(?:javascript|chrome|chrome-extension|edge|about|file|data|blob|view-source|devtools|chrome-search|chrome-untrusted):/i;
  const EXPLICIT_SCHEME_RE = /^([a-z][a-z0-9+.-]*):/i;

  function getProvider(id) {
    if (typeof id !== 'string') return null;
    const key = id.trim().toLowerCase();
    return PROVIDER_BY_ID.get(key) || null;
  }

  function normalizeCustomUrl(raw) {
    const trimmed = String(raw ?? '').trim();
    if (!trimmed) {
      return { ok: false, url: '', origin: '', matchPattern: '', error: 'Enter a website URL.' };
    }
    if (/[\r\n\t\0]/.test(trimmed) || /\s/.test(trimmed)) {
      return { ok: false, url: '', origin: '', matchPattern: '', error: 'URL must not contain spaces or control characters.' };
    }
    if (trimmed.startsWith('//')) {
      return { ok: false, url: '', origin: '', matchPattern: '', error: 'Use a full https:// URL.' };
    }
    if (BLOCKED_SCHEME_RE.test(trimmed)) {
      return { ok: false, url: '', origin: '', matchPattern: '', error: 'This URL scheme is not allowed.' };
    }

    let candidate = trimmed;
    const schemeMatch = trimmed.match(EXPLICIT_SCHEME_RE);
    if (schemeMatch) {
      const scheme = schemeMatch[1].toLowerCase();
      if (scheme !== 'https' && scheme !== 'http') {
        return { ok: false, url: '', origin: '', matchPattern: '', error: 'Only http:// and https:// URLs are supported.' };
      }
    } else {
      if (!/^[a-z0-9.-]+(?::\d+)?(?:[/?#]|$)/i.test(trimmed)) {
        return { ok: false, url: '', origin: '', matchPattern: '', error: 'Enter a valid domain or https:// URL.' };
      }
      candidate = `https://${trimmed}`;
    }

    let parsed;
    try {
      parsed = new URL(candidate);
    } catch {
      return { ok: false, url: '', origin: '', matchPattern: '', error: 'Invalid URL format.' };
    }

    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return { ok: false, url: '', origin: '', matchPattern: '', error: 'Only http:// and https:// URLs are supported.' };
    }
    const hostname = (parsed.hostname || '').toLowerCase();
    if (hostname.includes('*') || hostname.split('.').includes('')) {
      return { ok: false, url: '', origin: '', matchPattern: '', error: 'Enter one specific website hostname.' };
    }
    const isLocalhost = hostname === 'localhost' || hostname === '127.0.0.1';
    const isIpv4 = /^(?:\d{1,3}\.){3}\d{1,3}$/.test(hostname);
    if (isIpv4) {
      if (!hostname.split('.').every((o) => Number(o) >= 0 && Number(o) <= 255) || hostname === '0.0.0.0' || hostname === '255.255.255.255') {
        return { ok: false, url: '', origin: '', matchPattern: '', error: 'Invalid IPv4 address.' };
      }
    }
    if (!isLocalhost && !isIpv4 && !hostname.includes('.') && !hostname.startsWith('[')) {
      return { ok: false, url: '', origin: '', matchPattern: '', error: 'Enter a valid domain name (for example, grok.com).' };
    }
    if (parsed.username || parsed.password) {
      return { ok: false, url: '', origin: '', matchPattern: '', error: 'URLs with embedded credentials are not allowed.' };
    }

    // Chrome MV3 match patterns reject IPv6 bracket hosts (including [::1])
    if (hostname.startsWith('[') && hostname.endsWith(']')) {
      return { ok: false, url: '', origin: '', matchPattern: '', error: 'Use a domain name or IPv4 address (e.g. 127.0.0.1) for custom AI URLs.' };
    }
    // Chrome match patterns ignore ports in host permissions, so use protocol + hostname + /*
    const matchPattern = `${parsed.protocol}//${hostname}/*`;
    return {
      ok: true,
      url: parsed.href,
      origin: parsed.origin,
      matchPattern,
      error: ''
    };
  }

  function getProviderMatchPatterns(providerId, customAiUrl) {
    const provider = getProvider(providerId);
    if (!provider || provider.isClipboard) return [];
    if (provider.isCustom) {
      const norm = normalizeCustomUrl(customAiUrl);
      return norm.ok ? [norm.matchPattern] : [];
    }
    return [...provider.matchPatterns];
  }

  function urlMatchesProvider(url, providerId, customAiUrl) {
    const rawUrl = String(url ?? '').trim();
    if (!rawUrl) return false;
    const provider = getProvider(providerId);
    if (!provider || provider.isClipboard) return false;

    if (provider.isCustom) {
      const norm = normalizeCustomUrl(customAiUrl);
      if (!norm.ok) return false;
      try {
        const target = new URL(rawUrl);
        return target.origin === norm.origin && !target.username && !target.password && /^https?:$/.test(target.protocol);
      } catch {
        return false;
      }
    }

    return Boolean(provider.hostRegex && provider.hostRegex.test(rawUrl));
  }

  function scoreTabForProvider(url, providerId, customAiUrl) {
    if (!urlMatchesProvider(url, providerId, customAiUrl)) return 0;
    const provider = getProvider(providerId);
    let parsed;
    try {
      parsed = new URL(String(url));
    } catch {
      return 1;
    }

    // Never select auth, login, share, or CAPTCHA /sorry/ pages for any provider
    if (/^\/(?:auth|login|logout|signin|signup|share|sorry)(?:\/|$)/i.test(parsed.pathname)) return 0;

    if (provider.id === 'google-ai') {
      const params = [parsed.searchParams];
      if (parsed.hash) params.push(new URL('?' + parsed.hash.slice(1), parsed).searchParams);
      // Never pick Google Images, Videos, News, Shopping, Books, Maps, or Flights tabs
      for (const source of params) {
        if (source.getAll('udm').some(value => ['2', '6', '7', '12', '28', '36', '39'].includes(value))) return 0;
        if (source.getAll('tbm').some(value => ['isch', 'vid', 'nws', 'shop', 'bks', 'lcl'].includes(value.toLowerCase()))) return 0;
      }

      const hasAiUdm = params.some((source) => source.getAll('udm').includes('50'));
      const hasAimParam = parsed.searchParams.has('aep') || parsed.searchParams.has('mstk') || parsed.searchParams.has('aim') || parsed.searchParams.has('csuir');
      if (hasAiUdm) {
        return parsed.searchParams.get('q') ? 100 : (hasAimParam ? 90 : 80);
      }
      if (hasAimParam) {
        return parsed.searchParams.get('q') ? 95 : 85;
      }
      // Regular Google web search tab — low fallback only when no AI Mode tab exists
      return parsed.searchParams.get('q') ? 20 : 10;
    }

    if (provider.id === 'chatgpt') {
      if (/^\/c\/[^/]+/.test(parsed.pathname)) return 80;
      if (parsed.hostname.toLowerCase() === 'chatgpt.com') return 60;
      return 50;
    }

    if (provider.id === 'custom') {
      const norm = normalizeCustomUrl(customAiUrl);
      if (norm.ok) {
        try {
          const expected = new URL(norm.url);
          if (parsed.origin === expected.origin) {
            if (parsed.pathname === expected.pathname) return 100;
            if (expected.pathname !== '/' && parsed.pathname.startsWith(expected.pathname.replace(/\/$/, '') + '/')) return 80;
            return 60;
          }
        } catch {
          // ignore
        }
      }
      return 40;
    }

    return 60;
  }

  root.G3QProviders = {
    PROVIDERS,
    getProvider,
    normalizeCustomUrl,
    getProviderMatchPatterns,
    urlMatchesProvider,
    scoreTabForProvider
  };
})(typeof self !== 'undefined' ? self : window);
