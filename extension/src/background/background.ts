import { loadExtensionSettings, safeStorageGet, safeStorageSet } from '../shared/storage';
import {
  DEFAULT_ASSISTANT_NAME,
  INITIAL_SESSION_STATE,
  ROTATOR_CURSOR_KEY,
  isSettingsConfigured,
  normalizeLiveKitUrl,
  type EditorSnapshot,
  type ExtensionRuntimeMessage,
  type ExtensionSettings,
  type SessionViewState,
} from '../shared/types';

const NATIVE_HOST_NAME = 'com.ducky.agent';

let latestState: SessionViewState = { ...INITIAL_SESSION_STATE };
let latestSnapshot: EditorSnapshot | null = null;
let activeLeetCodeTabId: number | null = null;
let pendingStartAfterMic = false;
let startingFlow = false;
let sessionGeneration = 0;
let autoMicPromptedOnce = false;
let cleanupTimer: ReturnType<typeof setTimeout> | null = null;
let offscreenPort: chrome.runtime.Port | null = null;
let offscreenWaiters: Array<() => void> = [];
let creatingOffscreenPromise: Promise<void> | null = null;
let nativeAgentInFlight: Promise<{ ok: boolean; notInstalled?: boolean; error?: string }> | null =
  null;
const uiPorts = new Set<chrome.runtime.Port>();

function notifyOffscreenWaiters() {
  const waiters = offscreenWaiters;
  offscreenWaiters = [];
  for (const resolve of waiters) resolve();
}

function waitForOffscreenPort(timeoutMs = 2500): Promise<void> {
  if (offscreenPort) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      offscreenWaiters = offscreenWaiters.filter((w) => w !== onReady);
      resolve();
    }, timeoutMs);
    const onReady = () => {
      clearTimeout(timer);
      resolve();
    };
    offscreenWaiters.push(onReady);
  });
}

function broadcastState(state: SessionViewState) {
  latestState = { ...state, activeTabId: activeLeetCodeTabId };
  for (const port of uiPorts) {
    try {
      port.postMessage({ type: 'SESSION_STATE_UPDATE', state: latestState });
    } catch {
      uiPorts.delete(port);
    }
  }
}

async function getOffscreenContexts(): Promise<chrome.runtime.ExtensionContext[]> {
  const offscreenUrl = chrome.runtime.getURL('offscreen.html');
  return chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
    documentUrls: [offscreenUrl],
  });
}

async function syncStateFromOffscreenIfExists(): Promise<boolean> {
  try {
    const existing = await getOffscreenContexts();
    if (existing.length === 0) {
      if (latestState.connected || latestState.connecting) {
        broadcastState({ ...INITIAL_SESSION_STATE });
      }
      return false;
    }
    if (!offscreenPort) {
      const res = (await chrome.runtime
        .sendMessage({ type: 'GET_OFFSCREEN_STATE' })
        .catch(() => undefined)) as { state?: SessionViewState } | undefined;
      if (res?.state && !startingFlow) {
        latestState = { ...res.state, activeTabId: activeLeetCodeTabId };
      }
    }
    return true;
  } catch {
    return false;
  }
}

async function ensureOffscreenDocument(): Promise<void> {
  if (offscreenPort) return;
  if (creatingOffscreenPromise) {
    await creatingOffscreenPromise;
    return;
  }

  creatingOffscreenPromise = (async () => {
    const existing = await getOffscreenContexts();
    if (existing.length === 0) {
      try {
        await chrome.offscreen.createDocument({
          url: 'offscreen.html',
          reasons: [
            chrome.offscreen.Reason.USER_MEDIA,
            chrome.offscreen.Reason.AUDIO_PLAYBACK,
            chrome.offscreen.Reason.WEB_RTC,
          ],
          justification: 'Maintain a real-time LiveKit voice mentoring call while solving LeetCode.',
        });
      } catch (err) {
        const afterRace = await getOffscreenContexts();
        if (afterRace.length === 0) throw err;
      }
      await waitForOffscreenPort(2500);
      return;
    }

    // Offscreen already exists (likely after service worker woke from inactive): ping it so port reconnects immediately.
    const res = (await chrome.runtime
      .sendMessage({ type: 'PING_OFFSCREEN' })
      .catch(() => undefined)) as { state?: SessionViewState } | undefined;
    if (res?.state) {
      latestState = { ...res.state, activeTabId: activeLeetCodeTabId };
    }
    if (!offscreenPort) {
      await waitForOffscreenPort(600);
    }
  })();

  try {
    await creatingOffscreenPromise;
  } finally {
    creatingOffscreenPromise = null;
  }
}

