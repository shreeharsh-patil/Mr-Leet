import {
  maskApiKey,
  parseApiKeys,
  type HybridStrategy,
  type RotationStrategy,
} from '../shared/key-rotator';
import { loadExtensionSettings, saveExtensionSettings } from '../shared/storage';
import {
  DEFAULT_ASSISTANT_NAME,
  DEFAULT_GEMINI_MODEL,
  DEFAULT_GEMINI_VOICE,
  DEFAULT_SETTINGS,
  isSettingsConfigured,
  type ExtensionSettings,
  type SessionViewState,
  type TokenMode,
} from '../shared/types';

const statusText = document.getElementById('status-text');
const titleEl = document.querySelector('.title');
const infoCard = document.getElementById('info-card');
const form = document.getElementById('api-form') as HTMLFormElement | null;
const assistantNameInput = document.getElementById('assistant-name') as HTMLInputElement | null;
const modeSelect = document.getElementById('token-mode') as HTMLSelectElement | null;
const modeTabButtons = [...document.querySelectorAll<HTMLButtonElement>('#mode-tabs .mode-tab')];
const otherModeGroup = document.getElementById('group-other-mode');
const hybridStrategyGroup = document.getElementById('group-hybrid-strategy');
const hybridStrategySelect = document.getElementById('hybrid-strategy') as HTMLSelectElement | null;
const geminiKeysInput = document.getElementById('gemini-keys') as HTMLTextAreaElement | null;
const geminiKeyCount = document.getElementById('gemini-key-count');
const geminiSlotList = document.getElementById('gemini-slot-list');
const geminiRotationSelect = document.getElementById('gemini-rotation') as HTMLSelectElement | null;
const geminiVoiceSelect = document.getElementById('gemini-voice') as HTMLSelectElement | null;
const geminiModelInput = document.getElementById('gemini-model') as HTMLInputElement | null;
const lkUrlInput = document.getElementById('lk-url') as HTMLInputElement | null;
const lkKeyInput = document.getElementById('lk-key') as HTMLInputElement | null;
const lkSecretInput = document.getElementById('lk-secret') as HTMLInputElement | null;
const endpointInput = document.getElementById('token-endpoint') as HTMLInputElement | null;
const sandboxInput = document.getElementById('sandbox-id') as HTMLInputElement | null;
const directUrlInput = document.getElementById('direct-url') as HTMLInputElement | null;
const directTokenInput = document.getElementById('direct-token') as HTMLInputElement | null;
const agentNameField = document.getElementById('field-agent-name');
const agentNameInput = document.getElementById('agent-name') as HTMLInputElement | null;
const autoStartInput = document.getElementById('auto-start') as HTMLInputElement | null;
const micBtn = document.getElementById('mic-btn') as HTMLButtonElement | null;
const toggleBtn = document.getElementById('toggle-widget') as HTMLButtonElement | null;
const openLcBtn = document.getElementById('open-leetcode') as HTMLButtonElement | null;
const saveNotice = document.getElementById('save-notice');

function updateVisibleGroup(mode: TokenMode) {
  const geminiGroup = document.getElementById('group-geminiLive');
  const lkGroup = document.getElementById('group-apiKeys');
  const endpointGroup = document.getElementById('group-endpoint');
  const sandboxGroup = document.getElementById('group-sandbox');
  const directGroup = document.getElementById('group-direct');

  const isOther = mode === 'endpoint' || mode === 'sandbox' || mode === 'direct';
  for (const btn of modeTabButtons) {
    const tabMode = btn.dataset.mode;
    btn.classList.toggle('active', tabMode === (isOther ? 'other' : mode));
  }
  otherModeGroup?.classList.toggle('hidden', !isOther);
  geminiGroup?.classList.toggle('hidden', mode !== 'geminiLive' && mode !== 'hybrid');
  lkGroup?.classList.toggle('hidden', mode !== 'apiKeys' && mode !== 'hybrid');
  endpointGroup?.classList.toggle('hidden', mode !== 'endpoint');
  sandboxGroup?.classList.toggle('hidden', mode !== 'sandbox');
  directGroup?.classList.toggle('hidden', mode !== 'direct');
  hybridStrategyGroup?.classList.toggle('hidden', mode !== 'hybrid');
  agentNameField?.classList.toggle('hidden', mode === 'geminiLive');
}

