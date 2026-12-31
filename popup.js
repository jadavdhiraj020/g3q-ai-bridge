const P = window.G3QProviders;

const toggleAuto = document.getElementById('toggleAuto');
const providerEl = document.getElementById('provider');
const customUrlRow = document.getElementById('customUrlRow');
const customAiUrlEl = document.getElementById('customAiUrl');
const connectAiBtn = document.getElementById('connectAiBtn');
const customUrlMsg = document.getElementById('customUrlMsg');
const aiLabel = document.getElementById('aiLabel');
const openAiBtn = document.getElementById('openAiBtn');
const newAiTab = document.getElementById('newAiTab');
const aiTabSelect = document.getElementById('aiTabSelect');
const accountHint = document.getElementById('accountHint');
const manualHint = document.getElementById('manualHint');
const fastTip = document.getElementById('fastTip');
const modeEl = document.getElementById('mode');
const autoCopyEl = document.getElementById('autoCopy');
const autoSubmitEl = document.getElementById('autoSubmit');
const autoNextEl = document.getElementById('autoNext');
const delaySecEl = document.getElementById('delaySec');
const copyBtn = document.getElementById('copyBtn');
const fillBtn = document.getElementById('fillBtn');
const retryBtn = document.getElementById('retryBtn');
const chatBadge = document.getElementById('chatBadge');

const liveCard = document.getElementById('liveCard');
const liveStep = document.getElementById('liveStep');
const liveProgress = document.getElementById('liveProgress');
const liveType = document.getElementById('liveType');
const liveTimer = document.getElementById('liveTimer');
const liveDetail = document.getElementById('liveDetail');
const liveSpeed = document.getElementById('liveSpeed');
const liveErrBox = document.getElementById('liveErrBox');
const liveErrText = document.getElementById('liveErrText');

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

let currentSettings = null;
let lastState = null;
let localNoticeUntil = 0;
let customDraftDirty = false;
let togglePending = false;
let lastKnownPermission = null;
let permissionCheckKey = '';
let lastLocalErrorKind = '';

function populateProviders() {
  if (!P || !Array.isArray(P.PROVIDERS)) return;
  const existing = [...providerEl.options].map((o) => o.value).join(',');
  const wanted = P.PROVIDERS.map((p) => p.id).join(',');
  if (existing === wanted) return;
  const opts = P.PROVIDERS.map((p) => {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.label;
    return opt;
  });
  providerEl.replaceChildren(...opts);
}
populateProviders();