async function sendToOffscreen(msg: ExtensionRuntimeMessage): Promise<unknown> {
  await ensureOffscreenDocument();
  if (offscreenPort) {
    try {
      offscreenPort.postMessage(msg);
      return;
    } catch {
      offscreenPort = null;
    }
  }
  return chrome.runtime.sendMessage(msg);
}

async function checkMicPermission(): Promise<'granted' | 'prompt' | 'denied' | 'unknown'> {
  try {
    await ensureOffscreenDocument();
    const res = (await chrome.runtime.sendMessage({ type: 'CHECK_MIC_PERMISSION' })) as
      | { permission?: 'granted' | 'prompt' | 'denied' | 'unknown' }
      | undefined;
    return res?.permission ?? 'unknown';
  } catch {
    return 'unknown';
  }
}

async function openMicSetupWindow() {
  const setupUrl = chrome.runtime.getURL('mic-setup.html');
  const existing = await chrome.tabs.query({ url: setupUrl });
  if (existing.length > 0 && existing[0].windowId != null) {
    if (existing[0].id != null) {
      await chrome.tabs.update(existing[0].id, { active: true }).catch(() => {});
    }
    await chrome.windows.update(existing[0].windowId, { focused: true });
    return;
  }
  await chrome.windows.create({
    url: setupUrl,
    type: 'popup',
    width: 420,
    height: 360,
    focused: true,
  });
}

async function isTabActive(tabId: number): Promise<boolean> {
  try {
    return (await chrome.tabs.get(tabId)).active;
  } catch {
    return false;
  }
}

async function resolveActiveLeetCodeTabId(): Promise<number | null> {
  if (activeLeetCodeTabId != null) {
    try {
      const tab = await chrome.tabs.get(activeLeetCodeTabId);
      if (tab?.id != null && tab.url?.includes('https://leetcode.com/problems/')) {
        return tab.id;
      }
    } catch {
      activeLeetCodeTabId = null;
    }
  }

  const tabs = await chrome.tabs.query({ url: 'https://leetcode.com/problems/*' });
  if (tabs.length === 0) {
    activeLeetCodeTabId = null;
    return null;
  }
  const active = tabs.find((t) => t.active) ?? tabs[0];
  activeLeetCodeTabId = active?.id ?? null;
  return activeLeetCodeTabId;
}

async function fetchSnapshotFromTab(tabId: number): Promise<EditorSnapshot | null> {
  try {
    const res = (await chrome.tabs.sendMessage(tabId, { type: 'REQUEST_SNAPSHOT' })) as
      | { snapshot?: EditorSnapshot | null }
      | undefined;
    if (res?.snapshot) {
      latestSnapshot = res.snapshot;
      return res.snapshot;
    }
  } catch {
    // Content script may not be mounted yet.
  }
  return latestSnapshot;
}

async function ensureNativeAgent(
  settings: ExtensionSettings
): Promise<{ ok: boolean; notInstalled?: boolean; error?: string }> {
  if (nativeAgentInFlight) {
    return nativeAgentInFlight;
  }

  nativeAgentInFlight = (async () => {
    try {
      const response = (await chrome.runtime.sendNativeMessage(NATIVE_HOST_NAME, {
        action: 'ensure_agent',
        livekitUrl: normalizeLiveKitUrl(settings.livekitUrl),
        livekitApiKey: settings.livekitApiKey.trim(),
        livekitApiSecret: settings.livekitApiSecret.trim(),
        agentName: settings.agentName.trim() || 'ducky',
        assistantName: settings.assistantName.trim() || DEFAULT_ASSISTANT_NAME,
      })) as { ok?: boolean; error?: string } | undefined;

      if (!response?.ok) {
        return {
          ok: false,
          error: response?.error || 'Native mentor agent launcher returned an error.',
        };
      }
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const notInstalled = /not found|forbidden|native messaging/i.test(msg);
      return { ok: false, notInstalled, error: msg };
    } finally {
      nativeAgentInFlight = null;
    }
  })();

  return nativeAgentInFlight;
}

