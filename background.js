importScripts('shared/parser.js', 'shared/providers.js');

const DEFAULT_SETTINGS = {
  enabled: false,
  mode: 'auto-chatgpt', // 'auto-chatgpt' | 'clipboard-only'
  provider: 'chatgpt', // 'google-ai' | 'chatgpt' | 'deepseek' | 'claude' | 'gemini' | 'perplexity' | 'custom' | 'clipboard'
  customAiUrl: '',
  fastDual: false,
  secondaryProvider: 'google-ai', // 'none' | any AI provider except 'clipboard'
  secondaryCustomAiUrl: '',
  autoCopy: true,
  autoSubmit: true,
  autoNext: true,
  delaySec: 0
};

const SESSION_KEY_STATUS = 'g3qBridgeStatus';
const SESSION_KEY_TABS = 'g3qBridgeTabs';
const SESSION_KEY_SUBMISSIONS = 'g3qBridgeSubmissions';
const SESSION_KEY_PRACTICE = 'g3qVerifiedPracticeV1';
const verifiedPractice = new Map();
const PRACTICE_LIMIT = 150;
const PRACTICE_TTL = 6 * 60 * 60 * 1000;
const PIN_PREFIX = 'g3qRequireTab.';
const MISSING_TAB = -1;
const QUIZ_URLS = ['https://quiz.g3q.ai/*'];

let settings = { ...DEFAULT_SETTINGS };
let lastQuizTabId = null;
let lastChatGptTabId = null;
const lastAiTabIdByProvider = new Map();
const lastSecondaryTabIdByProvider = new Map();
const masterPromptSentByTab = new Map();
const masterPromptPromises = new Map();
const activeBridgePorts = new Map();
const selectedTabs = new Map();
let activeRunTabId = null;
let activeRunSig = null;
let activeRunCanAdoptReload = false;
let activeInputRun = null;
let activeAiTabId = null;
const activeAiTabIds = new Set();
const lastQuestionByTab = new Map();
const rememberedReorderModeByTab = new Map();
// A submitted question stays protected across retries, including ambiguous CDP errors.
const submittedQuestionByTab = new Map();
const lastHandledByTab = new Map();
const attachedTabs = new Set();
const attachPromises = new Map();
let busy = false;
const pendingByTab = new Map();
const busyResolvers = new Set();
const stopWaiters = new Set();
let nextGoneCancel = null;
let autoRunId = 0;
function cancelRuns() {
  autoRunId++;
  const ngc = nextGoneCancel;
  nextGoneCancel = null;
  if (ngc) { try { ngc(); } catch {} }
  if (stopWaiters.size) {
    const waiters = [...stopWaiters];
    stopWaiters.clear();
    for (const fn of waiters) { try { fn(); } catch {} }
  }
}
function releaseBusy() {
  busy = false;
  activeInputRun = null;
  for (const r of busyResolvers) { try { r(); } catch {} }
  busyResolvers.clear();
}
function waitForBusyClear(timeoutMs = 1200) {
  if (!busy) return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(t);
      busyResolvers.delete(finish);
      resolve();
    };
    const t = setTimeout(finish, timeoutMs);
    busyResolvers.add(finish);
  });
}
let debuggerCanceled = false;
let enabledToggleSeq = 0;
let statusMutated = false;
let quizTabMutated = false;
let chatTabMutated = false;
let aiTabMutated = false;
let lastStatusObj = {
  step: 'idle',
  text: 'Ready',
  error: '',
  progress: '',
  qType: '',
  startedAt: null,
  frozenMs: null,
  aiMs: null,
  fillMs: null,
  lastTotalMs: null,
  qDone: 0,
  avgMs: null
};

const P = self.G3QProviders;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function sleepUntilCancelled(ms) {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      stopWaiters.delete(finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    stopWaiters.add(finish);
  });
}
const isQuizUrl = (url) => /^https:\/\/quiz\.g3q\.ai\//.test(String(url || ''));
const isChatGptUrl = (url) => /^https:\/\/(?:chatgpt\.com|chat\.openai\.com)\//.test(String(url || ''));
const getActiveProviderId = (s = settings) => {
  if (s.mode === 'clipboard-only' || s.provider === 'clipboard') return 'clipboard';
  const info = P && P.getProvider(s.provider);
  return info ? info.id : 'chatgpt';
};
const isAutoMode = (s = settings) => s.mode === 'auto-chatgpt' && getActiveProviderId(s) !== 'clipboard';
const getProviderInfo = (providerId = getActiveProviderId()) => (P && P.getProvider(providerId)) || {
  id: 'chatgpt',
  label: 'ChatGPT',
  short: 'ChatGPT',
  launchUrl: 'https://chatgpt.com/',
  matchPatterns: ['https://chatgpt.com/*', 'https://chat.openai.com/*'],
  builtIn: true,
  useLegacyChatGptScript: true
};
const getUrlPathname = (url) => {
  try {
    const u = new URL(String(url || ''));
    return `${u.pathname}${u.search}`;
  } catch {
    return '';
  }
};
const sameOrder = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]);

function hasSessionStorage() {
  return !!(chrome.storage && chrome.storage.session && typeof chrome.storage.session.set === 'function' && typeof chrome.storage.session.get === 'function');
}

function persistSessionStatus(statusObj) {
  if (!hasSessionStorage()) return;
  try {
    const p = chrome.storage.session.set({ [SESSION_KEY_STATUS]: statusObj });
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch {}
}

let sessionHydrated = false;
function persistSessionTabs() {
  if (!hasSessionStorage() || !sessionHydrated) return;
  try {
    const aiTabs = {};
    for (const [k, v] of lastAiTabIdByProvider.entries()) {
      if (v != null) aiTabs[k] = v;
    }
    const p = chrome.storage.session.set({
      [SESSION_KEY_TABS]: { lastQuizTabId, lastChatGptTabId, aiTabs, selected: Object.fromEntries(selectedTabs) }
    });
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch {}
}

function setLastQuizTabId(tabId) {
  quizTabMutated = true;
  if (lastQuizTabId === tabId) return;
  lastQuizTabId = tabId;
  persistSessionTabs();
}

function setLastChatGptTabId(tabId) {
  chatTabMutated = true;
  if (lastChatGptTabId === tabId) return;
  lastChatGptTabId = tabId;
  if (tabId != null) lastAiTabIdByProvider.set('chatgpt', tabId);
  else lastAiTabIdByProvider.delete('chatgpt');
  persistSessionTabs();
}

function setLastAiTabId(providerId, tabId) {
  if (providerId === 'chatgpt') {
    setLastChatGptTabId(tabId);
    return;
  }
  aiTabMutated = true;
  const prev = lastAiTabIdByProvider.get(providerId) ?? null;
  if (prev === tabId) return;
  if (tabId == null) lastAiTabIdByProvider.delete(providerId);
  else lastAiTabIdByProvider.set(providerId, tabId);
  persistSessionTabs();
}

function getLastAiTabId(providerId) {
  if (providerId === 'chatgpt') return lastChatGptTabId;
  return lastAiTabIdByProvider.get(providerId) ?? null;
}

const settingsReady = new Promise((resolve) => {
  try {
    const pinKeys = (P?.PROVIDERS || []).map(provider => PIN_PREFIX + provider.id);
    chrome.storage.local.get(['g3qBridgeSettings', ...pinKeys], (res) => {
      if (!chrome.runtime.lastError && res) {
        // Browser tab IDs are only valid for this session. If it ended, require
        // a new choice instead of routing prompts to a different conversation.
        for (const key of pinKeys) {
          const provider = key.slice(PIN_PREFIX.length);
          if (res[key] === true && !selectedTabs.has(provider)) selectedTabs.set(provider, MISSING_TAB);
        }
        if (res.g3qBridgeSettings) {
          const raw = res.g3qBridgeSettings;
          const migrated = sanitizeSettings(raw, DEFAULT_SETTINGS);
          // Migrate old saved settings that had mode without provider
          if (!raw.provider) {
            migrated.provider = migrated.mode === 'clipboard-only' ? 'clipboard' : 'chatgpt';
          }
          settings = migrated;
        }
      }
      resolve(settings);
    });
  } catch {
    resolve(settings);
  }
});

const sessionReady = new Promise((resolve) => {
  if (!hasSessionStorage()) {
    resolve();
    return;
  }
  try {
    chrome.storage.session.get([SESSION_KEY_STATUS, SESSION_KEY_TABS, SESSION_KEY_SUBMISSIONS, SESSION_KEY_PRACTICE], (res) => {
      if (!chrome.runtime.lastError && res) {
        const saved = res[SESSION_KEY_PRACTICE];
        if (Array.isArray(saved)) {
          for (const entry of saved.slice(-PRACTICE_LIMIT)) {
            if (typeof entry?.key === 'string' && Array.isArray(entry.labels) &&
                entry.expires > Date.now() && entry.expires <= Date.now() + PRACTICE_TTL) {
              verifiedPractice.set(entry.key, entry);
            }
          }
        }
        for (const [id, sig] of Object.entries(res[SESSION_KEY_SUBMISSIONS] || {})) {
          if (Number.isInteger(Number(id)) && typeof sig === 'string' && !submittedQuestionByTab.has(Number(id))) submittedQuestionByTab.set(Number(id), sig);
        }
        if (!statusMutated && res[SESSION_KEY_STATUS] && typeof res[SESSION_KEY_STATUS] === 'object') {
          lastStatusObj = { ...lastStatusObj, ...res[SESSION_KEY_STATUS] };
          // Reset stale in-progress status left behind by a killed MV3 service worker
          if (/^(?:copying|asking|retrying|filling|checking)$/.test(lastStatusObj.step)) {
            lastStatusObj = { ...lastStatusObj, step: 'idle', text: 'Ready', error: '', startedAt: null, frozenMs: null };
            persistSessionStatus(lastStatusObj);
          }
        }
        const tabs = res[SESSION_KEY_TABS];
        if (tabs && typeof tabs === 'object') {
          for (const [provider, id] of Object.entries(tabs.selected || {})) {
            if (Number.isInteger(id)) selectedTabs.set(provider, id);
          }
          if (!quizTabMutated && tabs.lastQuizTabId != null) lastQuizTabId = tabs.lastQuizTabId;
          if (!chatTabMutated && tabs.lastChatGptTabId != null) {
            lastChatGptTabId = tabs.lastChatGptTabId;
            lastAiTabIdByProvider.set('chatgpt', tabs.lastChatGptTabId);
          }
          if (tabs.aiTabs && typeof tabs.aiTabs === 'object') {
            for (const [k, v] of Object.entries(tabs.aiTabs)) {
              if (v != null && !lastAiTabIdByProvider.has(k)) lastAiTabIdByProvider.set(k, v);
            }
          }
        }
      }
      sessionHydrated = true;
      if (quizTabMutated || chatTabMutated || aiTabMutated) persistSessionTabs();
      resolve();
    });
  } catch {
    sessionHydrated = true;
    resolve();
  }
});

const stateReady = Promise.all([settingsReady, sessionReady]).then(async () => {
  if (selectedTabs.get(getActiveProviderId()) === MISSING_TAB && settings.enabled) {
    settings.enabled = false;
    await chrome.storage.local.set({ g3qBridgeSettings: settings }).catch(() => {});
    await emitStatus({ step: 'idle', text: 'Paused — choose an AI tab again.', error: '', startedAt: null, frozenMs: null });
  }
});
const lastQuizPathByTab = new Map();

chrome.debugger.onDetach.addListener((source, reason) => {
  if (source.tabId != null) {
    attachedTabs.delete(source.tabId);
    attachPromises.delete(source.tabId);
  }
  if (reason === 'canceled_by_user') {
    debuggerCanceled = true;
    cancelRuns();
    settings.enabled = false;
    pendingByTab.clear();
    stopActiveAiIfOpen();
    for (const tid of [...attachedTabs]) detachTab(tid);
    const isAiTab = source.tabId != null && (source.tabId === activeAiTabId || source.tabId === lastChatGptTabId || [...lastAiTabIdByProvider.values()].includes(source.tabId));
    const targetTab = (source.tabId != null && !isAiTab) ? source.tabId : lastQuizTabId;
    saveSettings({ enabled: false }).then(() => {
      if (debuggerCanceled) {
        emitStatus({ step: 'idle', text: 'Stopped (debugger closed)', error: '', startedAt: null, frozenMs: null }, targetTab);
      }
    }).catch(() => {});
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  if (submittedQuestionByTab.delete(tabId) && hasSessionStorage()) chrome.storage.session.set({ [SESSION_KEY_SUBMISSIONS]: Object.fromEntries(submittedQuestionByTab) }).catch(() => {});
  attachedTabs.delete(tabId);
  attachPromises.delete(tabId);
  detachPromises.delete(tabId);
  lastHandledByTab.delete(tabId);
  lastQuizPathByTab.delete(tabId);
  practiceKeys.delete(tabId);
  lastQuestionByTab.delete(tabId);
  rememberedReorderModeByTab.delete(tabId);
  if (tabId === activeRunTabId) {
    cancelRuns();
    stopActiveAiIfOpen();
  }
  if (tabId === activeAiTabId) activeAiTabId = null;
  activeAiTabIds.delete(tabId);
  masterPromptSentByTab.delete(tabId);
  if (typeof googleFallbackPrimes !== 'undefined') googleFallbackPrimes.delete(tabId);
  if (lastQuizTabId === tabId) {
    setLastQuizTabId(null);
  }
  if (lastChatGptTabId === tabId) setLastChatGptTabId(null);
  for (const [provId, mappedId] of lastAiTabIdByProvider.entries()) {
    if (mappedId === tabId) setLastAiTabId(provId, null);
  }
  for (const [provId, mappedId] of lastSecondaryTabIdByProvider.entries()) {
    if (mappedId === tabId) lastSecondaryTabIdByProvider.delete(provId);
  }
  for (const k of quizReloadRecoverMap.keys()) {
    if (k.startsWith(`${tabId}|`)) quizReloadRecoverMap.delete(k);
  }
  pendingByTab.delete(tabId);
});

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  try {
    const t = await chrome.tabs.get(tabId);
    if (!t || t.discarded || !t.url) return;
    if (isQuizUrl(t.url)) {
      setLastQuizTabId(t.id);
      return;
    }
    if (isChatGptUrl(t.url)) {
      setLastChatGptTabId(t.id);
    }
    if (P && Array.isArray(P.PROVIDERS)) {
      for (const prov of P.PROVIDERS) {
        if (prov.isClipboard || prov.id === 'chatgpt') continue;
        if (P.urlMatchesProvider(t.url, prov.id, settings.customAiUrl)) {
          setLastAiTabId(prov.id, t.id);
        }
      }
    }
  } catch {}
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.discarded === true) {
    const shouldResumeFromAiDiscard = tabId === activeAiTabId || (activeAiTabIds.has(tabId) && activeAiTabIds.size === 1);
    const resumeQuizId = shouldResumeFromAiDiscard ? activeRunTabId : null;
    const resumeQ = resumeQuizId != null ? lastQuestionByTab.get(resumeQuizId) : null;
    attachedTabs.delete(tabId);
    attachPromises.delete(tabId);
    detachPromises.delete(tabId);
    lastQuizPathByTab.delete(tabId);
    lastHandledByTab.delete(tabId);
    lastQuestionByTab.delete(tabId);
    pendingByTab.delete(tabId);
    masterPromptSentByTab.delete(tabId);
    activeAiTabIds.delete(tabId);
    if (typeof googleFallbackPrimes !== 'undefined') googleFallbackPrimes.delete(tabId);
    if (tabId === activeRunTabId || tabId === activeAiTabId || shouldResumeFromAiDiscard) {
      if (tabId === activeAiTabId) activeAiTabId = null;
      if (shouldResumeFromAiDiscard && activeRunTabId != null && activeRunSig && lastHandledByTab.get(activeRunTabId) === activeRunSig) {
        lastHandledByTab.delete(activeRunTabId);
      }
      cancelRuns();
      stopActiveAiIfOpen();
      if (resumeQuizId != null && resumeQ) {
        waitForBusyClear(1000).then(() => {
          if (settings.enabled && isAutoMode() && !debuggerCanceled &&
              lastQuestionByTab.get(resumeQuizId) === resumeQ &&
              submittedQuestionByTab.get(resumeQuizId) !== resumeQ.signature) {
            handleAutoQuestion(resumeQuizId, resumeQ);
          }
        }).catch(() => {});
      }
    }
    activeAiTabIds.delete(tabId);
    if (lastQuizTabId === tabId) setLastQuizTabId(null);
    if (lastChatGptTabId === tabId) setLastChatGptTabId(null);
    for (const [provId, mappedId] of lastAiTabIdByProvider.entries()) {
      if (mappedId === tabId) setLastAiTabId(provId, null);
    }
    for (const [provId, mappedId] of lastSecondaryTabIdByProvider.entries()) {
      if (mappedId === tabId) lastSecondaryTabIdByProvider.delete(provId);
    }
  }
  if (changeInfo.status === 'loading') {
    // Do NOT wipe lastQuestionByTab on transient SPA/subframe loading events (prevents silent permanent stalls!)
    if (masterPromptSentByTab.has(tabId)) masterPromptSentByTab.delete(tabId);
    if (typeof googleFallbackPrimes !== 'undefined' && googleFallbackPrimes.has(tabId)) googleFallbackPrimes.delete(tabId);
  }
  if (changeInfo.status === 'complete' && settings.enabled && isAutoMode()) {
    chrome.tabs.get(tabId).then((t) => {
      if (t && !t.discarded && isQuizUrl(t.url)) {
        prewarmAiTab().catch(() => {});
      }
    }).catch(() => {});
  }
  if (typeof changeInfo.url === 'string') {
    if (isQuizUrl(changeInfo.url)) {
      const nextPath = getUrlPathname(changeInfo.url);
      const prevPath = lastQuizPathByTab.get(tabId);
      if (prevPath && prevPath !== nextPath) {
        lastHandledByTab.delete(tabId);
        lastQuestionByTab.delete(tabId);
        if (tabId === activeRunTabId) {
          cancelRuns();
          stopActiveAiIfOpen();
        }
        pendingByTab.delete(tabId);
      }
      lastQuizPathByTab.set(tabId, nextPath);
    } else {
      const wasQuizTab = lastQuizPathByTab.has(tabId) || lastQuizTabId === tabId || tabId === activeRunTabId;
      lastQuizPathByTab.delete(tabId);
      lastQuestionByTab.delete(tabId);
      rememberedReorderModeByTab.delete(tabId);
      if (lastHandledByTab.has(tabId)) lastHandledByTab.delete(tabId);
      if (tabId === activeRunTabId) {
        cancelRuns();
        stopActiveAiIfOpen();
      }
      pendingByTab.delete(tabId);
      if (lastQuizTabId === tabId) {
        setLastQuizTabId(null);
      }
      if (wasQuizTab) detachTab(tabId);
    }
    if (lastChatGptTabId === tabId && !isChatGptUrl(changeInfo.url)) {
      setLastChatGptTabId(null);
      if (attachedTabs.has(tabId)) detachTab(tabId);
    }
    for (const [provId, mappedId] of lastAiTabIdByProvider.entries()) {
      if (mappedId === tabId && P && !P.urlMatchesProvider(changeInfo.url, provId, settings.customAiUrl)) {
        setLastAiTabId(provId, null);
        if (attachedTabs.has(tabId)) detachTab(tabId);
      }
    }
    for (const [provId, mappedId] of lastSecondaryTabIdByProvider.entries()) {
      if (mappedId === tabId && P && !P.urlMatchesProvider(changeInfo.url, provId, settings.secondaryCustomAiUrl)) {
        lastSecondaryTabIdByProvider.delete(provId);
      }
    }
  }
});

function stopActiveAiIfOpen() {
  const ids = new Set(activeAiTabIds);
  if (activeAiTabId != null) ids.add(activeAiTabId);
  for (const tid of ids) {
    chrome.tabs.sendMessage(tid, { type: 'STOP_CHATGPT' }).catch(() => {});
  }
}

let saveQueue = Promise.resolve();
const VALID_MODES = new Set(['auto-chatgpt', 'clipboard-only']);

function sanitizeSettings(raw, fallback = DEFAULT_SETTINGS) {
  const out = { ...DEFAULT_SETTINGS, ...(fallback && typeof fallback === 'object' && !Array.isArray(fallback) ? fallback : {}) };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  if (typeof raw.enabled === 'boolean') out.enabled = raw.enabled;
  if (typeof raw.fastDual === 'boolean') out.fastDual = raw.fastDual;
  if (typeof raw.autoCopy === 'boolean') out.autoCopy = raw.autoCopy;
  if (typeof raw.autoSubmit === 'boolean') out.autoSubmit = raw.autoSubmit;
  if (typeof raw.autoNext === 'boolean') out.autoNext = raw.autoNext;
  if (raw.delaySec !== undefined && raw.delaySec !== null && raw.delaySec !== '') {
    const n = Number(raw.delaySec);
    if (Number.isFinite(n)) out.delaySec = Math.max(0, Math.min(60, n));
  }
  if (typeof raw.customAiUrl === 'string') {
    const trimmed = raw.customAiUrl.trim();
    if (!trimmed) {
      out.customAiUrl = '';
    } else if (P && typeof P.normalizeCustomUrl === 'function') {
      const normRes = P.normalizeCustomUrl(trimmed);
      if (normRes && normRes.ok) out.customAiUrl = normRes.url;
    }
  }
  if (typeof raw.secondaryCustomAiUrl === 'string') {
    const trimmed = raw.secondaryCustomAiUrl.trim();
    if (!trimmed) {
      out.secondaryCustomAiUrl = '';
    } else if (P && typeof P.normalizeCustomUrl === 'function') {
      const normRes = P.normalizeCustomUrl(trimmed);
      if (normRes && normRes.ok) out.secondaryCustomAiUrl = normRes.url;
    }
  }
  if (typeof raw.secondaryProvider === 'string') {
    if (raw.secondaryProvider === 'none') {
      out.secondaryProvider = 'none';
    } else if (raw.secondaryProvider !== 'clipboard' && P && P.getProvider(raw.secondaryProvider)) {
      out.secondaryProvider = raw.secondaryProvider;
    }
  }
  if (out.secondaryProvider === 'clipboard' || !out.secondaryProvider) {
    out.secondaryProvider = 'none';
  }
  const hasExplicitProvider = typeof raw.provider === 'string' && !!(P && P.getProvider(raw.provider));
  const hasExplicitMode = typeof raw.mode === 'string' && VALID_MODES.has(raw.mode);

  if (hasExplicitProvider) {
    out.provider = raw.provider;
    out.mode = raw.provider === 'clipboard' ? 'clipboard-only' : 'auto-chatgpt';
  } else if (hasExplicitMode) {
    out.mode = raw.mode;
    if (raw.mode === 'clipboard-only') {
      out.provider = 'clipboard';
    } else if (out.provider === 'clipboard' || !out.provider) {
      out.provider = 'chatgpt';
    }
  }
  return out;
}

// Existing pages do not get fresh manifest scripts when Chrome reloads the extension.
async function reconnectQuiz(tabId) {
  const tab = await chrome.tabs.get(tabId);
  if (tab.discarded || tab.pendingUrl || !isQuizUrl(tab.url)) return;
  await chrome.scripting.executeScript({ target: { tabId }, files: ['shared/parser.js', 'quiz-content.js'] });
}

chrome.runtime.onInstalled?.addListener(async () => {
  const tabs = await chrome.tabs.query({ url: QUIZ_URLS });
  await Promise.allSettled(tabs.map(tab => reconnectQuiz(tab.id)));
});

function saveSettings(patch, opts = {}) {
  const run = async () => {
    await stateReady;
    const next = sanitizeSettings(patch, settings);
    const provider = getActiveProviderId(next);
    const customChanged = next.customAiUrl !== settings.customAiUrl;
    const switching = provider !== getActiveProviderId() || (provider === 'custom' && customChanged);
    if (switching && isAutoMode(next) && patch.enabled !== true) next.enabled = false;
    const changes = { g3qBridgeSettings: next };
    if (customChanged) changes[PIN_PREFIX + 'custom'] = false;
    await chrome.storage.local.set(changes);
    if (customChanged) {
      selectedTabs.delete('custom');
      persistSessionTabs();
    }
    settings = next;
    if (!opts.silent) {
      const tabs = await chrome.tabs.query({ url: QUIZ_URLS });
      const msg = { type: 'SETTINGS_UPDATED', settings };
      if (opts.skipCheck) msg.skipCheck = true;
      for (const t of tabs) {
        chrome.tabs.sendMessage(t.id, msg).catch(async () => {
          if (patch.enabled !== true || !settings.enabled || !isAutoMode()) return;
          // The fresh script reads current storage, including a Stop that raced injection.
          try { await reconnectQuiz(t.id); }
          catch {
            if (settings === next && settings.enabled && !busy) {
              emitStatus({ step: 'error', text: 'Quiz disconnected', error: 'Open the quiz tab and press Restart to reconnect.' }, t.id);
            }
          }
        });
      }
    }
    return settings;
  };
  saveQueue = saveQueue.then(run, run);
  return saveQueue;
}

function toUserError(err) {
  const m = String(err && err.message || err || '');
  if (/another debugger/i.test(m)) return 'DevTools is open on that tab — close it, then press Restart (Alt+Shift+R).';
  if (/debugger closed|canceled_by_user/i.test(m)) return 'Stopped — the browser control bar was closed. Click Start to resume.';
  if (/captcha|human verification|\/sorry\//i.test(m)) return 'The AI asked for a human check (CAPTCHA) — solve it in the AI tab, then press Restart (Alt+Shift+R).';
  if (/tab was asleep|discarded/i.test(m)) return 'That tab went to sleep — click Focus (or reload it with F5), then press Restart (Alt+Shift+R).';
  if (/grant access|permission/i.test(m)) return 'Site access is missing — open the popup and click Grant Access for your AI.';
  if (/invalid custom ai url|invalid url|valid domain|enter your custom ai url|url scheme is not allowed|only http/i.test(m)) return 'Check your Custom AI URL for typos (example: https://grok.com or http://localhost:3000), then click Save & Connect.';
  if (/messages?\s+too\s+frequent\b|rate limit|too many requests|quota exceeded|(?:usage|rate|daily|plan|free|plus|pro)\s+limit|reached your .* limit|hit .* limit/i.test(m)) return 'AI limit reached — wait a moment or switch to another AI in the popup.';
  if (/input box not found|log in|sign in|session expired|unauthorized/i.test(m)) return 'AI chat box not found — open the AI tab, sign in if needed, start a chat, then press Restart (Alt+C).';
  if (/could not (?:enter|paste) prompt/i.test(m)) return 'Could not type into the AI box — click inside the AI chat box once, then press Restart (Alt+C).';
  if (/conversation changed|conversation cleared|ai tab changed/i.test(m)) return 'The AI tab switched chats or reloaded — keep it on one chat, then press Restart (Alt+C).';
  if (/target closed|no tab with given id|frame was detached/i.test(m)) return 'The quiz or AI tab closed — reopen it, then press Restart (Alt+C).';
  if (/message port closed|receiving end does not exist|context invalidated|could not establish connection/i.test(m)) return 'Tab lost connection — reload the quiz/AI tab (F5), then press Restart (Alt+C).';
  if (/cannot access contents|debugger attach failed|cannot attach to this target/i.test(m)) return 'Cannot connect to that tab — reload it (F5) and avoid chrome:// pages.';
  if (/still stopping/i.test(m)) return 'AI is still finishing the last reply — wait 2 seconds, then press Restart (Alt+C).';
  if (/timed out waiting for .* answer/i.test(m)) return 'AI took too long to reply — check the chat before restarting Auto.';
  return m.replace(/\b(?:click|tap|press)\s+Retry\b/gi, 'press Restart (Alt+C)') || 'Check the chat and quiz before restarting Auto.';
}

const detachPromises = new Map();
async function detachTab(tabId) {
  if (tabId == null) return;
  const inflightDetach = detachPromises.get(tabId);
  if (inflightDetach) return inflightDetach;
  if (!attachPromises.get(tabId) && !attachedTabs.has(tabId)) return;
  let p;
  let settled = false;
  p = (async () => {
    try {
      const inflight = attachPromises.get(tabId);
      if (inflight) {
        try { await inflight; } catch {}
      }
      if (!attachedTabs.has(tabId)) return;
      try {
        await chrome.debugger.detach({ tabId });
      } catch {} finally {
        attachedTabs.delete(tabId);
      }
    } finally {
      settled = true;
      if (detachPromises.get(tabId) === p) detachPromises.delete(tabId);
    }
  })();
  if (!settled) detachPromises.set(tabId, p);
  return p;
}

function questionProgress(q) {
  const num = q?.questionNumber;
  return (num && num.current != null && num.total != null) ? `Q${num.current}/${num.total}` : '';
}

function emitStatus(patch, tabId = lastQuizTabId) {
  statusMutated = true;
  // Answer previews belong only to this quiz tab, not shared session status.
  const { answerLine, ...nextPatch } = patch;
  if (nextPatch.result === undefined && /^(?:idle|copying|asking|retrying|filling|error)$/.test(nextPatch.step || '')) {
    nextPatch.result = '';
  }
  lastStatusObj = { ...lastStatusObj, ...nextPatch, manualReview: nextPatch.text === 'Check submission' };
  persistSessionStatus(lastStatusObj);
  if (tabId != null) {
    const status = answerLine === undefined ? lastStatusObj : { ...lastStatusObj, answerLine };
    chrome.tabs.sendMessage(tabId, { type: 'BRIDGE_STATUS', status, text: lastStatusObj.text }).catch(() => {});
  }
}

let totalDurationMs = 0;

function recordQuestionDone(totalMs, fillMs) {
  const prevDone = Number(lastStatusObj.qDone) || 0;
  const safeTotal = Math.max(0, Math.round(Number(totalMs) || 0));
  const safeFill = fillMs == null ? null : Math.max(0, Math.round(Number(fillMs) || 0));
  const qDone = prevDone + 1;
  if (prevDone === 0) totalDurationMs = safeTotal;
  else if (totalDurationMs === 0 && Number.isFinite(Number(lastStatusObj.avgMs))) {
    totalDurationMs = (Number(lastStatusObj.avgMs) * prevDone) + safeTotal;
  } else totalDurationMs += safeTotal;
  const avgMs = Math.round(totalDurationMs / qDone);
  return { fillMs: safeFill, lastTotalMs: safeTotal, qDone, avgMs };
}

async function ensureDebugger(tabId, tabLabel = 'quiz') {
  if (debuggerCanceled) throw new Error('Stopped — top browser control bar was closed.');
  const inflightDetach = detachPromises.get(tabId);
  if (inflightDetach) await inflightDetach;
  if (debuggerCanceled) throw new Error('Stopped — top browser control bar was closed.');
  if (attachedTabs.has(tabId)) return;
  const inflight = attachPromises.get(tabId);
  if (inflight) return inflight;
  const p = (async () => {
    try {
      await chrome.debugger.attach({ tabId }, '1.3');
      if (debuggerCanceled) {
        try {
          const dp = chrome.debugger.detach({ tabId });
          if (dp && typeof dp.catch === 'function') dp.catch(() => {});
        } catch {}
        throw new Error('Stopped — top browser control bar was closed.');
      }
      attachedTabs.add(tabId);
    } catch (err) {
      const msg = String(err && err.message || err);
      if (/another debugger/i.test(msg)) {
        throw new Error(`Close DevTools on the ${tabLabel} tab first.`);
      }
      if (/already attached/i.test(msg)) {
        attachedTabs.add(tabId);
        return;
      }
      throw new Error(`Could not connect to the ${tabLabel} tab — reload (F5) and try again.`);
    } finally {
      if (attachPromises.get(tabId) === p) attachPromises.delete(tabId);
    }
  })();
  attachPromises.set(tabId, p);
  return p;
}

async function sendCdpCommand(tabId, method, params) {
  function checkRun() {
    if (activeInputRun != null && activeInputRun !== autoRunId) throw new Error('Cancelled');
    if (tabId === activeRunTabId && activeRunSig && lastQuestionByTab.get(tabId)?.signature !== activeRunSig) throw new Error('Cancelled');
  }
  checkRun();
  if (debuggerCanceled) throw new Error('Stopped (debugger closed)');
  await ensureDebugger(tabId);
  checkRun();
  try {
    return await chrome.debugger.sendCommand({ tabId }, method, params);
  } catch (err) {
    const msg = String(err && err.message || err);
    if (/target closed|no tab with given id|frame was detached/i.test(msg)) {
      attachedTabs.delete(tabId);
      throw err;
    }
    if (/not attached|detached/i.test(msg) && !debuggerCanceled) {
      attachedTabs.delete(tabId);
      await ensureDebugger(tabId);
      checkRun();
      return await chrome.debugger.sendCommand({ tabId }, method, params);
    }
    throw err;
  }
}

function safeReleaseMouse(tabId, x, y) {
  if (debuggerCanceled || !attachedTabs.has(tabId)) return;
  try {
    const p = chrome.debugger.sendCommand({ tabId }, 'Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x,
      y,
      button: 'left',
      clickCount: 1,
      buttons: 0
    });
    if (p && typeof p.catch === 'function') p.catch(() => {});
  } catch {}
}

