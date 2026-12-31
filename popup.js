const P = window.G3QProviders;

const startBtn = document.getElementById('startBtn');
const stopBtn = document.getElementById('stopBtn');
const restartBtn = document.getElementById('restartBtn');
const providerEl = document.getElementById('provider');
const customUrlRow = document.getElementById('customUrlRow');
const customAiUrlEl = document.getElementById('customAiUrl');
const connectAiBtn = document.getElementById('connectAiBtn');
const customUrlMsg = document.getElementById('customUrlMsg');
const aiLabel = document.getElementById('aiLabel');
const sideBySideBtn = document.getElementById('sideBySideBtn');
const openAiBtn = document.getElementById('openAiBtn');
const newAiTab = document.getElementById('newAiTab');
const aiTabSelect = document.getElementById('aiTabSelect');
const accountHint = document.getElementById('accountHint');
const manualHint = document.getElementById('manualHint');
const fastTip = document.getElementById('fastTip');
const chatBadge = document.getElementById('chatBadge');
const secondarySection = document.getElementById('secondarySection');
const secondaryProviderEl = document.getElementById('secondaryProvider');
const secondaryCustomUrlRow = document.getElementById('secondaryCustomUrlRow');
const secondaryCustomAiUrlEl = document.getElementById('secondaryCustomAiUrl');
const connectSecondaryBtn = document.getElementById('connectSecondaryBtn');
const secondaryCustomUrlMsg = document.getElementById('secondaryCustomUrlMsg');
const secondaryAiLabel = document.getElementById('secondaryAiLabel');
const secondaryChatBadge = document.getElementById('secondaryChatBadge');
const openSecondaryAiBtn = document.getElementById('openSecondaryAiBtn');
const afterFill = document.getElementById('afterFill');
const autoCopy = document.getElementById('autoCopy');
const stopToChange = document.getElementById('stopToChange');
const dualModeRow = document.getElementById('dualModeRow');
const dualMode = document.getElementById('dualMode');
const dualTip = document.getElementById('dualTip');

const liveCard = document.getElementById('liveCard');
const liveStep = document.getElementById('liveStep');
const liveProgress = document.getElementById('liveProgress');
const liveType = document.getElementById('liveType');
const liveResult = document.getElementById('liveResult');
const liveScore = document.getElementById('liveScore');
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
let secondaryDraftDirty = false;
let togglePending = false;
let connectPending = false;
let secondaryConnectPending = false;
let sideBySidePending = false;
let connectSeq = 0;
let secondaryConnectSeq = 0;
let secondarySwitchSeq = 0;
let choosingSecondary = false;
let lastKnownPermission = null;
let permissionCheckKey = '';
let lastKnownSecondaryPermission = null;
let secondaryPermissionCheckKey = '';
const ACTIVE_STEPS = new Set(['copying', 'asking', 'retrying', 'filling', 'checking']);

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
  if (secondaryProviderEl) {
    const secOpts = [new Option('Off (Single AI)', 'none')];
    for (const p of P.PROVIDERS) {
      if (p.id === 'clipboard' || p.isClipboard) continue;
      secOpts.push(new Option(p.label, p.id));
    }
    secondaryProviderEl.replaceChildren(...secOpts);
  }
}
populateProviders();