async function startSessionFlow(snapshot?: EditorSnapshot, auto = false) {
  if (snapshot) latestSnapshot = snapshot;
  if (startingFlow || latestState.connected || latestState.connecting) return;
  startingFlow = true;

  let gen = sessionGeneration;
  try {
    await syncStateFromOffscreenIfExists();
    if (latestState.connected || latestState.connecting) return;
    const settings = await loadExtensionSettings();

    if (auto) {
      if (!settings.autoStart || !isSettingsConfigured(settings)) return;
    }

    gen = ++sessionGeneration;
    const displayName = settings.assistantName?.trim() || DEFAULT_ASSISTANT_NAME;
    const micState = await checkMicPermission();
    if (gen !== sessionGeneration) return;

    latestState = { ...latestState, micPermission: micState };
    if (micState !== 'granted') {
      if (micState === 'denied') {
        broadcastState({
          ...latestState,
          connecting: false,
          agentState: 'disconnected',
          error: `Microphone access is blocked in browser settings. Allow microphone for ${displayName} and try again.`,
        });
        if (!auto) {
          pendingStartAfterMic = true;
          await openMicSetupWindow();
        }
        return;
      }
      if (auto && autoMicPromptedOnce) {
        broadcastState({
          ...latestState,
          error: `Microphone permission required to auto-start ${displayName}.`,
        });
        return;
      }
      if (auto) autoMicPromptedOnce = true;
      pendingStartAfterMic = true;
      await openMicSetupWindow();
      return;
    }
    pendingStartAfterMic = false;

    broadcastState({
      ...latestState,
      connecting: true,
      agentState: 'connecting',
      error: null,
    });

    if (settings.tokenMode === 'apiKeys') {
      const native = await ensureNativeAgent(settings);
      if (gen !== sessionGeneration) return;
      if (!native.ok && !native.notInstalled) {
        broadcastState({
          ...latestState,
          connecting: false,
          agentState: 'disconnected',
          error: native.error || `Could not start ${displayName} agent.`,
        });
        return;
      }
    }

    if (gen !== sessionGeneration) return;
    if (!latestSnapshot) {
      const tabId = await resolveActiveLeetCodeTabId();
      if (tabId != null) {
        await fetchSnapshotFromTab(tabId);
      }
    }
    if (gen !== sessionGeneration) return;
    await sendToOffscreen({
      type: 'START_SESSION',
      snapshot: latestSnapshot ?? undefined,
      settings,
    });
  } catch (err) {
    if (gen !== sessionGeneration) return;
    const message = err instanceof Error ? err.message : `Could not start ${DEFAULT_ASSISTANT_NAME} session.`;
    broadcastState({
      ...latestState,
      connected: false,
      connecting: false,
      agentConnected: false,
      agentState: 'disconnected',
      error: message,
    });
  } finally {
    if (gen === sessionGeneration) {
      startingFlow = false;
    }
  }
}

function scheduleLeetCodeCleanupCheck() {
  if (cleanupTimer) clearTimeout(cleanupTimer);
  cleanupTimer = setTimeout(() => {
    cleanupTimer = null;
    void (async () => {
      const problemTabs = await chrome.tabs.query({ url: 'https://leetcode.com/problems/*' });
      if (problemTabs.length === 0) {
        activeLeetCodeTabId = null;
        latestSnapshot = null;
        const hasOffscreen = await syncStateFromOffscreenIfExists();
        if (hasOffscreen && (latestState.connected || latestState.connecting)) {
          await sendToOffscreen({ type: 'STOP_SESSION' }).catch(() => {});
        }
      } else {
        const stillExists = problemTabs.some((t) => t.id === activeLeetCodeTabId);
        if (!stillExists) {
          const next = problemTabs.find((t) => t.active) ?? problemTabs[0];
          activeLeetCodeTabId = next?.id ?? null;
        }
      }
    })();
  }, 2000);
}

