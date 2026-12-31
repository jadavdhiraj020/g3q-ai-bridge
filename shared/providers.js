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
  const HOST_PORT_RE = /^[a-z0-9.-]+:\d+(?:[/?#]|$)/i;
  const BARE_HOST_RE = /^[a-z0-9.-]+(?::\d+)?(?:[/?#]|$)/i;
  const LOCAL_LIKE_RE = /^(?:localhost|127(?:\.\d{1,3}){3}|10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}|[a-z0-9.-]+\.(?:local|localhost|lan))(?:[:/?#]|$)/i;
  const IPV4_RE = /^(?:\d{1,3}\.){3}\d{1,3}$/;
  const SLDS_RE = /^(?:co|com|org|net|edu|gov|ac|nic)\.[a-z]{2}$/i;
  const AUTH_PATH_RE = /(?:^|\/)(?:auth|oauth2?|sso|login|log-in|logout|log-out|signin|sign-in|sign_in|signup|sign-up|sign_up|share|shared|sorry|captcha)(?:\/|$)/i;
  const GOOGLE_BAD_UDM = new Set(['2', '6', '7', '12', '14', '18', '28', '36', '39', '48']);
  const GOOGLE_BAD_TBM = new Set(['isch', 'vid', 'nws', 'shop', 'bks', 'lcl']);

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
    const isHostPort = HOST_PORT_RE.test(trimmed);
    const schemeMatch = isHostPort ? null : trimmed.match(EXPLICIT_SCHEME_RE);
    if (schemeMatch) {
      const scheme = schemeMatch[1].toLowerCase();
      if (scheme !== 'https' && scheme !== 'http') {
        return { ok: false, url: '', origin: '', matchPattern: '', error: 'Only http:// and https:// URLs are supported.' };
      }
    } else {
      if (!BARE_HOST_RE.test(trimmed)) {
        return { ok: false, url: '', origin: '', matchPattern: '', error: 'Enter a valid domain or https:// URL.' };
      }
      candidate = `${LOCAL_LIKE_RE.test(trimmed) ? 'http' : 'https'}://${trimmed}`;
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
    const isIpv4 = IPV4_RE.test(hostname);
    if (isIpv4) {
      if (!hostname.split('.').every((o) => Number(o) >= 0 && Number(o) <= 255) || hostname === '0.0.0.0' || hostname === '255.255.255.255') {
        return { ok: false, url: '', origin: '', matchPattern: '', error: 'Invalid IPv4 address.' };
      }
    }
    if (!isLocalhost && !isIpv4 && !hostname.includes('.') && !hostname.startsWith('[')) {
      return { ok: false, url: '', origin: '', matchPattern: '', error: 'Enter a valid domain name (for example, grok.com).' };
    }
    if (parsed.port === '0') {
      return { ok: false, url: '', origin: '', matchPattern: '', error: 'Invalid port number.' };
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

  function isLocalOrIpHost(h) {
    return !h || h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.lan') || IPV4_RE.test(h);
  }

  function getCustomSiblingHost(hostname) {
    const h = String(hostname || '').toLowerCase();
    if (isLocalOrIpHost(h)) return '';
    if (h.startsWith('www.')) {
      const bare = h.slice(4);
      if (isLocalOrIpHost(bare) || bare.split('.').length < 2 || SLDS_RE.test(bare)) return '';
      return bare;
    }
    const labels = h.split('.');
    return (labels.length === 2 || (labels.length === 3 && SLDS_RE.test(`${labels[1]}.${labels[2]}`))) ? `www.${h}` : '';
  }

  const CUSTOM_PARSE_CACHE_MAX = 16;
  const _customParseCache = new Map();
  function getParsedCustomMeta(customAiUrl) {
    const key = String(customAiUrl ?? '');
    if (_customParseCache.has(key)) return _customParseCache.get(key);
    const norm = normalizeCustomUrl(key);
    let result = { ok: false };
    if (norm.ok) {
      try {
        const expected = new URL(norm.url);
        const stripSlash = (p) => (p.length > 1 ? p.replace(/\/+$/, '') : p);
        result = {
          ok: true,
          url: norm.url,
          origin: expected.origin,
          protocol: expected.protocol,
          port: expected.port,
          expectedPath: stripSlash(expected.pathname),
          altHost: getCustomSiblingHost(expected.hostname),
          matchPattern: norm.matchPattern
        };
      } catch {
        result = { ok: false };
      }
    }
    if (_customParseCache.size >= CUSTOM_PARSE_CACHE_MAX) {
      const oldestKey = _customParseCache.keys().next().value;
      _customParseCache.delete(oldestKey);
    }
    _customParseCache.set(key, result);
    return result;
  }

  function getProviderMatchPatterns(providerId, customAiUrl) {
    const provider = getProvider(providerId);
    if (!provider || provider.isClipboard) return [];
    if (provider.isCustom) {
      const meta = getParsedCustomMeta(customAiUrl);
      if (!meta.ok) return [];
      return meta.altHost ? [meta.matchPattern, `${meta.protocol}//${meta.altHost}/*`] : [meta.matchPattern];
    }
    return [...provider.matchPatterns];
  }

  function customHostMatches(target, meta) {
    if (!meta.ok || target.username || target.password || !/^https?:$/.test(target.protocol)) return false;
    if (target.origin === meta.origin) return true;
    return Boolean(meta.altHost && target.protocol === meta.protocol && target.port === meta.port && target.hostname.toLowerCase() === meta.altHost);
  }

  function urlMatchesProvider(url, providerId, customAiUrl) {
    const rawUrl = String(url ?? '').trim();
    if (!rawUrl) return false;
    const provider = getProvider(providerId);
    if (!provider || provider.isClipboard) return false;

    if (provider.isCustom) {
      const meta = getParsedCustomMeta(customAiUrl);
      if (!meta.ok) return false;
      try {
        return customHostMatches(new URL(rawUrl), meta);
      } catch {
        return false;
      }
    }

    return Boolean(provider.hostRegex && provider.hostRegex.test(rawUrl));
  }

  function scoreTabForProvider(url, providerId, customAiUrl) {
    const rawUrl = String(url ?? '').trim();
    if (!rawUrl) return 0;
    const provider = getProvider(providerId);
    if (!provider || provider.isClipboard) return 0;
    let parsed;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return provider.isCustom ? 0 : (provider.hostRegex && provider.hostRegex.test(rawUrl) ? 1 : 0);
    }
    let customMeta = null;
    if (provider.isCustom) {
      customMeta = getParsedCustomMeta(customAiUrl);
      if (!customHostMatches(parsed, customMeta)) return 0;
    } else if (!provider.hostRegex || !provider.hostRegex.test(rawUrl)) {
      return 0;
    }

    // Never select auth, login, share, or CAPTCHA /sorry/ pages (unless user explicitly saved that exact custom path)
    const cleanTargetPath = parsed.pathname.length > 1 ? parsed.pathname.replace(/\/+$/, '') : parsed.pathname;
    const isExactCustomPath = Boolean(customMeta && customMeta.ok && cleanTargetPath === customMeta.expectedPath);
    if (!isExactCustomPath && AUTH_PATH_RE.test(parsed.pathname)) return 0;

    if (provider.id === 'google-ai') {
      const params = [parsed.searchParams];
      if (parsed.hash) {
        const rawHash = parsed.hash.slice(1);
        const qIdx = rawHash.indexOf('?');
        const fragQuery = qIdx >= 0 ? rawHash.slice(qIdx + 1) : rawHash;
        params.push(typeof URLSearchParams === 'function' ? new URLSearchParams(fragQuery) : new URL('?' + fragQuery, parsed).searchParams);
      }
      // Never pick Google Images, Videos, News, Shopping, Books, Maps, Flights, Web-only, Forums, or Short videos
      for (const source of params) {
        if (source.getAll('udm').some((value) => GOOGLE_BAD_UDM.has(value))) return 0;
        if (source.getAll('tbm').some((value) => GOOGLE_BAD_TBM.has(value.toLowerCase()))) return 0;
      }

      const hasAiUdm = params.some((source) => source.getAll('udm').includes('50'));
      const hasAimParam = params.some((s) => s.has('aep') || s.has('mstk') || s.has('aim') || s.has('csuir'));
      const hasQuery = params.some((s) => !!s.get('q'));
      if (hasAiUdm) {
        return hasQuery ? 100 : (hasAimParam ? 90 : 80);
      }
      if (hasAimParam) {
        return hasQuery ? 95 : 85;
      }
      // A regular search page has a composer too, but it does not produce an AI
      // answer. Never send quiz prompts there when AI Mode is selected.
      return 0;
    }

    if (provider.id === 'chatgpt') {
      if (/^\/c\/[^/]+/.test(parsed.pathname)) return 80;
      if (parsed.hostname.toLowerCase() === 'chatgpt.com') return 60;
      return 50;
    }

    if (provider.id === 'custom') {
      if (customMeta && customMeta.ok) {
        const targetPath = parsed.pathname.length > 1 ? parsed.pathname.replace(/\/+$/, '') : parsed.pathname;
        if (targetPath === customMeta.expectedPath) return 100;
        if (customMeta.expectedPath !== '/' && targetPath.startsWith(customMeta.expectedPath + '/')) return 80;
        return 60;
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