function formatDuration(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '';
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
  liveCard.dataset.step = 'error';
  liveStep.textContent = 'Error';
  liveProgress.textContent = '';
  liveType.textContent = '';
  liveResult.textContent = '';
  liveResult.className = 'chip result';
  liveScore.textContent = '';
  liveTimer.textContent = '';
  setTextIfChanged(liveSpeed, '');
  liveDetail.textContent = detailText;
  liveErrBox.hidden = false;
  liveErrText.textContent = detailText;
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
  const secondaryDirty = secondaryProviderEl?.value === 'custom' && secondaryDraftDirty;
  openAiBtn.disabled = dirty;
  if (sideBySideBtn) {
    sideBySideBtn.disabled = dirty || sideBySidePending || providerEl.value === 'clipboard';
    sideBySideBtn.setAttribute('aria-busy', String(sideBySidePending));
  }
  aiTabSelect.disabled = dirty;
  newAiTab.disabled = dirty;
  connectAiBtn.disabled = connectPending;
  connectAiBtn.setAttribute('aria-busy', String(connectPending));
  if (connectSecondaryBtn) {
    connectSecondaryBtn.disabled = secondaryConnectPending;
    connectSecondaryBtn.setAttribute('aria-busy', String(secondaryConnectPending));
  }
  document.querySelectorAll('.preset-chip[data-url]').forEach((chip) => {
    chip.disabled = connectPending;
  });
  // Starting while a provider change is being saved can start with the previous
  // provider and bypass its access and tab checks. Stop stays available while running.
  const en = !!currentSettings?.enabled;
  const isClipboard = providerEl.value === 'clipboard';
  const providerSettled = lastState && currentSettings && !pendingWrites && !choosingProvider && !choosingSecondary
    && getEffectiveProvider(currentSettings) === providerEl.value
    && (!lastState.aiProvider || lastState.aiProvider === providerEl.value);
  afterFill.disabled = !providerSettled || en || togglePending ||
    (isClipboard && ['filling', 'checking'].includes(lastState?.status?.step));
  stopToChange.hidden = !en;
  autoCopy.disabled = !providerSettled || togglePending;
  startBtn.disabled = togglePending || en || isClipboard || dirty || secondaryDirty || !providerSettled;
  stopBtn.disabled = togglePending || !en;
  restartBtn.disabled = togglePending || isClipboard || dirty || secondaryDirty || (!en && !providerSettled);
  startBtn.setAttribute('aria-busy', String(togglePending));
  stopBtn.setAttribute('aria-busy', String(togglePending));
  restartBtn.setAttribute('aria-busy', String(togglePending));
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
    if (sideBySideBtn) sideBySideBtn.hidden = true;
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
    if (sideBySideBtn) sideBySideBtn.hidden = true;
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
    if (sideBySideBtn) sideBySideBtn.hidden = true;
    if (fastTip) fastTip.hidden = true;
    return;
  }

  const statePermKnown = typeof state.aiPermissionGranted === 'boolean';
  const permKey = `${providerId}|${customUrl}`;
  if (statePermKnown) {
    permissionCheckKey = permKey;
    lastKnownPermission = state.aiPermissionGranted;
  } else if (!meta.builtIn && permissionCheckKey !== permKey) {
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
  if (sideBySideBtn) sideBySideBtn.hidden = !hasPerm;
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

function setSecondaryCustomMsg(text, kind = '') {
  if (!secondaryCustomUrlMsg) return;
  setTextIfChanged(secondaryCustomUrlMsg, text || '');
  const nextCls = kind ? `url-msg ${kind}` : 'url-msg';
  if (secondaryCustomUrlMsg.className !== nextCls) secondaryCustomUrlMsg.className = nextCls;
}

function renderSecondaryConnection(state, primaryProviderId) {
  if (!secondarySection || !secondaryProviderEl) return;
  const isClip = primaryProviderId === 'clipboard';
  secondarySection.hidden = isClip;
  if (isClip) return;

  const secId = state.settings.secondaryProvider || 'none';
  if (secondaryProviderEl.value !== secId) secondaryProviderEl.value = secId;
  const isOff = secId === 'none' || secId === 'clipboard';
  if (dualModeRow) dualModeRow.hidden = isOff;
  if (dualMode) {
    const mode = state.settings.fastDual ? 'fast' : 'verify';
    if (dualMode.value !== mode) dualMode.value = mode;
    setTextIfChanged(dualTip, mode === 'fast'
      ? 'Waits 0.35 s after the first usable answer. A slower second opinion may be missed.'
      : 'Waits up to 6.5 s for a second opinion. Rechecks disagreements.');
  }

  if (isOff) {
    if (secondaryCustomUrlRow) secondaryCustomUrlRow.hidden = true;
    setTextIfChanged(secondaryAiLabel, 'Verifier');
    setTextIfChanged(secondaryChatBadge, 'Off');
    if (secondaryChatBadge.className !== 'badge info') secondaryChatBadge.className = 'badge info';
    secondaryChatBadge.title = 'Single AI mode';
    if (openSecondaryAiBtn) openSecondaryAiBtn.hidden = true;
    return;
  }

  const meta = getProviderMeta(secId);
  const secUrl = state.settings.secondaryCustomAiUrl || '';
  const isCustom = !!meta.isCustom;
  const validCustom = !isCustom || (P ? P.normalizeCustomUrl(secUrl).ok : !!secUrl);
  if (secondaryCustomUrlRow) secondaryCustomUrlRow.hidden = !isCustom;
  if (isCustom && !secondaryDraftDirty && document.activeElement !== secondaryCustomAiUrlEl && secondaryCustomAiUrlEl) {
    if (secondaryCustomAiUrlEl.value !== secUrl) secondaryCustomAiUrlEl.value = secUrl;
  }
  setTextIfChanged(secondaryAiLabel, meta.short || meta.label);

  if (isCustom && (secondaryDraftDirty || !validCustom)) {
    setTextIfChanged(secondaryChatBadge, secondaryDraftDirty ? 'Unsaved URL' : 'Enter URL');
    if (secondaryChatBadge.className !== 'badge warn') secondaryChatBadge.className = 'badge warn';
    if (openSecondaryAiBtn) openSecondaryAiBtn.hidden = true;
    return;
  }

  const statePermKnown = typeof state.secondaryAiPermissionGranted === 'boolean';
  const permKey = `${secId}|${secUrl}`;
  if (statePermKnown) {
    secondaryPermissionCheckKey = permKey;
    lastKnownSecondaryPermission = state.secondaryAiPermissionGranted;
  }
  const hasPerm = meta.builtIn
    ? true
    : (statePermKnown ? state.secondaryAiPermissionGranted : (secondaryPermissionCheckKey === permKey ? lastKnownSecondaryPermission !== false : true));
  const tabOpen = !!state.secondaryAiTabOpen;
  const tabDiscarded = !!state.secondaryAiTabDiscarded;

  if (openSecondaryAiBtn) openSecondaryAiBtn.hidden = false;
  if (!hasPerm) {
    setTextIfChanged(secondaryChatBadge, 'Needs access');
    if (secondaryChatBadge.className !== 'badge warn') secondaryChatBadge.className = 'badge warn';
    if (openSecondaryAiBtn) {
      setTextIfChanged(openSecondaryAiBtn, 'Grant Access');
      openSecondaryAiBtn.classList.add('primary');
    }
  } else if (tabOpen) {
    setTextIfChanged(secondaryChatBadge, 'Connected');
    if (secondaryChatBadge.className !== 'badge ok') secondaryChatBadge.className = 'badge ok';
    if (openSecondaryAiBtn) {
      setTextIfChanged(openSecondaryAiBtn, 'Focus');
      openSecondaryAiBtn.classList.remove('primary');
    }
  } else if (tabDiscarded) {
    setTextIfChanged(secondaryChatBadge, 'Asleep');
    if (secondaryChatBadge.className !== 'badge warn') secondaryChatBadge.className = 'badge warn';
    if (openSecondaryAiBtn) {
      setTextIfChanged(openSecondaryAiBtn, 'Focus');
      openSecondaryAiBtn.classList.add('primary');
    }
  } else {
    const sameProv = secId === primaryProviderId && (secId !== 'custom' || (state.settings.customAiUrl || '') === secUrl);
    setTextIfChanged(secondaryChatBadge, sameProv ? 'Need 2nd tab' : 'Not open');
    if (secondaryChatBadge.className !== 'badge warn') secondaryChatBadge.className = 'badge warn';
    if (openSecondaryAiBtn) {
      setTextIfChanged(openSecondaryAiBtn, sameProv ? 'Open 2nd Tab' : 'Open');
      openSecondaryAiBtn.classList.add('primary');
    }
  }
}

function render(state) {
  if (!state || !state.settings) return;
  lastState = state;
  currentSettings = state.settings;
  const effectiveProvider = getEffectiveProvider(state.settings);

  if (providerEl.value !== effectiveProvider) providerEl.value = effectiveProvider;

  afterFill.value = currentSettings.autoSubmit === false ? 'review' :
    currentSettings.autoNext === false ? 'submit' : 'next';
  autoCopy.checked = currentSettings.autoCopy !== false;
  renderAiConnection(state, effectiveProvider);
  renderSecondaryConnection(state, effectiveProvider);
  updateDraftControls();

  const s = state.status || { step: 'idle', text: state.lastStatus || 'Ready' };
  const stepVal = s.step || 'idle';

  // Do not flicker over a fresh local error notice unless live work resumes
  if (Date.now() < localNoticeUntil && !ACTIVE_STEPS.has(stepVal)) return;
  if (ACTIVE_STEPS.has(stepVal)) {
    localNoticeUntil = 0;
  }

  const label = stepVal === 'idle' && !state.settings.enabled && /Paused/i.test(s.text || '')
    ? 'Paused'
    : (STEP_LABELS[stepVal] || 'Idle');

  if (liveCard.dataset.step !== stepVal) liveCard.dataset.step = stepVal;
  setTextIfChanged(liveStep, label);
  setTextIfChanged(liveProgress, s.progress || '');
  setTextIfChanged(liveType, s.qType ? (TYPE_BADGES[s.qType] || s.qType) : '');
  const resultText = s.result === 'correct' ? '✓ Correct' : (s.result === 'incorrect' ? '✗ Incorrect' : '');
  setTextIfChanged(liveResult, resultText);
  liveResult.classList.toggle('is-correct', s.result === 'correct');
  liveResult.classList.toggle('is-incorrect', s.result === 'incorrect');
  const sc = Number.isFinite(s.scoreCorrect) ? s.scoreCorrect : 0;
  const si = Number.isFinite(s.scoreIncorrect) ? s.scoreIncorrect : 0;
  setTextIfChanged(liveScore, (sc + si) > 0 ? `✓ ${sc} · ✗ ${si}` : '');
  setTextIfChanged(liveDetail, s.text || 'Ready');

  let timerText = '';
  if (Number.isFinite(s.frozenMs) && s.frozenMs >= 0) {
    timerText = formatDuration(s.frozenMs);
  } else if (Number.isFinite(s.startedAt) && s.startedAt > 0 && !['idle', 'done', 'error'].includes(stepVal)) {
    timerText = formatDuration(Date.now() - s.startedAt);
  }
  setTextIfChanged(liveTimer, timerText);
  const speedParts = [];
  if (stepVal !== 'idle') {
    if (Number.isFinite(s.aiMs) && s.aiMs >= 0) speedParts.push(`AI ${formatDuration(s.aiMs)}`);
    if (Number.isFinite(s.fillMs) && s.fillMs >= 0) speedParts.push(`Fill ${formatDuration(s.fillMs)}`);
    if (stepVal === 'done' && Number.isFinite(s.lastTotalMs) && s.lastTotalMs >= 0) speedParts.push(`Total ${formatDuration(s.lastTotalMs)}`);
  }
  if (Number.isFinite(s.qDone) && s.qDone > 0 && Number.isFinite(s.avgMs) && s.avgMs >= 0) {
    speedParts.push(`Avg ${formatDuration(s.avgMs)} (${s.qDone})`);
  }
  setTextIfChanged(liveSpeed, speedParts.join(' · '));

  const hasErr = stepVal === 'error' || (label === 'Paused' && !!s.error);
  if (liveErrBox.hidden !== !hasErr) liveErrBox.hidden = !hasErr;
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
let pendingStateCallbacks = [];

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

function flushStateCallbacks(state) {
  if (!pendingStateCallbacks.length) return;
  const cbs = pendingStateCallbacks;
  pendingStateCallbacks = [];
  for (const fn of cbs) {
    try { fn(state); } catch {}
  }
}

function refresh(onState) {
  const queuedDuringFlight = pollInFlight;
  if (typeof onState === 'function') pendingStateCallbacks.push(onState);
  if (queuedDuringFlight) {
    refreshPending = true;
    return;
  }
  pollInFlight = true;
  const requestedAt = revision;
  const hadCallbacks = pendingStateCallbacks.length;
  refreshPending = false;
  safeMsg({ type: 'GET_STATE' }, (state) => {
    pollInFlight = false;
    const fresh = state && requestedAt === revision && !pendingWrites && !choosingProvider && !choosingSecondary;
    const sameProvider = fresh && (!state.aiProvider || state.aiProvider === getEffectiveProvider(state.settings));
    if (sameProvider) {
      lastStep = state.status?.step || 'idle';
      render(state);
    }
    if (fresh && sameProvider) {
      flushStateCallbacks(state);
    } else if (!refreshPending && hadCallbacks && pendingStateCallbacks.length) {
      flushStateCallbacks(null);
    }
    if (refreshPending) {
      refreshPending = false;
      schedulePoll(20, true);
    } else {
      schedulePoll(ACTIVE_STEPS.has(lastStep) ? 500 : 1500, true);
    }
  });
}

function sendChange(payload, cb, onError, opts = {}) {
  revision++;
  pendingWrites++;
  updateDraftControls();
  safeMsg(payload, (res) => {
    pendingWrites--;
    revision++;
    if (res?.ok && res.settings && (payload.type === 'UPDATE_SETTINGS' || payload.type === 'SET_ENABLED')) {
      currentSettings = res.settings;
      if (lastState) lastState = { ...lastState, settings: res.settings };
    }
    if (!res?.ok) {
      onError?.(res);
      if (chrome.runtime?.id) {
        showLocalError(res?.error || 'Reopen the popup and try again.');
      }
    }
    if (!opts.skipRefresh || !res?.ok) refresh();
    if (cb && res?.ok) cb(res);
    updateDraftControls();
  });
}

function update(patch, cb, onError, opts) {
  sendChange({ type: 'UPDATE_SETTINGS', patch }, cb, onError, opts);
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
      lastState = {
        ...lastState,
        aiPermissionGranted: true,
        aiTabOpen: true,
        aiTabDiscarded: false,
        aiTabId: res.tabId ?? lastState.aiTabId
      };
    }
    if (onDone) onDone(res);
  }, (err) => { if (onDone) onDone({ ok: false, error: err?.error || 'Could not open AI tab.' }); });
}