chrome.tabs.onRemoved.addListener((tabId) => {
  const wasActive = tabId === activeLeetCodeTabId;
  if (wasActive) activeLeetCodeTabId = null;
  if (wasActive || latestState.connected || latestState.connecting) {
    scheduleLeetCodeCleanupCheck();
  }
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (tabId === activeLeetCodeTabId && changeInfo.url && !changeInfo.url.includes('/problems/')) {
    scheduleLeetCodeCleanupCheck();
  }
});

chrome.tabs.onActivated.addListener(({ tabId }) => {
  void (async () => {
    try {
      const tab = await chrome.tabs.get(tabId);
      if (tab?.url?.includes('https://leetcode.com/problems/')) {
        activeLeetCodeTabId = tabId;
        const snap = await fetchSnapshotFromTab(tabId);
        if (snap && (latestState.connected || latestState.connecting)) {
          await sendToOffscreen({ type: 'EDITOR_SNAPSHOT', snapshot: snap }).catch(() => {});
        }
      }
    } catch {
      // Ignore closed/inaccessible tabs.
    }
  })();
});

chrome.runtime.onInstalled.addListener(() => {
  void syncStateFromOffscreenIfExists();
});

chrome.runtime.onStartup.addListener(() => {
  void syncStateFromOffscreenIfExists();
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name === 'ducky-ui') {
    // Every open tab reconnects when the worker restarts; only the visible one may
    // become the tab the mentor reads from.
    const portTab = port.sender?.tab;
    if (portTab?.id != null && (activeLeetCodeTabId == null || portTab.active)) {
      activeLeetCodeTabId = portTab.id;
    }
    if (cleanupTimer) {
      clearTimeout(cleanupTimer);
      cleanupTimer = null;
    }
    uiPorts.add(port);
    void syncStateFromOffscreenIfExists().then(() => {
      try {
        port.postMessage({ type: 'SESSION_STATE_UPDATE', state: latestState });
      } catch {
        uiPorts.delete(port);
      }
    });
    port.onDisconnect.addListener(() => {
      uiPorts.delete(port);
    });
    port.onMessage.addListener((msg: ExtensionRuntimeMessage) => {
      void handlePortMessage(portTab?.id, msg);
    });
  } else if (port.name === 'ducky-offscreen') {
    offscreenPort = port;
    notifyOffscreenWaiters();
    port.onDisconnect.addListener(() => {
      if (offscreenPort === port) offscreenPort = null;
    });
    port.onMessage.addListener((msg: ExtensionRuntimeMessage) => {
      if (msg.type === 'SESSION_STATE_UPDATE') {
        const isFreshBootIdle =
          startingFlow &&
          !msg.state.connected &&
          !msg.state.connecting &&
          !msg.state.error &&
          msg.state.agentState === 'disconnected';
        if (isFreshBootIdle) return;
        broadcastState(msg.state);
      } else if (msg.type === 'SET_ROTATOR_CURSOR') {
        void safeStorageSet({ [ROTATOR_CURSOR_KEY]: msg.cursor });
      }
    });
  }
});