function formatDuration(ms) {
  if (ms == null || ms < 0) return '';
  if (ms < 10000) return `${(ms / 1000).toFixed(1)}s`;
  const totalSec = Math.round(ms / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  return `${Math.floor(totalSec / 60)}:${String(totalSec % 60).padStart(2, '0')}`;
}

function getEffectiveProvider(settings) {
  if (!settings) return 'chatgpt';
  if (settings.mode === 'clipboard-only') return 'clipboard';
  if (settings.provider && P && P.getProvider(settings.provider)) return settings.provider;
  return 'chatgpt';
}

function getProviderMeta(providerId) {
  return (P && P.getProvider(providerId)) || { id: 'chatgpt', short: 'ChatGPT', label: 'ChatGPT', builtIn: true };
}

function setTextIfChanged(el, val) {
  if (el && el.textContent !== val) el.textContent = val;
}

function setCustomMsg(text, kind = '') {
  setTextIfChanged(customUrlMsg, text || '');
  const nextCls = kind ? `url-msg ${kind}` : 'url-msg';
  if (customUrlMsg.className !== nextCls) customUrlMsg.className = nextCls;
}

function safeMsg(payload, cb) {
  try {
    if (!chrome.runtime || !chrome.runtime.id) {
      showLocalError('Extension reloaded — reopen this popup');
      if (cb) cb(null);
      return;
    }
    chrome.runtime.sendMessage(payload, (res) => {
      if (chrome.runtime.lastError) {
        if (cb) cb(null);
        return;
      }
      if (cb) cb(res);
    });
  } catch {
    showLocalError('Extension reloaded — reopen this popup');
    if (cb) cb(null);
  }
}

function hasOriginPermission(providerId, customAiUrl, cb) {
  const meta = getProviderMeta(providerId);
  if (meta.builtIn || meta.isClipboard) {
    cb(true);
    return;
  }
  const patterns = P ? P.getProviderMatchPatterns(providerId, customAiUrl) : [];
  if (!patterns.length) {
    cb(false);
    return;
  }
  if (!chrome.permissions || typeof chrome.permissions.contains !== 'function') {
    cb(true);
    return;
  }
  chrome.permissions.contains({ origins: patterns }, (granted) => {
    if (chrome.runtime.lastError) {
      cb(false);
      return;
    }
    cb(!!granted);
  });
}

function requestOriginPermission(providerId, customAiUrl, cb) {
  const meta = getProviderMeta(providerId);
  if (meta.builtIn || meta.isClipboard) {
    cb(true);
    return;
  }
  const patterns = P ? P.getProviderMatchPatterns(providerId, customAiUrl) : [];
  if (!patterns.length) {
    cb(false);
    return;
  }
  if (!chrome.permissions || typeof chrome.permissions.request !== 'function') {
    cb(true);
    return;
  }
  chrome.permissions.request({ origins: patterns }, (granted) => {
    if (chrome.runtime.lastError) {
      cb(false);
      return;
    }
    cb(!!granted);
  });
}

function showLocalError(detailText, opts = {}) {
  localNoticeUntil = Date.now() + 3500;
  lastLocalErrorKind = opts.kind || '';
  liveCard.dataset.step = 'error';
  liveStep.textContent = 'Error';
  liveProgress.textContent = '';
  liveType.textContent = '';
  liveTimer.textContent = '';
  setTextIfChanged(liveSpeed, '');
  liveDetail.textContent = detailText;
  liveErrBox.hidden = false;
  liveErrText.textContent = detailText;
  const showRetryCopy = lastLocalErrorKind === 'copy';
  retryBtn.hidden = !showRetryCopy;
  setTextIfChanged(retryBtn, showRetryCopy ? '↻ Copy Again' : '↻ Retry');
}

function renderTabChoices(state, available) {
  const tabs = state.aiTabs || [];
  const selected = state.selectedAiTabId;
  const missing = selected != null && !tabs.some(tab => tab.id === selected);
  newAiTab.hidden = !available || (!tabs.length && !missing);
  accountHint.hidden = newAiTab.hidden;
  aiTabSelect.hidden = newAiTab.hidden;
  if (aiTabSelect.hidden) return;

  const clipTitle = (t) => { const s = String(t || '').trim() || 'AI tab'; return s.length > 34 ? `${s.slice(0, 33)}…` : s; };
  const active = tabs.find(tab => tab.id === state.aiTabId);
  const choices = [['auto', selected == null && active ? `Auto · ${clipTitle(active.title)}` : 'Choose automatically']];
  if (missing) choices.push([String(selected), 'Tab unavailable — choose another']);
  for (const tab of tabs) {
    choices.push([String(tab.id), `${tab.discarded ? 'Asleep · ' : ''}${clipTitle(tab.title)} · #${tab.id}`]);
  }
  const key = JSON.stringify(choices);
  if (aiTabSelect.dataset.key !== key) {
    aiTabSelect.replaceChildren(...choices.map(([value, label]) => new Option(label, value)));
    aiTabSelect.dataset.key = key;
  }
  aiTabSelect.value = selected == null ? 'auto' : String(selected);
  aiTabSelect.title = aiTabSelect.selectedOptions[0]?.text || '';
}

function syncPresetChips() {
  const val = customAiUrlEl.value.trim().replace(/\/+$/, '');
  document.querySelectorAll('.preset-chip[data-url]').forEach((chip) => {
    const target = (chip.getAttribute('data-url') || '').replace(/\/+$/, '');
    chip.setAttribute('aria-pressed', String(!!val && val === target));
  });
}

function updateDraftControls() {
  const dirty = providerEl.value === 'custom' && customDraftDirty;
  openAiBtn.disabled = dirty;
  aiTabSelect.disabled = dirty;
  newAiTab.disabled = dirty;
  retryBtn.disabled = dirty;
  toggleAuto.disabled = togglePending || (dirty && !currentSettings?.enabled);
  toggleAuto.setAttribute('aria-busy', String(togglePending));
}

function markDraft() {
  customDraftDirty = customAiUrlEl.value.trim() !== (currentSettings?.customAiUrl || '');
  customAiUrlEl.removeAttribute('aria-invalid');
  syncPresetChips();
  setCustomMsg(customDraftDirty ? 'Unsaved URL. Click Save & Connect to use it.' : '');
  updateDraftControls();
  if (lastState && getEffectiveProvider(lastState.settings) === 'custom') renderAiConnection(lastState, 'custom');
}

function renderAiConnection(state, providerId) {
  const meta = getProviderMeta(providerId);
  const customUrl = state.settings.customAiUrl || '';
  const isCustom = !!meta.isCustom;
  const isClipboard = !!meta.isClipboard;
  const validCustom = !isCustom || (P ? P.normalizeCustomUrl(customUrl).ok : !!customUrl);

  customUrlRow.hidden = !isCustom;
  if (isCustom && !customDraftDirty && document.activeElement !== customAiUrlEl) {
    if (customAiUrlEl.value !== customUrl) customAiUrlEl.value = customUrl;
  }

  setTextIfChanged(aiLabel, isClipboard ? 'Clipboard mode' : meta.short);

  if (isClipboard) {
    renderTabChoices({}, false);
    setTextIfChanged(chatBadge, 'Sidebar / Manual');
    if (chatBadge.className !== 'badge info') chatBadge.className = 'badge info';
    chatBadge.title = 'Copy prompt, paste into any AI sidebar, then click Fill Answer';
    openAiBtn.hidden = true;
    if (manualHint) manualHint.hidden = false;
    if (fastTip) fastTip.hidden = true;
    return;
  }
  if (manualHint) manualHint.hidden = true;

  if (isCustom && customDraftDirty) {
    setTextIfChanged(chatBadge, 'Unsaved URL');
    if (chatBadge.className !== 'badge warn') chatBadge.className = 'badge warn';
    chatBadge.title = 'Auto uses the saved URL until you save this change.';
    openAiBtn.hidden = true;
    renderTabChoices({}, false);
    if (fastTip) fastTip.hidden = true;
    return;
  }

  if (isCustom && !validCustom) {
    renderTabChoices({}, false);
    setTextIfChanged(chatBadge, 'Enter URL');
    if (chatBadge.className !== 'badge warn') chatBadge.className = 'badge warn';
    chatBadge.title = 'Enter a custom AI website URL and click Save & Connect';
    openAiBtn.hidden = true;
    if (fastTip) fastTip.hidden = true;
    return;
  }

  const statePermKnown = typeof state.aiPermissionGranted === 'boolean';
  const permKey = `${providerId}|${customUrl}`;
  if (!statePermKnown && !meta.builtIn && permissionCheckKey !== permKey) {
    permissionCheckKey = permKey;
    hasOriginPermission(providerId, customUrl, (granted) => {
      if (permissionCheckKey === permKey) {
        lastKnownPermission = granted;
        if (lastState) renderAiConnection(lastState, getEffectiveProvider(lastState.settings));
      }
    });
  }
  const hasPerm = meta.builtIn
    ? true
    : (statePermKnown ? state.aiPermissionGranted : (permissionCheckKey === permKey ? lastKnownPermission !== false : true));
  renderTabChoices(state, hasPerm);

  const tabOpen = typeof state.aiTabOpen === 'boolean' ? state.aiTabOpen : !!state.chatGptTabOpen;
  const tabDiscarded = typeof state.aiTabDiscarded === 'boolean' ? state.aiTabDiscarded : !!state.chatGptTabDiscarded;

  openAiBtn.hidden = false;
  if (!hasPerm) {
    setTextIfChanged(chatBadge, 'Needs access');
    if (chatBadge.className !== 'badge warn') chatBadge.className = 'badge warn';
    chatBadge.title = `Allow access to ${meta.short} to auto-send prompts`;
    setTextIfChanged(openAiBtn, 'Grant Access');
    openAiBtn.classList.add('primary');
    if (fastTip) fastTip.hidden = true;
  } else if (tabOpen) {
    setTextIfChanged(chatBadge, 'Connected');
    if (chatBadge.className !== 'badge ok') chatBadge.className = 'badge ok';
    chatBadge.title = `${meta.short} tab is ready`;
    setTextIfChanged(openAiBtn, 'Focus');
    openAiBtn.classList.remove('primary');
    if (fastTip) fastTip.hidden = providerId !== 'google-ai';
  } else if (tabDiscarded) {
    setTextIfChanged(chatBadge, 'Asleep');
    if (chatBadge.className !== 'badge warn') chatBadge.className = 'badge warn';
    chatBadge.title = `Click Focus to wake up your ${meta.short} tab`;
    setTextIfChanged(openAiBtn, 'Focus');
    openAiBtn.classList.add('primary');
    if (fastTip) fastTip.hidden = true;
  } else {
    setTextIfChanged(chatBadge, state.selectedAiTabId != null ? 'Tab missing' : 'Not open');
    if (chatBadge.className !== 'badge warn') chatBadge.className = 'badge warn';
    chatBadge.title = `Open ${meta.short} in a new tab`;
    setTextIfChanged(openAiBtn, 'Open');
    openAiBtn.classList.add('primary');
    if (fastTip) fastTip.hidden = true;
  }
}

function render(state) {
  if (!state || !state.settings) return;
  lastState = state;
  currentSettings = state.settings;
  const effectiveProvider = getEffectiveProvider(state.settings);

  if (providerEl.value !== effectiveProvider) providerEl.value = effectiveProvider;
  if (modeEl.value !== state.settings.mode) modeEl.value = state.settings.mode;
  const ac = !!state.settings.autoCopy;
  const as = !!state.settings.autoSubmit;
  const an = !!state.settings.autoNext;
  if (autoCopyEl.checked !== ac) autoCopyEl.checked = ac;
  if (autoSubmitEl.checked !== as) autoSubmitEl.checked = as;
  if (autoNextEl.checked !== an) autoNextEl.checked = an;
  if (document.activeElement !== delaySecEl) {
    const dv = String(state.settings.delaySec ?? 0);
    if (delaySecEl.value !== dv) delaySecEl.value = dv;
  }

  const en = !!state.settings.enabled;
  const sCheck = state.status || { step: 'idle', text: state.lastStatus || 'Ready' };
  const quizDone = en && sCheck.step === 'done' && /Quiz complete/i.test(sCheck.text || '');
  setTextIfChanged(toggleAuto, en ? (quizDone ? 'Stop Auto' : 'Pause Auto') : 'Start Auto');
  toggleAuto.title = quizDone ? 'Auto is still on for the next quiz — click to pause' : '';
  toggleAuto.classList.toggle('on', en);

  renderAiConnection(state, effectiveProvider);
  updateDraftControls();

  // Do not flicker over a fresh local copy-error notice
  if (Date.now() < localNoticeUntil) return;

  const s = state.status || { step: 'idle', text: state.lastStatus || 'Ready' };
  const label = s.step === 'idle' && !state.settings.enabled && /Paused/i.test(s.text || '')
    ? 'Paused'
    : (STEP_LABELS[s.step] || 'Idle');
  const stepVal = s.step || 'idle';

  if (liveCard.dataset.step !== stepVal) liveCard.dataset.step = stepVal;
  setTextIfChanged(liveStep, label);
  setTextIfChanged(liveProgress, s.progress || '');
  setTextIfChanged(liveType, s.qType ? (TYPE_BADGES[s.qType] || s.qType) : '');
  setTextIfChanged(liveDetail, s.text || 'Ready');

  let timerText = '';
  if (s.frozenMs != null) {
    timerText = formatDuration(s.frozenMs);
  } else if (s.startedAt && !['idle', 'done', 'error'].includes(s.step)) {
    timerText = formatDuration(Date.now() - s.startedAt);
  }
  setTextIfChanged(liveTimer, timerText);
  const speedParts = [];
  if (typeof s.aiMs === 'number' && s.aiMs >= 0) speedParts.push(`AI ${formatDuration(s.aiMs)}`);
  if (typeof s.fillMs === 'number' && s.fillMs >= 0) speedParts.push(`Fill ${formatDuration(s.fillMs)}`);
  if (s.step === 'done' && typeof s.lastTotalMs === 'number' && s.lastTotalMs >= 0) speedParts.push(`Total ${formatDuration(s.lastTotalMs)}`);
  if (s.qDone > 0 && typeof s.avgMs === 'number' && s.avgMs >= 0) speedParts.push(`Avg ${formatDuration(s.avgMs)} (${s.qDone})`);
  setTextIfChanged(liveSpeed, speedParts.join(' · '));

  const hasErr = s.step === 'error' || (label === 'Paused' && !!s.error);
  const isCopyErr = hasErr && /copy failed|copy prompt|click.*copy again/i.test(`${s.text || ''} ${s.error || ''}`);
  if (!hasErr) lastLocalErrorKind = '';
  if (liveErrBox.hidden !== !hasErr) liveErrBox.hidden = !hasErr;
  if (retryBtn.hidden !== !hasErr) retryBtn.hidden = !hasErr;
  setTextIfChanged(retryBtn, isCopyErr ? '↻ Copy Again' : '↻ Retry');
  setTextIfChanged(liveErrText, hasErr ? (s.error || s.text || 'Something went wrong') : '');
}

let pollTimer = null;
let pollDueAt = 0;
let revision = 0;
let pendingWrites = 0;
let choosingProvider = false;
let pollInFlight = false;
let refreshPending = false;
let lastStep = 'idle';
const ACTIVE_STEPS = new Set(['copying', 'asking', 'retrying', 'filling', 'checking']);

function schedulePoll(ms, force = false) {
  const due = Date.now() + ms;
  if (!force && pollTimer && pollDueAt <= due) return;
  if (pollTimer) clearTimeout(pollTimer);
  pollDueAt = due;
  pollTimer = setTimeout(() => {
    pollTimer = null;
    pollDueAt = 0;
    refresh();
  }, ms);
}

function refresh() {
  if (pollInFlight) {
    refreshPending = true;
    return;
  }
  pollInFlight = true;
  const requestedAt = revision;
  refreshPending = false;
  safeMsg({ type: 'GET_STATE' }, (state) => {
    pollInFlight = false;
    if (state && requestedAt === revision && !pendingWrites && !choosingProvider && (!state.aiProvider || state.aiProvider === getEffectiveProvider(state.settings))) {
      lastStep = state.status?.step || 'idle';
      render(state);
    }
    if (refreshPending) {
      refreshPending = false;
      schedulePoll(50);
    } else {
      schedulePoll(ACTIVE_STEPS.has(lastStep) ? 500 : 1500, true);
    }
  });
}

function sendChange(payload, cb, onError) {
  revision++;
  pendingWrites++;
  safeMsg(payload, (res) => {
    pendingWrites--;
    revision++;
    if (!res?.ok) {
      onError?.(res);
      showLocalError(res?.error || 'Reopen the popup and try again.');
    }
    refresh();
    if (cb && res?.ok) cb(res);
  });
}

function update(patch, cb, onError) {
  sendChange({ type: 'UPDATE_SETTINGS', patch }, cb, onError);
}

aiTabSelect.addEventListener('change', () => {
  const tabId = aiTabSelect.value === 'auto' ? null : Number(aiTabSelect.value);
  sendChange({ type: 'SELECT_AI_TAB', provider: providerEl.value, tabId });
});

newAiTab.addEventListener('click', () => {
  if (providerEl.value === 'custom' && customDraftDirty) {
    setCustomMsg('Save the URL first.', 'err');
    return;
  }
  openAiTab(providerEl.value, currentSettings?.customAiUrl, true);
});

function openAiTab(providerId, customAiUrl, fresh = false, onDone = null) {
  sendChange({ type: 'OPEN_AI_TAB', provider: providerId, customAiUrl, fresh }, (res) => {
    const sameUrl = providerId !== 'custom' || (lastState?.settings?.customAiUrl || '') === (customAiUrl || '');
    if (lastState && getEffectiveProvider(lastState.settings) === providerId && sameUrl) {
      lastState = { ...lastState, aiPermissionGranted: true, aiTabOpen: true };
    }
    schedulePoll(300);
    if (onDone) onDone(res);
  }, (err) => { if (onDone) onDone({ ok: false, error: err?.error || 'Could not open AI tab.' }); });
}

document.querySelectorAll('.preset-chip[data-url]').forEach((chip) => {
  chip.addEventListener('click', () => {
    const url = chip.getAttribute('data-url') || '';
    customAiUrlEl.value = url;
    markDraft();
    customAiUrlEl.focus();
  });
});

let providerSwitchSeq = 0;
providerEl.addEventListener('change', () => {
  const nextProvider = providerEl.value;
  revision++;
  const switchToken = ++providerSwitchSeq;
  choosingProvider = false;
  renderTabChoices({}, false);
  setTextIfChanged(aiLabel, getProviderMeta(nextProvider).short);
  setTextIfChanged(chatBadge, nextProvider === 'clipboard' ? 'Sidebar / Manual' : 'Checking…');
  chatBadge.className = nextProvider === 'clipboard' ? 'badge info' : 'badge warn';
  if (fastTip) fastTip.hidden = true;
  if (manualHint) manualHint.hidden = nextProvider !== 'clipboard';
  updateDraftControls();
  setCustomMsg('');
  permissionCheckKey = '';
  lastKnownPermission = null;

  if (nextProvider === 'clipboard') {
    customUrlRow.hidden = true;
    update({ provider: 'clipboard', mode: 'clipboard-only' });
    return;
  }

  if (nextProvider === 'custom') {
    customUrlRow.hidden = false;
    const saved = currentSettings?.customAiUrl || '';
    if (!customDraftDirty) customAiUrlEl.value = saved;
    markDraft();
    customAiUrlEl.focus();
    update({ provider: 'custom', mode: 'auto-chatgpt' });
    return;
  }

  customUrlRow.hidden = true;
  const meta = getProviderMeta(nextProvider);
  if (meta.builtIn) {
    setCustomMsg('');
    lastKnownPermission = true;
    setTextIfChanged(openAiBtn, 'Open');
    openAiBtn.classList.remove('primary');
    update({ provider: nextProvider, mode: 'auto-chatgpt' });
    return;
  }

  // Call chrome.permissions.request() synchronously inside the user gesture before MV3 worker round-trips!
  choosingProvider = true;
  let permDone = false;
  let saveDone = false;
  let saveOk = false;
  let permGranted = false;
  const finishProviderSwitch = () => {
    if (!permDone || !saveDone) return;
    if (switchToken !== providerSwitchSeq || providerEl.value !== nextProvider) return;
    choosingProvider = false;
    if (!saveOk) { refresh(); return; }
    lastKnownPermission = permGranted;
    permissionCheckKey = `${nextProvider}|`;
    if (permGranted) {
      safeMsg({ type: 'GET_STATE' }, (st) => {
        if (switchToken !== providerSwitchSeq || providerEl.value !== nextProvider) return;
        const isOpen = st && (typeof st.aiTabOpen === 'boolean' ? st.aiTabOpen : st.chatGptTabOpen);
        if (st && !isOpen && st.selectedAiTabId == null) openAiTab(nextProvider, '');
      });
    }
    refresh();
  };
  requestOriginPermission(nextProvider, '', (granted) => {
    permGranted = granted;
    permDone = true;
    finishProviderSwitch();
  });
  update({ provider: nextProvider, mode: 'auto-chatgpt' }, () => {
    saveOk = true;
    saveDone = true;
    finishProviderSwitch();
  }, () => {
    saveOk = false;
    saveDone = true;
    finishProviderSwitch();
  });
});

customAiUrlEl.addEventListener('input', markDraft);

customAiUrlEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    connectAiBtn.click();
  }
});