document.querySelectorAll('.preset-chip[data-url]').forEach((chip) => {
  chip.addEventListener('click', () => {
    if (connectPending) return;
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
  setTextIfChanged(aiLabel, nextProvider === 'clipboard' ? 'Clipboard mode' : getProviderMeta(nextProvider).short);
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
    openAiBtn.hidden = true;
    update({ provider: 'clipboard', mode: 'clipboard-only' });
    return;
  }

  if (nextProvider === 'custom') {
    customUrlRow.hidden = false;
    const saved = currentSettings?.customAiUrl || '';
    if (!customDraftDirty) customAiUrlEl.value = saved;
    const validSaved = P ? P.normalizeCustomUrl(saved).ok : !!saved;
    markDraft();
    if (customDraftDirty || !validSaved) {
      openAiBtn.hidden = true;
      setTextIfChanged(chatBadge, customDraftDirty ? 'Unsaved URL' : 'Enter URL');
      chatBadge.className = 'badge warn';
    }
    customAiUrlEl.focus();
    update({ provider: 'custom', mode: 'auto-chatgpt' });
    return;
  }

  customUrlRow.hidden = true;
  openAiBtn.hidden = false;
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
    updateDraftControls();
    if (!saveOk) return;
    lastKnownPermission = permGranted;
    permissionCheckKey = `${nextProvider}|`;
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
  }, { skipRefresh: true });
});