async function handleSettingsUpdated(msg: Extract<ExtensionRuntimeMessage, { type: 'SETTINGS_UPDATED' }>) {
  const hasOffscreen = await syncStateFromOffscreenIfExists();
  const settings = await loadExtensionSettings();
  const configured = isSettingsConfigured(settings);
  const isActive = latestState.connected || latestState.connecting;

  if (msg.reconnect && isActive) {
    const gen = ++sessionGeneration;
    pendingStartAfterMic = false;
    startingFlow = false;
    if (!configured) {
      if (hasOffscreen) {
        await sendToOffscreen({ type: 'STOP_SESSION' }).catch(() => {});
      }
      return;
    }

    const displayName = settings.assistantName?.trim() || DEFAULT_ASSISTANT_NAME;
    broadcastState({
      ...latestState,
      connected: false,
      connecting: true,
      agentConnected: false,
      agentState: 'connecting',
      error: null,
    });

    try {
      if (settings.tokenMode === 'apiKeys') {
        const native = await ensureNativeAgent(settings);
        if (gen !== sessionGeneration) return;
        if (!native.ok && !native.notInstalled) {
          if (hasOffscreen) {
            await sendToOffscreen({ type: 'STOP_SESSION' }).catch(() => {});
          }
          broadcastState({
            ...latestState,
            connecting: false,
            agentState: 'disconnected',
            error: native.error || `Could not start ${displayName} agent.`,
          });
          return;
        }
      }

      if (!latestSnapshot) {
        const tabId = await resolveActiveLeetCodeTabId();
        if (gen !== sessionGeneration) return;
        if (tabId != null) {
          await fetchSnapshotFromTab(tabId);
        }
      }
      if (gen !== sessionGeneration) return;

      await sendToOffscreen({
        type: 'RESTART_SESSION',
        snapshot: latestSnapshot ?? undefined,
        settings,
      });
    } catch (err) {
      if (gen !== sessionGeneration) return;
      broadcastState({
        ...latestState,
        connected: false,
        connecting: false,
        agentConnected: false,
        agentState: 'disconnected',
        error: err instanceof Error ? err.message : `Could not restart ${displayName} session.`,
      });
    }
    return;
  }

  if (msg.stopIfUnconfigured && !configured && isActive && hasOffscreen) {
    sessionGeneration += 1;
    // The superseded startSessionFlow no longer owns this flag and won't clear it.
    startingFlow = false;
    pendingStartAfterMic = false;
    await sendToOffscreen({ type: 'STOP_SESSION' }).catch(() => {});
    return;
  }

  if (msg.triggerAutoStart) {
    const tabId = await resolveActiveLeetCodeTabId();
    if (tabId != null) {
      if (!latestSnapshot) {
        await fetchSnapshotFromTab(tabId);
      }
      await startSessionFlow(latestSnapshot ?? undefined, true);
    }
  }
}

async function handlePortMessage(tabId: number | undefined, msg: ExtensionRuntimeMessage) {
  if (tabId != null && tabId !== activeLeetCodeTabId) {
    const isPassive = msg.type === 'EDITOR_SNAPSHOT' || msg.type === 'DUCKY_EVENT';
    if (isPassive && activeLeetCodeTabId != null && !(await isTabActive(tabId))) return;
    activeLeetCodeTabId = tabId;
  }
  await handleUiMessage(msg);
}

async function handleUiMessage(msg: ExtensionRuntimeMessage) {
  if (msg.type === 'START_SESSION') {
    await startSessionFlow(msg.snapshot, Boolean(msg.auto));
  } else if (msg.type === 'STOP_SESSION') {
    sessionGeneration += 1;
    startingFlow = false;
    pendingStartAfterMic = false;
    broadcastState({
      ...latestState,
      connected: false,
      connecting: false,
      agentConnected: false,
      agentState: 'disconnected',
      error: null,
    });
    const existing = await getOffscreenContexts().catch(() => []);
    if (existing.length > 0) {
      await sendToOffscreen(msg).catch(() => {});
    }
  } else if (
    msg.type === 'TOGGLE_MIC' ||
    msg.type === 'ROTATE_KEY' ||
    msg.type === 'SEND_CHAT' ||
    msg.type === 'DUCKY_EVENT'
  ) {
    await syncStateFromOffscreenIfExists();
    if (latestState.connected || latestState.connecting) {
      await sendToOffscreen(msg).catch(() => {});
    }
  } else if (msg.type === 'EDITOR_SNAPSHOT') {
    latestSnapshot = msg.snapshot;
    await syncStateFromOffscreenIfExists();
    if (latestState.connected || latestState.connecting) {
      await sendToOffscreen(msg).catch(() => {});
    }
  } else if (msg.type === 'OPEN_MIC_SETUP') {
    await openMicSetupWindow();
  } else if (msg.type === 'SETTINGS_UPDATED') {
    await handleSettingsUpdated(msg);
  }
}