connectAiBtn.addEventListener('click', () => {
  const raw = customAiUrlEl.value.trim();
  const norm = P ? P.normalizeCustomUrl(raw) : { ok: !!raw, url: raw, matchPattern: '', error: 'Enter a valid URL.' };
  if (!norm.ok) {
    customAiUrlEl.setAttribute('aria-invalid', 'true');
    setCustomMsg(norm.error || 'Enter a valid https:// URL.', 'err');
    customAiUrlEl.focus();
    return;
  }
  customAiUrlEl.removeAttribute('aria-invalid');
  customAiUrlEl.value = norm.url;
  markDraft();
  permissionCheckKey = `custom|${norm.url}`;
  connectAiBtn.disabled = true;
  connectAiBtn.setAttribute('aria-busy', 'true');
  setTextIfChanged(connectAiBtn, 'Connecting…');

  // Request permission synchronously inside click gesture while saving URL in parallel
  let permDone = false;
  let saveDone = false;
  let saveOk = false;
  let permGranted = false;
  const finishConnect = () => {
    if (!permDone || !saveDone) return;
    connectAiBtn.disabled = false;
    connectAiBtn.removeAttribute('aria-busy');
    setTextIfChanged(connectAiBtn, 'Save & Connect');
    if (providerEl.value !== 'custom' || customAiUrlEl.value.trim() !== norm.url) return;
    if (!saveOk) {
      refresh();
      return;
    }
    customDraftDirty = false;
    lastKnownPermission = permGranted;
    if (permGranted) {
      setCustomMsg('Connecting…', 'ok');
      openAiTab('custom', norm.url, false, (res) => {
        if (res && res.ok !== false) setCustomMsg('Saved & connected.', 'ok');
        else setCustomMsg((res && res.error) || 'Saved. Open the AI tab manually.', 'err');
      });
    } else {
      setCustomMsg('Saved. Click Grant Access to connect.', 'err');
    }
    refresh();
  };
  requestOriginPermission('custom', norm.url, (granted) => {
    permGranted = granted;
    permDone = true;
    finishConnect();
  });
  update({ provider: 'custom', mode: 'auto-chatgpt', customAiUrl: norm.url }, () => {
    saveOk = true;
    saveDone = true;
    finishConnect();
  }, () => {
    saveOk = false;
    saveDone = true;
    finishConnect();
  });
});