customAiUrlEl.addEventListener('input', markDraft);

customAiUrlEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    connectAiBtn.click();
  }
});

connectAiBtn.addEventListener('click', () => {
  if (connectPending) return;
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
  const connectToken = ++connectSeq;
  connectPending = true;
  setTextIfChanged(connectAiBtn, 'Connecting…');
  updateDraftControls();

  // Request permission synchronously inside click gesture while saving URL in parallel
  let permDone = false;
  let saveDone = false;
  let saveOk = false;
  let saveErr = '';
  let permGranted = false;
  const finishConnect = () => {
    if (!permDone || !saveDone) return;
    if (connectToken !== connectSeq) return;
    connectPending = false;
    setTextIfChanged(connectAiBtn, 'Save & Connect');
    if (providerEl.value !== 'custom' || customAiUrlEl.value.trim() !== norm.url) {
      updateDraftControls();
      return;
    }
    if (!saveOk) {
      setCustomMsg(saveErr || 'Could not save URL. Try again.', 'err');
      updateDraftControls();
      return;
    }
    customDraftDirty = false;
    lastKnownPermission = permGranted;
    updateDraftControls();
    if (permGranted) {
      setCustomMsg('Connecting…', 'ok');
      openAiTab('custom', norm.url, false, (res) => {
        if (connectToken !== connectSeq || providerEl.value !== 'custom' || customAiUrlEl.value.trim() !== norm.url) return;
        if (res && res.ok !== false) setCustomMsg('Saved & connected.', 'ok');
        else setCustomMsg((res && res.error) || 'Saved. Open the AI tab manually.', 'err');
      });
      return;
    }
    setCustomMsg('Saved. Click Grant Access to connect.', 'err');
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
  }, (err) => {
    saveOk = false;
    saveErr = err?.error || '';
    saveDone = true;
    finishConnect();
  }, { skipRefresh: true });
});