async function cdpClick(tabId, x, y) {
  await sendCdpCommand(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
  if (debuggerCanceled || (activeInputRun != null && activeInputRun !== autoRunId) ||
      (tabId === activeRunTabId && activeRunSig && lastQuestionByTab.get(tabId)?.signature !== activeRunSig)) {
    throw new Error(debuggerCanceled ? 'Stopped (debugger closed)' : 'Cancelled');
  }
  const isDetachErr = (reason) => /not attached|detached|target closed|no tab with given id/i.test(String(reason && reason.message || reason || ''));
  try {
    await chrome.debugger.sendCommand({ tabId }, 'Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1, buttons: 1 });
  } catch (err) {
    if (isDetachErr(err)) attachedTabs.delete(tabId);
    throw err;
  }
  await sleep(16);
  try {
    await chrome.debugger.sendCommand({ tabId }, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1, buttons: 0 });
  } catch (err) {
    if (isDetachErr(err)) attachedTabs.delete(tabId);
    else safeReleaseMouse(tabId, x, y);
    throw err;
  }
}

async function cdpEnter(tabId) {
  await sendCdpCommand(tabId, 'Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', unmodifiedText: '\r', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  try {
    await chrome.debugger.sendCommand({ tabId }, 'Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 });
  } catch (err) {
    if (/not attached|detached|target closed|no tab with given id/i.test(String(err && err.message || err || ''))) {
      attachedTabs.delete(tabId);
    }
    throw err;
  }
}

async function cdpDrag(tabId, x0, y0, x1, y1, steps = 5, holdMs = 20, stepMs = 8, holdEndMs = 20, remeasureDrop = null, glideMs = 0, shouldStop = () => false) {
  let pressed = false;
  let lastX = x0;
  let lastY = y0;
  try {
    await sendCdpCommand(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0, y: y0, button: 'none', buttons: 0 });
    await sleep(8);
    await sendCdpCommand(tabId, 'Input.dispatchMouseEvent', { type: 'mousePressed', x: x0, y: y0, button: 'left', clickCount: 1, buttons: 1 });
    pressed = true;
    await sleep(holdMs);
    let endX = x1;
    let endY = y1;
    const duration = stepMs * (steps - 1) + glideMs;
    const start = Date.now();
    steps += Math.floor(glideMs / 36);
    const midStep = Math.max(1, Math.floor(steps / 2));
    for (let i = 1; i <= steps; i++) {
      if (shouldStop()) return;
      const t = i / steps;
      const fraction = glideMs ? t * t * (3 - 2 * t) : t;
      lastX = x0 + (endX - x0) * fraction;
      lastY = y0 + (endY - y0) * fraction;
      await sendCdpCommand(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: lastX, y: lastY, button: 'left', buttons: 1 });
      if (i === midStep && typeof remeasureDrop === 'function') {
        const fresh = await remeasureDrop().catch(() => null);
        if (fresh && Number.isFinite(fresh.x1) && Number.isFinite(fresh.y1)) {
          endX = fresh.x1;
          endY = fresh.y1;
        }
      }
      if (i < steps) {
        const wait = glideMs ? start + duration * i / (steps - 1) - Date.now() : stepMs;
        if (wait > 0) await sleep(wait);
      }
    }
    if (typeof remeasureDrop === 'function') {
      const finalPt = await remeasureDrop().catch(() => null);
      if (finalPt && Number.isFinite(finalPt.x1) && Number.isFinite(finalPt.y1) && (Math.abs(finalPt.x1 - lastX) > 3 || Math.abs(finalPt.y1 - lastY) > 3)) {
        lastX = finalPt.x1;
        lastY = finalPt.y1;
        await sendCdpCommand(tabId, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: lastX, y: lastY, button: 'left', buttons: 1 });
      }
    }
    await sleep(holdEndMs);
    await sendCdpCommand(tabId, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x: lastX, y: lastY, button: 'left', clickCount: 1, buttons: 0 });
    pressed = false;
    // waitReorderChange samples the released layout for stability.
  } finally {
    if (pressed) safeReleaseMouse(tabId, lastX, lastY);
  }
}