openAiBtn.addEventListener('click', () => {
  const providerId = providerEl.value || getEffectiveProvider(currentSettings);
  if (providerId === 'custom' && customDraftDirty) {
    setCustomMsg('Click Save & Connect first.', 'err');
    customAiUrlEl.focus();
    return;
  }
  const customUrl = currentSettings?.customAiUrl || '';
  const meta = getProviderMeta(providerId);
  if (meta.isClipboard) return;

  if (meta.builtIn) {
    openAiTab(providerId, customUrl);
    return;
  }

  // Check cached permission synchronously to preserve user gesture for chrome.permissions.request()!
  const key = `${providerId}|${customUrl}`;
  const knownGranted = (permissionCheckKey === key && lastKnownPermission === true)
    || (lastState && getEffectiveProvider(lastState.settings) === providerId && (lastState.settings?.customAiUrl || '') === customUrl && lastState.aiPermissionGranted === true);
  if (knownGranted) {
    openAiTab(providerId, customUrl);
    return;
  }
  requestOriginPermission(providerId, customUrl, (granted) => {
    if (providerEl.value !== providerId || (providerId === 'custom' && customDraftDirty)) return;
    lastKnownPermission = granted;
    permissionCheckKey = key;
    if (granted) {
      setCustomMsg('Access granted.', 'ok');
      openAiTab(providerId, customUrl);
    } else {
      setCustomMsg('Site access was denied.', 'err');
    }
    refresh();
  });
});