if (sideBySideBtn) {
  sideBySideBtn.addEventListener('click', () => {
    if (sideBySidePending) return;
    const providerId = providerEl.value || getEffectiveProvider(currentSettings);
    if (providerId === 'clipboard') return;
    if (providerId === 'custom' && customDraftDirty) {
      setCustomMsg('Click Save & Connect first.', 'err');
      customAiUrlEl.focus();
      return;
    }
    sideBySidePending = true;
    updateDraftControls();
    safeMsg({ type: 'OPEN_SIDE_BY_SIDE' }, (res) => {
      sideBySidePending = false;
      updateDraftControls();
      if ((!res || res.ok === false) && chrome.runtime?.id) {
        showLocalError(res?.error || 'Could not open side-by-side windows.');
      }
      schedulePoll(150, true);
    });
  });
}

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
      if (providerId === 'custom') setCustomMsg('Access granted.', 'ok');
      openAiTab(providerId, customUrl);
      return;
    }
    if (providerId === 'custom') setCustomMsg('Site access was denied.', 'err');
    else showLocalError(`Site access for ${meta.short} was denied.`);
    refresh();
  });
});

afterFill.addEventListener('change', () => {
  const mode = afterFill.value;
  update({ autoSubmit: mode !== 'review', autoNext: mode === 'next' });
});
autoCopy.addEventListener('change', () => update({ autoCopy: autoCopy.checked }));