async function cdpResetPointer(tabId) {
  try {
    await chrome.debugger.sendCommand({ tabId }, 'Input.dispatchMouseEvent', { type: 'mouseReleased', x: 2, y: 2, button: 'left', clickCount: 1, buttons: 0 }).catch(() => {});
    await chrome.debugger.sendCommand({ tabId }, 'Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2, button: 'none', buttons: 0 }).catch(() => {});
  } catch {}
}

function tryHtml5ReorderDrag(itemId, targetIndex) {
  const card = [...document.querySelectorAll('[data-quiz-question-card]')].find((c) => c.offsetParent !== null && !c.closest('[aria-hidden="true"]'));
  if (!card) return { supported: false };
  const list = [...card.querySelectorAll('li[data-item-id]')].filter(li => li.offsetParent !== null && !li.closest('[aria-hidden="true"]'));
  const from = list.findIndex((li) => li.dataset.itemId === itemId);
  if (from < 0 || targetIndex < 0 || targetIndex >= list.length || from === targetIndex) return { supported: false };
  const source = list[from];
  const target = list[targetIndex];
  const dragEl = source.draggable ? source : (source.querySelector('[draggable="true"]') || source.closest('[draggable="true"]'));
  if (!dragEl || !dragEl.draggable) return { supported: false };
  const sr = source.getBoundingClientRect();
  const tr = target.getBoundingClientRect();
  const movingUp = from > targetIndex;
  const tx = tr.left + tr.width / 2;
  const ty = movingUp ? tr.top + Math.min(12, tr.height * 0.25) : tr.bottom - Math.min(12, tr.height * 0.25);
  let dt;
  try { dt = new DataTransfer(); } catch { return { supported: false }; }
  try {
    dt.effectAllowed = 'move';
    dt.dropEffect = 'move';
    dt.setData('text/plain', itemId);
  } catch {}
  const makeEv = (type, x, y, related = null) => new DragEvent(type, {
    bubbles: true,
    cancelable: true,
    composed: true,
    clientX: x,
    clientY: y,
    dataTransfer: dt,
    relatedTarget: related
  });
  dragEl.dispatchEvent(makeEv('dragstart', sr.left + sr.width / 2, sr.top + sr.height / 2));
  target.dispatchEvent(makeEv('dragenter', tx, ty, dragEl));
  target.dispatchEvent(makeEv('dragover', tx, ty, dragEl));
  target.dispatchEvent(makeEv('drop', tx, ty, dragEl));
  dragEl.dispatchEvent(makeEv('dragend', tx, ty, target));
  return { supported: true, ids: [...card.querySelectorAll('li[data-item-id]')].filter(li => li.offsetParent !== null && !li.closest('[aria-hidden="true"]')).map((li) => li.dataset.itemId) };
}

function getReorderKeyboardTarget(itemId) {
  const card = [...document.querySelectorAll('[data-quiz-question-card]')].find((c) => c.offsetParent !== null && !c.closest('[aria-hidden="true"]'));
  if (!card) return null;
  const list = [...card.querySelectorAll('li[data-item-id]')].filter(li => li.offsetParent !== null && !li.closest('[aria-hidden="true"]'));
  const li = list.find((el) => el.dataset.itemId === itemId);
  if (!li) return null;
  const candidate = li.matches('[aria-roledescription="sortable"]')
    ? li
    : li.querySelector('[aria-roledescription="sortable"], [role="button"][tabindex="0"]');
  if (!candidate) return null;
  candidate.focus();
  return { ok: true, focused: document.activeElement === candidate };
}

async function execInTab(tabId, func, args = []) {
  const results = await chrome.scripting.executeScript({
    target: { tabId },
    func,
    args
  });
  const res = results && results[0];
  return res ? res.result : null;
}

// --- Self-contained coordinate helpers executed inside the quiz tab ---
// Keep toAscii, norm, symSig, sameSymbols, and localized regexes in 100% parity with shared/parser.js.

function getOptionCoords(targetText, preferDraggable) {
  const toAscii = (s) => String(s ?? '').replace(/[૦-૯०-९]/g, (ch) => {
    const g = '૦૧૨૩૪૫૬૭૮૯'.indexOf(ch); if (g >= 0) return String(g);
    const d = '०१२३४५६७८९'.indexOf(ch); return d >= 0 ? String(d) : ch;
  });
  const norm = (s) => toAscii(s).normalize('NFC').toLowerCase().replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
  const symSig = (s) => String(s ?? '').normalize('NFC').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\u00A0/g, ' ').replace(/[\u2212\u2013]/g, '-').replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').trim().replace(/[.,;:।]+$/g, '').replace(/[\p{L}\p{M}\p{N}\s]+/gu, '');
  const sameSymbols = (a, b) => symSig(a) === symSig(b);
  const clean = (s) => String(s || '').replace(/[\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
  const stripIcon = (s) => clean(s).replace(/[\u2190-\u21FF\u2794-\u27BF\u2039\u203A›»→←\u2713\u2714\u25B6\u25BC\u2B05-\u2B07\uFE0F]+$/g, '').trim();
  const isSubmit = (t) => /^(?:submit(?:\s*answer)?|સબમિટ(?:\s*કરો)?|सबमिट(?:\s*करें)?|जमा\s*करें)$/i.test(stripIcon(t));
  const isDrop = (t) => /^(?:drop\s*here|અહીં\s*(?:મૂકો|ડ્રોપ\s*કરો)|यहा[ँं]\s*(?:छोड़ें|डालें|रखें))$/i.test(stripIcon(t));
  const isBlank = (t) => /^___\s*[\d૦-૯०-९]+$/.test(clean(t));
  const isEnabled = (b) => b.offsetParent !== null && !b.disabled && b.getAttribute('aria-disabled') !== 'true';
  const ensureInView = (el) => {
    const r0 = el.getBoundingClientRect();
    let didScroll = false;
    if (r0.top < 0 || r0.bottom > window.innerHeight) {
      el.scrollIntoView({ block: 'center', behavior: 'instant' });
      didScroll = true;
    }
    const r = el.getBoundingClientRect();
    return { r, didScroll };
  };

  const cards = [...document.querySelectorAll('[data-quiz-question-card]')];
  const card = cards.find((c) => c.offsetParent !== null) || cards[0];
  if (!card) return null;

  const isSlotButton = (b) => {
    if (b.classList.contains('drop-slot') || b.classList.contains('blank-btn')) return true;
    if (b.getAttribute('data-placed') === 'true' || b.getAttribute('data-used') === 'true' || b.getAttribute('data-filled') === 'true' || b.getAttribute('data-in-slot') === 'true') return true;
    if (b.hasAttribute('data-drop') || b.hasAttribute('data-blank')) return true;
    const slotParent = b.closest('[data-slot], [data-blank], [data-drop-zone], [data-filled], [data-answer-slot], [data-matched], .drop-slot, .blank-btn');
    return !!slotParent && slotParent !== card;
  };
  const isSelectedBtn = (b) => b.classList.contains('selected') || b.getAttribute('aria-pressed') === 'true' || b.getAttribute('data-selected') === 'true';

  const buttons = [...card.querySelectorAll('button')].filter(isEnabled);
  const nonSlotButtons = buttons.filter((b) => {
    if (isSlotButton(b)) return false;
    const t = clean(b.innerText);
    return t && !isSubmit(t) && !isDrop(t) && !isBlank(t);
  });
  const draggables = nonSlotButtons.filter((b) => b.getAttribute('draggable') === 'true');
  const pool = preferDraggable && draggables.length ? draggables : nonSlotButtons;

  const wantRaw = clean(targetText);
  const wantNorm = norm(wantRaw);
  const findAll = (list) => {
    const exact = list.filter((b) => clean(b.innerText) === wantRaw);
    if (exact.length) return exact;
    return list.filter((b) => norm(b.innerText) === wantNorm && sameSymbols(b.innerText, wantRaw));
  };

  let matches = findAll(pool);
  if (!matches.length && !preferDraggable) {
    matches = findAll(buttons.filter((b) => !isSubmit(clean(b.innerText))));
  }

  if (!matches.length) {
    if (preferDraggable) {
      const slotMatches = findAll(buttons.filter((b) => isSlotButton(b)));
      if (slotMatches.length) return { alreadyPlacedOnly: true, text: wantRaw };
    }
    return null;
  }

  let el = matches[0];
  if (matches.length > 1) {
    const siblingScore = (b) => {
      let p = b.parentElement;
      if (!p) return 0;
      if (p.querySelectorAll('button').length === 1 && p.parentElement) p = p.parentElement;
      const draggables = [...p.querySelectorAll('button[draggable="true"]')].filter((x) => isEnabled(x) && !isSlotButton(x)).length;
      if (draggables > 0) return draggables;
      return [...p.querySelectorAll('button')].filter((x) => isEnabled(x) && !isSlotButton(x) && !isDrop(x) && !isBlank(clean(x.innerText)) && !isSubmit(clean(x.innerText))).length;
    };
    matches.sort((a, b) => {
      const selDiff = Number(isSelectedBtn(a)) - Number(isSelectedBtn(b));
      if (selDiff !== 0) return selDiff;
      const sibDiff = siblingScore(b) - siblingScore(a);
      if (sibDiff !== 0) return sibDiff;
      return b.getBoundingClientRect().top - a.getBoundingClientRect().top;
    });
    el = matches[0];
  }

  const { r, didScroll } = ensureInView(el);
  const pickUnobstructedPoint = (target, rect) => {
    const hud = document.getElementById('g3q-ai-bridge-widget');
    const isHit = (px, py) => {
      const hit = document.elementFromPoint(px, py);
      if (!hit || (hud && (hit === hud || hud.contains(hit)))) return false;
      return hit === target || target.contains(hit);
    };
    const left = Math.max(0, rect.left);
    const right = Math.min(window.innerWidth, rect.right);
    const top = Math.max(0, rect.top);
    const bottom = Math.min(window.innerHeight, rect.bottom);
    const midY = (top + bottom) / 2;
    for (const fx of [0.5, 0.72, 0.85, 0.28, 0.15]) {
      const px = left + (right - left) * fx;
      if (isHit(px, midY)) return { x: px, y: midY };
    }
    const midX = (left + right) / 2;
    for (const fy of [0.25, 0.75]) {
      const py = top + (bottom - top) * fy;
      if (isHit(midX, py)) return { x: midX, y: py };
    }
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, obscured: true };
  };
  const pt = pickUnobstructedPoint(el, r);
  const subBtn = [...card.querySelectorAll('button')].find((b) => b.offsetParent !== null && /^(?:submit(?:\s*answer)?|સબમિટ(?:\s*કરો)?|सबमिट(?:\s*करें)?|जमा\s*करें)$/i.test(stripIcon(b.innerText)));
  const submitState = !subBtn ? 'missing' : (subBtn.disabled || subBtn.getAttribute('aria-disabled') === 'true' ? 'disabled' : 'ready');
  let submitPos = null;
  if (submitState === 'ready') {
    const sr = subBtn.getBoundingClientRect();
    const inView = sr.width > 0 && sr.height > 0 && sr.top >= 0 && sr.bottom <= window.innerHeight && sr.left >= 0 && sr.right <= window.innerWidth;
    if (inView) {
      const spt = pickUnobstructedPoint(subBtn, sr);
      if (!spt.obscured) {
        const nextRe = /^(?:next\s*question|view\s*result|see\s*result|આગળ(?:નો\s*પ્રશ્ન)?|પરિણામ\s*જુઓ|પરિણામ|अगला\s*प्रश्न|परिणाम\s*देखें|अगला|परिणाम)$/i;
        const hasNext = [...document.querySelectorAll('button')].some((b) => b.offsetParent !== null && !b.disabled && b.getAttribute('aria-disabled') !== 'true' && nextRe.test(stripIcon(b.innerText)));
        submitPos = { state: 'ready', x: spt.x, y: spt.y, hasNext };
      }
    }
  }
  return {
    x: pt.x,
    y: pt.y,
    obscured: !!pt.obscured,
    text: clean(el.innerText),
    isSelected: isSelectedBtn(el),
    didScroll,
    submitState,
    submitPos
  };
}

function getExactButtonState(label, scopeCardOnly) {
  const toAscii = (s) => String(s ?? '').replace(/[૦-૯०-९]/g, (ch) => {
    const g = '૦૧૨૩૪૫૬૭૮૯'.indexOf(ch); if (g >= 0) return String(g);
    const d = '०१२३४५६७८९'.indexOf(ch); return d >= 0 ? String(d) : ch;
  });
  const clean = (s) => String(s || '').replace(/[\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
  const stripIcon = (s) => clean(s).replace(/[\u2190-\u21FF\u2794-\u27BF\u2039\u203A›»→←\u2713\u2714\u25B6\u25BC\u2B05-\u2B07\uFE0F]+$/g, '').trim();
  const root = scopeCardOnly
    ? ([...document.querySelectorAll('[data-quiz-question-card]')].find((c) => c.offsetParent !== null) || document.querySelector('[data-quiz-question-card]'))
    : document;
  if (!root) return { state: scopeCardOnly ? 'card-missing' : 'missing' };

  const isSubmitWanted = label === 'Submit';
  const blankMatch = toAscii(label).match(/^___\s*(\d+)$/);
  const matchFn = (b) => {
    if (b.offsetParent === null) return false;
    const t = clean(b.innerText);
    if (isSubmitWanted) {
      return /^(?:submit(?:\s*answer)?|સબમિટ(?:\s*કરો)?|सबमिट(?:\s*करें)?|जमा\s*करें)$/i.test(stripIcon(t));
    }
    if (blankMatch) {
      return new RegExp('^___\\s*' + blankMatch[1] + '$').test(toAscii(t));
    }
    return t === label;
  };

  const el = [...root.querySelectorAll('button')].find(matchFn);
  if (!el) return { state: 'missing' };
  if (el.disabled || el.getAttribute('aria-disabled') === 'true') return { state: 'disabled' };
  const r0 = el.getBoundingClientRect();
  if (r0.top < 0 || r0.bottom > window.innerHeight) el.scrollIntoView({ block: 'center', behavior: 'instant' });
  const r = el.getBoundingClientRect();
  const pickUnobstructedPoint = (target, rect) => {
    const hud = document.getElementById('g3q-ai-bridge-widget');
    const isHit = (px, py) => {
      const hit = document.elementFromPoint(px, py);
      if (!hit || (hud && (hit === hud || hud.contains(hit)))) return false;
      return hit === target || target.contains(hit);
    };
    const left = Math.max(0, rect.left);
    const right = Math.min(window.innerWidth, rect.right);
    const top = Math.max(0, rect.top);
    const bottom = Math.min(window.innerHeight, rect.bottom);
    const midY = (top + bottom) / 2;
    for (const fx of [0.5, 0.72, 0.85, 0.28, 0.15]) {
      const px = left + (right - left) * fx;
      if (isHit(px, midY)) return { x: px, y: midY };
    }
    const midX = (left + right) / 2;
    for (const fy of [0.25, 0.75]) {
      const py = top + (bottom - top) * fy;
      if (isHit(midX, py)) return { x: midX, y: py };
    }
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, obscured: true };
  };
  const pt = pickUnobstructedPoint(el, r);
  return { state: 'ready', x: pt.x, y: pt.y, obscured: !!pt.obscured };
}

function getFillStepState(optionText, blankNumber) {
  const toAscii = (s) => String(s ?? '').replace(/[૦-૯०-९]/g, (ch) => {
    const g = '૦૧૨૩૪૫૬૭૮૯'.indexOf(ch); if (g >= 0) return String(g);
    const d = '०१२३४५६७८९'.indexOf(ch); return d >= 0 ? String(d) : ch;
  });
  const norm = (s) => toAscii(s).normalize('NFC').toLowerCase().replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
  const symSig = (s) => String(s ?? '').normalize('NFC').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\u00A0/g, ' ').replace(/[\u2212\u2013]/g, '-').replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').trim().replace(/[.,;:।]+$/g, '').replace(/[\p{L}\p{M}\p{N}\s]+/gu, '');
  const sameSymbols = (a, b) => symSig(a) === symSig(b);
  const clean = (s) => String(s || '').replace(/[\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
  const stripIcon = (s) => clean(s).replace(/[\u2190-\u21FF\u2794-\u27BF\u2039\u203A›»→←\u2713\u2714\u25B6\u25BC\u2B05-\u2B07\uFE0F]+$/g, '').trim();
  const isSubmit = (t) => /^(?:submit(?:\s*answer)?|સબમિટ(?:\s*કરો)?|सबमिट(?:\s*करें)?|जमा\s*करें)$/i.test(stripIcon(t));
  const isDrop = (t) => /^(?:drop\s*here|અહીં\s*(?:મૂકો|ડ્રોપ\s*કરો)|यहा[ँं]\s*(?:छोड़ें|डालें|रखें))$/i.test(stripIcon(t));
  const isBlank = (t) => /^___\s*[\d૦-૯०-९]+$/.test(clean(t));
  const isEnabled = (b) => b.offsetParent !== null && !b.disabled && b.getAttribute('aria-disabled') !== 'true';
  const isSelectedBtn = (b) => b.classList.contains('selected') || b.getAttribute('aria-pressed') === 'true' || b.getAttribute('data-selected') === 'true';

  const cards = [...document.querySelectorAll('[data-quiz-question-card]')];
  const card = cards.find((c) => c.offsetParent !== null) || cards[0];
  if (!card) return { blankState: 'missing', opt: null };

  const allVisibleBtns = [...card.querySelectorAll('button')].filter((b) => b.offsetParent !== null);
  const textCache = new Map();
  const getText = (b) => {
    let t = textCache.get(b);
    if (t === undefined) {
      t = clean(b.innerText);
      textCache.set(b, t);
    }
    return t;
  };
  const blankRe = new RegExp('^___\\s*' + String(blankNumber) + '$');
  const blankEl = allVisibleBtns.find((b) => blankRe.test(toAscii(getText(b))));
  if (!blankEl) return { blankState: 'missing', opt: null };
  if (blankEl.disabled || blankEl.getAttribute('aria-disabled') === 'true') return { blankState: 'disabled', opt: null };

  const isSlotButton = (b) => {
    if (b.classList.contains('drop-slot') || b.classList.contains('blank-btn')) return true;
    if (b.getAttribute('data-placed') === 'true' || b.getAttribute('data-used') === 'true' || b.getAttribute('data-filled') === 'true' || b.getAttribute('data-in-slot') === 'true') return true;
    if (b.hasAttribute('data-drop') || b.hasAttribute('data-blank')) return true;
    const slotParent = b.closest('[data-slot], [data-blank], [data-drop-zone], [data-filled], [data-answer-slot], [data-matched], .drop-slot, .blank-btn');
    return !!slotParent && slotParent !== card;
  };

  const enabled = allVisibleBtns.filter(isEnabled);
  const nonSlot = enabled.filter((b) => {
    if (isSlotButton(b)) return false;
    const t = getText(b);
    return t && !isSubmit(t) && !isDrop(t) && !isBlank(t);
  });
  const draggables = nonSlot.filter((b) => b.getAttribute('draggable') === 'true');
  const pool = draggables.length ? draggables : nonSlot;
  const wantRaw = clean(optionText);
  const wantNorm = norm(wantRaw);
  const findAll = (list) => {
    const exact = list.filter((b) => getText(b) === wantRaw);
    return exact.length ? exact : list.filter((b) => {
      const t = getText(b);
      return norm(t) === wantNorm && sameSymbols(t, wantRaw);
    });
  };

  const matches = findAll(pool);
  if (!matches.length) {
    const slotMatches = findAll(enabled.filter(isSlotButton));
    if (slotMatches.length) return { blankState: 'ready', opt: { alreadyPlacedOnly: true, text: wantRaw }, blankPos: null };
    return { blankState: 'ready', opt: null, blankPos: null };
  }

  let optEl = matches[0];
  if (matches.length > 1) {
    const siblingScore = (b) => {
      let p = b.parentElement;
      if (!p) return 0;
      if (p.querySelectorAll('button').length === 1 && p.parentElement) p = p.parentElement;
      const draggables = [...p.querySelectorAll('button[draggable="true"]')].filter((x) => isEnabled(x) && !isSlotButton(x)).length;
      if (draggables > 0) return draggables;
      return [...p.querySelectorAll('button')].filter((x) => isEnabled(x) && !isSlotButton(x) && !isDrop(getText(x)) && !isBlank(getText(x)) && !isSubmit(getText(x))).length;
    };
    matches.sort((a, b) => {
      const selDiff = Number(isSelectedBtn(a)) - Number(isSelectedBtn(b));
      if (selDiff !== 0) return selDiff;
      const sibDiff = siblingScore(b) - siblingScore(a);
      if (sibDiff !== 0) return sibDiff;
      return b.getBoundingClientRect().top - a.getBoundingClientRect().top;
    });
    optEl = matches[0];
  }

  const or0 = optEl.getBoundingClientRect();
  let didScroll = false;
  if (or0.top < 0 || or0.bottom > window.innerHeight) {
    optEl.scrollIntoView({ block: 'center', behavior: 'instant' });
    didScroll = true;
  }
  const pickUnobstructedPoint = (target, rect) => {
    const hud = document.getElementById('g3q-ai-bridge-widget');
    const isHit = (px, py) => {
      const hit = document.elementFromPoint(px, py);
      if (!hit || (hud && (hit === hud || hud.contains(hit)))) return false;
      return hit === target || target.contains(hit);
    };
    const left = Math.max(0, rect.left);
    const right = Math.min(window.innerWidth, rect.right);
    const top = Math.max(0, rect.top);
    const bottom = Math.min(window.innerHeight, rect.bottom);
    const midY = (top + bottom) / 2;
    for (const fx of [0.5, 0.72, 0.85, 0.28, 0.15]) {
      const px = left + (right - left) * fx;
      if (isHit(px, midY)) return { x: px, y: midY };
    }
    const midX = (left + right) / 2;
    for (const fy of [0.25, 0.75]) {
      const py = top + (bottom - top) * fy;
      if (isHit(midX, py)) return { x: midX, y: py };
    }
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, obscured: true };
  };
  const or = optEl.getBoundingClientRect();
  const optPt = pickUnobstructedPoint(optEl, or);
  const br = blankEl.getBoundingClientRect();
  const vw = window.innerWidth;
  const blankInView = br.top >= 0 && br.bottom <= window.innerHeight && br.left >= 0 && br.right <= vw;
  const blankPt = blankInView ? pickUnobstructedPoint(blankEl, br) : null;
  let blankIdentity = null;
  if (!didScroll && blankPt && !blankPt.obscured) {
    const hitTarget = document.elementFromPoint(blankPt.x, blankPt.y)?.closest('button');
    if (hitTarget && card.contains(hitTarget) && hitTarget.offsetParent !== null) {
      const hitText = String(hitTarget.innerText || hitTarget.textContent || '')
        .replace(/[૦-૯]/g, (c) => String(c.charCodeAt(0) - 0x0ae6))
        .replace(/[०-९]/g, (c) => String(c.charCodeAt(0) - 0x0966))
        .trim();
      const placeholder = hitText.match(/^_+\s*(\d+)$/);
      if (placeholder) {
        if (Number(placeholder[1]) !== Number(blankNumber)) {
          blankIdentity = { kind: 'wrong-target' };
        } else {
          const buttons = [...card.querySelectorAll('button')];
          if (hitTarget.id && buttons.filter((el) => el.id === hitTarget.id).length === 1) {
            blankIdentity = { kind: 'id', value: hitTarget.id };
          } else {
            const dataBlank = hitTarget.getAttribute('data-blank');
            if (dataBlank !== null && buttons.filter((el) => el.getAttribute('data-blank') === dataBlank).length === 1) {
              blankIdentity = { kind: 'data', value: dataBlank };
            } else if (hitTarget.classList.contains('blank-btn')) {
              const blanks = [...card.querySelectorAll('button.blank-btn')];
              blankIdentity = { kind: 'ordinal', index: blanks.indexOf(hitTarget), count: blanks.length };
            }
          }
        }
      }
    }
  }
  return {
    blankState: 'ready',
    opt: {
      x: optPt.x,
      y: optPt.y,
      obscured: !!optPt.obscured,
      text: getText(optEl),
      isSelected: isSelectedBtn(optEl),
      didScroll
    },
    blankPos: blankPt ? { x: blankPt.x, y: blankPt.y, obscured: !!blankPt.obscured } : null,
    blankIdentity
  };
}

function getMatchDropCoords(rowText, rowIndex, totalRows) {
  const toAscii = (s) => String(s ?? '').replace(/[૦-૯०-९]/g, (ch) => {
    const g = '૦૧૨૩૪૫૬૭૮૯'.indexOf(ch); if (g >= 0) return String(g);
    const d = '०१२३४५६७८९'.indexOf(ch); return d >= 0 ? String(d) : ch;
  });
  const norm = (s) => toAscii(s).normalize('NFC').toLowerCase().replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
  const symSig = (s) => String(s ?? '').normalize('NFC').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\u00A0/g, ' ').replace(/[\u2212\u2013]/g, '-').replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').trim().replace(/[.,;:।]+$/g, '').replace(/[\p{L}\p{M}\p{N}\s]+/gu, '');
  const sameSymbols = (a, b) => symSig(a) === symSig(b);
  const clean = (s) => String(s || '').replace(/[\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
  const stripIcon = (s) => clean(s).replace(/[\u2190-\u21FF\u2794-\u27BF\u2039\u203A›»→←\u2713\u2714\u25B6\u25BC\u2B05-\u2B07\uFE0F]+$/g, '').trim();
  const isDrop = (b) => /^(?:drop\s*here|અહીં\s*(?:મૂકો|ડ્રોપ\s*કરો)|यहा[ँं]\s*(?:छोड़ें|डालें|रखें))$/i.test(stripIcon(b.innerText));
  const card = [...document.querySelectorAll('[data-quiz-question-card]')].find((c) => c.offsetParent !== null) || document.querySelector('[data-quiz-question-card]');
  if (!card) return null;

  const allVisibleDrops = [...card.querySelectorAll('button')].filter(
    (b) => b.offsetParent !== null && isDrop(b)
  );
  const drops = allVisibleDrops.filter(
    (b) => !b.disabled && b.getAttribute('aria-disabled') !== 'true'
  );
  if (!drops.length) return null;

  const rawRow = clean(rowText);
  const want = norm(rawRow);
  const sortTopLeft = (arr) => [...arr].sort((a, b) => {
    const ar = a.getBoundingClientRect();
    const br = b.getBoundingClientRect();
    return (ar.top - br.top) || (ar.left - br.left);
  });

  // Tier 1: Row-wrapper ancestor owning EXACTLY 1 drop button
  const getRowLabel = (dropBtn) => {
    let cur = dropBtn.parentElement;
    while (cur && cur !== card) {
      if (drops.some((b) => b !== dropBtn && cur.contains(b))) break;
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
      const txt = clean(out.join(' '));
      if (norm(txt)) return txt;
      cur = cur.parentElement;
    }
    return '';
  };

  let match = null;
  let tier = 0;
  const annotated = drops.map((btn) => {
    const rawLabel = getRowLabel(btn);
    return { btn, rawLabel, label: norm(rawLabel) };
  });

  if (want) {
    const exactT1 = annotated.filter((a) => a.label && a.label === want && sameSymbols(a.rawLabel, rawRow));
    if (exactT1.length) {
      const sorted = sortTopLeft(exactT1.map((a) => a.btn));
      match = { btn: sorted[0] };
      tier = 1;
    } else {
      const ww = new Set(want.split(' ').filter(Boolean));
      const candidates = annotated.filter((a) => {
        if (!a.label || !sameSymbols(a.rawLabel, rawRow)) return false;
        const lw = new Set(a.label.split(' ').filter(Boolean));
        const ratio = Math.min(a.label.length, want.length) / Math.max(a.label.length, want.length);
        if (ratio < 0.55) return false;
        return [...ww].every((w) => lw.has(w)) || [...lw].every((w) => ww.has(w));
      });
      if (candidates.length === 1) {
        match = candidates[0];
        tier = 1;
      }
    }
  }

  // Tier 2: Visual Y-coordinate pairing (2-column CSS Grid/Flexbox with NO shared row wrapper, e.g. quiz.g3q.ai!)
  if (!match && want) {
    const labelCandidates = [...card.querySelectorAll('div, span, p, label, td, th, li, dt, dd')].filter((el) => {
      if (el.offsetParent === null || el.closest('button, h1, h2, h3, [role="status"], .feedback, [data-feedback], [aria-hidden="true"]')) return false;
      if (el.querySelector('button')) return false;
      const t = clean(el.innerText || el.textContent);
      return t && norm(t) === want && sameSymbols(t, rawRow);
    });
    // Keep only deepest matching elements so containers aren't picked over actual label cells
    const leafLabels = labelCandidates.filter(
      (el) => !labelCandidates.some((other) => other !== el && el.contains(other))
    );
    if (leafLabels.length) {
      let bestPair = null;
      for (const labelEl of leafLabels) {
        const lr = labelEl.getBoundingClientRect();
        const labelY = lr.top + lr.height / 2;
        for (const btn of drops) {
          const br = btn.getBoundingClientRect();
          if (lr.right > br.left + 8) continue;
          const dist = Math.abs((br.top + br.height / 2) - labelY);
          const xGap = Math.max(0, br.left - lr.right);
          const maxDist = Math.max(28, Math.min(180, Math.max(lr.height, br.height) * 0.85));
          if (dist <= maxDist && (!bestPair || dist < bestPair.dist - 2 || (Math.abs(dist - bestPair.dist) <= 2 && xGap < bestPair.xGap))) {
            bestPair = { btn, dist, xGap };
          }
        }
      }
      if (bestPair) {
        match = { btn: bestPair.btn };
        tier = 2;
      }
    }
  }

  // Tier 3: Only use positional fallback when ALL rows are still empty (never silently click wrong row!)
  if (!match) {
    const sortedDrops = sortTopLeft(drops);
    if (typeof totalRows === 'number' && sortedDrops.length === totalRows && typeof rowIndex === 'number' && rowIndex >= 0 && rowIndex < sortedDrops.length) {
      match = { btn: sortedDrops[rowIndex] };
      tier = 3;
    }
  }

  if (!match) return null;

  const el = match.btn;
  const r0 = el.getBoundingClientRect();
  let didScroll = false;
  if (r0.top < 0 || r0.bottom > window.innerHeight) {
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    didScroll = true;
  }
  const r = el.getBoundingClientRect();
  const pickUnobstructedPoint = (target, rect) => {
    const hud = document.getElementById('g3q-ai-bridge-widget');
    const isHit = (px, py) => {
      const hit = document.elementFromPoint(px, py);
      if (!hit || (hud && (hit === hud || hud.contains(hit)))) return false;
      return hit === target || target.contains(hit);
    };
    const left = Math.max(0, rect.left);
    const right = Math.min(window.innerWidth, rect.right);
    const top = Math.max(0, rect.top);
    const bottom = Math.min(window.innerHeight, rect.bottom);
    const midY = (top + bottom) / 2;
    for (const fx of [0.5, 0.72, 0.85, 0.28, 0.15]) {
      const px = left + (right - left) * fx;
      if (isHit(px, midY)) return { x: px, y: midY };
    }
    const midX = (left + right) / 2;
    for (const fy of [0.25, 0.75]) {
      const py = top + (bottom - top) * fy;
      if (isHit(midX, py)) return { x: midX, y: py };
    }
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, obscured: true };
  };
  const pt = pickUnobstructedPoint(el, r);
  return { x: pt.x, y: pt.y, obscured: !!pt.obscured, remainingDrops: allVisibleDrops.length, tier, didScroll };
}

function getMatchStepState(optionText, rowText, rowIndex, totalRows) {
  const toAscii = (s) => String(s ?? '').replace(/[૦-૯०-९]/g, (ch) => {
    const g = '૦૧૨૩૪૫૬૭૮૯'.indexOf(ch); if (g >= 0) return String(g);
    const d = '०१२३४५६७८९'.indexOf(ch); return d >= 0 ? String(d) : ch;
  });
  const norm = (s) => toAscii(s).normalize('NFC').toLowerCase().replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
  const symSig = (s) => String(s ?? '').normalize('NFC').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\u00A0/g, ' ').replace(/[\u2212\u2013]/g, '-').replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').trim().replace(/[.,;:।]+$/g, '').replace(/[\p{L}\p{M}\p{N}\s]+/gu, '');
  const sameSymbols = (a, b) => symSig(a) === symSig(b);
  const clean = (s) => String(s || '').replace(/[\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
  const stripIcon = (s) => clean(s).replace(/[\u2190-\u21FF\u2794-\u27BF\u2039\u203A›»→←\u2713\u2714\u25B6\u25BC\u2B05-\u2B07\uFE0F]+$/g, '').trim();
  const isSubmit = (t) => /^(?:submit(?:\s*answer)?|સબમિટ(?:\s*કરો)?|सबमिट(?:\s*करें)?|जमा\s*करें)$/i.test(stripIcon(t));
  const isDropText = (t) => /^(?:drop\s*here|અહીં\s*(?:મૂકો|ડ્રોપ\s*કરો)|यहा[ँं]\s*(?:छोड़ें|डालें|रखें))$/i.test(stripIcon(t));
  const isBlank = (t) => /^___\s*[\d૦-૯०-९]+$/.test(clean(t));
  const isEnabled = (b) => b.offsetParent !== null && !b.disabled && b.getAttribute('aria-disabled') !== 'true';
  const isSelectedBtn = (b) => b.classList.contains('selected') || b.getAttribute('aria-pressed') === 'true' || b.getAttribute('data-selected') === 'true';

  const cards = [...document.querySelectorAll('[data-quiz-question-card]')];
  const card = cards.find((c) => c.offsetParent !== null) || cards[0];
  if (!card) return { opt: null, drop: null };

  const isSlotButton = (b) => {
    if (b.classList.contains('drop-slot') || b.classList.contains('blank-btn')) return true;
    if (b.getAttribute('data-placed') === 'true' || b.getAttribute('data-used') === 'true' || b.getAttribute('data-filled') === 'true' || b.getAttribute('data-in-slot') === 'true') return true;
    if (b.hasAttribute('data-drop') || b.hasAttribute('data-blank')) return true;
    const slotParent = b.closest('[data-slot], [data-blank], [data-drop-zone], [data-filled], [data-answer-slot], [data-matched], .drop-slot, .blank-btn');
    return !!slotParent && slotParent !== card;
  };

  const allVisibleBtns = [...card.querySelectorAll('button')].filter((b) => b.offsetParent !== null);
  const textCache = new Map();
  const getText = (b) => {
    let t = textCache.get(b);
    if (t === undefined) {
      t = clean(b.innerText);
      textCache.set(b, t);
    }
    return t;
  };
  const allVisibleDropCount = allVisibleBtns.filter((b) => isDropText(getText(b))).length;
  const enabled = allVisibleBtns.filter(isEnabled);
  const nonSlot = enabled.filter((b) => {
    if (isSlotButton(b)) return false;
    const t = getText(b);
    return t && !isSubmit(t) && !isDropText(t) && !isBlank(t);
  });
  const draggables = nonSlot.filter((b) => b.getAttribute('draggable') === 'true');
  const pool = draggables.length ? draggables : nonSlot;
  const wantRaw = clean(optionText);
  const wantNorm = norm(wantRaw);
  const findAll = (list) => {
    const exact = list.filter((b) => getText(b) === wantRaw);
    return exact.length ? exact : list.filter((b) => {
      const t = getText(b);
      return norm(t) === wantNorm && sameSymbols(t, wantRaw);
    });
  };

  let opt = null;
  const matches = findAll(pool);
  if (!matches.length) {
    const slotMatches = findAll(enabled.filter(isSlotButton));
    if (slotMatches.length) opt = { alreadyPlacedOnly: true, text: wantRaw };
  } else {
    let optEl = matches[0];
    if (matches.length > 1) {
      const siblingScore = (b) => {
        let p = b.parentElement;
        if (!p) return 0;
        if (p.querySelectorAll('button').length === 1 && p.parentElement) p = p.parentElement;
        const draggables = [...p.querySelectorAll('button[draggable="true"]')].filter((x) => isEnabled(x) && !isSlotButton(x)).length;
        if (draggables > 0) return draggables;
        return [...p.querySelectorAll('button')].filter((x) => isEnabled(x) && !isSlotButton(x) && !isDropText(getText(x)) && !isBlank(getText(x)) && !isSubmit(getText(x))).length;
      };
      matches.sort((a, b) => {
        const selDiff = Number(isSelectedBtn(a)) - Number(isSelectedBtn(b));
        if (selDiff !== 0) return selDiff;
        const sibDiff = siblingScore(b) - siblingScore(a);
        if (sibDiff !== 0) return sibDiff;
        return b.getBoundingClientRect().top - a.getBoundingClientRect().top;
      });
      optEl = matches[0];
    }
    const or0 = optEl.getBoundingClientRect();
    let didScroll = false;
    if (or0.top < 0 || or0.bottom > window.innerHeight) {
      optEl.scrollIntoView({ block: 'center', behavior: 'instant' });
      didScroll = true;
    }
    const or = optEl.getBoundingClientRect();
    const pickUnobstructedPointOpt = (target, rect) => {
      const hud = document.getElementById('g3q-ai-bridge-widget');
      const isHit = (px, py) => {
        const hit = document.elementFromPoint(px, py);
        if (!hit || (hud && (hit === hud || hud.contains(hit)))) return false;
        return hit === target || target.contains(hit);
      };
      const left = Math.max(0, rect.left);
      const right = Math.min(window.innerWidth, rect.right);
      const top = Math.max(0, rect.top);
      const bottom = Math.min(window.innerHeight, rect.bottom);
      const midY = (top + bottom) / 2;
      for (const fx of [0.5, 0.72, 0.85, 0.28, 0.15]) {
        const px = left + (right - left) * fx;
        if (isHit(px, midY)) return { x: px, y: midY };
      }
      const midX = (left + right) / 2;
      for (const fy of [0.25, 0.75]) {
        const py = top + (bottom - top) * fy;
        if (isHit(midX, py)) return { x: midX, y: py };
      }
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, obscured: true };
    };
    const optPt = pickUnobstructedPointOpt(optEl, or);
    opt = {
      x: optPt.x,
      y: optPt.y,
      obscured: !!optPt.obscured,
      text: getText(optEl),
      isSelected: isSelectedBtn(optEl),
      didScroll
    };
  }

  const drops = enabled.filter((b) => isDropText(getText(b)));
  if (!drops.length) return { opt, drop: null };

  const sortTopLeft = (arr) => [...arr].sort((a, b) => {
    const ar = a.getBoundingClientRect();
    const br = b.getBoundingClientRect();
    return (ar.top - br.top) || (ar.left - br.left);
  });
  const getRowLabel = (dropBtn) => {
    let cur = dropBtn.parentElement;
    while (cur && cur !== card) {
      if (drops.some((b) => b !== dropBtn && cur.contains(b))) break;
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
      const txt = clean(out.join(' '));
      if (norm(txt)) return txt;
      cur = cur.parentElement;
    }
    return '';
  };

  const rawRow = clean(rowText);
  const wantRow = norm(rawRow);
  let dropBtn = null;
  let tier = 0;

  if (wantRow) {
    const annotated = drops.map((btn) => {
      const rawLabel = getRowLabel(btn);
      return { btn, rawLabel, label: norm(rawLabel) };
    });
    const exactT1 = annotated.filter((a) => a.label && a.label === wantRow && sameSymbols(a.rawLabel, rawRow));
    if (exactT1.length) {
      dropBtn = sortTopLeft(exactT1.map((a) => a.btn))[0];
      tier = 1;
    } else {
      const ww = new Set(wantRow.split(' ').filter(Boolean));
      const candidates = annotated.filter((a) => {
        if (!a.label || !sameSymbols(a.rawLabel, rawRow)) return false;
        const lw = new Set(a.label.split(' ').filter(Boolean));
        const ratio = Math.min(a.label.length, wantRow.length) / Math.max(a.label.length, wantRow.length);
        if (ratio < 0.55) return false;
        return [...ww].every((w) => lw.has(w)) || [...lw].every((w) => ww.has(w));
      });
      if (candidates.length === 1) {
        dropBtn = candidates[0].btn;
        tier = 1;
      }
    }
  }

  if (!dropBtn && wantRow) {
    const labelCandidates = [...card.querySelectorAll('div, span, p, label, td, th, li, dt, dd')].filter((el) => {
      if (el.offsetParent === null || el.closest('button, h1, h2, h3, [role="status"], .feedback, [data-feedback], [aria-hidden="true"]')) return false;
      if (el.querySelector('button')) return false;
      const t = clean(el.innerText || el.textContent);
      return t && norm(t) === wantRow && sameSymbols(t, rawRow);
    });
    const leafLabels = labelCandidates.filter(
      (el) => !labelCandidates.some((other) => other !== el && el.contains(other))
    );
    if (leafLabels.length) {
      let bestPair = null;
      for (const labelEl of leafLabels) {
        const lr = labelEl.getBoundingClientRect();
        const labelY = lr.top + lr.height / 2;
        for (const btn of drops) {
          const br = btn.getBoundingClientRect();
          if (lr.right > br.left + 8) continue;
          const dist = Math.abs((br.top + br.height / 2) - labelY);
          const xGap = Math.max(0, br.left - lr.right);
          const maxDist = Math.max(28, Math.min(180, Math.max(lr.height, br.height) * 0.85));
          if (dist <= maxDist && (!bestPair || dist < bestPair.dist - 2 || (Math.abs(dist - bestPair.dist) <= 2 && xGap < bestPair.xGap))) {
            bestPair = { btn, dist, xGap };
          }
        }
      }
      if (bestPair) {
        dropBtn = bestPair.btn;
        tier = 2;
      }
    }
  }

  if (!dropBtn) {
    const sortedDrops = sortTopLeft(drops);
    if (typeof totalRows === 'number' && sortedDrops.length === totalRows && typeof rowIndex === 'number' && rowIndex >= 0 && rowIndex < sortedDrops.length) {
      dropBtn = sortedDrops[rowIndex];
      tier = 3;
    }
  }

  if (!dropBtn) return { opt, drop: null };
  const dr = dropBtn.getBoundingClientRect();
  const vw = window.innerWidth;
  const dropInView = dr.top >= 0 && dr.bottom <= window.innerHeight && dr.left >= 0 && dr.right <= vw;
  let dropPt = null;
  if (dropInView) {
    const hud = document.getElementById('g3q-ai-bridge-widget');
    const isHit = (px, py) => {
      const hit = document.elementFromPoint(px, py);
      if (!hit || (hud && (hit === hud || hud.contains(hit)))) return false;
      return hit === dropBtn || dropBtn.contains(hit);
    };
    const left = Math.max(0, dr.left);
    const right = Math.min(vw, dr.right);
    const top = Math.max(0, dr.top);
    const bottom = Math.min(window.innerHeight, dr.bottom);
    const midY = (top + bottom) / 2;
    for (const fx of [0.5, 0.72, 0.85, 0.28, 0.15]) {
      const px = left + (right - left) * fx;
      if (isHit(px, midY)) { dropPt = { x: px, y: midY, obscured: false }; break; }
    }
    if (!dropPt) {
      const midX = (left + right) / 2;
      for (const fy of [0.25, 0.75]) {
        const py = top + (bottom - top) * fy;
        if (isHit(midX, py)) { dropPt = { x: midX, y: py, obscured: false }; break; }
      }
    }
    if (!dropPt) dropPt = { x: dr.left + dr.width / 2, y: dr.top + dr.height / 2, obscured: true };
  }
  return {
    opt,
    drop: dropInView
      ? { x: dropPt.x, y: dropPt.y, obscured: !!dropPt.obscured, remainingDrops: allVisibleDropCount, tier, inView: true }
      : { remainingDrops: allVisibleDropCount, tier, inView: false }
  };
}

function countEmptyMatchDrops() {
  const clean = (s) => String(s || '').replace(/[\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
  const stripIcon = (s) => clean(s).replace(/[\u2190-\u21FF\u2794-\u27BF\u2039\u203A›»→←\u2713\u2714\u25B6\u25BC\u2B05-\u2B07\uFE0F]+$/g, '').trim();
  const isDrop = (b) => /^(?:drop\s*here|અહીં\s*(?:મૂકો|ડ્રોપ\s*કરો)|यहा[ँं]\s*(?:छोड़ें|डालें|रखें))$/i.test(stripIcon(b.innerText));
  const card = [...document.querySelectorAll('[data-quiz-question-card]')].find((c) => c.offsetParent !== null) || document.querySelector('[data-quiz-question-card]');
  if (!card) return -1;
  return [...card.querySelectorAll('button')].filter((b) => b.offsetParent !== null && isDrop(b)).length;
}

function getNextOrAdvanceState(expectedQNum) {
  const toAscii = (s) => String(s ?? '').replace(/[૦-૯०-९]/g, (ch) => {
    const g = '૦૧૨૩૪૫૬૭૮૯'.indexOf(ch); if (g >= 0) return String(g);
    const d = '०१२३४५६७८९'.indexOf(ch); return d >= 0 ? String(d) : ch;
  });
  const clean = (s) => String(s || '').replace(/[\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
  const stripIcon = (s) => clean(s).replace(/[\u2190-\u21FF\u2794-\u27BF\u2039\u203A›»→←\u2713\u2714\u25B6\u25BC\u2B05-\u2B07\uFE0F]+$/g, '').trim();
  const nextRe = /^(?:next\s*question|view\s*result|see\s*result|આગળ(?:નો\s*પ્રશ્ન)?|પરિણામ\s*જુઓ|પરિણામ|अगला\s*प्रश्न|परिणाम\s*देखें|अगला|परिणाम)$/i;
  const card = [...document.querySelectorAll('[data-quiz-question-card]')].find((c) => c.offsetParent !== null) || null;
  // Prefer the modal's Next / View Result button over any card button underneath it.
  const actions = [...document.querySelectorAll('button')].filter(
    (b) => b.offsetParent !== null && !b.disabled && b.getAttribute('aria-disabled') !== 'true' && nextRe.test(stripIcon(b.innerText))
  );
  const el = actions.find((b) => b.closest('[role="dialog"], dialog') || (card && !card.contains(b))) || actions[0] || null;
  if (el) {
    const hitPoint = () => {
      const rect = el.getBoundingClientRect();
      const left = Math.max(0, rect.left);
      const right = Math.min(window.innerWidth, rect.right);
      const top = Math.max(0, rect.top);
      const bottom = Math.min(window.innerHeight, rect.bottom);
      if (right - left < 4 || bottom - top < 4) return null;
      const midY = (top + bottom) / 2;
      for (const fraction of [0.5, 0.25, 0.75]) {
        const x = left + (right - left) * fraction;
        const hit = document.elementFromPoint(x, midY);
        if (hit && el.contains(hit)) return { state: 'next', x, y: midY, label: stripIcon(el.innerText) };
      }
      const midX = (left + right) / 2;
      for (const yFrac of [0.25, 0.75]) {
        const y = top + (bottom - top) * yFrac;
        const hit = document.elementFromPoint(midX, y);
        if (hit && el.contains(hit)) return { state: 'next', x: midX, y, label: stripIcon(el.innerText) };
      }
      return null;
    };
    const currentPoint = hitPoint();
    if (currentPoint) return currentPoint;
    el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    return hitPoint();
  }
  if (/\/results?(?:\/|$)/.test(location.pathname)) {
    return { state: 'result' };
  }
  if (!card && /(?:Total\s*Time|Time\s*Taken|Quiz\s*Complete|કુલ\s*સમય|कुल\s*समय)/i.test(document.body?.textContent || '')) {
    return { state: 'result' };
  }
  if (expectedQNum != null) {
    const dedicated = [...document.querySelectorAll('[data-question-progress], [data-question-counter], [data-quiz-header]')].find((el) => el.offsetParent !== null);
    const header = dedicated || [...document.querySelectorAll('header, [role="banner"]')].find((el) => el.offsetParent !== null);
    if (header) {
      const ascii = toAscii(header.innerText || '');
      const m = ascii.match(/(?:Question|Q|પ્રશ્ન|प्रश्न)\s*[:.\-]?\s*(\d+)\s*(?:\/|of)\s*(\d+)/i)
        || (dedicated ? ascii.replace(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g, '').replace(/(?:score|pts?|points?|સ્કોર|अंक)\s*[:=-]?\s*\d+\s*\/\s*\d+/gi, '').match(/\b(\d+)\s*\/\s*(\d+)\b/) : null);
      if (m) {
        const cur = Number(m[1]), tot = Number(m[2]);
        if (cur >= 1 && tot >= cur && tot <= 200 && cur > expectedQNum) return { state: 'advanced' };
      }
    }
  }
  return null;
}

// Verify only when the same visible row and a recognisable drop slot can be
// identified after the DOM update. Unknown layouts keep the existing checks.
function inspectMatchPlacement(x, y, rowText, optionText, options) {
  const clean = (s) => String(s || '').normalize('NFC').replace(/[\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
  const stripIcon = (s) => clean(s).replace(/[\u2190-\u21FF\u2794-\u27BF\u2039\u203A›»→←\u2713\u2714\u25B6\u25BC\u2B05-\u2B07\uFE0F]+$/g, '').trim();
  const card = [...document.querySelectorAll('[data-quiz-question-card]')].find((el) => el.offsetParent !== null);
  const target = document.elementFromPoint(x, y)?.closest('button');
  if (!card || !target || !card.contains(target) || target.offsetParent === null ||
      !(target.classList.contains('drop-slot') || target.hasAttribute('data-drop'))) return 'unknown';
  const labels = [...card.querySelectorAll('div, span, p, label, td, th, li, dt, dd')].filter((el) =>
    el.offsetParent !== null && !el.closest('button, [aria-hidden="true"], [role="status"], .feedback, [data-feedback]') &&
    !el.querySelector('button') && clean(el.innerText || el.textContent) === clean(rowText));
  const leafLabels = labels.filter((el) => !labels.some((other) => other !== el && el.contains(other)));
  if (leafLabels.length !== 1) return 'unknown';
  const labelRect = leafLabels[0].getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  const distance = Math.abs((labelRect.top + labelRect.height / 2) - (targetRect.top + targetRect.height / 2));
  // A nearby row is not evidence for this row. Require the centers to align
  // within the smaller element's height before drawing a conclusion.
  const maxDistance = Math.max(5, Math.min(labelRect.height, targetRect.height) * 0.65);
  if (labelRect.right > targetRect.left + 8 || distance > maxDistance) return 'unknown';
  const actual = stripIcon(target.innerText || target.textContent);
  if (actual === stripIcon(optionText)) return 'verified';
  if (/^(?:drop\s*here|અહીં\s*(?:મૂકો|ડ્રોપ\s*કરો)|यहा[ँं]\s*(?:छोड़ें|डालें|रखें))$/i.test(actual) ||
      (Array.isArray(options) && options.some((option) => stripIcon(option) === actual))) return 'mismatch';
  return 'unknown';
}

function captureBlankPlacement(x, y, blankNumber) {
  const card = [...document.querySelectorAll('[data-quiz-question-card]')].find((el) => el.offsetParent !== null);
  const target = document.elementFromPoint(x, y)?.closest('button');
  if (!card || !target || !card.contains(target) || target.offsetParent === null) return null;
  const text = String(target.innerText || target.textContent || '').replace(/[૦-૯]/g, c => String(c.charCodeAt(0) - 0x0ae6)).replace(/[०-९]/g, c => String(c.charCodeAt(0) - 0x0966)).trim();
  const placeholder = text.match(/^_+\s*(\d+)$/);
  if (!placeholder) return null;
  if (Number(placeholder[1]) !== Number(blankNumber)) return { kind: 'wrong-target' };
  const buttons = [...card.querySelectorAll('button')];
  if (target.id && buttons.filter((el) => el.id === target.id).length === 1) return { kind: 'id', value: target.id };
  const dataBlank = target.getAttribute('data-blank');
  if (dataBlank !== null && buttons.filter((el) => el.getAttribute('data-blank') === dataBlank).length === 1) return { kind: 'data', value: dataBlank };
  if (target.classList.contains('blank-btn')) {
    const blanks = [...card.querySelectorAll('button.blank-btn')];
    return { kind: 'ordinal', index: blanks.indexOf(target), count: blanks.length };
  }
  return null;
}

function inspectBlankPlacement(identity, optionText, options) {
  const card = [...document.querySelectorAll('[data-quiz-question-card]')].find((el) => el.offsetParent !== null);
  if (!card || !identity) return 'unknown';
  const buttons = [...card.querySelectorAll('button')];
  let matches = [];
  if (identity.kind === 'id') matches = buttons.filter((el) => el.id === identity.value);
  else if (identity.kind === 'data') matches = buttons.filter((el) => el.getAttribute('data-blank') === identity.value);
  else if (identity.kind === 'ordinal') {
    const blanks = [...card.querySelectorAll('button.blank-btn')];
    if (blanks.length !== identity.count) return 'unknown';
    matches = [blanks[identity.index]].filter(Boolean);
  }
  if (matches.length !== 1 || matches[0].offsetParent === null) return 'unknown';
  const clean = (s) => String(s || '').normalize('NFC').replace(/[\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '').replace(/\s+/g, ' ').trim().replace(/[\u2190-\u21FF\u2794-\u27BF\u2039\u203A›»→←\u2713\u2714\u25B6\u25BC\u2B05-\u2B07\uFE0F]+$/g, '').trim();
  const actual = clean(matches[0].innerText || matches[0].textContent);
  if (actual === clean(optionText)) return 'verified';
  if (/^_+\s*[\d૦-૯०-९]+$/.test(actual) || (Array.isArray(options) && options.some((option) => clean(option) === actual))) return 'mismatch';
  return 'unknown';
}

function getReorderIds(withPositions = false, withMeta = false) {
  const sample = () => {
    const card = [...document.querySelectorAll('[data-quiz-question-card]')].find((c) => c.offsetParent !== null && !c.closest('[aria-hidden="true"]'));
    if (!card) return null;
    const items = [...card.querySelectorAll('li[data-item-id]')].filter(li => li.offsetParent !== null && !li.closest('[aria-hidden="true"]'));
    const ids = items.map(li => li.dataset.itemId);
    if (!withPositions) {
      if (!withMeta) return ids;
      const explicitHandleSel = '[data-handle], [data-drag-handle], [aria-label*="drag" i], [aria-label*="reorder" i], [class*="grab" i], [class*="handle" i]';
      const hasExplicitHandle = items.length > 0 && items.some((li) => {
        const el = li.querySelector(explicitHandleSel);
        if (!el) return false;
        const r = el.getBoundingClientRect();
        return r.width >= 6 && r.height >= 6;
      });
      // Only prefer an alternative when every row advertises the same control.
      const alternateInput = !hasExplicitHandle && items.length > 0 &&
        (items.every(li => li.draggable) ||
         items.every(li => li.matches('[aria-roledescription="sortable"][aria-grabbed="false"][tabindex="0"]')));
      return { ids, hasExplicitHandle, alternateInput };
    }
    const boxes = items.map(li => li.getBoundingClientRect());
    const aligned = boxes.every((box, i) => {
      if (!i) return true;
      const prev = boxes[i - 1];
      const sameCol = Math.abs(box.left - prev.left) < Math.max(box.width, prev.width) * 0.5;
      return !sameCol || box.top >= prev.bottom - 2;
    });
    return { ids, aligned, positions: boxes.flatMap(box => [box.top, box.bottom]) };
  };
  const first = sample();
  if (!withPositions || !first?.aligned || document.hidden) return first;
  // Sample layout locally while visible. Hidden tabs use worker timers.
  return new Promise(resolve => {
    const finish = () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', finish);
      const last = sample();
      if (last?.aligned && last.ids.length === first.ids.length &&
          last.ids.every((id, i) => id === first.ids[i]) &&
          last.positions.every((v, i) => Math.abs(v - first.positions[i]) <= 1)) {
        last.stable = performance.now() - started >= 38;
      }
      resolve(last);
    };
    const started = performance.now();
    const timer = setTimeout(finish, 40);
    document.addEventListener('visibilitychange', finish);
  });
}

function getReorderDragCoords(itemId, targetIndex, opts = false) {
  // Support legacy boolean third arg (isAdjacent) or options object { mode: 'edge'|'overshoot'|'handle' }
  const mode = typeof opts === 'object' && opts && opts.mode ? opts.mode : 'edge';
  const card = [...document.querySelectorAll('[data-quiz-question-card]')].find((c) => c.offsetParent !== null && !c.closest('[aria-hidden="true"]'));
  if (!card) return null;
  const list = [...card.querySelectorAll('li[data-item-id]')].filter(li => li.offsetParent !== null && !li.closest('[aria-hidden="true"]'));
  const ids = list.map((li) => li.dataset.itemId);
  const from = list.findIndex((li) => li.dataset.itemId === itemId);
  if (from === targetIndex && from >= 0) return { ids, atTarget: true };
  if (from < 0 || targetIndex < 0 || targetIndex >= list.length) return { ids, invalid: true };
  const source = list[from];
  const target = list[targetIndex];
  const vh = window.innerHeight;
  const pad = mode === 'overshoot' ? 28 : 16;

  // Scroll inner overflow-y container first if list lives inside one
  let scroller = source.parentElement;
  while (scroller && scroller !== document.body && scroller !== document.documentElement) {
    const ov = getComputedStyle(scroller).overflowY;
    if ((ov === 'auto' || ov === 'scroll') && scroller.scrollHeight > scroller.clientHeight + 2) {
      break;
    }
    scroller = scroller.parentElement;
  }
  if (scroller && scroller !== document.body && scroller !== document.documentElement && scroller.contains(target)) {
    const cr = scroller.getBoundingClientRect();
    const sRect = source.getBoundingClientRect();
    const tRect = target.getBoundingClientRect();
    const top = Math.min(sRect.top, tRect.top);
    const bot = Math.max(sRect.bottom, tRect.bottom);
    if (top < cr.top + 8) scroller.scrollTop += (top - (cr.top + 8));
    else if (bot > cr.bottom - 8) scroller.scrollTop += (bot - (cr.bottom - 8));
  }

  const fits = (r) => r.top >= ((mode === 'overshoot' || mode === 'gap') ? 14 : 4) && r.bottom <= vh - ((mode === 'overshoot' || mode === 'gap') ? 14 : 4);
  let sr0 = source.getBoundingClientRect();
  let tr0 = target.getBoundingClientRect();

  if (!fits(sr0) || !fits(tr0)) {
    const top = Math.min(sr0.top, tr0.top);
    const bot = Math.max(sr0.bottom, tr0.bottom);
    if (bot - top > vh - pad * 2) {
      return { ids, tooTall: true, from, targetIndex, listLength: list.length };
    }
    if (top < pad) window.scrollBy({ top: top - pad, behavior: 'instant' });
    else if (bot > vh - pad) window.scrollBy({ top: bot - (vh - pad), behavior: 'instant' });
    sr0 = source.getBoundingClientRect();
    tr0 = target.getBoundingClientRect();
    if (!fits(sr0) || !fits(tr0)) {
      source.scrollIntoView({ block: 'center', behavior: 'instant' });
      sr0 = source.getBoundingClientRect();
      tr0 = target.getBoundingClientRect();
      if (!fits(tr0)) {
        return { ids, tooTall: true, from, targetIndex, listLength: list.length };
      }
    }
  }

  let x0 = sr0.left + sr0.width / 2;
  let y0 = sr0.top + sr0.height / 2;
  if (mode === 'handle') {
    const isVisBox = (el) => {
      const r = el.getBoundingClientRect();
      return r.width >= 6 && r.height >= 6 && r.top >= 0 && r.bottom <= vh;
    };
    const explicit = [...source.querySelectorAll('[data-handle], [data-drag-handle], [aria-label*="drag" i], [aria-label*="reorder" i], [class*="grab" i], [class*="handle" i]')].filter(isVisBox);
    let handle = explicit[0] || null;
    if (!handle) {
      const glyphEls = [...source.querySelectorAll('span, div, button, em, i')].filter((el) => /^[⋮⠿☰≡⇅↕]+$/.test(String(el.textContent || '').trim()) && isVisBox(el));
      handle = glyphEls[0] || null;
    }
    if (!handle) {
      const svgs = [...source.querySelectorAll('svg')].filter(isVisBox);
      handle = svgs[0] || null;
    }
    if (handle) {
      const hr = handle.getBoundingClientRect();
      x0 = hr.left + hr.width / 2;
      y0 = hr.top + hr.height / 2;
    } else {
      x0 = Math.max(sr0.left + 8, Math.min(sr0.right - 8, sr0.left + 20));
    }
  }

  const movingUp = from > targetIndex;
  const listEl = source.parentElement;
  const listRect = listEl ? listEl.getBoundingClientRect() : null;
  const minY = listRect ? Math.max(4, listRect.top - 10) : 4;
  const maxY = listRect ? Math.min(vh - 4, listRect.bottom + 10) : vh - 4;
  let y1;
  if (mode === 'overshoot') {
    // Stay inside the target card's leading edge so dragover/drop fires on target (not the empty gap between items).
    const offset = Math.min(18, Math.max(6, tr0.height * 0.32));
    y1 = movingUp ? tr0.top + offset : tr0.bottom - offset;
  } else if (mode === 'gap') {
    const prevEl = targetIndex > 0 ? list[targetIndex - 1] : null;
    const nextEl = targetIndex < list.length - 1 ? list[targetIndex + 1] : null;
    if (movingUp) {
      if (prevEl) {
        const pr = prevEl.getBoundingClientRect();
        if (tr0.top - pr.bottom < 2) return { ids, obstructed: true };
        y1 = (pr.bottom + tr0.top) / 2;
      } else {
        y1 = tr0.top - 8;
      }
    } else if (nextEl) {
      const nr = nextEl.getBoundingClientRect();
      if (nr.top - tr0.bottom < 2) return { ids, obstructed: true };
      y1 = (tr0.bottom + nr.top) / 2;
    } else {
      y1 = tr0.bottom + 8;
    }
  } else if (mode === 'center') {
    y1 = tr0.top + tr0.height / 2;
  } else {
    // Match proven edge targeting (~10px from target's leading edge, clamped for tiny items)
    const offset = Math.min(10, Math.max(4, tr0.height * 0.2));
    y1 = movingUp ? tr0.top + offset : tr0.bottom - offset;
  }
  y1 = Math.max(minY, Math.min(maxY, y1));

  if (document.elementFromPoint(x0, y0)?.closest('li[data-item-id]') !== source) {
    return { ids, obstructed: true };
  }
  return {
    ids,
    tooTall: false,
    x0,
    y0,
    x1: mode === 'handle' ? x0 : tr0.left + tr0.width / 2,
    y1
  };
}

function computeReorderAnchorIds(cur, want) {
  const rank = new Map(want.map((id, idx) => [id, idx]));
  const arr = cur.map((id) => rank.get(id));
  const n = arr.length;
  if (n <= 1) return new Set(cur);
  const dp = new Array(n).fill(1);
  const prev = new Array(n).fill(-1);
  let best = 0;
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < i; j++) {
      if (arr[j] < arr[i] && dp[j] + 1 > dp[i]) {
        dp[i] = dp[j] + 1;
        prev[i] = j;
      }
    }
    if (dp[i] > dp[best]) best = i;
  }
  const anchored = new Set();
  for (let i = best; i >= 0; i = prev[i]) anchored.add(cur[i]);
  return anchored;
}

function getReorderInsertIndex(cur, itemId, anchored, rank) {
  const myRank = rank.get(itemId);
  let targetIdx = 0;
  let seen = 0;
  for (let j = 0; j < cur.length; j++) {
    const id = cur[j];
    if (id === itemId) continue;
    if (anchored.has(id) && rank.get(id) < myRank) targetIdx = seen + 1;
    seen++;
  }
  return targetIdx;
}

async function waitReorderChange(tabId, prevIds, timeoutMs, shouldStop) {
  // Animated lists can change DOM order while the cards are still crossing.
  // Poll from the worker so a background quiz's throttled timers don't stall a drag.
  const start = Date.now();
  let anchor = null;
  let stableSince = start;
  while (!shouldStop()) {
    const next = await execInTab(tabId, getReorderIds, [true]);
    if (!next || !next.ids.length) throw new Error('Question card disappeared during reorder.');
    const now = Date.now();
    if (next.stable && !sameOrder(next.ids, prevIds)) return next.ids;
    if (!next.aligned || !anchor || !sameOrder(next.ids, anchor.ids) ||
        next.positions.some((value, i) => Math.abs(value - anchor.positions[i]) > 1)) {
      stableSince = now;
      anchor = next.aligned ? next : null;
    } else if (now - stableSince >= 38) {
      if (!sameOrder(next.ids, prevIds)) return next.ids;
      if (now - start >= timeoutMs) return null;
    }
    if (now - start > 1200) throw new Error('Cards are still moving. Wait for them to settle and retry.');
    await sleep(12);
  }
  return null;
}

async function isMatchRowFilledWith(tabId, rowText, optionText) {
  try {
    return await execInTab(tabId, (rowT, optT) => {
      const toAscii = (s) => String(s ?? '').replace(/[૦-૯०-९]/g, (ch) => {
        const g = '૦૧૨૩૪૫૬૭૮૯'.indexOf(ch); if (g >= 0) return String(g);
        const d = '०१२३४५६७८९'.indexOf(ch); return d >= 0 ? String(d) : ch;
      });
      const norm = (s) => toAscii(s).normalize('NFC').toLowerCase().replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();
      const clean = (s) => String(s || '').replace(/[\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
      const stripIcon = (s) => clean(s).replace(/[\u2190-\u21FF\u2794-\u27BF\u2039\u203A›»→←\u2713\u2714\u25B6\u25BC\u2B05-\u2B07\uFE0F]+$/g, '').trim();
      const card = [...document.querySelectorAll('[data-quiz-question-card]')].find((c) => c.offsetParent !== null) || document.querySelector('[data-quiz-question-card]');
      if (!card) return false;
      const symSig = (s) => String(s ?? '').normalize('NFC').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\u00A0/g, ' ').replace(/[\u2212\u2013]/g, '-').replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').trim().replace(/[.,;:।]+$/g, '').replace(/[\p{L}\p{M}\p{N}\s]+/gu, '');
      const sameSymbols = (a, b) => symSig(a) === symSig(b);
      const rawRow = clean(rowT);
      const rawOpt = stripIcon(optT);
      const wantRow = norm(rawRow);
      const wantOpt = norm(rawOpt);
      if (!wantRow || !wantOpt) return false;
      const labels = [...card.querySelectorAll('div, span, p, label, td, th, li, dt, dd')].filter((el) => {
        if (el.offsetParent === null || el.closest('button, h1, h2, h3, [role="status"], .feedback, [data-feedback], [aria-hidden="true"]')) return false;
        if (el.querySelector('button')) return false;
        const txt = clean(el.innerText || el.textContent);
        return norm(txt) === wantRow && sameSymbols(txt, rawRow);
      });
      const btns = [...card.querySelectorAll('button')].filter((b) => {
        if (b.offsetParent === null) return false;
        if (b.getAttribute('draggable') === 'true' && !b.classList.contains('drop-slot') && b.getAttribute('data-placed') !== 'true') return false;
        const txt = stripIcon(b.innerText);
        return norm(txt) === wantOpt && sameSymbols(txt, rawOpt);
      });
      if (!btns.length) return false;
      const leaves = labels.filter((el) => !labels.some((o) => o !== el && el.contains(o)));
      for (const l of leaves) {
        const lr = l.getBoundingClientRect();
        const ly = lr.top + lr.height / 2;
        for (const b of btns) {
          const br = b.getBoundingClientRect();
          if (lr.right > br.left + 8) continue;
          const dist = Math.abs((br.top + br.height / 2) - ly);
          if (dist <= Math.max(28, Math.min(180, Math.max(lr.height, br.height) * 0.85))) return true;
        }
      }
      return false;
    }, [rowText, optionText]);
  } catch {
    return false;
  }
}

async function applyParsedAnswer(tabId, question, parsed, questionStartedAt, isAuto = true, runId = autoRunId, aiMs = null, progressState = null) {
  if (submittedQuestionByTab.get(tabId) === question.signature) {
    throw new Error('This question may already have been submitted. Check the quiz and advance manually before retrying.');
  }
  const fillStartedAt = Date.now();
  const state = progressState || {
    completedFills: new Set(),
    seenFillBlanks: new Set(),
    completedPairs: new Set(),
    lastPairBeforeDrops: new Map(),
    lastPairTargets: new Map(),
    lastBlankTargets: new Map(),
    pickClicked: false,
    submitted: false
  };
  if (!state.lastPairTargets) state.lastPairTargets = new Map();
  if (!state.lastBlankTargets) state.lastBlankTargets = new Map();
  // A retry resumes the same budget. Leave headroom for browser scheduling.
  const takePacingTime = (ms) => {
    state.paceDeadline ??= fillStartedAt + 1500;
    state.paceLeft ??= 1000;
    const wait = Math.max(0, Math.min(ms, state.paceLeft, state.paceDeadline - Date.now()));
    state.paceLeft -= wait;
    return wait;
  };
  const pauseForAction = async (ms) => {
    const wait = takePacingTime(ms);
    if (wait >= 1) await sleepUntilCancelled(wait);
  };
  const shouldStop = () => debuggerCanceled || runId !== autoRunId ||
    (isAuto && (!settings.enabled || !isAutoMode())) ||
    (lastQuestionByTab.has(tabId) && lastQuestionByTab.get(tabId)?.signature !== question.signature);
  const stopBail = async (text) => {
    if (!settings.enabled && runId === autoRunId) {
      await emitStatus({ step: 'idle', text, startedAt: null, frozenMs: null }, tabId);
    }
  };

  const number = question.questionNumber;
  const finalAuto = isAuto && Number.isInteger(number?.total) && number.total > 0 && number.current === number.total;
  // A reload can reuse the URL, counter and text while an AI reply is in flight.
  const verifyPage = async (afterFill = false, submitPos = null) => {
    if (question.pageId == null) return { submitMoved: false };
    const { question: live, unsafeSubmit, unsafeChoice, unsafePlacement, submitMoved, liveOrder, finalSeconds } = await chrome.tabs.sendMessage(tabId, {
      type: 'GET_CURRENT_QUESTION', afterFill, submitPos, prepareInput: true,
      checkFinalClock: finalAuto && !!submitPos,
      expectedBlanks: submitPos && parsed.type === 'fill' ? parsed.picks.map(p => ({
        identity: state.lastBlankTargets.get(p.blankNumber), text: p.optionText
      })) : null,
      expectedPairs: submitPos && parsed.type === 'match' ? parsed.pairs : null,
      expectedChoice: parsed.type === 'pick' ? parsed.optionText : null
    }, { frameId: 0 });
    if (finalAuto && submitPos && (!Number.isFinite(finalSeconds) || finalSeconds < 60 || !settings.autoSubmit)) {
      throw new Error('Last question timing changed. Review before submitting manually.');
    }
    if (unsafePlacement) throw new Error('Answer placement changed before Submit. Review the quiz before submitting manually.');
    if (unsafeChoice) throw new Error('Selected option changed. Review the quiz before submitting manually.');
    if (unsafeSubmit) throw new Error('Selection or Submit button changed. Review the quiz before submitting manually.');
    if (live?.pageId !== question.pageId || live.signature !== question.signature ||
        (!afterFill && (!!live.hasMedia !== !!question.hasMedia || live.prompt !== question.prompt ||
          JSON.stringify(live.itemIds) !== JSON.stringify(question.itemIds)))) {
      const reloadErr = new Error('Quiz changed. Check the current question and retry.');
      if (submittedQuestionByTab.get(tabId) !== question.signature) reloadErr.quizReloaded = true;
      throw reloadErr;
    }
    // The question signature deliberately keeps the prompt's original indices.
    // A rerender can undo the drag without changing that signature.
    if (afterFill && parsed.type === 'order' && !sameOrder(liveOrder, parsed.orderedIds)) {
      const err = new Error('Reorder changed before Submit. Review the quiz before submitting manually.');
      err.retryReorder = submittedQuestionByTab.get(tabId) !== question.signature;
      throw err;
    }
    return { submitMoved: !!submitMoved };
  };
  let preSubmitWatchHandle = null;
  let preSubmitRes = null;
  let preSubmitFromBeforeClick = false;
  const startEarlySubmitWatch = () => {
    if (preSubmitWatchHandle || preSubmitRes) return;
    if (state.reviewDisagreement || !settings.autoSubmit || Number(settings.delaySec || 0) > 0) return;
    preSubmitWatchHandle = createTabWatch(tabId, 'submit', null, 8000, shouldStop);
    preSubmitWatchHandle.promise.catch(() => {});
  };
  if (shouldStop()) return;
  await verifyPage(state.completedFills.size > 0 || state.completedPairs.size > 0);
  if (shouldStop()) return;
  try {
  if (parsed.type === 'pick') {
    if (!state.pickClicked) {
      // Attach debugger BEFORE measuring coordinates so Chrome's "started debugging" infobar never shifts button Y mid-click.
      await ensureDebugger(tabId, 'quiz');
      if (shouldStop()) return;
      let pos = await execInTab(tabId, getOptionCoords, [parsed.optionText, false]);
      if (shouldStop()) return;
      if (!pos) throw new Error(`Option button not found: "${parsed.optionText}"`);
      if (!pos.isSelected) {
        if (pos.obscured) throw new Error(`Option "${parsed.optionText}" is covered by the HUD. Move the HUD and retry.`);
        if (pos.submitState === 'disabled') startEarlySubmitWatch();
        await cdpClick(tabId, pos.x, pos.y);
        // Verify selection took effect (catches dropped React click); retry once with fresh coordinates!
        if (pos.submitState === 'disabled') {
          if (preSubmitWatchHandle) {
            let raceTimer = null;
            const earlyRes = await Promise.race([
              preSubmitWatchHandle.promise.then(
                (r) => { if (raceTimer) { clearTimeout(raceTimer); raceTimer = null; } return r; },
                () => { if (raceTimer) { clearTimeout(raceTimer); raceTimer = null; } return null; }
              ),
              new Promise((resolve) => { raceTimer = setTimeout(() => { raceTimer = null; resolve(null); }, 180); })
            ]);
            if (raceTimer) { clearTimeout(raceTimer); raceTimer = null; }
            if (shouldStop()) {
              preSubmitWatchHandle?.cancel();
              return;
            }
            if (earlyRes && earlyRes.state === 'ready' && !pos.didScroll) {
              preSubmitRes = earlyRes;
              preSubmitFromBeforeClick = false;
              preSubmitWatchHandle = null;
            }
          } else {
            await sleep(180);
          }
          if (!preSubmitRes && !shouldStop()) {
            const recheck = await execInTab(tabId, getOptionCoords, [parsed.optionText, false]);
            if (recheck && !recheck.isSelected && recheck.submitState === 'disabled' && !recheck.obscured) {
              await cdpClick(tabId, recheck.x, recheck.y);
              pos = recheck;
            } else if (recheck) {
              pos = recheck;
            }
          }
        }
      }
      if (!finalAuto && !preSubmitRes && !state.reviewDisagreement && settings.autoSubmit && !(Number(settings.delaySec || 0) > 0) && pos.submitState === 'ready' && pos.submitPos && (pos.isSelected || !pos.didScroll)) {
        preSubmitRes = pos.submitPos;
        preSubmitFromBeforeClick = !pos.isSelected;
        preSubmitWatchHandle?.cancel();
        preSubmitWatchHandle = null;
      }
      state.pickClicked = true;
    }
  } else if (parsed.type === 'fill') {
    await ensureDebugger(tabId, 'quiz');
    if (shouldStop()) return;
    for (let pickIdx = 0; pickIdx < parsed.picks.length; pickIdx++) {
      const p = parsed.picks[pickIdx];
      if (state.completedFills.has(p.blankNumber)) continue;
      const perBlank = 1000 / parsed.picks.length;
      const thinkMs = perBlank * (0.38 + Math.random() * 0.16);
      await pauseForAction(thinkMs);
      if (shouldStop()) { preSubmitWatchHandle?.cancel(); await emitStatus({ step: 'idle', text: 'Paused', startedAt: null, frozenMs: null }, tabId); return; }
      const isLastFill = parsed.picks.slice(pickIdx + 1).every((x) => state.completedFills.has(x.blankNumber));
      let filled = false;
      for (let attempt = 0; attempt < 2 && !filled; attempt++) {
        if (attempt === 0) {
          let step = await execInTab(tabId, getFillStepState, [p.optionText, p.blankNumber]);
          if (shouldStop()) return;
          if (!step || step.blankState === 'missing') {
            if (state.seenFillBlanks.has(p.blankNumber)) {
              filled = true;
              break;
            }
            throw new Error(`Blank slot "___ ${p.blankNumber}" not found`);
          }
          state.seenFillBlanks.add(p.blankNumber);
          if (step.blankState === 'disabled') {
            await sleep(12);
            continue;
          }
          if (step.opt && step.opt.alreadyPlacedOnly) {
            throw new Error(`Option "${p.optionText}" is already placed (refusing to yank).`);
          }
          if (!step.opt) throw new Error(`Word button not found: "${p.optionText}"`);
          if (step.blankIdentity) state.lastBlankTargets.set(p.blankNumber, step.blankIdentity);
          if (!step.opt.isSelected) {
            if (step.opt.obscured) throw new Error(`Word "${p.optionText}" is covered by the HUD. Move the HUD and retry.`);
            await cdpClick(tabId, step.opt.x, step.opt.y);
            await pauseForAction(perBlank - thinkMs);
            if (shouldStop()) return;
            // Selecting a chip can wrap the sentence or rerender the entire card.
            // A confirmed selection lets us use fresh coordinates immediately.
            const fresh = await execInTab(tabId, getFillStepState, [p.optionText, p.blankNumber]);
            if (shouldStop()) return;
            if (fresh?.opt?.isSelected) step = fresh;
            else {
              await sleep(22);
              step.blankPos = null;
            }
          }
          let blankTarget = (step.opt.isSelected || !step.opt.didScroll) ? step.blankPos : null;
          if (!blankTarget) {
            const br = await execInTab(tabId, getExactButtonState, [`___ ${p.blankNumber}`, true]);
            if (br && br.state === 'card-missing') throw new Error('Question card disappeared during fill.');
            if (br && br.state === 'missing') {
              filled = true;
              break;
            }
            if (!br || br.state !== 'ready') {
              await sleep(12);
              continue;
            }
            blankTarget = br;
          }
          if (blankTarget.obscured) throw new Error(`Blank slot "___ ${p.blankNumber}" is covered by the HUD. Move the HUD and retry.`);
          const identity = (!step.opt.didScroll && step.blankPos && step.blankIdentity)
            ? step.blankIdentity
            : await execInTab(tabId, captureBlankPlacement, [blankTarget.x, blankTarget.y, p.blankNumber]);
          if (shouldStop()) { preSubmitWatchHandle?.cancel(); await stopBail('Paused'); return; }
          if (identity?.kind === 'wrong-target') throw new Error('Blank placement target changed. Review the quiz before retrying.');
          if (identity) state.lastBlankTargets.set(p.blankNumber, identity);
          if (isLastFill) startEarlySubmitWatch();
          await cdpClick(tabId, blankTarget.x, blankTarget.y);
        } else {
          // Verify late render didn't already fill the blank before touching any chip
          const preBlank = await execInTab(tabId, getExactButtonState, [`___ ${p.blankNumber}`, true]);
          if (preBlank && preBlank.state === 'card-missing') throw new Error('Question card disappeared during fill.');
          if (preBlank && preBlank.state === 'missing') {
            filled = true;
            break;
          }
          const optPos = await execInTab(tabId, getOptionCoords, [p.optionText, true]);
          if (shouldStop()) return;
          if (optPos && optPos.alreadyPlacedOnly) {
            throw new Error(`Option "${p.optionText}" is already placed (refusing to yank).`);
          }
          if (!optPos) throw new Error(`Word button not found: "${p.optionText}"`);
          if (!optPos.isSelected) {
            if (optPos.obscured) throw new Error(`Word "${p.optionText}" is covered by the HUD. Move the HUD and retry.`);
            await cdpClick(tabId, optPos.x, optPos.y);
            await sleep(32);
          }
          const blankRes = await execInTab(tabId, getExactButtonState, [`___ ${p.blankNumber}`, true]);
          if (blankRes && blankRes.state === 'card-missing') throw new Error('Question card disappeared during fill.');
          if (blankRes && blankRes.state === 'missing') {
            filled = true;
            break;
          }
          if (!blankRes || blankRes.state !== 'ready') {
            throw new Error(`Blank slot "___ ${p.blankNumber}" not ready`);
          }
          if (blankRes.obscured) throw new Error(`Blank slot "___ ${p.blankNumber}" is covered by the HUD. Move the HUD and retry.`);
          const identity = await execInTab(tabId, captureBlankPlacement, [blankRes.x, blankRes.y, p.blankNumber]);
          if (shouldStop()) { preSubmitWatchHandle?.cancel(); await stopBail('Paused'); return; }
          if (identity?.kind === 'wrong-target') throw new Error('Blank placement target changed. Review the quiz before retrying.');
          if (identity) state.lastBlankTargets.set(p.blankNumber, identity);
          if (isLastFill) startEarlySubmitWatch();
          await cdpClick(tabId, blankRes.x, blankRes.y);
        }

        const verified = await watchInTab(tabId, 'blank', p.blankNumber, attempt === 0 ? 260 : 320, shouldStop);
        if (verified === 'card-missing') throw new Error('Question card disappeared during fill.');
        filled = verified === 'filled';
      }
      if (shouldStop()) { preSubmitWatchHandle?.cancel(); await emitStatus({ step: 'idle', text: 'Paused', startedAt: null, frozenMs: null }, tabId); return; }
      if (!filled) throw new Error(`Blank slot "___ ${p.blankNumber}" stayed empty after clicking "${p.optionText}".`);
      const identity = state.lastBlankTargets.get(p.blankNumber);
      if (identity) {
        const outcome = await execInTab(tabId, inspectBlankPlacement, [identity, p.optionText, question.options]);
        if (shouldStop()) { preSubmitWatchHandle?.cancel(); await stopBail('Paused'); return; }
        if (outcome === 'mismatch') throw new Error(`Blank placement for "${p.optionText}" changed. Review the quiz before retrying.`);
      }
      state.completedFills.add(p.blankNumber);
    }
  } else if (parsed.type === 'match') {
    await ensureDebugger(tabId, 'quiz');
    if (shouldStop()) return;
    const totalRows = Array.isArray(question?.rows) ? question.rows.length : null;
    for (let pairIdx = 0; pairIdx < parsed.pairs.length; pairIdx++) {
      const pair = parsed.pairs[pairIdx];
      const pairKey = `${pair.rowIndex}|${pair.rowText}|${pair.optionText}`;
      if (state.completedPairs.has(pairKey)) continue;
      if (shouldStop()) { preSubmitWatchHandle?.cancel(); await emitStatus({ step: 'idle', text: 'Paused', startedAt: null, frozenMs: null }, tabId); return; }
      const isLastPair = parsed.pairs.slice(pairIdx + 1).every((x) => state.completedPairs.has(`${x.rowIndex}|${x.rowText}|${x.optionText}`));
      let placed = false;
      let beforeDrops = state.lastPairBeforeDrops.has(pairKey) ? state.lastPairBeforeDrops.get(pairKey) : -1;
      for (let attempt = 0; attempt < 2 && !placed; attempt++) {
        if (attempt === 0) {
          if (beforeDrops >= 0) {
            const lateDrops = await execInTab(tabId, countEmptyMatchDrops);
            if (lateDrops >= 0 && lateDrops < beforeDrops) {
              placed = true;
              break;
            }
          }
          const step = await execInTab(tabId, getMatchStepState, [pair.optionText, pair.rowText, pair.rowIndex, totalRows]);
          if (!step || !step.drop) {
            if (await isMatchRowFilledWith(tabId, pair.rowText, pair.optionText)) {
              placed = true;
              break;
            }
          }
          if (step && step.opt && step.opt.alreadyPlacedOnly) {
            throw new Error(`Match option "${pair.optionText}" is already placed (refusing to yank).`);
          }
          if (!step || !step.opt) throw new Error(`Match option not found: "${pair.optionText}"`);
          if (!step.drop) throw new Error(`Drop slot not found for row "${pair.rowText}"`);
          beforeDrops = step.drop.remainingDrops;
          state.lastPairBeforeDrops.set(pairKey, beforeDrops);
          const hasDupOpt = parsed.pairs.filter((x) => x.optionText === pair.optionText).length > 1;
          if (!step.opt.isSelected) {
            if (step.opt.obscured) throw new Error(`Match option "${pair.optionText}" is covered by the HUD. Move the HUD and retry.`);
            await cdpClick(tabId, step.opt.x, step.opt.y);
            await sleep(22);
          }
          let dropTarget = ((step.opt.isSelected || (!step.opt.didScroll && !hasDupOpt)) && step.drop.inView) ? step.drop : null;
          if (!dropTarget) {
            const freshDrop = await execInTab(tabId, getMatchDropCoords, [pair.rowText, pair.rowIndex, totalRows]);
            if (!freshDrop) {
              if (await isMatchRowFilledWith(tabId, pair.rowText, pair.optionText)) {
                placed = true;
                break;
              }
              const afterNow = await execInTab(tabId, countEmptyMatchDrops);
              if (beforeDrops >= 0 && afterNow >= 0 && afterNow < beforeDrops) {
                placed = true;
                break;
              }
              throw new Error(`Drop slot not found for row "${pair.rowText}"`);
            }
            dropTarget = freshDrop;
          }
          if (dropTarget.obscured) throw new Error(`Drop slot for row "${pair.rowText}" is covered by the HUD. Move the HUD and retry.`);
          if (isLastPair) startEarlySubmitWatch();
          state.lastPairTargets.set(pairKey, { x: dropTarget.x, y: dropTarget.y });
          await cdpClick(tabId, dropTarget.x, dropTarget.y);
        } else {
          // Verify late render didn't already decrement empty drops before touching any chip
          const currentDrops = await execInTab(tabId, countEmptyMatchDrops);
          if (beforeDrops >= 0 && currentDrops >= 0 && currentDrops < beforeDrops) {
            placed = true;
            break;
          }
          const optPos = await execInTab(tabId, getOptionCoords, [pair.optionText, true]);
          if (optPos && optPos.alreadyPlacedOnly) {
            throw new Error(`Match option "${pair.optionText}" is already placed (refusing to yank).`);
          }
          if (!optPos) throw new Error(`Match option not found: "${pair.optionText}"`);
          if (!optPos.isSelected) {
            if (optPos.obscured) throw new Error(`Match option "${pair.optionText}" is covered by the HUD. Move the HUD and retry.`);
            await cdpClick(tabId, optPos.x, optPos.y);
            await sleep(32);
          }
          const dropPos = await execInTab(tabId, getMatchDropCoords, [pair.rowText, pair.rowIndex, totalRows]);
          if (!dropPos) {
            const afterNow = await execInTab(tabId, countEmptyMatchDrops);
            if (beforeDrops >= 0 && afterNow >= 0 && afterNow < beforeDrops) {
              placed = true;
              break;
            }
            throw new Error(`Drop slot not found for row "${pair.rowText}"`);
          }
          if (dropPos.obscured) throw new Error(`Drop slot for row "${pair.rowText}" is covered by the HUD. Move the HUD and retry.`);
          if (beforeDrops < 0) {
            beforeDrops = dropPos.remainingDrops;
            state.lastPairBeforeDrops.set(pairKey, beforeDrops);
          }
          if (isLastPair) startEarlySubmitWatch();
          state.lastPairTargets.set(pairKey, { x: dropPos.x, y: dropPos.y });
          await cdpClick(tabId, dropPos.x, dropPos.y);
        }

        const verified = await watchInTab(tabId, 'match-drop', beforeDrops, attempt === 0 ? 260 : 320, shouldStop);
        placed = !!verified;
      }
      if (shouldStop()) { preSubmitWatchHandle?.cancel(); await emitStatus({ step: 'idle', text: 'Paused', startedAt: null, frozenMs: null }, tabId); return; }
      if (!placed) throw new Error(`Match row "${pair.rowText}" did not accept "${pair.optionText}".`);
      const point = state.lastPairTargets.get(pairKey);
      if (point) {
        const outcome = await execInTab(tabId, inspectMatchPlacement, [point.x, point.y, pair.rowText, pair.optionText, question.options]);
        if (shouldStop()) { preSubmitWatchHandle?.cancel(); await stopBail('Paused'); return; }
        if (outcome === 'mismatch') throw new Error(`Match placement for "${pair.rowText}" changed. Review the quiz before retrying.`);
      }
      state.completedPairs.add(pairKey);
    }
  } else if (parsed.type === 'order') {
    await ensureDebugger(tabId, 'quiz');
    if (shouldStop()) return;
    const want = parsed.orderedIds;
    if (!Array.isArray(want) || want.length < 2 || new Set(want).size !== want.length ||
        !sameOrder(want, parsed.orderNumbers?.map(n => question.itemIds[n - 1]))) {
      throw new Error('Invalid reorder indices. Check the original question.');
    }
    const initialReorder = await execInTab(tabId, getReorderIds, [false, true]);
    let cur = Array.isArray(initialReorder) ? initialReorder : initialReorder?.ids;
    if (!cur) throw new Error('Question card disappeared during reorder.');
    if (cur.length !== want.length || want.some((id) => !cur.includes(id))) {
      throw new Error(`Reorder items mismatch (expected ${want.length}, found ${cur.length}).`);
    }

    const idToNum = new Map(want.map((id, idx) => [id, parsed.orderNumbers[idx]]));
    const perMove = 1000 / Math.max(1, want.length - computeReorderAnchorIds(cur, want).size);
    const wantRank = new Map(want.map((id, idx) => [id, idx]));
    const rememberedMode = rememberedReorderModeByTab.get(tabId) || null;
    let preferredDragMode = (!Array.isArray(initialReorder) && initialReorder?.hasExplicitHandle)
      ? 'handle'
      : rememberedMode;
    const orderByPreferred = (strategies) => {
      if (!preferredDragMode) return strategies;
      const idx = strategies.findIndex((s) => s.mode === preferredDragMode);
      if (idx <= 0) return strategies;
      return [strategies[idx], ...strategies.slice(0, idx), ...strategies.slice(idx + 1)];
    };
    const recordWinningMode = (mode) => {
      preferredDragMode = mode;
      rememberedReorderModeByTab.set(tabId, mode);
    };
    const tryDragStrategies = async (itemId, targetIdx, strategies) => {
      let lastPrevOrder = null;
      const ordered = orderByPreferred(strategies);
      for (let si = 0; si < ordered.length; si++) {
        const st = ordered[si];
        if (shouldStop()) return { stopped: true };
        const glide = Math.min(400, perMove * (0.52 + Math.random() * 0.12));
        await pauseForAction(perMove - glide);
        if (shouldStop()) return { stopped: true };
        const drag = await execInTab(tabId, getReorderDragCoords, [itemId, targetIdx, { mode: st.mode }]);
        if (!drag) throw new Error('Question card disappeared during reorder.');
        if (shouldStop()) return { stopped: true };
        if (drag.ids.length !== want.length || want.some(id => !drag.ids.includes(id))) {
          throw new Error('Reorder items changed before dragging. Review the current question.');
        }
        cur = drag.ids;
        if (lastPrevOrder && !sameOrder(cur, lastPrevOrder)) {
          return { moved: true, ids: cur };
        }
        if (sameOrder(cur, want) || drag.atTarget) {
          return { moved: true, ids: cur };
        }
        if (drag.invalid) return { moved: false, tooTall: false };
        if (drag.obstructed) continue;
        if (drag.tooTall) {
          if (st.mode === 'overshoot' || st.mode === 'gap') continue;
          return { moved: false, tooTall: true };
        }
        const prevOrder = cur;
        lastPrevOrder = prevOrder;
        const targetItemId = prevOrder[targetIdx];
        const remeasureDrop = (targetItemId && targetItemId !== itemId) ? () => execInTab(tabId, (tid, tmode, mvUp, handleX) => {
          const card = [...document.querySelectorAll('[data-quiz-question-card]')].find((c) => c.offsetParent !== null && !c.closest('[aria-hidden="true"]'));
          if (!card) return null;
          const items = [...card.querySelectorAll('li[data-item-id]')].filter(li => li.offsetParent !== null && !li.closest('[aria-hidden="true"]'));
          const tIdx = items.findIndex((li) => li.dataset.itemId === tid);
          if (tIdx < 0) return null;
          const tEl = items[tIdx];
          const tr = tEl.getBoundingClientRect();
          if (tr.height <= 0 || tr.width <= 0) return null;
          const listEl = tEl.parentElement;
          const listRect = listEl ? listEl.getBoundingClientRect() : null;
          const minY = listRect ? Math.max(4, listRect.top - 10) : 4;
          const maxY = listRect ? Math.min(window.innerHeight - 4, listRect.bottom + 10) : window.innerHeight - 4;
          const x1 = tmode === 'handle' && Number.isFinite(handleX) ? handleX : (tr.left + tr.width / 2);
          let y1;
          if (tmode === 'overshoot') {
            const off = Math.min(18, Math.max(6, tr.height * 0.32));
            y1 = mvUp ? tr.top + off : tr.bottom - off;
          } else if (tmode === 'gap') {
            const prevEl = tIdx > 0 ? items[tIdx - 1] : null;
            const nextEl = tIdx < items.length - 1 ? items[tIdx + 1] : null;
            if (mvUp) {
              if (prevEl) {
                const pr = prevEl.getBoundingClientRect();
                if (tr.top - pr.bottom < 2) return null;
                y1 = (pr.bottom + tr.top) / 2;
              } else {
                y1 = tr.top - 8;
              }
            } else if (nextEl) {
              const nr = nextEl.getBoundingClientRect();
              if (nr.top - tr.bottom < 2) return null;
              y1 = (tr.bottom + nr.top) / 2;
            } else {
              y1 = tr.bottom + 8;
            }
          } else if (tmode === 'center') {
            y1 = tr.top + tr.height / 2;
          } else {
            const off = Math.min(10, Math.max(4, tr.height * 0.2));
            y1 = mvUp ? tr.top + off : tr.bottom - off;
          }
          return { x1, y1: Math.max(minY, Math.min(maxY, y1)) };
        }, [targetItemId, st.mode, prevOrder.indexOf(itemId) > targetIdx, drag.x0]) : null;
        const glideMs = takePacingTime(glide);
        await cdpDrag(tabId, drag.x0, drag.y0, drag.x1, drag.y1, st.steps, st.holdMs, st.stepMs, st.holdEndMs, remeasureDrop, glideMs, shouldStop);
        if (shouldStop()) return { stopped: true };
        const nextOrder = await waitReorderChange(tabId, prevOrder, st.waitMs, shouldStop);
        if (shouldStop()) return { stopped: true };
        if (nextOrder) {
          cur = nextOrder;
          const prevDist = Math.abs(prevOrder.indexOf(itemId) - targetIdx);
          const nextDist = Math.abs(nextOrder.indexOf(itemId) - targetIdx);
          if (nextDist < prevDist || sameOrder(nextOrder, want)) recordWinningMode(st.mode);
          if (!preSubmitWatchHandle && sameOrder(nextOrder, want)) startEarlySubmitWatch();
          return { moved: true, ids: nextOrder };
        }
        if (si === ordered.length - 1) {
          const after = await execInTab(tabId, getReorderIds);
          if (!after) throw new Error('Question card disappeared during reorder.');
          cur = after;
          if (!sameOrder(cur, prevOrder)) {
            const prevDist = Math.abs(prevOrder.indexOf(itemId) - targetIdx);
            const nextDist = Math.abs(cur.indexOf(itemId) - targetIdx);
            if (nextDist < prevDist || sameOrder(cur, want)) recordWinningMode(st.mode);
            if (!preSubmitWatchHandle && sameOrder(cur, want)) startEarlySubmitWatch();
            return { moved: true, ids: cur };
          }
        }
      }
      return { moved: false, tooTall: false };
    };

    const directStrategies = [
      // Strategy 1: fast crisp edge drag
      { mode: 'edge', steps: 3, holdMs: 18, stepMs: 6, holdEndMs: 14, waitMs: 120 },
      // Strategy 2: target inside leading edge with steadier hold for picky React drags
      { mode: 'overshoot', steps: 6, holdMs: 36, stepMs: 10, holdEndMs: 26, waitMs: 190 },
      // Strategy 3: center-of-target drag with generous hold/steps
      { mode: 'center', steps: 8, holdMs: 40, stepMs: 12, holdEndMs: 28, waitMs: 220 },
      // Strategy 4: grip handle drag (when handle owns drag)
      { mode: 'handle', steps: 6, holdMs: 36, stepMs: 10, holdEndMs: 26, waitMs: 190 },
      // Strategy 5: inter-item gap / outer-edge overshoot drag
      { mode: 'gap', steps: 6, holdMs: 36, stepMs: 10, holdEndMs: 26, waitMs: 190 }
    ];
    const adjStrategies = [
      { mode: 'edge', steps: 3, holdMs: 24, stepMs: 8, holdEndMs: 18, waitMs: 135 },
      { mode: 'overshoot', steps: 6, holdMs: 36, stepMs: 10, holdEndMs: 26, waitMs: 190 },
      { mode: 'center', steps: 8, holdMs: 40, stepMs: 12, holdEndMs: 28, waitMs: 220 },
      { mode: 'handle', steps: 6, holdMs: 36, stepMs: 10, holdEndMs: 26, waitMs: 190 },
      { mode: 'gap', steps: 6, holdMs: 36, stepMs: 10, holdEndMs: 26, waitMs: 190 }
    ];
    const tryHtml5AndKeyboardFallback = async (itemId, targetIdx) => {
      if (shouldStop()) return { stopped: true };
      const prevOrder = cur;
      const html5 = await execInTab(tabId, tryHtml5ReorderDrag, [itemId, targetIdx]).catch(() => null);
      if (html5?.supported) {
        const nextOrder = await waitReorderChange(tabId, prevOrder, 260, shouldStop);
        if (shouldStop()) return { stopped: true };
        if (nextOrder) {
          cur = nextOrder;
          return { moved: true, ids: nextOrder };
        }
        const after = await execInTab(tabId, getReorderIds).catch(() => null);
        if (after && !sameOrder(after, prevOrder)) {
          cur = after;
          return { moved: true, ids: after };
        }
      }
      // Keyboard fallback for @dnd-kit / ARIA-sortable items (Space -> ArrowUp/Down -> Space)
      const curIdx = cur.indexOf(itemId);
      const delta = targetIdx - curIdx;
      if (curIdx >= 0 && delta !== 0 && !shouldStop()) {
        const kb = await execInTab(tabId, getReorderKeyboardTarget, [itemId]).catch(() => null);
        if (shouldStop()) return { stopped: true };
        if (kb?.ok && kb.focused) {
          const sendKey = async (key, code, vk) => {
            await sendCdpCommand(tabId, 'Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
            await sleep(16);
            await sendCdpCommand(tabId, 'Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
            await sleep(24);
          };
          await sendKey(' ', 'Space', 32);
          const up = delta < 0;
          const steps = Math.abs(delta);
          for (let k = 0; k < steps && !shouldStop(); k++) {
            await sendKey(up ? 'ArrowUp' : 'ArrowDown', up ? 'ArrowUp' : 'ArrowDown', up ? 38 : 40);
          }
          await sendKey(' ', 'Space', 32);
          const nextOrder = await waitReorderChange(tabId, prevOrder, 260, shouldStop);
          if (shouldStop()) return { stopped: true };
          if (nextOrder) {
            cur = nextOrder;
            return { moved: true, ids: nextOrder };
          }
          const after = await execInTab(tabId, getReorderIds).catch(() => null);
          if (after && !sameOrder(after, prevOrder)) {
            cur = after;
            return { moved: true, ids: after };
          }
        }
      }
      return { moved: false };
    };

    let isOrdered = sameOrder(cur, want);
    for (let pass = 0; pass < 4 && !isOrdered; pass++) {
      let passMoved = false;
      let anchored = computeReorderAnchorIds(cur, want);
      for (let i = 0; i < want.length; i++) {
        if (shouldStop()) { preSubmitWatchHandle?.cancel(); await emitStatus({ step: 'idle', text: 'Paused', startedAt: null, frozenMs: null }, tabId); return; }
        const itemId = want[i];
        if (anchored.has(itemId)) continue;
        const from = cur.indexOf(itemId);
        if (from < 0) throw new Error('Question card disappeared during reorder.');
        let targetIdx = getReorderInsertIndex(cur, itemId, anchored, wantRank);
        if (from === targetIdx) {
          anchored.add(itemId);
          continue;
        }

        // Use the same short gesture as an edge drop on visible grips. Keep the
        // slower grip gesture as the first fallback for press-and-hold lists.
        const firstTry = orderByPreferred(directStrategies);
        if (pass === 0 && firstTry[0].mode === 'handle') {
          firstTry.unshift({ ...directStrategies[0], mode: 'handle' });
        }
        const direct = await tryDragStrategies(itemId, targetIdx, pass === 0 ? firstTry.slice(0, 1) : firstTry);
        if (direct.stopped) { preSubmitWatchHandle?.cancel(); await emitStatus({ step: 'idle', text: 'Paused', startedAt: null, frozenMs: null }, tabId); return; }
        let movedThisItem = false;
        if (direct.moved) {
          movedThisItem = true;
          passMoved = true;
        } else if (!direct.tooTall && pass === 0) {
          // Clear any stuck Blink drag/hover state from the previous reorder drop before retrying strategies.
          await cdpResetPointer(tabId);
          await sleep(60);
          // Check for a late drop before switching input methods. A delayed
          // commit must not turn the keyboard delta into a second move.
          let alternate = null;
          if (initialReorder.alternateInput && !shouldStop()) {
            const latest = await execInTab(tabId, getReorderIds);
            if (!latest || latest.length !== want.length || want.some(id => !latest.includes(id))) {
              throw new Error('Reorder items changed before retrying.');
            }
            if (!sameOrder(cur, latest)) {
              cur = latest;
              alternate = { moved: true };
            } else {
              alternate = await tryHtml5AndKeyboardFallback(itemId, targetIdx);
            }
          }
          const retryDirect = alternate?.moved || alternate?.stopped
            ? alternate : await tryDragStrategies(itemId, targetIdx, firstTry.slice(1));
          if (retryDirect.stopped) { preSubmitWatchHandle?.cancel(); await emitStatus({ step: 'idle', text: 'Paused', startedAt: null, frozenMs: null }, tabId); return; }
          if (retryDirect.moved) {
            movedThisItem = true;
            passMoved = true;
          } else if (!alternate) {
            const fb = await tryHtml5AndKeyboardFallback(itemId, targetIdx);
            if (fb.stopped) { preSubmitWatchHandle?.cancel(); await emitStatus({ step: 'idle', text: 'Paused', startedAt: null, frozenMs: null }, tabId); return; }
            if (fb.moved) {
              movedThisItem = true;
              passMoved = true;
            }
          }
        }

        // Recompute anchors against the live DOM after any move so partial/unexpected drops never drift.
        if (sameOrder(cur, want)) {
          isOrdered = true;
          break;
        }
        if (movedThisItem) {
          anchored = computeReorderAnchorIds(cur, want);
          if (!anchored.has(itemId)) {
            targetIdx = getReorderInsertIndex(cur, itemId, anchored, wantRank);
            if (cur.indexOf(itemId) !== targetIdx) {
              const finishDirect = await tryDragStrategies(itemId, targetIdx, orderByPreferred(directStrategies));
              if (finishDirect.stopped) { preSubmitWatchHandle?.cancel(); await emitStatus({ step: 'idle', text: 'Paused', startedAt: null, frozenMs: null }, tabId); return; }
              if (sameOrder(cur, want)) {
                isOrdered = true;
                break;
              }
              anchored = computeReorderAnchorIds(cur, want);
            } else {
              anchored.add(itemId);
            }
          }
          continue;
        }

        // Fallback: adjacent-swap step-by-step with winning mode -> remaining strategies
        let guard = 0;
        while (guard++ < want.length + 2) {
          if (shouldStop()) { preSubmitWatchHandle?.cancel(); await emitStatus({ step: 'idle', text: 'Paused', startedAt: null, frozenMs: null }, tabId); return; }
          anchored = computeReorderAnchorIds(cur, want);
          const curIdx = cur.indexOf(itemId);
          if (curIdx < 0) throw new Error('Question card disappeared during reorder.');
          const goalIdx = getReorderInsertIndex(cur, itemId, anchored, wantRank);
          if (curIdx === goalIdx) break;
          const stepIdx = curIdx > goalIdx ? curIdx - 1 : curIdx + 1;
          const orderedAdj = orderByPreferred(adjStrategies);
          let adj = await tryDragStrategies(itemId, stepIdx, orderedAdj);
          // A long row can refuse an upward drag in a narrow viewport. The
          // opposite adjacent drag performs the same swap. Re-read after each.
          if (!adj.moved && !adj.stopped && cur[curIdx] === itemId && cur[stepIdx]) {
            await cdpResetPointer(tabId);
            await sleep(50);
            adj = await tryDragStrategies(cur[stepIdx], curIdx, orderedAdj);
          }
          if (!adj.moved && !adj.stopped && cur[curIdx] === itemId) {
            adj = await tryHtml5AndKeyboardFallback(itemId, stepIdx);
          }
          if (adj.stopped) { preSubmitWatchHandle?.cancel(); await emitStatus({ step: 'idle', text: 'Paused', startedAt: null, frozenMs: null }, tabId); return; }
          if (!adj.moved) break;
          passMoved = true;
          if (sameOrder(cur, want)) break;
        }

        if (sameOrder(cur, want)) {
          isOrdered = true;
          break;
        }
        anchored = computeReorderAnchorIds(cur, want);
      }
      if (!isOrdered && !passMoved) break;
    }

    if (shouldStop()) {
      preSubmitWatchHandle?.cancel();
      await stopBail('Paused');
      return;
    }
    if (!isOrdered) {
      cur = await execInTab(tabId, getReorderIds);
      if (!cur) throw new Error('Question card disappeared during reorder.');
      if (!sameOrder(cur, want)) {
        const gotNums = cur.map((id) => (idToNum.has(id) ? idToNum.get(id) : '?')).join(' -> ');
        throw new Error(`Reorder did not match expected order: ${parsed.orderNumbers.join(' -> ')} (got: ${gotNums})`);
      }
    }
  }
  } catch (fillErr) {
    preSubmitWatchHandle?.cancel();
    throw fillErr;
  }

  const fillMs = Date.now() - fillStartedAt;
  let submitMs = null;
  const logTiming = (totalMs) => {
    if (typeof console === 'undefined' || typeof console.debug !== 'function') return;
    const qType = question?.type || parsed.type || 'unknown';
    const fmt = (v) => (v == null ? 'n/a' : `${Math.max(0, Math.round(Number(v) || 0))}ms`);
    console.debug(`[G3Q Timing] ${qType} total=${fmt(totalMs)} ai=${fmt(aiMs)} fill=${fmt(fillMs)} submit=${fmt(submitMs)}`);
  };
  if (shouldStop()) {
    preSubmitWatchHandle?.cancel();
    await stopBail('Paused before Submit');
    return;
  }

  if (state.reviewDisagreement || !settings.autoSubmit) {
    preSubmitWatchHandle?.cancel();
    if (parsed.type === 'order') await verifyPage(true);
    const totalMs = Date.now() - questionStartedAt;
    logTiming(totalMs);
    await emitStatus({ step: 'done', text: state.reviewDisagreement ? 'AI answers disagree. Review before submitting.' : 'Filled! Review & click Submit.', error: '', startedAt: null, frozenMs: totalMs, aiMs, ...recordQuestionDone(totalMs, fillMs) }, tabId);
    return;
  }

  const minDelayMs = Math.max(0, Number(settings.delaySec || 0) * 1000);
  if (minDelayMs > 0) {
    preSubmitRes = null;
    preSubmitFromBeforeClick = false;
    const elapsed = Date.now() - questionStartedAt;
    if (elapsed < minDelayMs) await sleepUntilCancelled(minDelayMs - elapsed);
  }
  // Keep the usual per-question delay, then wait only for the remaining quiz
  // time. Never reuse a Submit position captured before a potentially long wait.
  if (finalAuto && !state.submitted) {
    preSubmitWatchHandle?.cancel();
    preSubmitWatchHandle = null;
    preSubmitRes = null;
    const deadline = Date.now() + 75000;
    let announced = false;
    while (!shouldStop() && settings.autoSubmit) {
      const reading = await chrome.tabs.sendMessage(tabId, {
        type: 'READ_FINAL_CLOCK', pageId: question.pageId, signature: question.signature
      }, { frameId: 0 });
      if (shouldStop() || !settings.autoSubmit) break;
      if (!Number.isFinite(reading?.seconds) || reading.seconds < 0) {
        throw new Error('Final question or timer changed. Review the quiz before submitting manually.');
      }
      const remainingMs = Math.ceil((60 - reading.seconds) * 1000);
      if (remainingMs <= 0) break;
      if (Date.now() >= deadline) {
        throw new Error('Quiz timer did not reach 60 seconds. Review the last answer before submitting manually.');
      }
      if (!announced) {
        announced = true;
        await emitStatus({ step: 'filling', text: 'Last answer filled. Waiting for 60s total before Submit.' }, tabId);
      }
      if (shouldStop() || !settings.autoSubmit) break;
      await sleepUntilCancelled(Math.min(1000, Math.max(100, remainingMs)));
    }
    if (shouldStop()) return;
    if (!settings.autoSubmit) {
      await emitStatus({ step: 'done', text: 'Filled! Review & click Submit.', startedAt: null, frozenMs: Date.now() - questionStartedAt }, tabId);
      return;
    }
  }
  if (shouldStop()) {
    preSubmitWatchHandle?.cancel();
    await emitStatus({ step: 'idle', text: 'Paused before Submit', startedAt: null, frozenMs: null }, tabId);
    return;
  }

  const currentQNum = question?.questionNumber?.current ?? null;
  let preNextWatchHandle = null;
  if (!state.submitted) {
    const submitStartedAt = Date.now();
    let submitRes = preSubmitRes
      ? preSubmitRes
      : (preSubmitWatchHandle ? await preSubmitWatchHandle.promise : await watchInTab(tabId, 'submit', null, 8000, shouldStop));
    let submitPos = submitRes && submitRes.state === 'ready' ? submitRes : null;
    let lastSubState = submitRes && submitRes.state ? submitRes.state : 'missing';

    if (shouldStop()) {
      await stopBail('Paused before Submit');
      return;
    }
    if (!submitPos) {
      throw new Error(
        lastSubState === 'disabled'
          ? 'Submit button stayed disabled after filling answer.'
          : 'Submit button not found.'
      );
    }
    if (settings.autoNext && !submitRes.hasNext) {
      preNextWatchHandle = createTabWatch(tabId, 'next', currentQNum, currentQNum != null ? 7500 : 20000, shouldStop);
      preNextWatchHandle.promise.catch(() => {});
    }
    try {
      const vr = await verifyPage(true, submitPos);
      if (vr?.submitMoved) {
        preNextWatchHandle?.cancel();
        preNextWatchHandle = null;
        submitRes = await watchInTab(tabId, 'submit', null, 8000, shouldStop);
        submitPos = submitRes && submitRes.state === 'ready' ? submitRes : null;
        lastSubState = submitRes && submitRes.state ? submitRes.state : 'missing';
        if (shouldStop()) {
          await stopBail('Paused before Submit');
          return;
        }
        if (!submitPos) {
          throw new Error(
            lastSubState === 'disabled'
              ? 'Submit button stayed disabled after filling answer.'
              : 'Submit button not found.'
          );
        }
        if (settings.autoNext && !submitRes.hasNext) {
          preNextWatchHandle = createTabWatch(tabId, 'next', currentQNum, currentQNum != null ? 7500 : 20000, shouldStop);
          preNextWatchHandle.promise.catch(() => {});
        }
        const vr2 = await verifyPage(true, submitPos);
        if (vr2?.submitMoved) throw new Error('Submit button moved again. Review the quiz before submitting manually.');
      }
      if (shouldStop()) { preNextWatchHandle?.cancel(); return; }
      submittedQuestionByTab.set(tabId, question.signature);
      // Persist the uncertainty marker before clicking, so a restarted worker
      // cannot mistake an in-flight submit for a safe retry.
      if (hasSessionStorage()) {
        await chrome.storage.session.set({ [SESSION_KEY_SUBMISSIONS]: Object.fromEntries(submittedQuestionByTab) });
        if (shouldStop()) { preNextWatchHandle?.cancel(); return; }
        // The page can reload or move Submit during storage, before NEW_QUESTION reaches the worker.
        const live = await verifyPage(true, submitPos);
        if (live.submitMoved) throw new Error('Submit button moved. Review the quiz before submitting manually.');
      }
      if (shouldStop()) { preNextWatchHandle?.cancel(); return; }
      await cdpClick(tabId, submitPos.x, submitPos.y);
      submitMs = Date.now() - submitStartedAt;
    } catch (err) {
      preNextWatchHandle?.cancel();
      throw err;
    }
    state.submitted = true;
    emitStatus({ step: 'checking', text: 'Waiting for quiz result…', error: '', aiMs, fillMs }, tabId);
    // Pre-warm the AI tab while the quiz grades the current answer so the next question starts immediately.
    if (typeof prewarmAiTab === 'function') prewarmAiTab(getActiveProviderId(), settings.customAiUrl).catch(() => {});
  }

  if (!settings.autoNext) {
    preNextWatchHandle?.cancel();
    const totalMs = Date.now() - questionStartedAt;
    logTiming(totalMs);
    emitStatus({ step: 'done', text: 'Submitted!', error: '', startedAt: null, frozenMs: totalMs, aiMs, ...recordQuestionDone(totalMs, fillMs) }, tabId);
    return;
  }
  let nextRes = null;
  if (preNextWatchHandle) {
    // A slow server can leave Submit enabled after accepting a click.
    // Wait on the original observer even if the UI has not changed yet.
    nextRes = await preNextWatchHandle.promise;
  } else {
    nextRes = await watchInTab(tabId, 'next', currentQNum, currentQNum != null ? 7500 : 20000, shouldStop);
  }
  if (!nextRes && currentQNum != null && !shouldStop()) {
    // A slow response does not prove the first submit failed. Wait for the
    // result rather than sending a second, potentially duplicate submission.
    if (!shouldStop()) {
      nextRes = await watchInTab(tabId, 'next', currentQNum, 12500, shouldStop);
    }
  }
  if (shouldStop()) {
    await stopBail('Paused before Next');
    return;
  }
  if (!nextRes) throw new Error('Timed out waiting for Next question / View Result button.');
  if (nextRes.state === 'result') {
    const totalMs = Date.now() - questionStartedAt;
    logTiming(totalMs);
    settings.enabled = false;
    saveSettings({ enabled: false }, { skipCheck: true }).catch(() => {});
    emitStatus({ step: 'done', text: 'Quiz complete!', error: '', startedAt: null, frozenMs: totalMs, aiMs, ...recordQuestionDone(totalMs, fillMs) }, tabId);
    return;
  }
  if (nextRes.state === 'advanced') {
    const totalMs = Date.now() - questionStartedAt;
    logTiming(totalMs);
    emitStatus({ step: 'idle', text: 'Loading next…', error: '', startedAt: null, frozenMs: null, aiMs, ...recordQuestionDone(totalMs, fillMs) }, tabId);
    return;
  }
  if (isAuto && nextRes.practiceAnswer !== undefined) {
    rememberPracticeKey(tabId, question, nextRes.practiceAnswer, nextRes.gradedCorrect ? parsed : null, nextRes.confirmedGrade);
  }
  const gradedResult = nextRes.gradedCorrect ? 'correct' : (nextRes.gradedIncorrect ? 'incorrect' : '');
  const isResultBtn = /^(?:view\s*result|see\s*result|પરિણામ\s*જુઓ|પરિણામ|परिणाम\s*देखें|परिणाम)$/i.test(String(nextRes.label || '').trim());
  const totalMs = Date.now() - questionStartedAt;
  const doneStats = recordQuestionDone(totalMs, fillMs);
  // Emit graded result BEFORE clicking Next/View Result so Q9/Q10 grades are never lost during modal unmount or result navigation.
  if (gradedResult || isResultBtn) {
    emitStatus({
      step: 'checking',
      text: isResultBtn ? 'Opening result…' : 'Loading next…',
      error: '',
      startedAt: null,
      aiMs,
      ...(gradedResult ? { result: gradedResult } : {}),
      ...doneStats
    }, tabId);
  }
  await cdpClick(tabId, nextRes.x, nextRes.y);
  logTiming(totalMs);
  if (!gradedResult && !isResultBtn && lastStatusObj.step !== 'done') {
    emitStatus({
      step: 'checking',
      text: 'Loading next…',
      error: '',
      startedAt: null,
      aiMs,
      ...doneStats
    }, tabId);
  }
  if (!isResultBtn && typeof prewarmAiTab === 'function') prewarmAiTab(getActiveProviderId(), settings.customAiUrl).catch(() => {});
  // Confirm Next / View Result click actually took effect (cancelled immediately if NEW_QUESTION arrives!)
  if (shouldStop() || lastQuestionByTab.get(tabId)?.signature !== question.signature) return;
  let superseded = false;
  const nextGoneHandle = createTabWatch(tabId, 'next-gone', currentQNum, isResultBtn ? 1500 : 450, () => shouldStop() || superseded);
  const myNextCancel = () => {
    superseded = true;
    nextGoneHandle.cancel();
  };
  nextGoneCancel = myNextCancel;
  let stillThere = null;
  try {
    stillThere = await nextGoneHandle.promise;
  } finally {
    if (nextGoneCancel === myNextCancel) nextGoneCancel = null;
  }
  if (!stillThere && !superseded && !shouldStop() && lastQuestionByTab.get(tabId)?.signature === question.signature) {
    const retryNext = await execInTab(tabId, getNextOrAdvanceState, [currentQNum]);
    if (retryNext && retryNext.state === 'result') {
      emitStatus({ step: 'done', text: 'Quiz complete!', error: '', startedAt: null, frozenMs: totalMs, aiMs }, tabId);
      return;
    }
    if (retryNext && retryNext.state === 'next' && retryNext.label === nextRes.label && !superseded && !shouldStop() && lastQuestionByTab.get(tabId)?.signature === question.signature) {
      await cdpClick(tabId, retryNext.x, retryNext.y);
      // Confirm retry click resolved; never leave the timer spinning indefinitely on Loading next…
      let retrySuperseded = false;
      const retryGoneHandle = createTabWatch(tabId, 'next-gone', currentQNum, 900, () => shouldStop() || retrySuperseded);
      const myRetryCancel = () => {
        retrySuperseded = true;
        retryGoneHandle.cancel();
      };
      nextGoneCancel = myRetryCancel;
      let retryGone = null;
      try {
        retryGone = await retryGoneHandle.promise;
      } finally {
        if (nextGoneCancel === myRetryCancel) nextGoneCancel = null;
      }
      if (!retryGone && !retrySuperseded && !shouldStop() && lastQuestionByTab.get(tabId)?.signature === question.signature) {
        const finalState = await execInTab(tabId, getNextOrAdvanceState, [currentQNum]).catch(() => null);
        if (finalState?.state === 'result') {
          emitStatus({ step: 'done', text: 'Quiz complete!', error: '', startedAt: null, frozenMs: totalMs, aiMs }, tabId);
        } else if (finalState?.state === 'next') {
          emitStatus({
            step: 'done',
            text: isResultBtn ? 'Click View Result' : 'Click Next to continue',
            error: '',
            startedAt: null,
            frozenMs: totalMs,
            aiMs
          }, tabId);
        }
      }
    }
  }
}

const hostPermCache = new Map();
if (chrome.permissions && chrome.permissions.onAdded) {
  chrome.permissions.onAdded.addListener(() => hostPermCache.clear());
}
if (chrome.permissions && chrome.permissions.onRemoved) {
  chrome.permissions.onRemoved.addListener(() => hostPermCache.clear());
}

async function hasHostPermissionForProvider(providerId, customAiUrl) {
  const info = getProviderInfo(providerId);
  if (!info || info.isClipboard || info.builtIn) return true;
  if (!chrome.permissions || typeof chrome.permissions.contains !== 'function') return true;
  const cacheKey = `${info.id}|${info.isCustom ? (customAiUrl || '') : ''}`;
  if (hostPermCache.has(cacheKey)) return hostPermCache.get(cacheKey);
  const patterns = P && typeof P.getProviderMatchPatterns === 'function'
    ? P.getProviderMatchPatterns(providerId, customAiUrl)
    : [];
  if (!patterns.length) return false;
  try {
    return await new Promise((resolve) => {
      chrome.permissions.contains({ origins: patterns }, (granted) => {
        const ok = !chrome.runtime.lastError && !!granted;
        if (!chrome.runtime.lastError) hostPermCache.set(cacheKey, ok);
        resolve(ok);
      });
    });
  } catch {
    return false;
  }
}

async function findAiTab(providerId = getActiveProviderId(), customAiUrl = settings.customAiUrl, choices = null, excludeTabIds = null, role = 'primary') {
  const info = getProviderInfo(providerId);
  if (!info || info.isClipboard) return null;
  const isSecondary = role === 'secondary';
  const excluded = (tabId) => !!(excludeTabIds && excludeTabIds.has(tabId));

  const matchesProvider = (url) => {
    if (!url) return false;
    if (P && typeof P.urlMatchesProvider === 'function') {
      return P.urlMatchesProvider(url, info.id, customAiUrl);
    }
    return info.id === 'chatgpt' && isChatGptUrl(url);
  };

  const scoreTab = (tab) => {
    let base = 0;
    if (P && typeof P.scoreTabForProvider === 'function') {
      base = Number(P.scoreTabForProvider(tab.url, info.id, customAiUrl)) || 0;
    } else if (matchesProvider(tab.url)) {
      base = 1;
    }
    if (base <= 0) return 0;
    return (base * 1000) + (tab.discarded ? 0 : 100) + (tab.active ? 10 : 0);
  };

  // Fast path: check remembered/selected tab directly before full tabs.query sweep!
  if (!choices) {
    const sel = isSecondary ? null : selectedTabs.get(info.id);
    if (!isSecondary && sel === MISSING_TAB) return null;
    const fastId = isSecondary
      ? (lastSecondaryTabIdByProvider.get(info.id) ?? null)
      : (sel ?? getLastAiTabId(info.id));
    if (fastId != null && fastId >= 0 && !excluded(fastId)) {
      try {
        const t = await chrome.tabs.get(fastId);
        const u = t && (t.url || t.pendingUrl || '');
        if (t && (sel != null || !t.discarded) && matchesProvider(u) && scoreTab({ ...t, url: u }) > 0) {
          if (!t.discarded) {
            if (isSecondary) lastSecondaryTabIdByProvider.set(info.id, t.id);
            else setLastAiTabId(info.id, t.id);
          }
          return t;
        }
      } catch {}
      if (!isSecondary && sel != null) return null;
    }
  }

  const patterns = P && typeof P.getProviderMatchPatterns === 'function'
    ? P.getProviderMatchPatterns(info.id, customAiUrl)
    : info.matchPatterns || [];
  let tabs = [];
  if (patterns.length) {
    try {
      tabs = await chrome.tabs.query({ url: patterns });
    } catch {
      tabs = [];
    }
  }
  if (!tabs.length) {
    const rememberedId = isSecondary ? (lastSecondaryTabIdByProvider.get(info.id) ?? null) : getLastAiTabId(info.id);
    if (rememberedId != null && !excluded(rememberedId)) {
      try {
        const t = await chrome.tabs.get(rememberedId);
        const u = t && (t.url || t.pendingUrl || '');
        if (t && matchesProvider(u)) tabs = [t];
      } catch {}
    }
  }
  const scored = tabs
    .filter((t) => !excluded(t.id) && matchesProvider(t.url || t.pendingUrl || ''))
    .map((t) => ({ tab: t, score: scoreTab({ ...t, url: t.url || t.pendingUrl || '' }) }))
    .filter((entry) => entry.score > 0);
  if (!scored.length) {
    return null;
  }
  scored.sort((a, b) => Number(!!a.tab.discarded) - Number(!!b.tab.discarded) ||
    (b.score - a.score) || ((b.tab.lastAccessed || 0) - (a.tab.lastAccessed || 0)));
  if (choices) {
    for (const { tab } of scored) {
      choices.push({ id: tab.id, title: tab.title || info.short, discarded: !!tab.discarded });
    }
  }
  // A closed selection must never silently redirect prompts into a different conversation.
  const selected = isSecondary ? null : selectedTabs.get(info.id);
  const best = selected == null ? scored[0].tab : scored.find(({ tab }) => tab.id === selected)?.tab;
  if (!best) return null;
  if (isSecondary) {
    if (!best.discarded) lastSecondaryTabIdByProvider.set(info.id, best.id);
    else lastSecondaryTabIdByProvider.delete(info.id);
  } else {
    if (best && !best.discarded) setLastAiTabId(info.id, best.id);
    else setLastAiTabId(info.id, null);
  }
  return best;
}

let nextWaitSeq = 0;
function watchQuizCondition(mode, arg, timeoutMs, waitId) {
  const waiters = (window.__g3qWaiters = window.__g3qWaiters || {});
  if (waiters[mode]) { try { waiters[mode].cancel(); } catch {} }
  const toAscii = (s) => String(s ?? '').replace(/[૦-૯०-९]/g, (ch) => {
    const g = '૦૧૨૩૪૫૬૭૮૯'.indexOf(ch); if (g >= 0) return String(g);
    const d = '०१२३४५६७८९'.indexOf(ch); return d >= 0 ? String(d) : ch;
  });
  const clean = (s) => String(s || '').replace(/[\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
  const stripIcon = (s) => clean(s).replace(/[\u2190-\u21FF\u2794-\u27BF\u2039\u203A›»→←\u2713\u2714\u25B6\u25BC\u2B05-\u2B07\uFE0F]+$/g, '').trim();
  const isSubmit = (t) => /^(?:submit(?:\s*answer)?|સબમિટ(?:\s*કરો)?|सबमिट(?:\s*करें)?|जमा\s*करें)$/i.test(stripIcon(t));
  const isDrop = (t) => /^(?:drop\s*here|અહીં\s*(?:મૂકો|ડ્રોપ\s*કરો)|यहा[ँं]\s*(?:छोड़ें|डालें|रखें))$/i.test(stripIcon(t));
  const nextRe = /^(?:next\s*question|view\s*result|see\s*result|આગળ(?:નો\s*પ્રશ્ન)?|પરિણામ\s*જુઓ|પરિણામ|अगला\s*प्रश्न|परिणाम\s*देखें|अगला|परिणाम)$/i;
  const visibleCard = () => [...document.querySelectorAll('[data-quiz-question-card]')].find((c) => c.offsetParent !== null) || null;
  const blankRe = mode === 'blank' ? new RegExp('^___\\s*' + String(arg) + '$') : null;
  let lastSubState = 'missing';
  let lastBlankState = null;
  let lastScrolledNext = null;
  const startedWatching = Date.now();
  const resultRe = /^(?:view\s*result|see\s*result|પરિણામ\s*જુઓ|પરિણામ|परिणाम\s*देखें|परिणाम)$/i;

  const evalOnce = () => {
    const card = visibleCard();
    if (mode === 'blank') {
      if (!card) { lastBlankState = 'card-missing'; return null; }
      return [...card.querySelectorAll('button')].some((b) => b.offsetParent !== null && blankRe.test(toAscii(clean(b.innerText)))) ? null : 'filled';
    }
    if (mode === 'match-drop') {
      if (!card) return null;
      const n = [...card.querySelectorAll('button')].filter((b) => b.offsetParent !== null && isDrop(b.innerText)).length;
      return n < arg ? true : null;
    }
    if (mode === 'submit') {
      if (!card) { lastSubState = 'card-missing'; return null; }
      const el = [...card.querySelectorAll('button')].find((b) => b.offsetParent !== null && isSubmit(b.innerText));
      if (!el) { lastSubState = 'missing'; return null; }
      if (el.disabled || el.getAttribute('aria-disabled') === 'true') { lastSubState = 'disabled'; return null; }
      const r0 = el.getBoundingClientRect();
      if (r0.top < 0 || r0.bottom > window.innerHeight) el.scrollIntoView({ block: 'center', behavior: 'instant' });
      const r = el.getBoundingClientRect();
      const hasNext = [...document.querySelectorAll('button')].some((b) => b.offsetParent !== null && !b.disabled && b.getAttribute('aria-disabled') !== 'true' && nextRe.test(stripIcon(b.innerText)));
      return { state: 'ready', x: r.left + r.width / 2, y: r.top + r.height / 2, hasNext };
    }
    // The card can expose View Result underneath the grading modal before grading ends.
    // Prefer the modal action and allow a bounded grace period for the modal to appear.
    const actions = [...document.querySelectorAll('button')].filter(b => b.offsetParent !== null &&
      !b.disabled && b.getAttribute('aria-disabled') !== 'true' && nextRe.test(stripIcon(b.innerText)));
    const nextEl = actions.find(b => b.closest('[role="dialog"], dialog') || (card && !card.contains(b))) || actions[0];
    if (mode === 'next' && nextEl && card?.contains(nextEl) && resultRe.test(stripIcon(nextEl.innerText)) &&
        Date.now() - startedWatching < 4000 && !/(?:^|\n)\s*(?:correct\s*answer\s*:|(?:correct|incorrect|wrong|right)(?:\s+answer)?[!.]?|સાચો\s*જવાબ|ખોટો\s*જવાબ|सही\s*उत्तर|गलत\s*उत्तर)\s*(?:\n|$)/i.test(card.innerText)) {
      return null;
    }
    if (mode === 'next-gone') {
      // A busy result button can briefly disable and then re-enable on the same modal.
      if (nextEl) return null;
      const busy = [...document.querySelectorAll('button:disabled, button[aria-disabled="true"]')]
        .some(b => b.offsetParent !== null && nextRe.test(stripIcon(b.innerText)));
      return busy ? null : true;
    }
    if (nextEl) {
      const hitPoint = () => {
        const rect = nextEl.getBoundingClientRect();
        const left = Math.max(0, rect.left);
        const right = Math.min(window.innerWidth, rect.right);
        const top = Math.max(0, rect.top);
        const bottom = Math.min(window.innerHeight, rect.bottom);
        if (right - left < 4 || bottom - top < 4) return null;
        const midY = (top + bottom) / 2;
        for (const fraction of [0.5, 0.25, 0.75]) {
          const x = left + (right - left) * fraction;
          const hit = document.elementFromPoint(x, midY);
          if (hit && nextEl.contains(hit)) return { state: 'next', x, y: midY, label: stripIcon(nextEl.innerText) };
        }
        const midX = (left + right) / 2;
        for (const yFrac of [0.25, 0.75]) {
          const y = top + (bottom - top) * yFrac;
          const hit = document.elementFromPoint(midX, y);
          if (hit && nextEl.contains(hit)) return { state: 'next', x: midX, y, label: stripIcon(nextEl.innerText) };
        }
        return null;
      };
      const withFeedback = point => {
        if (!point) return point;
        // Read the visible feedback before the trusted Next/View Result click removes it.
        let panel = nextEl.parentElement;
        while (panel && panel !== document.body && !/(?:Correct Answer:|^(?:correct|incorrect|wrong|right)(?:\s+answer)?[!.]?$|સાચો\s*જવાબ|ખોટો\s*જવાબ|सही\s*उत्तर|गलत\s*उत्तर)/im.test(panel.textContent || '')) {
          if (panel.matches('[role="dialog"], dialog, [data-quiz-question-card]')) break;
          panel = panel.parentElement;
        }
        if (!panel || panel === document.body) {
          panel = nextEl.closest('[role="dialog"], dialog, [data-quiz-question-card]') || nextEl.parentElement;
        }
        if (!panel || panel === document.body) return point;
        const lines = (panel?.innerText || '').split(/\r?\n/).map(clean);
        const answers = lines.filter(line => /^Correct Answer:\s*\S/i.test(line));
        const hasIncorrect = lines.some(line => /^(?:(?:incorrect|wrong)(?:\s+answer)?|your answer is (?:incorrect|wrong)|ખોટો\s*જવાબ|ખોટું|गलत\s*उत्तर|गलत)[!.:]?$/i.test(line));
        const hasCorrect = lines.some(line => /^(?:(?:correct|right)(?:\s+answer)?|your answer is (?:correct|right)|સાચો\s*જવાબ|સાચું|सही\s*उत्तर|सही)[!.:]?$/i.test(line));
        point.gradedIncorrect = hasIncorrect;
        point.gradedCorrect = hasCorrect && !hasIncorrect;
        if (/^\/practice-quiz\/?$/.test(location.pathname)) {
          // A choice named "Correct" is not proof of grading. Only accept
          // a standalone grade in a feedback region for grade-only reuse.
          const regions = panel.matches('[role="dialog"], dialog') ? [panel] :
            [...panel.querySelectorAll('.feedback, [role="status"], [data-quiz-feedback]')];
          point.confirmedGrade = point.gradedCorrect && !lines.some(line => /^Correct Answer:/i.test(line)) &&
            regions.some(el => el.getClientRects().length && !el.closest('button, [role="button"]') &&
              (el.innerText || '').split(/\r?\n/).some(line => /^(?:correct answer|your answer is correct)[!.]?$/i.test(clean(line))));
          point.practiceAnswer = answers.length === 1 ? answers[0].replace(/^Correct Answer:\s*/i, '') : '';
        }
        return point;
      };
      const currentPoint = hitPoint();
      if (currentPoint) return withFeedback(currentPoint);
      if (lastScrolledNext !== nextEl) {
        lastScrolledNext = nextEl;
        nextEl.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
        return withFeedback(hitPoint());
      }
      return null;
    }
    if (/\/results?(?:\/|$)/.test(location.pathname)) return { state: 'result' };
    if (!card && /(?:Total\s*Time|Time\s*Taken|Quiz\s*Complete|કુલ\s*સમય|कुल\s*समय)/i.test(document.body?.textContent || '')) return { state: 'result' };
    if (arg != null) {
      const ded = [...document.querySelectorAll('[data-question-progress], [data-question-counter], [data-quiz-header]')].find((e) => e.offsetParent !== null);
      const hdr = ded || [...document.querySelectorAll('header, [role="banner"]')].find((e) => e.offsetParent !== null);
      if (hdr) {
        const ascii = toAscii(hdr.innerText || '');
        const m = ascii.match(/(?:Question|Q|પ્રશ્ન|प्रश्न)\s*[:.\-]?\s*(\d+)\s*(?:\/|of)\s*(\d+)/i)
          || (ded ? ascii.replace(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b/g, '').replace(/(?:score|pts?|points?|સ્કોર|अंक)\s*[:=-]?\s*\d+\s*\/\s*\d+/gi, '').match(/\b(\d+)\s*\/\s*(\d+)\b/) : null);
        if (m && Number(m[1]) >= 1 && Number(m[2]) >= Number(m[1]) && Number(m[2]) <= 200 && Number(m[1]) > arg) return { state: 'advanced' };
      }
    }
    return null;
  };

  const immediate = evalOnce();
  if (immediate) return immediate;
  return new Promise((resolve) => {
    let settled = false;
    const cleanup = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(grace);
      clearInterval(retryPoll);
      obs.disconnect();
      if (mode === 'next') {
        window.removeEventListener('popstate', check);
        document.removeEventListener('visibilitychange', onVisibility);
      }
      if (waiters[mode]?.id === waitId) delete waiters[mode];
    };
    const onCancel = () => { cleanup(); resolve(null); };
    const check = () => { const v = evalOnce(); if (v) { cleanup(); resolve(v); } };
    const obs = new MutationObserver(check);
    obs.observe(document.body || document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['disabled', 'aria-disabled', 'hidden', 'class', 'style'] });
    let timer;
    const grace = mode === 'next' ? setTimeout(check, 4050) : null;
    // Retry hit-test briefly while Next/View Result is mounted (visible only, stops right after 4.1s grace window).
    const retryPoll = mode === 'next' ? setInterval(() => {
      if (Date.now() - startedWatching > 4100) { clearInterval(retryPoll); return; }
      if (!document.hidden) check();
    }, 140) : null;
    const expire = () => {
      check();
      if (settled) return;
      cleanup();
      resolve(mode === 'submit' ? { state: lastSubState } : (mode === 'blank' ? lastBlankState : null));
    };
    // Occluded Chrome windows can freeze G3Q's animated grading dialog. Resume
    // the normal timeout once visible, without ever sending another Submit.
    const onVisibility = () => {
      clearTimeout(timer);
      const remaining = Math.max(0, 120000 - (Date.now() - startedWatching));
      timer = setTimeout(expire, Math.min(document.hidden ? 120000 : timeoutMs, remaining));
      check();
    };
    if (mode === 'next') {
      window.addEventListener('popstate', check);
      document.addEventListener('visibilitychange', onVisibility);
      timer = setTimeout(expire, document.hidden ? 120000 : timeoutMs);
    } else timer = setTimeout(expire, timeoutMs);
    waiters[mode] = { id: waitId, cancel: onCancel };
  });
}

function createTabWatch(tabId, mode, arg, timeoutMs, shouldStop) {
  if (shouldStop && shouldStop()) return { promise: Promise.resolve(null), cancel: () => {} };
  const waitId = ++nextWaitSeq;
  let cancelFn = () => {};
  const promise = new Promise((resolve, reject) => {
    let done = false;
    const onStop = () => {
      if (!done) {
        done = true;
        stopWaiters.delete(onStop);
        execInTab(tabId, (id) => {
          try {
            const ws = window.__g3qWaiters;
            if (!ws) return;
            for (const k of Object.keys(ws)) {
              if (ws[k]?.id === id) { ws[k].cancel(); break; }
            }
          } catch {}
        }, [waitId]).catch(() => {});
        resolve(null);
      }
    };
    cancelFn = onStop;
    stopWaiters.add(onStop);
    execInTab(tabId, watchQuizCondition, [mode, arg, timeoutMs, waitId]).then(
      (res) => { if (!done) { done = true; stopWaiters.delete(onStop); resolve(res); } },
      (err) => { if (!done) { done = true; stopWaiters.delete(onStop); reject(err); } }
    );
  });
  return { promise, cancel: cancelFn };
}

function watchInTab(tabId, mode, arg, timeoutMs, shouldStop) {
  return createTabWatch(tabId, mode, arg, timeoutMs, shouldStop).promise;
}

async function waitForTabComplete(tabId, timeoutMs = 10000, isCancelled = null) {
  if (isCancelled && isCancelled()) return false;
  return await new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearInterval(cancelTick);
      chrome.tabs.onUpdated.removeListener(onUpd);
      chrome.tabs.onRemoved.removeListener(onRem);
      resolve(val);
    };
    const onUpd = (id, info, tab) => {
      if (id !== tabId) return;
      if (info.status === 'complete' && !tab?.discarded && !tab?.pendingUrl) finish(!isCancelled?.());
    };
    const onRem = (id) => { if (id === tabId) finish(false); };
    const cancelTick = setInterval(() => {
      if (isCancelled && isCancelled()) finish(false);
    }, 100);
    const timer = setTimeout(() => finish(false), timeoutMs);
    chrome.tabs.onUpdated.addListener(onUpd);
    chrome.tabs.onRemoved.addListener(onRem);
    // Subscribe first so a load completing during tabs.get cannot be missed.
    chrome.tabs.get(tabId).then(tab => {
      if (settled) return;
      if (!tab || tab.discarded || isCancelled?.()) finish(false);
      else if (tab.status === 'complete' && !tab.pendingUrl) finish(true);
    }).catch(() => finish(false));
  });
}

async function sendToAiTabWithFallback(aiTabId, prompt, stopFirst, isCancelled, providerId, customAiUrl = settings.customAiUrl, trackReply = false, pairToken = null, quietStatus = false) {
  const throwIfCancelled = () => {
    if (isCancelled && isCancelled()) {
      const e = new Error('Cancelled');
      e.cancelled = true;
      throw e;
    }
  };
  const info = getProviderInfo(providerId);
  const useLegacy = !!info.useLegacyChatGptScript;
  const injectFiles = useLegacy ? ['chatgpt-content.js'] : ['shared/providers.js', 'ai-content.js'];
  const askType = useLegacy ? 'ASK_CHATGPT' : 'ASK_AI';
  const waitType = useLegacy ? 'WAIT_CHATGPT_ANSWER' : 'WAIT_AI_ANSWER';
  const isTransientSendErr = (msg) => /receiving end does not exist|message port closed|could not establish connection|frame was removed/i.test(msg);

  // Only tag quiz requests, after priming and short-prompt selection.
  if (trackReply) {
    const id = globalThis.crypto?.randomUUID?.() || Date.now() + '-' + Math.random().toString(36).slice(2);
    prompt = self.G3QBridgeParser.tagQuizPrompt(prompt, id);
  }

  const recover = async () => {
    throwIfCancelled();
    if (!quietStatus && activeRunTabId != null) {
      emitStatus({ step: 'retrying', text: 'Reconnecting to the AI answer…' }, activeRunTabId);
    }
    const start = Date.now();
    let matched = false;
    let candidate = '';
    let failedCandidate = '';
    let injected = false;
    let firstRead = true;
    while (Date.now() - start < (matched ? 75000 : 15000)) {
      // Try immediately after a port loss. Still require two identical reads 600ms apart.
      if (!firstRead) await sleepUntilCancelled((candidate || failedCandidate) ? 600 : 350);
      firstRead = false;
      throwIfCancelled();
      const tab = await chrome.tabs.get(aiTabId).catch(() => null);
      if (!tab || tab.discarded) break;
      if (tab.pendingUrl || tab.status === 'loading') { candidate = ''; failedCandidate = ''; continue; }
      if (!P.scoreTabForProvider(tab.url, providerId, customAiUrl)) break;
      throwIfCancelled();
      let read;
      try {
        read = await chrome.tabs.sendMessage(aiTabId, { type: 'READ_RECOVERED_ANSWER', prompt });
      } catch (err) {
        candidate = '';
        failedCandidate = '';
        if (!injected && /receiving end does not exist/i.test(String(err))) {
          throwIfCancelled();
          injected = true;
          await chrome.scripting.executeScript({ target: { tabId: aiTabId }, files: injectFiles }).catch(() => {});
        }
        continue;
      }
      throwIfCancelled();
      if (!read?.matched) { candidate = ''; failedCandidate = ''; continue; }
      matched = true;
      if (read.failed) {
        candidate = '';
        if (read.error && read.error === failedCandidate) {
          throw Object.assign(new Error(read.error), { awaitingReply: true, retryable: false, rateLimited: !!read.rateLimited });
        }
        failedCandidate = read.error || '';
        continue;
      }
      failedCandidate = '';
      if (read.answer && read.answer === candidate) return { ok: true, answer: read.answer };
      candidate = read.answer || '';
    }
    throw Object.assign(new Error('Could not verify the reply. Check the AI chat before restarting Auto.'),
      { awaitingReply: true, retryable: false });
  };

  const sendWithInject = async (payload) => {
    let lastErr = null;
    for (let tryIdx = 0; tryIdx < 3; tryIdx++) {
      throwIfCancelled();
      try {
        return await chrome.tabs.sendMessage(aiTabId, payload);
      } catch (err) {
        lastErr = err;
        const msg = String(err && err.message || err);
        if (payload.type === waitType || /message (?:port|channel) closed|frame was removed|context invalidated/i.test(msg)) {
          if (trackReply) return recover();
          const uncertain = new Error('AI connection closed after the request. Check the AI chat before retrying.');
          uncertain.retryable = false;
          throw uncertain;
        }
        if (!isTransientSendErr(msg) || tryIdx >= 2) throw err;
        const ready = await waitForTabComplete(aiTabId, 6000, isCancelled);
        throwIfCancelled();
        const target = await chrome.tabs.get(aiTabId);
        throwIfCancelled();
        if (!ready || target.pendingUrl || target.status !== 'complete') {
          throw Object.assign(new Error('AI input box not found while loading.'), { retryable: payload.type === askType });
        }
        if (target.discarded) {
          const e = new Error('That tab went to sleep — open the tab to wake it.');
          e.retryable = false;
          throw e;
        }
        if (!P.urlMatchesProvider(target.url || target.pendingUrl || '', providerId, customAiUrl)) {
          throw new Error('AI tab changed. Select the tab again.');
        }
        await chrome.scripting.executeScript({ target: { tabId: aiTabId }, files: injectFiles }).catch(() => {});
        if (tryIdx > 0) await sleep(tryIdx * 80);
      }
    }
    throw lastErr;
  };

  throwIfCancelled();
  if (trackReply) {
    const target = await chrome.tabs.get(aiTabId);
    throwIfCancelled();
    if (target.discarded || target.pendingUrl || target.status === 'loading' ||
        !P.scoreTabForProvider(target.url, providerId, customAiUrl)) {
      throw new Error('AI tab changed before sending. Check the selected tab.');
    }
  }
  let res = await sendWithInject({ type: askType, prompt, stopFirst, pairToken, timeoutMs: 45000 });

  if (res && !res.ok && res.needRealEnter) {
    throwIfCancelled();
    try {
      await ensureDebugger(aiTabId, info.short || 'AI');
      throwIfCancelled();
      // Both adapters acknowledge focus. Verify ok before pressing real Enter so Enter never hits document.body or a changed draft.
      const target = await chrome.tabs.sendMessage(aiTabId, {
        type: 'GET_ENTER_TARGET',
        requestId: res.requestId
      }).catch(() => null);
      if (!target?.ok) {
        return {
          ok: false,
          error: target?.error || 'The AI input changed before sending. Check the draft and retry.',
          retryable: false
        };
      }
      if (target.x != null && target.y != null) {
        await cdpClick(aiTabId, target.x, target.y).catch(() => {});
      }
      throwIfCancelled();
      await cdpEnter(aiTabId);
    } finally {
      await detachTab(aiTabId);
    }
    throwIfCancelled();
    res = await sendWithInject({
      type: waitType,
      requestId: res.requestId,
      beforeCount: res.beforeCount,
      beforeUserCount: res.beforeUserCount,
      timeoutMs: 45000
    });
  }
  if (trackReply && (!res || res.awaitingReply || res.cancelled)) return recover();
  return res;
}

function getMasterPromptKey(url) {
  try {
    const u = new URL(String(url || ''));
    return `${u.origin}${u.pathname}`;
  } catch {
    return String(url || '');
  }
}

const aiTabQueues = new Map();
const googleFallbackPrimes = new Map();
function withAiTabLock(aiTabId, fn) {
  if (aiTabId == null) return Promise.resolve().then(fn);
  const prev = aiTabQueues.get(aiTabId) || Promise.resolve();
  const next = prev.then(fn, fn);
  const tail = next.then(() => {}, () => {});
  aiTabQueues.set(aiTabId, tail);
  tail.then(() => {
    if (aiTabQueues.get(aiTabId) === tail) aiTabQueues.delete(aiTabId);
  });
  return next;
}

function primeAiTabIfNeeded(aiTab, info, customAiUrl, isCancelled = null) {
  // ChatGPT receives a complete question on the first turn, without a separate READY exchange.
  if (info.id === 'chatgpt' || !aiTab || aiTab.id == null) return Promise.resolve(false);
  if (typeof self.G3QBridgeParser?.buildMasterPrompt !== 'function') return Promise.resolve(false);
  const primeKey = getMasterPromptKey(aiTab.url || aiTab.pendingUrl || '');
  if (!primeKey) return Promise.resolve(false);
  if (masterPromptSentByTab.get(aiTab.id) === primeKey) return Promise.resolve(true);
  if (info.id === 'google-ai' && googleFallbackPrimes.get(aiTab.id) === primeKey) return Promise.resolve(false);
  const mapKey = `${aiTab.id}|${primeKey}`;
  if (masterPromptPromises.has(mapKey)) return masterPromptPromises.get(mapKey);
  const masterPrompt = self.G3QBridgeParser.buildMasterPrompt();
  if (!masterPrompt || typeof masterPrompt !== 'string') return Promise.resolve(false);
  const p = withAiTabLock(aiTab.id, async () => {
    try {
      if (masterPromptSentByTab.get(aiTab.id) === primeKey) return true;
      if (isCancelled?.()) throw Object.assign(new Error('Cancelled'), { cancelled: true });
      const primeRes = await sendToAiTabWithFallback(aiTab.id, masterPrompt, false, isCancelled, info.id, customAiUrl);
      if (isCancelled?.() || primeRes?.cancelled) {
        throw Object.assign(new Error('Cancelled'), { cancelled: true });
      }
      if (!primeRes?.ok && primeRes?.retryable === false) {
        throw Object.assign(new Error(primeRes.error || 'AI could not prepare the chat. Check the AI tab.'), { retryable: false, fatal: true });
      }
      if (primeRes?.ok) {
        const primeAns = String(primeRes.answer || '').trim();
        if (info.id === 'google-ai' && /here are top web results for exploring this topic\s*:/i.test(primeAns)) {
          googleFallbackPrimes.set(aiTab.id, primeKey);
          return false;
        }
        googleFallbackPrimes.delete(aiTab.id);
        masterPromptSentByTab.set(aiTab.id, primeKey);
        return true;
      }
      if (info.id === 'google-ai' && /web results without an answer/i.test(String(primeRes?.error || ''))) {
        googleFallbackPrimes.set(aiTab.id, primeKey);
      }
      return false;
    } catch (primeErr) {
      if (isCancelled?.() || primeErr?.cancelled || primeErr?.fatal || primeErr?.retryable === false) throw primeErr;
      if (typeof console !== 'undefined' && typeof console.warn === 'function') {
        console.warn('[G3Q MasterPrompt] skipped:', primeErr?.message || primeErr);
      }
      return false;
    } finally {
      if (masterPromptPromises.get(mapKey) === p) masterPromptPromises.delete(mapKey);
    }
  });
  masterPromptPromises.set(mapKey, p);
  return p;
}

async function createBackgroundAiTab(url, cancelled) {
  const quizId = activeRunTabId ?? lastQuizTabId;
  const quiz = quizId == null ? null : await chrome.tabs.get(quizId).catch(() => null);
  if (cancelled?.()) throw Object.assign(new Error('Cancelled'), { cancelled: true });
  const options = { url, active: false };
  if (isQuizUrl(quiz?.url) && Number.isInteger(quiz.index) && Number.isInteger(quiz.windowId)) {
    Object.assign(options, { windowId: quiz.windowId, index: quiz.index + 1, openerTabId: quiz.id });
  }
  return chrome.tabs.create(options);
}

async function ensureRoleAiTab(role, providerId, customAiUrl, excludeTabIds = null, isCancelled = null, quietStatus = false) {
  const isSecondary = role === 'secondary';
  const info = getProviderInfo(providerId);
  const permOk = await hasHostPermissionForProvider(info.id, customAiUrl);
  if (!permOk) {
    const e = new Error(`Open the popup and grant access for ${info.short || info.label} first.`);
    e.fatal = true;
    throw e;
  }
  // Start may still be opening the primary tab when the first question arrives.
  if (!isSecondary && prewarmPromise) await prewarmPromise;
  let aiTab = await findAiTab(info.id, customAiUrl, null, excludeTabIds, role);
  if (isCancelled && isCancelled()) throw Object.assign(new Error('Cancelled'), { cancelled: true });
  if (!aiTab) {
    if (!isSecondary && selectedTabs.has(info.id)) {
      throw Object.assign(new Error('Selected AI tab is unavailable. Choose another tab in the popup.'), { fatal: true });
    }
    const url = info.isCustom ? P.normalizeCustomUrl(customAiUrl)?.url : info.launchUrl;
    if (!url || !P.scoreTabForProvider(url, info.id, customAiUrl)) {
      throw new Error('Check the AI URL in the popup.');
    }
    if (!quietStatus) emitStatus({ step: 'asking', text: `Opening ${info.short || info.label}…` });
    aiTab = await createBackgroundAiTab(url, isCancelled);
    if (isSecondary) lastSecondaryTabIdByProvider.set(info.id, aiTab.id);
    else setLastAiTabId(info.id, aiTab.id);
  }
  return aiTab;
}

async function askAiTab(prompt, stopFirst = false, isCancelled = null, providerId = getActiveProviderId(), customAiUrl = settings.customAiUrl, opts = {}) {
  const role = opts?.role === 'secondary' ? 'secondary' : 'primary';
  const isSecondary = role === 'secondary';
  const info = getProviderInfo(providerId);
  let aiTab = opts?.forcedTab
    ? (await chrome.tabs.get(opts.forcedTab.id).catch(() => null)) || opts.forcedTab
    : await ensureRoleAiTab(role, info.id, customAiUrl, opts?.excludeTabIds || null, isCancelled, !!opts?.quietStatus);
  if (aiTab?.id != null) activeAiTabIds.add(aiTab.id);
  if (aiTab?.id != null && !isSecondary) activeAiTabId = aiTab.id;
  try {
    let needsRefresh = !aiTab.url || aiTab.discarded || aiTab.status === 'loading' || !!aiTab.pendingUrl;
    if (aiTab.discarded) {
      await chrome.tabs.reload(aiTab.id).catch(() => {});
      const woke = await waitForTabComplete(aiTab.id, 10000, isCancelled);
      if (!woke) {
        const e = new Error(`Focus or reload your ${info.short || info.label} tab (tab was asleep).`);
        e.fatal = true;
        throw e;
      }
      needsRefresh = true;
    } else if (aiTab.status === 'loading' || aiTab.pendingUrl) {
      if (!await waitForTabComplete(aiTab.id, 10000, isCancelled)) {
        if (isCancelled?.()) throw Object.assign(new Error('Cancelled'), { cancelled: true });
        throw Object.assign(new Error('AI input box not found while loading.'), { retryable: true });
      }
      needsRefresh = true;
    }
    if (isCancelled?.()) throw Object.assign(new Error('Cancelled'), { cancelled: true });
    const currentTab = needsRefresh ? await chrome.tabs.get(aiTab.id) : aiTab;
    if (currentTab.discarded || currentTab.status === 'loading' || currentTab.pendingUrl || !P.scoreTabForProvider(currentTab.url, info.id, customAiUrl)) {
      throw new Error('AI tab changed or requires sign-in. Check the tab and retry.');
    }
    const primeKey = getMasterPromptKey(currentTab.url);
    const wasAlreadyPrimed = masterPromptSentByTab.get(aiTab.id) === primeKey;
    // Google's first full quiz prompt is self-contained. Join any pending
    // setup (including fatal errors) but don't start a separate READY turn.
    const directGoogle = info.id === 'google-ai' && opts.question?.prompt === prompt &&
      opts.preferShortFollowUp && !masterPromptPromises.has(aiTab.id + '|' + primeKey);
    if (!directGoogle && info.id !== 'chatgpt' && typeof self.G3QBridgeParser?.buildMasterPrompt === 'function' &&
        !wasAlreadyPrimed &&
        !(info.id === 'google-ai' && googleFallbackPrimes.get(aiTab.id) === primeKey)) {
      if (!opts?.quietStatus) emitStatus({ step: 'asking', text: `Priming ${info.short || info.label}…` });
      await primeAiTabIfNeeded(currentTab, info, customAiUrl, isCancelled);
    }
    const effectivePrompt = (wasAlreadyPrimed && opts?.preferShortFollowUp && opts?.question &&
      typeof self.G3QBridgeParser?.formatFollowUpPrompt === 'function')
      ? self.G3QBridgeParser.formatFollowUpPrompt(opts.question)
      : prompt;
    const res = await withAiTabLock(aiTab.id, () => {
      if (isCancelled?.()) throw Object.assign(new Error('Cancelled'), { cancelled: true });
      return sendToAiTabWithFallback(aiTab.id, effectivePrompt, stopFirst, isCancelled, info.id, customAiUrl, true, opts.pairToken, !!opts?.quietStatus);
    });
    if (!res || !res.ok) {
      const errMsg = res?.error || `${info.short || info.label} returned no answer.`;
      const e = new Error(errMsg);
      const hardStopRe = /conversation changed|messages?\s+too\s+frequent\b|too many requests|quota exceeded|(?:usage|rate|daily|plan|free|plus|pro)\s+limit|reached your .* limit|hit .* limit/i;
      e.rateLimited = !!res?.rateLimited || /messages?\s+too\s+frequent\b|too many requests|rate limit|quota exceeded|(?:usage|rate|daily|plan|free|plus|pro)\s+limit|reached your .* limit|hit .* limit/i.test(errMsg);
      e.retryable = (res?.retryable !== false) && !e.rateLimited && !hardStopRe.test(errMsg);
      e.cancelled = !!res?.cancelled;
      throw e;
    }
    if ((info.id === 'chatgpt' || directGoogle) && primeKey && opts.question && opts.preferShortFollowUp) {
      masterPromptSentByTab.set(aiTab.id, primeKey);
    }
    return res.answer;
  } finally {
    activeAiTabIds.delete(aiTab.id);
    if (!isSecondary && activeAiTabId === aiTab.id) activeAiTabId = null;
  }
}

let prewarmPromise = null;
async function prewarmAiTab(providerId = null, customAiUrl = null, opts = {}) {
  const allowWhenDisabled = !!(opts && opts.allowWhenDisabled);
  if (prewarmPromise) return prewarmPromise;
  const canRun = () => isAutoMode() && !debuggerCanceled && (allowWhenDisabled || settings.enabled);
  const triggerBgPrime = (tab, targetInfo, targetCustomUrl, stopBgPrime = () => !canRun()) => {
    if (!tab || tab.id == null || !targetInfo || targetInfo.id === 'chatgpt') return;
    if (targetInfo.id === 'google-ai' && settings.enabled) return;
    if (typeof chrome?.tabs?.get !== 'function' || typeof chrome?.tabs?.sendMessage !== 'function') return;
    if (typeof self.G3QBridgeParser?.buildMasterPrompt !== 'function') return;
    (async () => {
      try {
        const ready = await waitForTabComplete(tab.id, 10000, stopBgPrime);
        if (!ready || stopBgPrime()) return;
        const current = await chrome.tabs.get(tab.id);
        if (!current || current.discarded || current.pendingUrl || !P.scoreTabForProvider(current.url, targetInfo.id, targetCustomUrl)) return;
        await primeAiTabIfNeeded(current, targetInfo, targetCustomUrl, stopBgPrime);
      } catch {}
    })();
  };
  const pPromise = (async () => {
    try {
      await stateReady;
      if (!canRun()) return { action: 'skipped', reason: 'disabled' };
      const effectiveProviderId = providerId || getActiveProviderId();
      const effectiveCustomUrl = customAiUrl ?? settings.customAiUrl;
      const info = getProviderInfo(effectiveProviderId);
      if (!info || info.isClipboard) return { action: 'skipped', reason: 'clipboard' };
      if (typeof chrome?.tabs?.create !== 'function') return { action: 'skipped', reason: 'no-tabs-api' };
      const permOk = await hasHostPermissionForProvider(info.id, effectiveCustomUrl);
      if (!permOk) return { action: 'skipped', reason: 'no-permission' };
      const existing = await findAiTab(info.id, effectiveCustomUrl);
      if (existing) {
        if (existing.discarded && typeof chrome.tabs.reload === 'function') {
          await chrome.tabs.reload(existing.id).catch(() => {});
          triggerBgPrime(existing, info, effectiveCustomUrl);
          return { action: 'woke', tabId: existing.id };
        }
        triggerBgPrime(existing, info, effectiveCustomUrl);
        return { action: 'reused', tabId: existing.id };
      }
      if (selectedTabs.has(info.id)) return { action: 'skipped', reason: 'pinned-missing' };
      const url = info.isCustom ? P.normalizeCustomUrl(effectiveCustomUrl)?.url : info.launchUrl;
      if (!url || !P.scoreTabForProvider(url, info.id, effectiveCustomUrl)) return { action: 'skipped', reason: 'invalid-url' };
      if (!canRun()) return { action: 'skipped', reason: 'disabled' };
      const created = await createBackgroundAiTab(url, () => !canRun());
      if (created && created.id != null) {
        setLastAiTabId(info.id, created.id);
        triggerBgPrime(created, info, effectiveCustomUrl);
      }
      return { action: 'created', tabId: created?.id ?? null };
    } catch {
      return { action: 'skipped', reason: 'error' };
    } finally {
      prewarmPromise = null;
    }
  })();
  prewarmPromise = pPromise;
  // Also pre-warm Secondary AI tab after Primary resolves/loads settings so Dual-AI never races stateReady or tab exclusion.
  (async () => {
    try {
      const primaryRes = await pPromise.catch(() => null);
      if (!canRun()) return;
      const secId = settings.secondaryProvider;
      if (!secId || secId === 'none') return;
      const secUrl = settings.secondaryCustomAiUrl || '';
      const secInfo = getProviderInfo(secId);
      if (!secInfo || secInfo.isClipboard) return;
      const secPerm = await hasHostPermissionForProvider(secId, secUrl);
      if (!secPerm || !canRun()) return;
      let excludeId = primaryRes?.tabId ?? null;
      if (excludeId == null) {
        const primaryTab = await findAiTab(providerId || getActiveProviderId(), customAiUrl ?? settings.customAiUrl).catch(() => null);
        excludeId = primaryTab?.id ?? null;
      }
      const exclude = excludeId != null ? new Set([excludeId]) : null;
      const stopSec = () => !canRun() || settings.secondaryProvider !== secId || (settings.secondaryCustomAiUrl || '') !== secUrl;
      const secTab = await ensureRoleAiTab('secondary', secId, secUrl, exclude, stopSec, true).catch(() => null);
      if (secTab && secTab.id != null && !stopSec() && secInfo.id !== 'chatgpt') {
        triggerBgPrime(secTab, secInfo, secUrl, stopSec);
      }
    } catch {}
  })();
  return pPromise;
}

async function prewarmQuizDebugger() {
  try {
    await stateReady;
    if (!settings.enabled || !isAutoMode() || debuggerCanceled || busy) return;
    if (!chrome?.debugger || typeof chrome.debugger.attach !== 'function') return;
    let targetId = null;
    if (lastQuizTabId != null && typeof chrome?.tabs?.get === 'function') {
      try {
        const t = await chrome.tabs.get(lastQuizTabId);
        if (t && !t.discarded && isQuizUrl(t.url)) targetId = t.id;
      } catch {}
    }
    if (targetId == null && typeof chrome?.tabs?.query === 'function') {
      try {
        const tabs = await chrome.tabs.query({ url: QUIZ_URLS });
        const live = (tabs || []).filter((t) => t && !t.discarded);
        live.sort((a, b) => (Number(b.active) - Number(a.active)) || ((b.lastAccessed || 0) - (a.lastAccessed || 0)));
        if (live[0]?.id != null) targetId = live[0].id;
      } catch {}
    }
    if (targetId == null || !settings.enabled || !isAutoMode() || debuggerCanceled || busy) return;
    await ensureDebugger(targetId, 'quiz');
  } catch {}
}

async function rememberTabChoice(provider, tabId) {
  await chrome.storage.local.set({ [PIN_PREFIX + provider]: tabId != null });
  if (tabId == null) selectedTabs.delete(provider);
  else selectedTabs.set(provider, tabId);
  persistSessionTabs();
}

async function selectAiTab(provider, tabId, opening = false) {
  await stateReady;
  if (provider !== getActiveProviderId() || provider === 'clipboard') throw new Error('Choose the AI provider again.');
  if (tabId != null) {
    const choices = [];
    await findAiTab(provider, settings.customAiUrl, choices);
    if (!choices.some(tab => tab.id === tabId)) throw new Error('That AI tab is unavailable.');
  }
  if (provider !== getActiveProviderId()) throw new Error('AI provider changed.');
  if (settings.enabled) {
    cancelRuns();
    pendingByTab.clear();
    stopActiveAiIfOpen();
    await saveSettings({ enabled: false });
    await Promise.allSettled([...attachedTabs].map((tid) => detachTab(tid)));
    await emitStatus({ step: 'idle', text: 'Paused — check the AI tab, then start again.', error: '', startedAt: null, frozenMs: null });
  }
  if (opening) return;
  await rememberTabChoice(provider, tabId);
  return { ok: true };
}

async function openOrFocusAiTab(providerId, customAiUrlOverride, fresh = false, role = 'primary', excludeTabId = null) {
  await stateReady;
  const isSecondary = role === 'secondary';
  const provId = providerId && P && P.getProvider(providerId) ? providerId : getActiveProviderId();
  const info = getProviderInfo(provId);
  if (!info || info.isClipboard) {
    return { ok: true, isClipboard: true };
  }
  let targetUrl = info.launchUrl || '';
  let customNorm = null;
  if (info.isCustom) {
    const raw = (typeof customAiUrlOverride === 'string' && customAiUrlOverride.trim())
      ? customAiUrlOverride
      : (typeof customAiUrlOverride === 'string' ? '' : (isSecondary ? settings.secondaryCustomAiUrl : settings.customAiUrl));
    if (!raw || !raw.trim()) {
      return { ok: false, error: 'Enter your Custom AI URL (e.g. https://chat.deepseek.com or http://localhost:3000) first.' };
    }
    if (!P || typeof P.normalizeCustomUrl !== 'function') {
      return { ok: false, error: 'Provider helper unavailable — reload the extension.' };
    }
    customNorm = P.normalizeCustomUrl(raw);
    if (!customNorm || !customNorm.ok) return { ok: false, error: customNorm?.error || 'Invalid Custom AI URL.' };
    targetUrl = customNorm.url;
  }

  const permOk = await hasHostPermissionForProvider(provId, targetUrl);
  if (!permOk) {
    const matchPatterns = info.isCustom
      ? (customNorm && customNorm.matchPattern ? [customNorm.matchPattern] : [])
      : (info.matchPatterns ? [...info.matchPatterns] : []);
    return {
      ok: false,
      needPermission: true,
      matchPattern: matchPatterns[0] || '',
      matchPatterns,
      provider: provId,
      error: `Grant access to ${info.short} in the popup.`
    };
  }

  if (!isSecondary && fresh) await selectAiTab(provId, null, true);
  const excludeSet = excludeTabId != null ? new Set([Number(excludeTabId)]) : null;
  const existing = fresh ? null : await findAiTab(provId, targetUrl, null, excludeSet, role);
  if (existing) {
    try {
      await chrome.tabs.update(existing.id, { active: true });
      if (existing.windowId != null && chrome.windows && typeof chrome.windows.update === 'function') {
        await chrome.windows.update(existing.windowId, { focused: true }).catch(() => {});
      }
      if (existing.discarded) {
        await chrome.tabs.reload(existing.id).catch(() => {});
      }
      return { ok: true, tabId: existing.id, reused: true };
    } catch {}
  }

  if (!isSecondary && !fresh && selectedTabs.has(provId)) await selectAiTab(provId, null, true);
  const created = await chrome.tabs.create({ url: targetUrl, active: true });
  if (isSecondary) {
    if (created && created.id != null) lastSecondaryTabIdByProvider.set(provId, created.id);
  } else {
    if (created?.id != null && (fresh || selectedTabs.has(provId))) {
      await rememberTabChoice(provId, created.id);
    }
    if (created && created.id != null) setLastAiTabId(provId, created.id);
  }
  return { ok: true, tabId: created?.id ?? null, reused: false };
}

function drainPendingQuestion(failedSig = '', failedTabId = null) {
  if (!pendingByTab.size) return;
  if (!settings.enabled || !isAutoMode() || debuggerCanceled) {
    pendingByTab.clear();
    return;
  }
  for (const [tabId, question] of pendingByTab.entries()) {
    pendingByTab.delete(tabId);
    const latestSig = lastQuestionByTab.get(tabId)?.signature;
    if ((tabId !== failedTabId || question.signature !== failedSig) &&
        latestSig === question.signature &&
        lastHandledByTab.get(tabId) !== question.signature) {
      handleAutoQuestion(tabId, question);
      return;
    }
  }
}

function isSameQuestionReload(prev, next) {
  return !!(prev && next &&
    !!prev.hasMedia === !!next.hasMedia && prev.signature === next.signature &&
    prev.prompt === next.prompt &&
    JSON.stringify(prev.itemIds) === JSON.stringify(next.itemIds));
}

// Keep unconfirmed site corrections tab-local. Share only graded answers
// from regular practice tabs, and only within this browser session.
const practiceKeys = new Map();
function practiceIdentity(q) {
  if (q.hasMedia) return null;
  if (q.type === 'Reorder' && (!Array.isArray(q.itemIds) || q.itemIds.length !== q.items?.length ||
      new Set(q.itemIds).size !== q.itemIds.length || q.itemIds.some(id => !id))) return null;
  const labels = q.type === 'Reorder' ? q.items : q.options;
  if (!q.question || !Array.isArray(labels) || labels.length < 2 ||
      new Set(labels).size !== labels.length || labels.some(x => !x)) return null;
  if (q.type === 'Match') {
    if (!Array.isArray(q.rows) || !q.rows.length || q.rows.some(x => !x) ||
        new Set(q.rows).size !== q.rows.length) return null;
    return JSON.stringify([q.type, q.question, [...q.rows].sort(), [...labels].sort()]);
  }
  if (!['Multiple choice', 'True/False', 'Reorder', 'Fill in the blank'].includes(q.type)) return null;
  // References such as "Both A and B" depend on the original option order.
  const positional = [q.question, ...labels].some(text =>
    /\b(?:(?:both|either|neither|options?|choices?)\s+\(?[A-H1-9]\b|[A-H]\s+(?:and|or|&)\s+[A-H]\b|(?:all|none) of (?:the )?(?:above|below))\b/i.test(text));
  return JSON.stringify([q.type, q.question, q.expectedBlankCount, positional ? labels : [...labels].sort()]);
}

// Store answer text only, in canonical row order for Match. Never persist
// indices or DOM IDs. Validate membership again against each new card.
function validPracticeLabels(q, labels) {
  if (!Array.isArray(labels) || new Set(labels).size !== labels.length) return false;
  const pool = q.type === 'Reorder' ? q.items : q.options;
  const count = q.type === 'Reorder' ? pool.length : q.type === 'Match' ? q.rows.length :
    q.type === 'Fill in the blank' ? q.expectedBlankCount : 1;
  return count > 0 && labels.length === count && labels.every(x => typeof x === 'string' && pool.includes(x));
}

function submittedLabels(q, parsed) {
  if (!parsed) return null;
  if (q.type === 'Reorder') {
    return parsed.orderedIds?.map(id => q.items[q.itemIds.indexOf(id)]);
  }
  if (q.type === 'Match') {
    return [...q.rows].sort().map(row => parsed.pairs?.find(pair => pair.rowText === row)?.optionText);
  }
  if (q.type === 'Fill in the blank') {
    return parsed.picks?.map((_, i) => parsed.picks.find(p => p.blankNumber === i + 1)?.optionText);
  }
  return [parsed.optionText];
}

function saveVerifiedPractice() {
  if (!hasSessionStorage()) return;
  const entries = [...verifiedPractice.values()].filter(entry => entry.expires > Date.now());
  chrome.storage.session.set({ [SESSION_KEY_PRACTICE]: entries }).catch(() => {
    // If a write failed, avoid restoring an older, invalidated answer.
    chrome.storage.session.remove?.(SESSION_KEY_PRACTICE)?.catch(() => {});
  });
}

function rememberPracticeKey(tabId, q, answer, confirmed = null, confirmedGrade = false) {
  const key = practiceIdentity(q);
  if (!key) return;
  const keys = practiceKeys.get(tabId) || new Map();
  keys.delete(key);
  const submitted = submittedLabels(q, confirmed);
  const labels = answer ? parsePracticeFeedback(q, answer, confirmed) : (confirmedGrade ? submitted : null);
  const valid = validPracticeLabels(q, labels) && (!confirmed || sameOrder(labels, submitted));
  if (q.sharePractice) {
    const removed = verifiedPractice.delete(key);
    // Invalidate older corrections on other regular tabs as well.
    for (const local of practiceKeys.values()) {
      if (local.get(key)?.shared) local.delete(key);
    }
    if (valid && confirmed && key.length <= 4096) {
      verifiedPractice.set(key, { key, labels, expires: Date.now() + PRACTICE_TTL });
      if (verifiedPractice.size > PRACTICE_LIMIT) verifiedPractice.delete(verifiedPractice.keys().next().value);
      saveVerifiedPractice();
      return;
    }
    if (removed) saveVerifiedPractice();
  }
  if (!valid) return;
  keys.set(key, { labels, shared: !!q.sharePractice, expires: Date.now() + PRACTICE_TTL });
  if (keys.size > 100) keys.delete(keys.keys().next().value);
  practiceKeys.set(tabId, keys);
}

function parsePracticeFeedback(q, answer, confirmed) {
  let labels;
  if (q.type === 'Match') {
    // Require both the correct badge and agreement with the site's entire row key.
    const pairs = answer.split(/\s*,\s*/);
    if (!confirmed?.pairs || pairs.length !== q.rows.length || confirmed.pairs.length !== pairs.length) return;
    labels = new Map();
    for (const part of pairs) {
      const hit = part.match(/^(\d+)\s*(?:→|->)\s*([A-Z])$/);
      if (!hit) return;
      const row = q.rows[Number(hit[1]) - 1];
      const option = q.options[hit[2].charCodeAt(0) - 65];
      if (!row || !option || labels.has(row) ||
          !confirmed.pairs.some(p => p.rowText === row && p.optionText === option)) return;
      labels.set(row, option);
    }
    if (new Set(labels.values()).size !== labels.size) return;
  } else if (q.type === 'Fill in the blank' && confirmed?.picks) {
    const picks = [...confirmed.picks].sort((a, b) => a.blankNumber - b.blankNumber);
    if (!picks.length || picks.length !== q.expectedBlankCount ||
        picks.some((x, i) => x.blankNumber !== i+1 || !q.options.includes(x.optionText))) return;
    // Keep commas inside amounts. Never infer blank positions from pool order.
    if (answer !== picks.map(x => x.blankNumber + '. ' + x.optionText).join(', ')) return;
    labels = picks.map(x => x.optionText);
    if (new Set(labels).size !== labels.length) return;
  } else if (q.type === 'Reorder') {
    // Feedback indices may refer to the post-drag positions. Only reuse a
    // graded success whose feedback agrees with the submitted item labels.
    if (!confirmed?.orderedIds) return;
    if (!/^\d+(?:\s*(?:→|->)\s*\d+)+$/.test(answer)) return;
    labels = answer.split(/\s*(?:→|->)\s*/).map(n => q.items[Number(n)-1]);
    if (labels.includes(undefined) || labels.length !== q.items.length || new Set(labels).size !== labels.length) return;
  } else if (q.type === 'Fill in the blank') {
    // The site can list the two chips in pool order. Only use unambiguous units.
    if (q.expectedBlankCount !== 2 || !/___\s*1\s+(?:billion|million|crore)\b.*\bby\s+___\s*2/i.test(q.question)) return;
    const pair = answer.match(/^1\.\s*(FY\d{4}|\d+)\s*,\s*2\.\s*(FY\d{4}|\d+)$/i);
    if (!pair) return;
    labels = [pair.slice(1).find(x => /^\d+$/.test(x)), pair.slice(1).find(x => /^FY/i.test(x))];
    if (!labels.every(x => q.options.includes(x))) return;
  } else {
    const m = answer.match(/^\(([A-Z])\)\s+(.+)$/);
    if (m && q.options[m[1].charCodeAt(0)-65] !== m[2]) return;
    const text = m ? m[2] : answer;
    if (!q.options.includes(text)) return;
    labels = [text];
  }
  return q.type === 'Match' ? [...q.rows].sort().map(row => labels.get(row)) : labels;
}

function readPracticeKey(tabId, q) {
  const key = practiceIdentity(q);
  if (!key) return null;
  const entry = (q.sharePractice && verifiedPractice.get(key)) || practiceKeys.get(tabId)?.get(key);
  if (!entry || entry.expires <= Date.now() || !validPracticeLabels(q, entry.labels)) return null;
  const labels = entry.labels;
  if (q.type === 'Match') {
    const byRow = new Map([...q.rows].sort().map((row, i) => [row, labels[i]]));
    return { type: 'match', pairs: q.rows.map((rowText, rowIndex) => ({
      rowText, rowIndex, optionText: byRow.get(rowText), optionIndex: q.options.indexOf(byRow.get(rowText))
    })) };
  }
  if (q.type === 'Reorder') {
    const orderNumbers = labels.map(x => q.items.indexOf(x)+1);
    return { type: 'order', orderNumbers, orderedIds: orderNumbers.map(n => q.itemIds[n-1]) };
  }
  if (q.type === 'Fill in the blank') {
    return { type: 'fill', picks: labels.map((optionText,i) => ({
      blankNumber:i+1, optionText, optionIndex:q.options.indexOf(optionText)
    })) };
  }
  return { type: 'pick', optionText: labels[0], optionIndex: q.options.indexOf(labels[0]) };
}

function setPracticeScope(tab, question) {
  // Extension storage is shared with incognito in spanning mode.
  question.sharePractice = tab.incognito === false && question.practiceQuiz === true &&
    /^https:\/\/quiz\.g3q\.ai\/practice-quiz\/?(?:[?#]|$)/.test(tab.url) && !question.hasMedia;
}

// A fresh content script normally announces the new card. Only poll as a
// fallback if the original run still owns this recovery and nobody resumed.
async function resumeQuizAfterReload(tabId, previous, runId, loading) {
  const stale = () => runId !== autoRunId || !settings.enabled || !isAutoMode() || debuggerCanceled;
  const superseded = () => stale() || busy || pendingByTab.has(tabId) || lastHandledByTab.has(tabId) ||
    lastQuestionByTab.get(tabId) !== previous || submittedQuestionByTab.get(tabId) === previous.signature;

  if (loading) {
    if (!await waitForTabComplete(tabId, 4000, stale)) return;
  } else {
    await sleep(350);
  }
  if (superseded()) return;
  const tab = await chrome.tabs.get(tabId);
  if (superseded() || tab.discarded || tab.pendingUrl || tab.status === 'loading' || !isQuizUrl(tab.url)) return;
  const response = await getCurrentQuestionWithInject(tabId);
  const fresh = response?.question;
  if (superseded() || !fresh?.signature || !fresh.prompt || !Number.isFinite(fresh.pageId) ||
      fresh.pageId < previous.pageId || submittedQuestionByTab.get(tabId) === fresh.signature) return;
  setPracticeScope(tab, fresh);
  lastQuestionByTab.set(tabId, fresh);
  await handleAutoQuestion(tabId, fresh);
}

const quizReloadRecoverMap = new Map();

// Keep transport failures distinct from invalid answers. The first usable
// answer starts the grace period. Results always retain primary/secondary order.
function collectAiReplies({ question, prompt, stopFirst, fastDual, providers, cancelled, onFirst }) {
  const pairToken = globalThis.crypto?.randomUUID?.() || Date.now() + '-' + Math.random().toString(36).slice(2);
  const replies = [null, null];
  let finished = false;
  let timer;
  const stopped = () => finished || cancelled();

  async function ask({ id, url, tab }, index) {
    if (!tab) return { reason: new Error('AI tab unavailable') };
    const options = {
      pairToken, question, forcedTab: tab, quietStatus: true,
      role: index === 0 ? 'primary' : 'secondary',
      preferShortFollowUp: prompt === question.prompt
    };
    try {
      const raw = await askAiTab(prompt, index === 0 && stopFirst, stopped, id, url, options);
      if (stopped()) return null;
      try {
        return { parsed: self.G3QBridgeParser.parseAnswer(question, raw, { strictAuto: true }) };
      } catch (parseError) {
        return { parseError };
      }
    } catch (reason) {
      return { reason };
    }
  }

  return new Promise(resolve => {
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      stopWaiters.delete(finish);
      for (const [index, { tab }] of providers.entries()) {
        if (replies[index]) continue;
        if (tab?.id != null) chrome.tabs.sendMessage(tab.id, { type: 'STOP_CHATGPT', pairToken }).catch(() => {});
        replies[index] = { reason: Object.assign(new Error('AI reply timed out'), { retryable: true }) };
      }
      resolve(replies);
    };
    stopWaiters.add(finish);
    if (cancelled()) return finish();
    providers.forEach((provider, index) => {
      ask(provider, index).then(reply => {
        if (finished) return;
        replies[index] = reply;
        if (cancelled() || replies[1 - index]) return finish();
        if (!reply?.parsed) return;
        timer = setTimeout(finish, fastDual ? 350 : 6500);
        onFirst(index, reply.parsed);
      });
    });
  });
}

async function handleAutoQuestion(tabId, question) {
  await stateReady;
  if (tabId == null || !question || lastQuestionByTab.get(tabId) !== question) return;
  if (!settings.enabled || !isAutoMode() || debuggerCanceled) return;
  if (submittedQuestionByTab.get(tabId) === question.signature) {
    await emitStatus({ step: 'error', text: 'Check submission', error: 'This question may already have been submitted. Check the quiz and advance manually before retrying.', startedAt: null, frozenMs: null }, tabId);
    return;
  }
  if (lastHandledByTab.get(tabId) === question.signature) return;
  if (busy) {
    pendingByTab.set(tabId, question);
    return;
  }
  busy = true;
  activeRunTabId = tabId;
  activeRunSig = question.signature;
  activeRunCanAdoptReload = true;
  const myRunId = ++autoRunId;
  activeInputRun = myRunId;
  const provId = getActiveProviderId();
  const provInfo = getProviderInfo(provId);
  const provShort = provInfo.short || provInfo.label || 'AI';
  const runCustomUrl = settings.customAiUrl;
  const isCancelled = () => !settings.enabled || !isAutoMode() || myRunId !== autoRunId || debuggerCanceled;
  lastHandledByTab.set(tabId, question.signature);
  const startedAt = Number.isFinite(question.detectedAt) ? question.detectedAt : Date.now();
  const progress = questionProgress(question);
  const qType = question.type;
  let failedSig = '';
  let inQuizStep = false;

  const adoptSameQuestionReload = () => {
    const latest = lastQuestionByTab.get(tabId);
    if (latest && latest !== question && isSameQuestionReload(question, latest) &&
        latest.pageId != null && submittedQuestionByTab.get(tabId) !== latest.signature) {
      question = latest;
    }
  };

  try {
    let promptToSend = question.prompt;
    let stopFirst = false;
    let askRetriesLeft = 2;
    let parseRetriesLeft = 2;
    let retryReason = '';
    // Retain the original disagreement through format retries. A failed
    // tie-break must not turn the first guess into a verified answer.
    let disputedAnswers = null;
    let failedTieBreak = false;
    // Apply mode changes only to the next question, never mid-comparison.
    const fastDual = settings.fastDual === true;
    const previewAnswer = (source, answer) => {
      const summary = self.G3QBridgeParser.formatParsedForVerify?.(question, answer) || '';
      return summary ? source + ' · ' + summary.replace(/\n/g, ' / ').slice(0, 240) : '';
    };

    let lastAiMs = null;
    while (true) {
      if (isCancelled()) return;
      adoptSameQuestionReload();
      if (lastQuestionByTab.get(tabId)?.signature !== question.signature) {
        if (lastHandledByTab.get(tabId) === question.signature) lastHandledByTab.delete(tabId);
        return;
      }
      const known = question.practiceQuiz ? readPracticeKey(tabId, question) : null;
      const isRetry = askRetriesLeft < 2 || parseRetriesLeft < 2;
      let parsed = known;
      let answerSource = known ? 'Practice' : provShort;
      if (known) {
        lastAiMs = 0;
      } else {
        const secProvId = (!isRetry && settings.secondaryProvider && settings.secondaryProvider !== 'none' && settings.secondaryProvider !== 'clipboard')
          ? settings.secondaryProvider
          : null;
        const secCustomUrl = settings.secondaryCustomAiUrl || '';
        const secInfo = secProvId ? getProviderInfo(secProvId) : null;
        const secPermOk = secInfo ? await hasHostPermissionForProvider(secInfo.id, secCustomUrl) : false;
        const useDualAi = !!(secInfo && !secInfo.isClipboard && secPermOk &&
          typeof self.G3QBridgeParser?.isSameParsedAnswer === 'function' &&
          typeof self.G3QBridgeParser?.buildFallbackPrompt === 'function');
        const secShort = secInfo ? (secInfo.short || secInfo.label || 'AI 2') : '';

        await emitStatus({
          step: isRetry ? 'retrying' : 'asking',
          text: isRetry
            ? `${retryReason} · Retry ${4 - askRetriesLeft - parseRetriesLeft}/4 with ${provShort}…`
            : (useDualAi ? `Asking ${provShort} + ${secShort}…` : `Waiting for ${provShort}…`),
          error: '',
          progress,
          qType,
          startedAt,
          frozenMs: null,
          aiMs: null,
          fillMs: null
        }, tabId);

        const askStartedAt = Date.now();
        if (useDualAi) {
          let tabA = null;
          let tabB = null;
          try {
            const canParallelTabs = !getProviderInfo(provId).isCustom && !secInfo.isCustom && provId !== secInfo.id;
            if (canParallelTabs) {
              let prepFailed = false;
              const isSecondaryCancelled = () => isCancelled() || prepFailed;
              [tabA, tabB] = await Promise.all([
                ensureRoleAiTab('primary', provId, runCustomUrl, null, isCancelled, true).catch((err) => {
                  prepFailed = true;
                  throw err;
                }),
                ensureRoleAiTab('secondary', secInfo.id, secCustomUrl, null, isSecondaryCancelled, true).catch(() => null)
              ]);
            } else {
              tabA = await ensureRoleAiTab('primary', provId, runCustomUrl, null, isCancelled, true);
              const excludeSet = tabA?.id != null ? new Set([tabA.id]) : null;
              tabB = await ensureRoleAiTab('secondary', secInfo.id, secCustomUrl, excludeSet, isCancelled, true).catch(() => null);
            }
          } catch (prepErr) {
            if (isCancelled()) return;
            if (askRetriesLeft <= 0 || prepErr.fatal) throw prepErr;
            askRetriesLeft--;
            retryReason = 'Opening AI tab';
            await sleepUntilCancelled(300);
            continue;
          }
          if (isCancelled()) return;

          const [r1, r2] = await collectAiReplies({
            question, prompt: promptToSend, stopFirst, fastDual,
            cancelled: () => isCancelled() || lastQuestionByTab.get(tabId)?.signature !== question.signature,
            providers: [
              { id: provId, url: runCustomUrl, tab: tabA },
              { id: secInfo.id, url: secCustomUrl, tab: tabB }
            ],
            onFirst(index, firstAnswer) {
              const [name, other] = index === 0 ? [provShort, secShort] : [secShort, provShort];
              emitStatus({
                text: fastDual ? 'Fast · first reply ready' : 'Waiting for ' + other + ' to compare…',
                answerLine: previewAnswer(name, firstAnswer)
              }, tabId);
            }
          });
          lastAiMs = Date.now() - askStartedAt;
          if (isCancelled()) return;
          adoptSameQuestionReload();
          if (lastQuestionByTab.get(tabId)?.signature !== question.signature) {
            if (lastHandledByTab.get(tabId) === question.signature) lastHandledByTab.delete(tabId);
            return;
          }

          const { parsed: p1, parseError: p1ParseErr } = r1;
          const { parsed: p2, parseError: p2ParseErr } = r2;

          if (p1 && p2) {
            if (self.G3QBridgeParser.isSameParsedAnswer(question, p1, p2)) {
              answerSource = 'Both agree';
              parsed = p1;
            } else {
              answerSource = 'Recheck';
              disputedAnswers = [p1, p2];
              await emitStatus({
                step: 'retrying',
                text: `${provShort} ≠ ${secShort} · Deep check on ${provShort}…`,
                answerLine: '',
                error: '',
                progress,
                qType,
                startedAt,
                frozenMs: null,
                aiMs: lastAiMs,
                fillMs: null
              }, tabId);
              const fbStartedAt = Date.now();
              try {
                const fbPrompt = self.G3QBridgeParser.buildFallbackPrompt(question, p1, p2);
                const fbRaw = await askAiTab(fbPrompt, false, isCancelled, provId, runCustomUrl, { forcedTab: tabA, quietStatus: true });
                if (isCancelled()) return;
                adoptSameQuestionReload();
                if (lastQuestionByTab.get(tabId)?.signature !== question.signature) {
                  if (lastHandledByTab.get(tabId) === question.signature) lastHandledByTab.delete(tabId);
                  return;
                }
                parsed = self.G3QBridgeParser.parseAnswer(question, fbRaw, { strictAuto: true });
              } catch (fbErr) {
                if (isCancelled()) return;
                if (fbErr.awaitingReply || fbErr.cancelled) throw fbErr;
                if (fbErr.conflicting) {
                  if (parseRetriesLeft <= 0) throw fbErr;
                  parseRetriesLeft--;
                  retryReason = 'Conflicting answers';
                  promptToSend = self.G3QBridgeParser.buildRetryPrompt(question, fbErr.message);
                  stopFirst = false;
                  continue;
                }
                answerSource = provShort;
                failedTieBreak = true;
                parsed = p1;
              } finally {
                lastAiMs += (Date.now() - fbStartedAt);
              }
            }
          } else if (p1) {
            parsed = p1;
          } else if (p2) {
            answerSource = secShort;
            parsed = p2;
          } else {
            const unresolved = [r1, r2].find(r => r.reason?.awaitingReply);
            if (unresolved) throw unresolved.reason;
            const firstErr = r1.reason || p1ParseErr || p2ParseErr || r2.reason || new Error('No usable answer');
            if (firstErr?.cancelled) throw new Error('AI request interrupted. Check the chat before retrying.');
            if (r1.reason && (firstErr.fatal || !firstErr.retryable)) throw firstErr;
            if (p1ParseErr || p2ParseErr) {
              if (parseRetriesLeft <= 0) throw (p1ParseErr || p2ParseErr);
              parseRetriesLeft--;
              if (parseRetriesLeft === 0) await sleepUntilCancelled(250);
              retryReason = (p1ParseErr?.conflicting || p2ParseErr?.conflicting) ? 'Conflicting answers' : 'Answer format unclear';
              promptToSend = self.G3QBridgeParser.buildRetryPrompt(question, (p1ParseErr || p2ParseErr).message);
              stopFirst = false;
              continue;
            }
            if (askRetriesLeft <= 0) throw firstErr;
            askRetriesLeft--;
            retryReason = 'AI response interrupted';
            await sleepUntilCancelled(200);
            continue;
          }
        } else {
          let rawAnswer;
          try {
            rawAnswer = await askAiTab(promptToSend, stopFirst, isCancelled, provId, runCustomUrl, {
              preferShortFollowUp: !isRetry && promptToSend === question.prompt,
              question
            });
            lastAiMs = Date.now() - askStartedAt;
          } catch (askErr) {
            lastAiMs = Date.now() - askStartedAt;
            if (isCancelled()) return;
            if (askErr.cancelled) {
              throw new Error('AI request interrupted. Check the chat before retrying.');
            }
            if (askErr.fatal || askRetriesLeft <= 0 || !askErr.retryable) throw askErr;
            askRetriesLeft--;
            const errText = String(askErr.message || '');
            // Only send buildRetryPrompt when the AI actually started answering; keep original prompt for mount/transport errors!
            const transportErr = /input box not found|input box refreshed|could not (?:enter|paste) prompt|message port closed|receiving end|could not establish connection|still stopping/i.test(errText);
            retryReason = transportErr ? 'Waiting for the input box' : 'AI response interrupted';
            if (!transportErr) {
              promptToSend = self.G3QBridgeParser.buildRetryPrompt(question, errText);
            }
            stopFirst = /stream|timeout|timed\s*out|generating|busy|stopped|network|error/i.test(errText) && !transportErr;
            await sleepUntilCancelled(transportErr ? (askRetriesLeft ? 300 : 1200) : 80);
            continue;
          }

          if (isCancelled()) return;
          adoptSameQuestionReload();

          if (lastQuestionByTab.get(tabId)?.signature !== question.signature) {
            if (lastHandledByTab.get(tabId) === question.signature) lastHandledByTab.delete(tabId);
            return;
          }
          try {
            parsed = self.G3QBridgeParser.parseAnswer(question, rawAnswer, { strictAuto: true });
          } catch (parseErr) {
            if (isCancelled()) return;
            if (parseRetriesLeft <= 0) throw parseErr;
            parseRetriesLeft--;
            if (parseRetriesLeft === 0) await sleepUntilCancelled(250);
            retryReason = parseErr.conflicting ? 'Conflicting answers' : 'Answer format unclear';
            promptToSend = self.G3QBridgeParser.buildRetryPrompt(question, parseErr.message);
            stopFirst = false;
            continue;
          }
        }

        if (isCancelled()) return;
        adoptSameQuestionReload();
      }
      if (isCancelled()) return;
      adoptSameQuestionReload();
      // Once filling begins, stop adopting reloads so verifyPage() still catches mid-fill/pre-submit refreshes.
      activeRunCanAdoptReload = false;
      inQuizStep = true;
      const answerLine = previewAnswer(answerSource, parsed);
      emitStatus({ step: 'filling', text: known ? 'Using saved practice answer…' : 'Filling ' + qType + '…',
        answerLine, error: '', progress, qType, startedAt, frozenMs: null, aiMs: lastAiMs, fillMs: null }, tabId);
      const reviewDisagreement = !known && disputedAnswers !== null && (failedTieBreak ||
        !disputedAnswers.some(answer => self.G3QBridgeParser.isSameParsedAnswer(question, parsed, answer)));
      const progressState = {
        reviewDisagreement,
        completedFills: new Set(),
        seenFillBlanks: new Set(),
        completedPairs: new Set(),
        lastPairBeforeDrops: new Map(),
        pickClicked: false,
        submitted: false
      };
      try {
        await applyParsedAnswer(tabId, question, parsed, startedAt, true, myRunId, lastAiMs, progressState);
      } catch (applyErr) {
        if (isCancelled()) return;
        // One retry on transient DOM/animation misses during fill (resuming from progressState so completed steps are skipped)
        const em = String(applyErr && applyErr.message || applyErr);
        if (applyErr.retryReorder || (/disappeared|stayed empty|did not accept|not ready|submit button not found/i.test(em) && !/already placed/i.test(em))) {
          emitStatus({ step: 'retrying', text: 'Retrying unfinished quiz steps…' }, tabId);
          await sleepUntilCancelled(180);
          if (isCancelled()) return;
          await applyParsedAnswer(tabId, question, parsed, startedAt, true, myRunId, lastAiMs, progressState);
        } else {
          throw applyErr;
        }
      }
      return;
    }
  } catch (err) {
    console.warn('[G3Q Auto]', err);
    if (debuggerCanceled || myRunId !== autoRunId) return;
    const isQuizReloadErr = submittedQuestionByTab.get(tabId) !== question.signature &&
      (!!err?.quizReloaded || (inQuizStep && /receiving end does not exist|message port closed|could not establish connection|frame was detached/i.test(String(err?.message || err))));
    if (isQuizReloadErr) {
      const liveTab = await chrome.tabs.get(tabId).catch(() => null);
      if (isCancelled() || lastQuestionByTab.get(tabId) !== question) return;
      const now = Date.now();
      for (const [k, rec] of quizReloadRecoverMap.entries()) {
        if (now - rec.at > 15000) quizReloadRecoverMap.delete(k);
      }
      const rKey = `${tabId}|${question.signature}`;
      const prevRec = quizReloadRecoverMap.get(rKey);
      const count = prevRec && (now - prevRec.at <= 15000) ? prevRec.count : 0;
      if (liveTab && isQuizUrl(liveTab.url) && !liveTab.discarded && count < 3) {
        quizReloadRecoverMap.set(rKey, { count: count + 1, at: now });
        if (lastHandledByTab.get(tabId) === question.signature) lastHandledByTab.delete(tabId);
        await emitStatus({ step: 'idle', text: 'Quiz refreshed — resuming…', error: '', progress, qType, startedAt: null, frozenMs: null }, tabId);
        resumeQuizAfterReload(tabId, question, myRunId, liveTab.status === 'loading' || !!liveTab.pendingUrl)
          .catch(err => console.warn('[G3Q] Quiz recovery interrupted', err));
        return;
      }
    }
    failedSig = question.signature;
    if (lastHandledByTab.get(tabId) === question.signature) lastHandledByTab.delete(tabId);
    settings.enabled = false;
    await emitStatus({
      step: 'error',
      text: submittedQuestionByTab.get(tabId) === question.signature ? 'Check submission' : 'Stopped on error',
      error: submittedQuestionByTab.get(tabId) === question.signature
        ? 'Submit may have gone through. Check the result and advance manually. Do not submit twice.'
        : toUserError(err),
      progress,
      qType,
      startedAt: null,
      frozenMs: Date.now() - startedAt
    }, tabId);
    await saveSettings({ enabled: false }, { skipCheck: true }).catch(() => {});
  } finally {
    // Keep quiz tab debugger attached while Auto stays enabled across Q1->Q15 (eliminates attach/detach overhead!)
    if (!settings.enabled || !isAutoMode() || debuggerCanceled || failedSig) {
      await Promise.allSettled([...new Set([tabId, ...attachedTabs])].map((tid) => detachTab(tid)));
    }
    if (activeRunTabId === tabId) { activeRunTabId = null; activeRunSig = null; activeRunCanAdoptReload = false; }
    releaseBusy();
    Promise.resolve().then(() => { if (!busy) drainPendingQuestion(failedSig, tabId); });
  }
}

async function resolveQuizTabId(candidateTabId) {
  await stateReady;
  if (candidateTabId != null) {
    try {
      const t = await chrome.tabs.get(candidateTabId);
      if (t && !t.discarded && isQuizUrl(t.url)) {
        setLastQuizTabId(t.id);
        return t.id;
      }
    } catch {}
  }
  if (lastQuizTabId != null) {
    try {
      const t = await chrome.tabs.get(lastQuizTabId);
      if (t && !t.discarded && isQuizUrl(t.url)) return t.id;
    } catch {}
  }
  const tabs = await chrome.tabs.query({ url: QUIZ_URLS });
  const live = tabs.filter((t) => !t.discarded);
  const pool = live.length ? live : tabs;
  pool.sort((a, b) => (Number(b.active) - Number(a.active)) || ((b.lastAccessed || 0) - (a.lastAccessed || 0)));
  if (pool[0] && !pool[0].discarded) setLastQuizTabId(pool[0].id);
  return pool[0]?.id ?? null;
}

async function getCurrentQuestionWithInject(tabId) {
  // A completed card may no longer contain its original blanks or drop targets.
  const request = { type: 'GET_CURRENT_QUESTION', afterFill: submittedQuestionByTab.has(tabId) };
  try {
    return await chrome.tabs.sendMessage(tabId, request);
  } catch (err) {
    if (/receiving end does not exist/i.test(String(err && err.message || err))) {
      const tab = await chrome.tabs.get(tabId);
      if (tab.discarded || tab.pendingUrl || !isQuizUrl(tab.url)) throw err;
      await chrome.scripting.executeScript({ target: { tabId }, files: ['shared/parser.js', 'quiz-content.js'] });
      return await chrome.tabs.sendMessage(tabId, request);
    }
    throw err;
  }
}

async function handleFillFromClipboard(candidateTabId, clipboardTextOverride, expected = null) {
  await stateReady;
  const targetTabId = expected ? candidateTabId : await resolveQuizTabId(candidateTabId);
  if (!targetTabId) {
    await emitStatus({ step: 'error', text: 'No quiz tab', error: 'Open a G3Q quiz tab first.', progress: '', qType: '', startedAt: null, frozenMs: null });
    return { ok: false, error: 'Open a G3Q quiz tab first.' };
  }
  if (busy) {
    return { ok: false, busy: true, error: 'Busy — wait for the current step to finish.' };
  }
  try {
    const t = await chrome.tabs.get(targetTabId);
    if (expected && !isQuizUrl(t?.url)) return { ok: false, error: 'Quiz tab changed.' };
    if (t && t.discarded) {
      setLastQuizTabId(null);
      await emitStatus({ step: 'error', text: 'Quiz tab asleep', error: 'Focus or reload your G3Q quiz tab (tab was asleep).', startedAt: null, frozenMs: null }, targetTabId);
      return { ok: false, error: 'Focus or reload your G3Q quiz tab (tab was asleep).' };
    }
  } catch {
    setLastQuizTabId(null);
    await emitStatus({ step: 'error', text: 'No quiz tab', error: 'Open a G3Q quiz tab first.', startedAt: null, frozenMs: null });
    return { ok: false, error: 'Open a G3Q quiz tab first.' };
  }

  // Another request may have acquired the run during tabs.get().
  if (busy) return { ok: false, busy: true, error: 'Busy — wait for the current step to finish.' };
  debuggerCanceled = false;
  busy = true;
  activeRunTabId = targetTabId;
  const myRunId = ++autoRunId;
  activeInputRun = myRunId;
  const startedAt = Date.now();
  try {
    const qRes = await getCurrentQuestionWithInject(targetTabId);
    if (myRunId !== autoRunId || debuggerCanceled) return;
    const question = qRes?.question;
    if (!question) throw new Error('No active G3Q question found.');
    lastQuestionByTab.set(targetTabId, question);

    if (expected && (expected.signature !== question.signature || expected.pageId !== question.pageId ||
        expected.prompt !== question.prompt || isAutoMode())) {
      throw new Error('Question or mode changed. Copy the current prompt before filling.');
    }
    let text = clipboardTextOverride;
    if (!text) {
      const clipRes = await chrome.tabs.sendMessage(targetTabId, { type: 'READ_CLIPBOARD' });
      if (!clipRes || !clipRes.ok || !clipRes.text) {
        throw new Error('Could not read clipboard. Click inside the quiz, copy the answer and click Fill Answer again.');
      }
      text = clipRes.text;
    }
    if (myRunId !== autoRunId || debuggerCanceled) return;

    if (expected && isAutoMode()) throw new Error('Clipboard mode changed before filling.');
    const progress = questionProgress(question);
    lastHandledByTab.set(targetTabId, question.signature);
    activeRunSig = question.signature;
    await emitStatus({ step: 'filling', text: 'Filling from clipboard…', error: '', progress, qType: question.type, startedAt, frozenMs: null, aiMs: null, fillMs: null }, targetTabId);
    const parsed = self.G3QBridgeParser.parseAnswer(question, text);
    await applyParsedAnswer(targetTabId, question, parsed, startedAt, false, myRunId, null);
    return { ok: true };
  } catch (err) {
    console.warn('[G3Q Fill]', err);
    lastHandledByTab.delete(targetTabId);
    if (debuggerCanceled || myRunId !== autoRunId) return { ok: false, cancelled: true };
    const uncertain = activeRunSig && submittedQuestionByTab.get(targetTabId) === activeRunSig;
    const errMsg = uncertain ? 'Check the quiz result and advance manually. Do not submit twice.' : toUserError(err);
    await emitStatus({
      step: 'error',
      text: uncertain ? 'Check submission' : 'Fill failed',
      error: errMsg,
      startedAt: null,
      frozenMs: Date.now() - startedAt
    }, targetTabId);
    return { ok: false, error: errMsg };
  } finally {
    await detachTab(targetTabId);
    if (activeRunTabId === targetTabId) { activeRunTabId = null; activeRunSig = null; }
    releaseBusy();
    Promise.resolve().then(() => { if (!busy) drainPendingQuestion(); });
  }
}

async function handleRetryCurrentQuestion(candidateTabId, clipboardTextOverride) {
  await stateReady;
  const targetTabId = await resolveQuizTabId(candidateTabId);
  if (!targetTabId) {
    await emitStatus({ step: 'error', text: 'No quiz tab', error: 'Open a G3Q quiz tab first.', progress: '', qType: '', startedAt: null, frozenMs: null });
    return { ok: false, error: 'Open a G3Q quiz tab first.' };
  }
  if (!isAutoMode()) {
    return await handleFillFromClipboard(targetTabId, clipboardTextOverride);
  }
  cancelRuns();
  const retryRun = autoRunId;
  debuggerCanceled = false;
  lastHandledByTab.delete(targetTabId);
  pendingByTab.delete(targetTabId);
  if (busy) stopActiveAiIfOpen();

  let q = null;
  try {
    const qRes = await getCurrentQuestionWithInject(targetTabId);
    if (qRes?.question) q = qRes.question;
  } catch {}
  if (retryRun !== autoRunId) return;
  if (!q) {
    await emitStatus({ step: 'error', text: 'No question found', error: 'Open an active quiz question (or press F5) and try again.', progress: '', qType: '', startedAt: null, frozenMs: null }, targetTabId);
    return { ok: false, error: 'Open an active quiz question (or press F5) and try again.' };
  }
  if (submittedQuestionByTab.get(targetTabId) === q.signature) {
    const error = 'This question may already have been submitted. Check the quiz and advance manually before retrying.';
    await emitStatus({ step: 'error', text: 'Check submission', error, startedAt: null, frozenMs: null }, targetTabId);
    return { ok: false, error };
  }
  lastQuestionByTab.set(targetTabId, q);
  if (!settings.enabled) {
    // Sync HUD button/settings without firing a competing checkForNewQuestion
    await saveSettings({ enabled: true }, { skipCheck: true });
  }
  // Wait instantaneously via busyResolvers for any previous cancelled run's finally block to clear busy
  await waitForBusyClear(1500);
  if (retryRun !== autoRunId) return { ok: true };
  await handleAutoQuestion(targetTabId, q);
  return { ok: true };
}

function toggleAuto(enabled, sendResponse) {
  const now = Date.now();
  const cmdKey = enabled ? 'start-auto' : 'stop-auto';
  if (lastCommandKey === cmdKey && now - lastCommandAt < 250) {
    sendResponse({ ok: true, settings, deduped: true });
    return;
  }
  lastCommandKey = cmdKey;
  lastCommandAt = now;
  const myToggleSeq = ++enabledToggleSeq;
  const nextEnabled = !!enabled;
  const applyState = () => {
    if (myToggleSeq !== enabledToggleSeq) return;
    if (nextEnabled) {
      debuggerCanceled = false;
      lastHandledByTab.clear();
      if (busy && activeInputRun === autoRunId && activeRunTabId != null && activeRunSig) {
        lastHandledByTab.set(activeRunTabId, activeRunSig);
      } else {
        pendingByTab.clear();
        emitStatus({ step: 'idle', text: 'Watching questions…', error: '', startedAt: null, frozenMs: null });
      }
    } else {
      settings.enabled = false;
      pendingByTab.clear();
      cancelRuns();
      stopActiveAiIfOpen();
      for (const tid of [...attachedTabs]) detachTab(tid);
    }
  };
  stateReady.then(applyState).catch(() => {});
  saveSettings({ enabled: nextEnabled })
    .then((s) => {
      if (myToggleSeq === enabledToggleSeq) {
        if (!s.enabled) {
          emitStatus({ step: 'idle', text: 'Paused', error: '', startedAt: null, frozenMs: null });
        } else {
          prewarmAiTab(getActiveProviderId(s), s.customAiUrl).catch(() => {});
          if (isAutoMode(s)) {
            prewarmQuizDebugger().catch(() => {});
          }
        }
      }
      sendResponse({ ok: true, settings: s });
    })
    .catch((err) => sendResponse({ ok: false, error: toUserError(err) }));
}

let lastCommandKey = '';
let lastCommandAt = 0;

async function stopAuto() {
  await stateReady;
  const myToggleSeq = ++enabledToggleSeq;
  settings.enabled = false;
  pendingByTab.clear();
  cancelRuns();
  stopActiveAiIfOpen();
  for (const tid of [...attachedTabs]) detachTab(tid);
  const s = await saveSettings({ enabled: false });
  if (myToggleSeq === enabledToggleSeq) {
    emitStatus({ step: 'idle', text: 'Paused', error: '', startedAt: null, frozenMs: null });
  }
  return s;
}

async function restartAutoOnTab(candidateTabId) {
  await stateReady;
  const quizTabId = await resolveQuizTabId(candidateTabId);
  if (!quizTabId) {
    await emitStatus({ step: 'error', text: 'No quiz tab', error: 'Open a G3Q quiz tab first.', progress: '', qType: '', startedAt: null, frozenMs: null });
    return { ok: false, error: 'Open a G3Q quiz tab first.' };
  }
  if (!isAutoMode()) {
    return { ok: false, error: 'Switch to an AI provider in the popup to restart Auto.' };
  }
  cancelRuns();
  const restartRun = autoRunId;
  debuggerCanceled = false;
  lastHandledByTab.delete(quizTabId);
  pendingByTab.delete(quizTabId);
  if (busy) stopActiveAiIfOpen();
  if (!settings.enabled) {
    await saveSettings({ enabled: true }, { skipCheck: true });
  }
  let q = null;
  try {
    const qRes = await chrome.tabs.sendMessage(quizTabId, { type: 'GET_CURRENT_QUESTION' });
    if (qRes?.question) q = qRes.question;
  } catch (err) {
    if (/receiving end does not exist/i.test(String(err && err.message || err))) {
      try {
        await chrome.scripting.executeScript({ target: { tabId: quizTabId }, files: ['shared/parser.js', 'quiz-content.js'] });
        const qRes = await chrome.tabs.sendMessage(quizTabId, { type: 'GET_CURRENT_QUESTION' });
        if (qRes?.question) q = qRes.question;
      } catch {}
    }
  }
  if (restartRun !== autoRunId) return { ok: true };
  if (!q) {
    await emitStatus({ step: 'error', text: 'No question found', error: 'Open an active quiz question (or press F5) and press Restart (Alt+C).', progress: '', qType: '', startedAt: null, frozenMs: null }, quizTabId);
    return { ok: false, error: 'Open an active quiz question (or press F5) and press Restart (Alt+C).' };
  }
  // Protect against duplicate submit if Restart is pressed right after a question already answered.
  if (submittedQuestionByTab.get(quizTabId) === q.signature) {
    if (typeof execInTab === 'function' && typeof getNextOrAdvanceState === 'function') {
      try {
        const nextState = await execInTab(quizTabId, getNextOrAdvanceState, [q?.questionNumber?.current ?? null]);
        if (nextState && (nextState.state === 'next' || nextState.state === 'result')) {
          await emitStatus({ step: 'done', text: nextState.state === 'result' ? 'Quiz complete!' : 'Already answered — click Next.', error: '', progress: questionProgress(q), qType: q.type, startedAt: null, frozenMs: null }, quizTabId);
          return { ok: true, skippedAlreadyAnswered: true };
        }
      } catch {}
    }
    const error = 'This question may already have been submitted. Check the quiz and advance manually before retrying.';
    await emitStatus({ step: 'error', text: 'Check submission', error, startedAt: null, frozenMs: null }, quizTabId);
    return { ok: false, error };
  }
  if (submittedQuestionByTab.has(quizTabId) && submittedQuestionByTab.get(quizTabId) !== q.signature) {
    submittedQuestionByTab.delete(quizTabId);
    if (hasSessionStorage()) chrome.storage.session.set({ [SESSION_KEY_SUBMISSIONS]: Object.fromEntries(submittedQuestionByTab) }).catch(() => {});
  }
  lastQuestionByTab.set(quizTabId, q);
  await waitForBusyClear(1500);
  if (restartRun !== autoRunId) return { ok: true };
  await handleAutoQuestion(quizTabId, q);
  return { ok: true };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return;
  const senderUrl = String(sender.url || sender.tab?.url || '');
  const isPopup = !sender.tab || senderUrl.startsWith(`chrome-extension://${chrome.runtime.id}/`);
  const senderTabId = sender.tab?.id;
  const isQuizSender = !isPopup && isQuizUrl(sender.tab?.url);

  // Hidden tabs can batch short timers. Schedule a single recheck from
  // the worker while an AI request holds the tab lock, including priming.
  if (msg.type === 'AI_RECHECK') {
    if (!aiTabQueues.has(senderTabId) || !Number.isFinite(msg.delayMs)) return;
    const delay = Math.max(4, Math.min(500, Math.ceil(msg.delayMs)));
    setTimeout(() => sendResponse({ wake: true }), delay);
    return true;
  }

  if (msg.type === 'NEW_QUESTION') {
    if (!isQuizSender) return;
    if (senderTabId == null || !msg.question?.signature) return;
    setPracticeScope(sender.tab, msg.question);
    const previous = lastQuestionByTab.get(senderTabId);
    if (previous && previous.pageId > msg.question.pageId) return;
    if (previous && previous.pageId < msg.question.pageId) {
      const sameQuestion = isSameQuestionReload(previous, msg.question) &&
        submittedQuestionByTab.get(senderTabId) !== msg.question.signature;
      const sameQuestionInFlight = sameQuestion &&
        busy &&
        activeRunTabId === senderTabId &&
        activeRunSig === msg.question.signature &&
        activeRunCanAdoptReload;
      const sameQuestionQueued = sameQuestion &&
        pendingByTab.get(senderTabId)?.signature === msg.question.signature;
      if (sameQuestionInFlight) {
        // Keep the active AI request alive; handleAutoQuestion will adopt this newer pageId before filling.
      } else if (sameQuestionQueued) {
        pendingByTab.set(senderTabId, msg.question);
      } else {
        lastHandledByTab.delete(senderTabId);
        pendingByTab.delete(senderTabId);
        if (activeRunTabId === senderTabId) {
          cancelRuns();
          stopActiveAiIfOpen();
        }
      }
    }
    setLastQuizTabId(senderTabId);
    lastQuizPathByTab.set(senderTabId, getUrlPathname(sender.tab.url));
    lastQuestionByTab.set(senderTabId, msg.question);
    if (submittedQuestionByTab.has(senderTabId) && submittedQuestionByTab.get(senderTabId) !== msg.question.signature) {
      submittedQuestionByTab.delete(senderTabId);
      if (hasSessionStorage()) chrome.storage.session.set({ [SESSION_KEY_SUBMISSIONS]: Object.fromEntries(submittedQuestionByTab) }).catch(() => {});
    }
    if (senderTabId === activeRunTabId && msg.question.signature !== activeRunSig) nextGoneCancel?.();
    Promise.all([stateReady, saveQueue]).then(() => {
      if (senderTabId != null && settings.enabled && isAutoMode()) {
        handleAutoQuestion(senderTabId, msg.question);
      }
    }).catch(() => {});
    sendResponse({ ok: true });
    return;
  }

  if (msg.type === 'MANUAL_COPY') {
    if (!isQuizSender) return;
    if (senderTabId != null) {
      setLastQuizTabId(senderTabId);
    }
    if (msg.copied) {
      emitStatus({ step: 'done', text: `Copied ${msg.question?.type || 'prompt'}`, error: '', progress: questionProgress(msg.question), qType: msg.question?.type || '', startedAt: null, frozenMs: null }, senderTabId);
    } else {
      emitStatus({ step: 'error', text: 'Copy failed', error: 'Click the quiz page and try Copy again.', progress: questionProgress(msg.question), qType: msg.question?.type || '', startedAt: null, frozenMs: null }, senderTabId);
    }
    sendResponse({ ok: true });
    return;
  }

  if (msg.type === 'QUIZ_SCORE_UPDATE') {
    if (!isQuizSender) return;
    const sc = Number.isFinite(msg.scoreCorrect) && msg.scoreCorrect >= 0 ? Math.floor(msg.scoreCorrect) : 0;
    const si = Number.isFinite(msg.scoreIncorrect) && msg.scoreIncorrect >= 0 ? Math.floor(msg.scoreIncorrect) : 0;
    const resetStats = msg.reset === true || (sc === 0 && si === 0);
    if (resetStats) totalDurationMs = 0;
    lastStatusObj = {
      ...lastStatusObj,
      scoreCorrect: sc,
      scoreIncorrect: si,
      ...(resetStats ? { result: '', progress: '', qDone: 0, avgMs: null, lastTotalMs: null } : {})
    };
    persistSessionStatus(lastStatusObj);
    sendResponse({ ok: true });
    return;
  }

  if (msg.type === 'QUIZ_CARD_GONE') {
    if (!isQuizSender) return;
    if (senderTabId === activeRunTabId) {
      cancelRuns();
      stopActiveAiIfOpen();
    }
    if (senderTabId != null) {
      lastHandledByTab.delete(senderTabId);
      pendingByTab.delete(senderTabId);
    }
    sendResponse({ ok: true });
    return;
  }

  if (msg.type === 'QUIZ_RESULT_PAGE') {
    if (!isQuizSender) return;
    settings.enabled = false;
    saveSettings({ enabled: false }, { skipCheck: true }).catch(() => {});
    const detachedIds = new Set();
    if (senderTabId === activeRunTabId) {
      cancelRuns();
      stopActiveAiIfOpen();
      for (const tid of [...attachedTabs]) {
        detachedIds.add(tid);
        detachTab(tid);
      }
    }
    if (senderTabId != null) {
      lastHandledByTab.delete(senderTabId);
      lastQuestionByTab.delete(senderTabId);
      pendingByTab.delete(senderTabId);
      if (!detachedIds.has(senderTabId)) detachTab(senderTabId);
    }
    const frozenMs = typeof msg.frozenMs === 'number'
      ? msg.frozenMs
      : (lastStatusObj.startedAt ? Date.now() - lastStatusObj.startedAt : lastStatusObj.frozenMs);
    emitStatus({ step: 'done', text: 'Quiz complete!', error: '', startedAt: null, frozenMs }, senderTabId);
    sendResponse({ ok: true });
    return;
  }

  if (msg.type === 'SET_ENABLED') {
    if (!isPopup && !isQuizSender) return;
    toggleAuto(!!msg.enabled, sendResponse);
    return true;
  }

  if (msg.type === 'UPDATE_SETTINGS') {
    if (!isPopup && !isQuizSender) return;
    const patch = msg.patch || {};
    stateReady.then(() => {
      const prevProv = getActiveProviderId();
      const prevCustom = settings.customAiUrl || '';
      const nextSettings = sanitizeSettings(patch, settings);
      const nextProv = getActiveProviderId(nextSettings);
      const nextCustom = nextSettings.customAiUrl || '';
      const providerChanged = prevProv !== nextProv || (nextProv === 'custom' && prevCustom !== nextCustom);
      const switchingOffAuto = providerChanged && nextProv === 'clipboard';
      if (providerChanged || switchingOffAuto) {
        cancelRuns();
        pendingByTab.clear();
        lastHandledByTab.clear();
        stopActiveAiIfOpen();
        for (const tid of [...attachedTabs]) detachTab(tid);
        if ((prevProv !== nextProv && prevProv === 'custom') || (nextProv === 'custom' && prevCustom !== nextCustom)) {
          setLastAiTabId('custom', null);
        }
        if (activeAiTabId != null) activeAiTabId = null;
      }
      const prevSec = settings.secondaryProvider || 'none';
      const prevSecCustom = settings.secondaryCustomAiUrl || '';
      const nextSec = nextSettings.secondaryProvider || 'none';
      const nextSecCustom = nextSettings.secondaryCustomAiUrl || '';
      const secChanged = prevSec !== nextSec || (nextSec === 'custom' && prevSecCustom !== nextSecCustom);
      if (secChanged && prevSec === 'custom') lastSecondaryTabIdByProvider.delete('custom');
      return saveSettings(patch).then((s) => {
        if (switchingOffAuto) {
          emitStatus({ step: 'idle', text: 'Clipboard mode ready', error: '', startedAt: null, frozenMs: null });
        } else if (providerChanged) {
          const info = getProviderInfo(getActiveProviderId(s));
          const text = s.enabled ? `${info.short || info.label} ready` : `${info.short || info.label} selected — click Start.`;
          emitStatus({ step: 'idle', text, error: '', startedAt: null, frozenMs: null });
          if (isAutoMode(s)) {
            prewarmAiTab(getActiveProviderId(s), s.customAiUrl, { allowWhenDisabled: true }).catch(() => {});
          }
        } else if (secChanged && isAutoMode(s) && s.secondaryProvider && s.secondaryProvider !== 'none') {
          prewarmAiTab(getActiveProviderId(s), s.customAiUrl, { allowWhenDisabled: true }).catch(() => {});
        }
        sendResponse({ ok: true, settings: s });
      });
    }).catch((err) => sendResponse({ ok: false, error: toUserError(err) }));
    return true;
  }

  if (msg.type === 'GET_STATE') {
    if (!isPopup && !isQuizSender) return;
    stateReady.then(async () => {
      const provId = getActiveProviderId();
      const info = getProviderInfo(provId);
      const permOk = await hasHostPermissionForProvider(provId, settings.customAiUrl);
      const aiTabs = isPopup ? [] : null;
      const aiTab = (!info.isClipboard && permOk) ? await findAiTab(provId, settings.customAiUrl, aiTabs) : null;
      const aiTabOpen = !!(aiTab && !aiTab.discarded);
      const aiTabDiscarded = !!(aiTab && aiTab.discarded);
      const secProvId = settings.secondaryProvider || 'none';
      const secEnabled = secProvId !== 'none' && secProvId !== 'clipboard';
      const secInfo = secEnabled ? getProviderInfo(secProvId) : null;
      const secPermOk = secInfo ? await hasHostPermissionForProvider(secInfo.id, settings.secondaryCustomAiUrl) : false;
      const secExclude = aiTab?.id != null ? new Set([aiTab.id]) : null;
      const secTab = (secInfo && secPermOk) ? await findAiTab(secInfo.id, settings.secondaryCustomAiUrl, null, secExclude, 'secondary') : null;
      const secTabOpen = !!(secTab && !secTab.discarded);
      const secTabDiscarded = !!(secTab && secTab.discarded);
      sendResponse({
        settings,
        status: lastStatusObj,
        lastStatus: lastStatusObj.text,
        lastQuizTabId,
        lastQuestionType: (lastQuizTabId != null ? lastQuestionByTab.get(lastQuizTabId)?.type : null) || null,
        aiProvider: provId,
        aiTabs,
        selectedAiTabId: selectedTabs.get(provId) ?? null,
        aiTabId: aiTab?.id ?? null,
        aiProviderLabel: info.short || info.label,
        aiPermissionGranted: permOk,
        aiTabOpen,
        aiTabDiscarded,
        chatGptTabOpen: aiTabOpen,
        chatGptTabDiscarded: aiTabDiscarded,
        secondaryProvider: secProvId,
        secondaryAiProviderLabel: secInfo ? (secInfo.short || secInfo.label) : 'Off',
        secondaryAiPermissionGranted: secPermOk,
        secondaryAiTabOpen: secTabOpen,
        secondaryAiTabDiscarded: secTabDiscarded,
        secondaryAiTabId: secTab?.id ?? null
      });
    }).catch(() => sendResponse({
      settings,
      status: lastStatusObj,
      aiProvider: getActiveProviderId(),
      aiProviderLabel: getProviderInfo().short,
      aiPermissionGranted: false,
      aiTabOpen: false,
      aiTabDiscarded: false,
      chatGptTabOpen: false,
      chatGptTabDiscarded: false
    }));
    return true;
  }

  if (msg.type === 'SELECT_AI_TAB' && isPopup) {
    selectAiTab(msg.provider, msg.tabId).then(sendResponse)
      .catch(err => sendResponse({ ok: false, error: toUserError(err) }));
    return true;
  }

  if (msg.type === 'OPEN_AI_TAB') {
    if (!isPopup && !isQuizSender) return;
    openOrFocusAiTab(msg.provider, msg.customAiUrl, isPopup && msg.fresh === true, msg.role === 'secondary' ? 'secondary' : 'primary', msg.excludeTabId ?? null)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: toUserError(err) }));
    return true;
  }

  if (msg.type === 'FILL_FROM_CLIPBOARD') {
    if (!isPopup && !isQuizSender) return;
    const targetId = isPopup ? msg.tabId : senderTabId;
    const overrideText = (isPopup && typeof msg.text === 'string') ? msg.text : undefined;
    handleFillFromClipboard(targetId, overrideText, isQuizSender ? msg.expected : null)
      .then((res) => sendResponse(res && res.ok === false ? res : { ok: true }))
      .catch((err) => sendResponse({ ok: false, error: toUserError(err) }));
    return true;
  }

  if (msg.type === 'RETRY_CURRENT_QUESTION') {
    if (!isPopup && !isQuizSender) return;
    const targetId = isPopup ? msg.tabId : senderTabId;
    const overrideText = (isPopup && typeof msg.text === 'string') ? msg.text : undefined;
    handleRetryCurrentQuestion(targetId, overrideText)
      .then((res) => sendResponse(res && res.ok === false ? res : { ok: true }))
      .catch((err) => sendResponse({ ok: false, error: toUserError(err) }));
    return true;
  }

  if (msg.type === 'RESTART_AUTO') {
    if (!isPopup && !isQuizSender) return;
    const now = Date.now();
    if (lastCommandKey === 'restart-auto' && now - lastCommandAt < 250) {
      sendResponse({ ok: true, deduped: true });
      return;
    }
    lastCommandKey = 'restart-auto';
    lastCommandAt = now;
    const targetId = isPopup ? msg.tabId : senderTabId;
    restartAutoOnTab(targetId)
      .then((res) => sendResponse(res && res.ok === false ? res : { ok: true }))
      .catch((err) => sendResponse({ ok: false, error: toUserError(err) }));
    return true;
  }

  if (msg.type === 'OPEN_SIDE_BY_SIDE') {
    if (!isPopup && !isQuizSender) return;
    const targetId = isPopup ? msg.tabId : senderTabId;
    openSideBySideWindows(targetId)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: toUserError(err) }));
    return true;
  }
});

async function openSideBySideWindows(candidateTabId) {
  await stateReady;
  if (!chrome?.windows || typeof chrome.windows.update !== 'function' || typeof chrome.windows.create !== 'function') {
    return { ok: false, error: 'Window tiling is unavailable in this browser.' };
  }
  const provId = getActiveProviderId();
  const info = getProviderInfo(provId);
  if (!info || info.isClipboard) {
    return { ok: false, error: 'Select an AI provider (not Clipboard) first.' };
  }
  const permOk = await hasHostPermissionForProvider(provId, settings.customAiUrl);
  if (!permOk) {
    return { ok: false, needPermission: true, error: `Grant access to ${info.short || info.label} in the popup first.` };
  }
  const quizTabId = await resolveQuizTabId(candidateTabId);
  if (!quizTabId) {
    return { ok: false, error: 'Open a G3Q quiz tab first.' };
  }
  const quizTab = await chrome.tabs.get(quizTabId);
  if (!quizTab || quizTab.windowId == null) {
    return { ok: false, error: 'Could not read the quiz tab window.' };
  }
  let aiTab = await findAiTab(provId, settings.customAiUrl);
  if (!aiTab) {
    const url = info.isCustom ? P.normalizeCustomUrl(settings.customAiUrl)?.url : info.launchUrl;
    if (!url || !P.scoreTabForProvider(url, provId, settings.customAiUrl)) {
      return { ok: false, error: 'Check the AI URL in the popup.' };
    }
    aiTab = await chrome.tabs.create({ url, active: false });
    if (aiTab?.id != null) setLastAiTabId(provId, aiTab.id);
  } else if (aiTab.discarded && typeof chrome.tabs.reload === 'function') {
    await chrome.tabs.reload(aiTab.id).catch(() => {});
  }
  if (!aiTab || aiTab.id == null) {
    return { ok: false, error: `Could not open ${info.short || info.label}.` };
  }

  let baseWin = null;
  try {
    baseWin = await chrome.windows.get(quizTab.windowId);
  } catch {}
  const availLeft = Number.isFinite(baseWin?.left) ? baseWin.left : 0;
  const availTop = Number.isFinite(baseWin?.top) ? baseWin.top : 0;
  const totalWidth = Math.max(960, Number.isFinite(baseWin?.width) ? baseWin.width : 1280);
  const totalHeight = Math.max(600, Number.isFinite(baseWin?.height) ? baseWin.height : 800);
  const leftWidth = Math.floor(totalWidth / 2);
  const rightWidth = totalWidth - leftWidth;

  const quizBounds = { left: availLeft, top: availTop, width: leftWidth, height: totalHeight, state: 'normal' };
  const aiBounds = { left: availLeft + leftWidth, top: availTop, width: rightWidth, height: totalHeight, state: 'normal' };

  await chrome.windows.update(quizTab.windowId, quizBounds).catch(() => {});
  let aiWindowId = aiTab.windowId;
  if (aiWindowId === quizTab.windowId) {
    const createdWin = await chrome.windows.create({
      tabId: aiTab.id,
      focused: false,
      left: aiBounds.left,
      top: aiBounds.top,
      width: aiBounds.width,
      height: aiBounds.height
    });
    aiWindowId = createdWin?.id ?? aiWindowId;
  } else if (aiWindowId != null) {
    await chrome.windows.update(aiWindowId, { ...aiBounds, focused: false }).catch(() => {});
  }
  // Focus the quiz window last so Chrome keeps quiz tab timers unthrottled.
  await chrome.windows.update(quizTab.windowId, { focused: true }).catch(() => {});
  if (typeof chrome?.tabs?.get === 'function' && typeof chrome?.tabs?.sendMessage === 'function' &&
      typeof self.G3QBridgeParser?.buildMasterPrompt === 'function') {
    const stopPrime = () => !isAutoMode() || debuggerCanceled;
    (async () => {
      try {
        const ready = await waitForTabComplete(aiTab.id, 10000, stopPrime);
        if (!ready || stopPrime()) return;
        const current = await chrome.tabs.get(aiTab.id);
        if (!current || current.discarded || current.pendingUrl || !P.scoreTabForProvider(current.url, provId, settings.customAiUrl)) return;
        await primeAiTabIfNeeded(current, info, settings.customAiUrl, stopPrime);
      } catch {}
    })();
  }
  return { ok: true, quizWindowId: quizTab.windowId, aiWindowId };
}

chrome.runtime.onConnect?.addListener?.((port) => {
  if (!port || port.name !== 'g3q-bridge-port') return;
  const key = port.sender?.tab?.id ?? `ext-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  activeBridgePorts.set(key, port);
  port.onMessage?.addListener?.((msg) => {
    if (msg?.type === 'ping') {
      try { port.postMessage({ type: 'pong', ts: Date.now() }); } catch {}
    }
  });
  port.onDisconnect?.addListener?.(() => {
    if (activeBridgePorts.get(key) === port) activeBridgePorts.delete(key);
  });
});

chrome.commands.onCommand.addListener(async (command) => {
  try {
    await stateReady;
    if (command === 'start-auto') {
      if (isAutoMode() && !settings.enabled) {
        toggleAuto(true, res => {
          if (!res.ok) emitStatus({ step: 'error', text: 'Shortcut failed', error: res.error });
        });
      }
      return;
    }
    const now = Date.now();
    if (command === lastCommandKey && now - lastCommandAt < 250) return;
    lastCommandKey = command;
    lastCommandAt = now;
    if (command === 'stop-auto') {
      await stopAuto();
      return;
    }
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    const quizTabId = await resolveQuizTabId(activeTab?.id);
    if (!quizTabId) return;

    if (command === 'restart-auto') {
      await restartAutoOnTab(quizTabId);
    }
  } catch (err) {
    emitStatus({ step: 'error', text: 'Shortcut failed', error: toUserError(err), startedAt: null, frozenMs: null });
  }
});