toggleAuto.addEventListener('click', () => {
  if (!currentSettings) {
    refresh();
    return;
  }
  localNoticeUntil = 0;
  const next = !currentSettings.enabled;
  const settledSameProvider = lastState && !pendingWrites && !choosingProvider
    && getEffectiveProvider(currentSettings) === providerEl.value
    && (!lastState.aiProvider || lastState.aiProvider === providerEl.value);
  if (next && settledSameProvider && currentSettings.mode !== 'clipboard-only') {
    const provId = getEffectiveProvider(currentSettings);
    const meta = getProviderMeta(provId);
    if (!meta.isClipboard) {
      if (lastState.aiPermissionGranted === false) {
        showLocalError(`Click Grant Access for ${meta.short} first.`);
        return;
      }
      if (!lastState.aiTabOpen && !lastState.chatGptTabOpen && !lastState.aiTabDiscarded) {
        showLocalError(lastState.selectedAiTabId != null ? 'Selected AI tab is missing — choose another or click Open.' : `Click Open to launch ${meta.short} first.`);
        return;
      }
    }
  }
  togglePending = true;
  revision++;
  pendingWrites++;
  updateDraftControls();
  safeMsg({ type: 'SET_ENABLED', enabled: next }, (res) => {
    pendingWrites--;
    revision++;
    togglePending = false;
    updateDraftControls();
    if (res && res.ok === false) showLocalError(res.error || 'Could not update Auto mode');
    refresh();
  });
});