dualMode?.addEventListener('change', () => {
  update({ fastDual: dualMode.value === 'fast' });
});

if (secondaryProviderEl) {
  secondaryProviderEl.addEventListener('change', () => {
    const nextSec = secondaryProviderEl.value;
    revision++;
    localNoticeUntil = 0;
    const swToken = ++secondarySwitchSeq;
    choosingSecondary = false;
    secondaryDraftDirty = false;
    setSecondaryCustomMsg('');
    secondaryPermissionCheckKey = '';
    lastKnownSecondaryPermission = null;
    if (nextSec === 'none') {
      if (secondaryCustomUrlRow) secondaryCustomUrlRow.hidden = true;
      update({ secondaryProvider: 'none' });
      return;
    }
    if (nextSec === 'custom') {
      if (secondaryCustomUrlRow) secondaryCustomUrlRow.hidden = false;
      if (secondaryCustomAiUrlEl) {
        secondaryCustomAiUrlEl.value = currentSettings?.secondaryCustomAiUrl || '';
        secondaryCustomAiUrlEl.focus();
      }
      update({ secondaryProvider: 'custom' });
      return;
    }
    if (secondaryCustomUrlRow) secondaryCustomUrlRow.hidden = true;
    const meta = getProviderMeta(nextSec);
    if (meta.builtIn) {
      update({ secondaryProvider: nextSec });
      return;
    }
    choosingSecondary = true;
    updateDraftControls();
    let permDone = false;
    let saveDone = false;
    let saveOk = false;
    let permGranted = false;
    const finishSwitch = () => {
      if (!permDone || !saveDone || swToken !== secondarySwitchSeq || secondaryProviderEl.value !== nextSec) return;
      choosingSecondary = false;
      updateDraftControls();
      if (!saveOk) return;
      lastKnownSecondaryPermission = permGranted;
      secondaryPermissionCheckKey = `${nextSec}|`;
      refresh();
    };
    requestOriginPermission(nextSec, '', (granted) => { permGranted = granted; permDone = true; finishSwitch(); });
    update({ secondaryProvider: nextSec }, () => { saveOk = true; saveDone = true; finishSwitch(); }, () => { saveOk = false; saveDone = true; finishSwitch(); }, { skipRefresh: true });
  });
}

if (secondaryCustomAiUrlEl) {
  secondaryCustomAiUrlEl.addEventListener('input', () => {
    secondaryDraftDirty = secondaryCustomAiUrlEl.value.trim() !== (currentSettings?.secondaryCustomAiUrl || '');
    setSecondaryCustomMsg(secondaryDraftDirty ? 'Unsaved URL. Click Save.' : '');
    updateDraftControls();
    if (lastState) renderSecondaryConnection(lastState, getEffectiveProvider(lastState.settings));
  });
  secondaryCustomAiUrlEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      connectSecondaryBtn?.click();
    }
  });
}

if (connectSecondaryBtn && secondaryCustomAiUrlEl) {
  connectSecondaryBtn.addEventListener('click', () => {
    if (secondaryConnectPending) return;
    const raw = secondaryCustomAiUrlEl.value.trim();
    const norm = P ? P.normalizeCustomUrl(raw) : { ok: !!raw, url: raw, error: 'Enter a valid URL.' };
    if (!norm.ok) {
      setSecondaryCustomMsg(norm.error || 'Enter a valid https:// URL.', 'err');
      secondaryCustomAiUrlEl.focus();
      return;
    }
    localNoticeUntil = 0;
    secondaryCustomAiUrlEl.value = norm.url;
    const token = ++secondaryConnectSeq;
    secondaryConnectPending = true;
    setTextIfChanged(connectSecondaryBtn, 'Saving…');
    updateDraftControls();
    let permDone = false;
    let saveDone = false;
    let saveOk = false;
    let permGranted = false;
    const finish = () => {
      if (!permDone || !saveDone || token !== secondaryConnectSeq) return;
      secondaryConnectPending = false;
      setTextIfChanged(connectSecondaryBtn, 'Save');
      if (secondaryProviderEl?.value !== 'custom' || secondaryCustomAiUrlEl.value.trim() !== norm.url) {
        updateDraftControls();
        return;
      }
      if (!saveOk) {
        setSecondaryCustomMsg('Could not save URL.', 'err');
        updateDraftControls();
        return;
      }
      secondaryDraftDirty = false;
      lastKnownSecondaryPermission = permGranted;
      secondaryPermissionCheckKey = `custom|${norm.url}`;
      updateDraftControls();
      if (permGranted) {
        setSecondaryCustomMsg('Connecting…', 'ok');
        sendChange({ type: 'OPEN_AI_TAB', provider: 'custom', customAiUrl: norm.url, role: 'secondary', excludeTabId: lastState?.aiTabId ?? null }, () => {
          if (token === secondaryConnectSeq) setSecondaryCustomMsg('Saved & connected.', 'ok');
        }, (err) => {
          if (token === secondaryConnectSeq) setSecondaryCustomMsg(err?.error || 'Saved. Open the tab manually.', 'err');
        });
      } else {
        setSecondaryCustomMsg('Saved. Click Grant Access.', 'err');
        refresh();
      }
    };
    requestOriginPermission('custom', norm.url, (granted) => { permGranted = granted; permDone = true; finish(); });
    update({ secondaryProvider: 'custom', secondaryCustomAiUrl: norm.url }, () => { saveOk = true; saveDone = true; finish(); }, () => { saveOk = false; saveDone = true; finish(); }, { skipRefresh: true });
  });
}