chrome.runtime.onMessage.addListener(
  (msg: ExtensionRuntimeMessage, sender, sendResponse): boolean | undefined => {
    if (
      sender.tab?.id != null &&
      sender.tab.url?.startsWith('https://leetcode.com') &&
      (activeLeetCodeTabId == null || sender.tab.active)
    ) {
      activeLeetCodeTabId = sender.tab.id;
    }

    if (msg.type === 'GET_STATE') {
      void syncStateFromOffscreenIfExists().then(() => {
        sendResponse({ state: latestState });
      });
      return true;
    }

    if (msg.type === 'GET_SETTINGS') {
      void loadExtensionSettings().then((settings) => sendResponse({ settings }));
      return true;
    }

    if (msg.type === 'GET_ROTATOR_CURSOR') {
      void safeStorageGet<number>(ROTATOR_CURSOR_KEY).then((cursor) =>
        sendResponse({ cursor: typeof cursor === 'number' ? cursor : -1 })
      );
      return true;
    }

    if (msg.type === 'SET_ROTATOR_CURSOR') {
      void safeStorageSet({ [ROTATOR_CURSOR_KEY]: msg.cursor });
      return false;
    }

    if (msg.type === 'ENSURE_NATIVE_AGENT') {
      void ensureNativeAgent(msg.settings).then((res) => sendResponse(res));
      return true;
    }

    if (msg.type === 'SESSION_STATE_UPDATE') {
      const isFreshBootIdle =
        startingFlow &&
        !msg.state.connected &&
        !msg.state.connecting &&
        !msg.state.error &&
        msg.state.agentState === 'disconnected';
      if (isFreshBootIdle) return false;
      broadcastState(msg.state);
      return false;
    }

    if (msg.type === 'MIC_PERMISSION_GRANTED') {
      latestState = { ...latestState, micPermission: 'granted', error: null };
      broadcastState(latestState);
      if (pendingStartAfterMic) {
        pendingStartAfterMic = false;
        void startSessionFlow(latestSnapshot ?? undefined, false);
      }
      return false;
    }

    if (msg.type === 'SETTINGS_UPDATED') {
      void handleSettingsUpdated(msg).then(
        () => sendResponse({ ok: true }),
        (err) =>
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          })
      );
      return true;
    }

    if (msg.type === 'EDITOR_RPC_REQUEST') {
      void (async () => {
        const targetTabId = await resolveActiveLeetCodeTabId();
        if (targetTabId == null) {
          sendResponse({
            type: 'EDITOR_RPC_RESPONSE',
            requestId: msg.requestId,
            ok: false,
            error: 'No active LeetCode tab connected',
          });
          return;
        }
        try {
          const res = await chrome.tabs.sendMessage(targetTabId, msg);
          sendResponse(res);
        } catch (err) {
          sendResponse({
            type: 'EDITOR_RPC_RESPONSE',
            requestId: msg.requestId,
            ok: false,
            error: err instanceof Error ? err.message : 'LeetCode editor unavailable',
          });
        }
      })();
      return true;
    }

    if (msg.type === 'TOGGLE_WIDGET_DRAWER') {
      void (async () => {
        const targetTabId = await resolveActiveLeetCodeTabId();
        if (targetTabId != null) {
          await chrome.tabs.sendMessage(targetTabId, msg).catch(() => {});
        }
      })();
      return false;
    }

    if (
      msg.type === 'START_SESSION' ||
      msg.type === 'STOP_SESSION' ||
      msg.type === 'TOGGLE_MIC' ||
      msg.type === 'ROTATE_KEY' ||
      msg.type === 'SEND_CHAT' ||
      msg.type === 'EDITOR_SNAPSHOT' ||
      msg.type === 'DUCKY_EVENT' ||
      msg.type === 'OPEN_MIC_SETUP'
    ) {
      void handleUiMessage(msg);
      return false;
    }

    return false;
  }
);