retryBtn.addEventListener('click', async () => {
  const isCopyRetry = lastLocalErrorKind === 'copy'
    || /copy failed|copy prompt|click.*copy again/i.test(`${liveDetail.textContent || ''} ${liveErrText.textContent || ''}`);
  localNoticeUntil = 0;
  lastLocalErrorKind = '';
  if (isCopyRetry) {
    copyBtn.click();
    return;
  }
  let clipText = '';
  if (currentSettings && currentSettings.mode === 'clipboard-only') {
    try { clipText = await navigator.clipboard.readText(); } catch {}
  }
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    if (chrome.runtime.lastError) {
      showLocalError('Could not access active tab');
      return;
    }
    const tab = tabs && tabs[0];
    safeMsg({ type: 'RETRY_CURRENT_QUESTION', tabId: tab?.id, text: clipText || undefined }, () => schedulePoll(150));
  });
});

modeEl.addEventListener('change', () => {
  if (modeEl.value === 'clipboard-only') {
    update({ mode: 'clipboard-only', provider: 'clipboard' });
  } else {
    const cur = getEffectiveProvider(currentSettings);
    const nextProvider = cur === 'clipboard' ? 'chatgpt' : cur;
    update({ mode: 'auto-chatgpt', provider: nextProvider });
  }
});
autoCopyEl.addEventListener('change', () => update({ autoCopy: autoCopyEl.checked }));
autoSubmitEl.addEventListener('change', () => update({ autoSubmit: autoSubmitEl.checked }));
autoNextEl.addEventListener('change', () => update({ autoNext: autoNextEl.checked }));
delaySecEl.addEventListener('change', () => {
  const val = Math.max(0, Math.min(60, Number(delaySecEl.value) || 0));
  delaySecEl.value = val;
  update({ delaySec: val });
});