if (openSecondaryAiBtn) {
  openSecondaryAiBtn.addEventListener('click', () => {
    const secId = secondaryProviderEl?.value || currentSettings?.secondaryProvider || 'none';
    if (secId === 'none' || secId === 'clipboard') return;
    if (secId === 'custom' && secondaryDraftDirty) {
      setSecondaryCustomMsg('Click Save first.', 'err');
      secondaryCustomAiUrlEl?.focus();
      return;
    }
    localNoticeUntil = 0;
    const secUrl = currentSettings?.secondaryCustomAiUrl || '';
    const meta = getProviderMeta(secId);
    const excludeTabId = lastState?.aiTabId ?? null;
    const key = `${secId}|${secUrl}`;
    const knownGranted = (secondaryPermissionCheckKey === key && lastKnownSecondaryPermission === true)
      || (lastState && lastState.secondaryAiPermissionGranted === true && lastState.secondaryProvider === secId && (lastState.settings?.secondaryCustomAiUrl || '') === secUrl);
    if (meta.builtIn || knownGranted) {
      sendChange({ type: 'OPEN_AI_TAB', provider: secId, customAiUrl: secUrl, role: 'secondary', excludeTabId });
      return;
    }
    requestOriginPermission(secId, secUrl, (granted) => {
      if (secondaryProviderEl?.value !== secId || (secId === 'custom' && secondaryDraftDirty)) return;
      if (granted) {
        lastKnownSecondaryPermission = true;
        secondaryPermissionCheckKey = key;
        if (secId === 'custom') setSecondaryCustomMsg('Access granted.', 'ok');
        sendChange({ type: 'OPEN_AI_TAB', provider: secId, customAiUrl: secUrl, role: 'secondary', excludeTabId });
      } else {
        if (secId === 'custom') setSecondaryCustomMsg('Site access was denied.', 'err');
        else showLocalError(`Site access for ${meta.short} was denied.`);
        refresh();
      }
    });
  });
}

function validateAutoReady() {
  const provId = getEffectiveProvider(currentSettings);
  const meta = getProviderMeta(provId);
  if (meta.isClipboard) return false;
  if (meta.isCustom && !(P ? P.normalizeCustomUrl(currentSettings.customAiUrl || '').ok : !!currentSettings.customAiUrl)) {
    showLocalError('Enter a Custom AI URL and click Save & Connect first.');
    return false;
  }
  if (lastState?.aiPermissionGranted === false) {
    showLocalError(`Click Grant Access for ${meta.short} first.`);
    return false;
  }
  if (lastState?.selectedAiTabId != null && !lastState.aiTabOpen && !lastState.aiTabDiscarded) {
    showLocalError('Selected AI tab is missing — choose another or click Open.');
    return false;
  }
  return true;
}

function runControlAction(kind) {
  if (togglePending) return;
  if (!currentSettings) {
    refresh();
    return;
  }
  localNoticeUntil = 0;
  const en = !!currentSettings.enabled;
  const settledSameProvider = lastState && !pendingWrites && !choosingProvider && !choosingSecondary
    && getEffectiveProvider(currentSettings) === providerEl.value
    && (!lastState.aiProvider || lastState.aiProvider === providerEl.value);

  if (kind === 'start') {
    if (en || !settledSameProvider || currentSettings.mode === 'clipboard-only') return;
    if (!validateAutoReady()) return;
  } else if (kind === 'stop') {
    if (!en) return;
  } else if (kind === 'restart') {
    if (currentSettings.mode === 'clipboard-only') return;
    if (!en && (!settledSameProvider || !validateAutoReady())) return;
  } else {
    return;
  }

  togglePending = true;
  revision++;
  pendingWrites++;
  updateDraftControls();
  const payload = kind === 'restart'
    ? { type: 'RESTART_AUTO' }
    : { type: 'SET_ENABLED', enabled: kind === 'start' };
  const fallbackErr = kind === 'start'
    ? 'Could not start Auto'
    : (kind === 'stop' ? 'Could not stop Auto' : 'Could not restart Auto');
  safeMsg(payload, (res) => {
    pendingWrites--;
    revision++;
    togglePending = false;
    if (res?.ok && res.settings) {
      currentSettings = res.settings;
      if (lastState && !pendingWrites && !choosingProvider) render({ ...lastState, settings: res.settings });
    }
    updateDraftControls();
    if ((!res || res.ok === false) && chrome.runtime?.id) {
      showLocalError(res?.error || fallbackErr);
    }
    refresh();
  });
}