function updateKeyCount() {
  if (!geminiKeyCount || !geminiKeysInput) return;
  const keys = parseApiKeys(geminiKeysInput.value);
  geminiKeyCount.textContent = `${keys.length} slot${keys.length === 1 ? '' : 's'}`;
  if (geminiSlotList) {
    geminiSlotList.innerHTML = '';
    keys.forEach((k, idx) => {
      const chip = document.createElement('span');
      chip.className = 'slot-chip';
      chip.textContent = `#${idx + 1} ${maskApiKey(k)}`;
      geminiSlotList.appendChild(chip);
    });
  }
}

async function init() {
  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const isProblem = Boolean(activeTab?.url?.match(/^https:\/\/leetcode\.com\/problems\/[^/]+/));

  const settings = await loadExtensionSettings();
  const displayName = settings.assistantName?.trim() || DEFAULT_ASSISTANT_NAME;

  if (titleEl) titleEl.textContent = `${displayName} — LeetCode Mentor`;
  if (assistantNameInput) assistantNameInput.value = displayName;
  if (modeSelect) modeSelect.value = settings.tokenMode;
  if (hybridStrategySelect) hybridStrategySelect.value = settings.hybridStrategy;
  if (geminiKeysInput) geminiKeysInput.value = settings.geminiApiKeys;
  if (geminiRotationSelect) geminiRotationSelect.value = settings.geminiRotationStrategy;
  if (geminiVoiceSelect) geminiVoiceSelect.value = settings.geminiVoice || DEFAULT_GEMINI_VOICE;
  if (geminiModelInput) geminiModelInput.value = settings.geminiModel;
  if (lkUrlInput) lkUrlInput.value = settings.livekitUrl;
  if (lkKeyInput) lkKeyInput.value = settings.livekitApiKey;
  if (lkSecretInput) lkSecretInput.value = settings.livekitApiSecret;
  if (endpointInput) endpointInput.value = settings.tokenEndpoint;
  if (sandboxInput) sandboxInput.value = settings.tokenServerId;
  if (directUrlInput) directUrlInput.value = settings.directUrl;
  if (directTokenInput) directTokenInput.value = settings.directToken;
  if (agentNameInput) agentNameInput.value = settings.agentName;
  if (autoStartInput) autoStartInput.checked = settings.autoStart;
  updateVisibleGroup(settings.tokenMode);
  updateKeyCount();

  modeSelect?.addEventListener('change', () => {
    updateVisibleGroup(modeSelect.value as TokenMode);
  });
  for (const btn of modeTabButtons) {
    btn.addEventListener('click', () => {
      const tabMode = btn.dataset.mode;
      const resolved: TokenMode =
        tabMode === 'other'
          ? modeSelect?.value === 'sandbox' || modeSelect?.value === 'direct'
            ? (modeSelect.value as TokenMode)
            : 'endpoint'
          : (tabMode as TokenMode);
      if (modeSelect) modeSelect.value = resolved;
      updateVisibleGroup(resolved);
    });
  }
  geminiKeysInput?.addEventListener('input', updateKeyCount);

  function renderSessionStatus(
    s: SessionViewState | undefined,
    activeSettings: ExtensionSettings,
    displayNameForUi: string
  ) {
    if (statusText) {
      if (s?.connected) {
        const keyNote = s.activeKeyInfo
          ? ` · ${s.activeKeyInfo.provider === 'livekit' ? 'LiveKit' : 'Gemini'} ${s.activeKeyInfo.index}/${s.activeKeyInfo.total}`
          : '';
        statusText.textContent = `Live · ${s.agentState}${keyNote}`;
      } else if (s?.connecting) {
        statusText.textContent = 'Connecting…';
      } else if (s?.error) {
        statusText.textContent = 'Attention needed';
      } else if (isSettingsConfigured(activeSettings)) {
        statusText.textContent = 'Ready · Auto-start on';
      } else {
        statusText.textContent = 'API setup needed';
      }
    }
    if (infoCard) {
      if (s?.error) {
        infoCard.textContent = s.error;
        infoCard.style.color = '#fca5a5';
      } else {
        infoCard.style.color = '';
        if (isProblem && isSettingsConfigured(activeSettings)) {
          infoCard.textContent =
            `LeetCode problem detected. ${displayNameForUi} connects automatically and floats at the bottom-right.`;
        } else if (isProblem) {
          infoCard.textContent =
            `Paste your Gemini Live API key(s) (or LiveKit keys) below to auto-start ${displayNameForUi} on LeetCode.`;
        } else {
          infoCard.textContent =
            'Configure Gemini Live API keys (with rotation) or LiveKit below, then open any LeetCode problem.';
        }
      }
    }
  }

  let initialState: SessionViewState | undefined;
  try {
    const res = (await chrome.runtime.sendMessage({ type: 'GET_STATE' })) as
      | { state?: SessionViewState }
      | undefined;
    initialState = res?.state;
    renderSessionStatus(initialState, settings, displayName);
  } catch {
    if (statusText) statusText.textContent = isSettingsConfigured(settings) ? 'Ready' : 'Setup needed';
    renderSessionStatus(undefined, settings, displayName);
  }

  if (toggleBtn) {
    toggleBtn.style.display = isProblem ? 'block' : 'none';
    toggleBtn.addEventListener('click', async () => {
      if (activeTab?.id != null) {
        try {
          await chrome.tabs.sendMessage(activeTab.id, { type: 'TOGGLE_WIDGET_DRAWER' });
          window.close();
        } catch {
          if (saveNotice) {
            saveNotice.style.color = '#fbbf24';
            saveNotice.textContent = `Refresh the LeetCode tab once so ${displayName} can attach.`;
          }
        }
      }
    });
  }

  micBtn?.addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'OPEN_MIC_SETUP' });
  });

  openLcBtn?.addEventListener('click', async () => {
    await chrome.tabs.create({ url: 'https://leetcode.com/problemset/' });
    window.close();
  });

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const nextName = assistantNameInput?.value.trim() || DEFAULT_ASSISTANT_NAME;
    const next: ExtensionSettings = {
      assistantName: nextName,
      tokenMode: (modeSelect?.value as TokenMode) || 'geminiLive',
      hybridStrategy: (hybridStrategySelect?.value as HybridStrategy) || 'gemini-then-livekit',
      geminiApiKeys: geminiKeysInput?.value.trim() ?? '',
      geminiRotationStrategy: (geminiRotationSelect?.value as RotationStrategy) || 'round-robin',
      geminiVoice: geminiVoiceSelect?.value || DEFAULT_GEMINI_VOICE,
      geminiModel: geminiModelInput?.value.trim() || DEFAULT_GEMINI_MODEL,
      livekitUrl: lkUrlInput?.value.trim() ?? '',
      livekitApiKey: lkKeyInput?.value.trim() ?? '',
      livekitApiSecret: lkSecretInput?.value.trim() ?? '',
      tokenEndpoint: endpointInput?.value.trim() || DEFAULT_SETTINGS.tokenEndpoint,
      tokenServerId: sandboxInput?.value.trim() ?? '',
      directUrl: directUrlInput?.value.trim() ?? '',
      directToken: directTokenInput?.value.trim() ?? '',
      agentName: agentNameInput?.value.trim() || 'ducky',
      autoStart: Boolean(autoStartInput?.checked),
    };
    const saved = await saveExtensionSettings(next);
    if (!saved && saveNotice) {
      saveNotice.style.color = '#f87171';
      saveNotice.textContent = 'Storage unavailable. Reload the extension and try again.';
      return;
    }
    const res = (await chrome.runtime.sendMessage({ type: 'GET_STATE' }).catch(() => undefined)) as
      | { state?: SessionViewState }
      | undefined;
    const isActiveSession = Boolean(res?.state?.connected || res?.state?.connecting);
    const configured = isSettingsConfigured(next);
    const updateRes = (await chrome.runtime
      .sendMessage({
        type: 'SETTINGS_UPDATED',
        reconnect: isActiveSession && configured,
        stopIfUnconfigured: isActiveSession && !configured,
        triggerAutoStart: isProblem && next.autoStart && configured,
      })
      .catch(() => undefined)) as { ok?: boolean; error?: string } | undefined;
    const afterRes = (await chrome.runtime.sendMessage({ type: 'GET_STATE' }).catch(() => undefined)) as
      | { state?: SessionViewState }
      | undefined;
    if (titleEl) titleEl.textContent = `${nextName} — LeetCode Mentor`;
    if (saveNotice) {
      if (updateRes && updateRes.ok === false) {
        saveNotice.style.color = '#f87171';
        saveNotice.textContent = updateRes.error || 'Could not apply updated settings.';
      } else {
        saveNotice.style.color = '#4ade80';
        saveNotice.textContent = configured
          ? `Saved! Auto-start armed for ${nextName}.`
          : 'Saved settings.';
      }
    }
    renderSessionStatus(afterRes?.state, next, nextName);
  });
}

void init();