copyBtn.addEventListener('click', () => {
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    if (chrome.runtime.lastError || !tabs || !tabs[0]) {
      showLocalError('Open a G3Q quiz tab first');
      return;
    }
    const isQuiz = /^https:\/\/quiz\.g3q\.ai\/(?:practice-quiz|quiz\/)/.test(String(tabs[0].url || ''));
    chrome.tabs.sendMessage(tabs[0].id, { type: 'COPY_CURRENT_QUESTION' }, (res) => {
      if (chrome.runtime.lastError || !res) {
        showLocalError(isQuiz ? 'Reload the G3Q quiz tab (F5) and try again' : 'Open a G3Q quiz tab first');
        return;
      }
      if (!res.copied) {
        showLocalError(
          res.question ? 'Click the quiz page and try Copy again' : 'No active question found',
          res.question ? { kind: 'copy' } : {}
        );
        return;
      }
      localNoticeUntil = 0;
      lastLocalErrorKind = '';
      schedulePoll(150);
    });
  });
});

fillBtn.addEventListener('click', () => {
  localNoticeUntil = 0;
  lastLocalErrorKind = '';
  chrome.tabs.query({ active: true, currentWindow: true }, async (tabs) => {
    if (chrome.runtime.lastError || !tabs || !tabs[0]) {
      showLocalError('Open a G3Q quiz tab first');
      return;
    }
    const tab = tabs[0];
    const isQuiz = /^https:\/\/quiz\.g3q\.ai\/(?:practice-quiz|quiz\/)/.test(String(tab.url || ''));
    if (!isQuiz) {
      showLocalError('Open your G3Q quiz tab first, then click Fill Answer');
      return;
    }
    let clipText = '';
    try {
      clipText = await navigator.clipboard.readText();
    } catch {}
    safeMsg({ type: 'FILL_FROM_CLIPBOARD', tabId: tab.id, text: clipText || undefined }, (res) => {
      if (res && res.ok === false) showLocalError(res.error || 'Could not fill answer');
      schedulePoll(200);
    });
  });
});

refresh();
window.addEventListener('pagehide', () => { if (pollTimer) clearTimeout(pollTimer); });