startBtn.addEventListener('click', () => runControlAction('start'));
stopBtn.addEventListener('click', () => runControlAction('stop'));
restartBtn.addEventListener('click', () => runControlAction('restart'));

window.addEventListener('keydown', (e) => {
  if (e.repeat || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  if (e.code === 'KeyZ') {
    e.preventDefault();
    e.stopPropagation();
    if (!startBtn.disabled) runControlAction('start');
  } else if (e.code === 'KeyX') {
    e.preventDefault();
    e.stopPropagation();
    if (!stopBtn.disabled) runControlAction('stop');
  } else if (e.code === 'KeyC') {
    e.preventDefault();
    e.stopPropagation();
    if (!restartBtn.disabled) runControlAction('restart');
  }
}, true);

function onStorageChanged(changes, area) {
  if (!lastState || pendingWrites || choosingProvider || choosingSecondary || connectPending || secondaryConnectPending) return;
  if (area === 'session' && changes.g3qBridgeStatus?.newValue && typeof changes.g3qBridgeStatus.newValue === 'object') {
    const nextStatus = changes.g3qBridgeStatus.newValue;
    const prevActive = ACTIVE_STEPS.has(lastStep);
    lastStep = nextStatus.step || 'idle';
    const nextActive = ACTIVE_STEPS.has(lastStep);
    lastState = { ...lastState, status: nextStatus, lastStatus: nextStatus.text || 'Ready' };
    render(lastState);
    if (nextActive && !prevActive) schedulePoll(500, true);
    return;
  }
  if (area === 'local' && changes.g3qBridgeSettings?.newValue && typeof changes.g3qBridgeSettings.newValue === 'object') {
    revision++;
    const nextSettings = changes.g3qBridgeSettings.newValue;
    const prevProv = getEffectiveProvider(lastState.settings);
    const nextProv = getEffectiveProvider(nextSettings);
    const customChanged = (lastState.settings?.customAiUrl || '') !== (nextSettings.customAiUrl || '');
    const providerOrUrlChanged = prevProv !== nextProv || (nextProv === 'custom' && customChanged);
    // Don't yank focus or hide an actively edited custom URL draft
    if (providerOrUrlChanged && providerEl.value === 'custom' && customDraftDirty && document.activeElement === customAiUrlEl) {
      currentSettings = nextSettings;
      lastState = {
        ...lastState,
        settings: nextSettings,
        aiProvider: nextProv,
        aiPermissionGranted: undefined,
        aiTabOpen: false,
        aiTabDiscarded: false,
        aiTabs: [],
        aiTabId: null,
        selectedAiTabId: null
      };
      permissionCheckKey = '';
      lastKnownPermission = null;
      return;
    }
    currentSettings = nextSettings;
    if (providerOrUrlChanged) {
      permissionCheckKey = '';
      lastKnownPermission = null;
      lastState = {
        ...lastState,
        settings: nextSettings,
        aiProvider: nextProv,
        aiPermissionGranted: undefined,
        aiTabOpen: false,
        aiTabDiscarded: false,
        chatGptTabOpen: false,
        chatGptTabDiscarded: false,
        aiTabs: [],
        aiTabId: null,
        selectedAiTabId: null
      };
      render(lastState);
      schedulePoll(20, true);
      return;
    }
    lastState = { ...lastState, settings: nextSettings };
    render(lastState);
  }
}

if (chrome.storage && chrome.storage.onChanged && typeof chrome.storage.onChanged.addListener === 'function') {
  chrome.storage.onChanged.addListener(onStorageChanged);
}

refresh();
window.addEventListener('pagehide', () => {
  if (pollTimer) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
  if (chrome.storage && chrome.storage.onChanged && typeof chrome.storage.onChanged.removeListener === 'function') {
    chrome.storage.onChanged.removeListener(onStorageChanged);
  }
});
