import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { parseLeetCodeSlug } from '../shared/leetcode-parser';
import {
  isExtensionContextValid,
  loadExtensionSettings,
  safeSubscribeStorageChanges,
} from '../shared/storage';
import {
  CONTENT_BRIDGE_SOURCE,
  DEFAULT_SETTINGS,
  INITIAL_SESSION_STATE,
  PAGE_BRIDGE_SOURCE,
  SETTINGS_STORAGE_KEY,
  isSettingsConfigured,
  type ContentToPageMessage,
  type EditorSnapshot,
  type ExtensionRuntimeMessage,
  type ExtensionSettings,
  type Highlight,
  type PageToContentMessage,
  type SessionViewState,
  type Suggestion,
} from '../shared/types';
import { FloatingWidget } from './FloatingWidget';
import { usePageTheme } from './use-page-theme';
import widgetCss from 'virtual:ui.css';

function postToPage(msg: ContentToPageMessage) {
  window.postMessage(msg, '*');
}

function DuckyContentRoot() {
  const dark = usePageTheme();
  const [visible, setVisible] = useState(() => Boolean(parseLeetCodeSlug(window.location.pathname)));
  const [expanded, setExpanded] = useState(false);
  const [session, setSession] = useState<SessionViewState>(INITIAL_SESSION_STATE);
  const [settings, setSettings] = useState<ExtensionSettings>(DEFAULT_SETTINGS);
  const [snapshot, setSnapshot] = useState<EditorSnapshot | null>(null);
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  const [highlight, setHighlight] = useState<Highlight | null>(null);
  const [contextInvalidated, setContextInvalidated] = useState(() => !isExtensionContextValid());

  const portRef = useRef<chrome.runtime.Port | null>(null);
  const snapshotRef = useRef<EditorSnapshot | null>(null);
  const settingsRef = useRef<ExtensionSettings>(DEFAULT_SETTINGS);
  const settingsLoadedRef = useRef(false);
  const autoStartedOnPageRef = useRef(false);

  snapshotRef.current = snapshot;
  settingsRef.current = settings;

  const sendRuntime = useCallback((msg: ExtensionRuntimeMessage) => {
    if (!isExtensionContextValid()) {
      setContextInvalidated(true);
      return;
    }
    if (portRef.current) {
      try {
        portRef.current.postMessage(msg);
        return;
      } catch {
        portRef.current = null;
      }
    }
    try {
      void chrome.runtime.sendMessage(msg).catch(() => {
        if (!isExtensionContextValid()) {
          setContextInvalidated(true);
        }
      });
    } catch {
      if (!isExtensionContextValid()) {
        setContextInvalidated(true);
      }
    }
  }, []);

  const maybeAutoStart = useCallback(
    (snap: EditorSnapshot | null) => {
      if (autoStartedOnPageRef.current) return;
      if (!settingsLoadedRef.current || !snap) return;
      if (!settingsRef.current.autoStart || !isSettingsConfigured(settingsRef.current)) return;
      autoStartedOnPageRef.current = true;
      sendRuntime({ type: 'START_SESSION', snapshot: snap, auto: true });
    },
    [sendRuntime]
  );

  // Load settings & subscribe to live updates (e.g. from toolbar popup)
  useEffect(() => {
    if (!isExtensionContextValid()) {
      setContextInvalidated(true);
      return;
    }
    void loadExtensionSettings().then((merged) => {
      settingsLoadedRef.current = true;
      settingsRef.current = merged;
      setSettings(merged);
      if (snapshotRef.current) {
        maybeAutoStart(snapshotRef.current);
      }
    });

    return safeSubscribeStorageChanges((changes, areaName) => {
      if (areaName !== 'local' || !changes[SETTINGS_STORAGE_KEY]) return;
      const merged: ExtensionSettings = {
        ...DEFAULT_SETTINGS,
        ...(changes[SETTINGS_STORAGE_KEY].newValue as Partial<ExtensionSettings> | undefined),
      };
      settingsLoadedRef.current = true;
      settingsRef.current = merged;
      setSettings(merged);
    });
  }, [maybeAutoStart]);

  // Maintain persistent port with background service worker
  useEffect(() => {
    let disposed = false;
    let reconnectTimer: number | null = null;

    const connect = () => {
      if (disposed) return;
      if (!isExtensionContextValid()) {
        setContextInvalidated(true);
        return;
      }
      try {
        const port = chrome.runtime.connect({ name: 'ducky-ui' });
        portRef.current = port;
        setContextInvalidated(false);
        port.onMessage.addListener((msg: ExtensionRuntimeMessage) => {
          if (msg.type === 'SESSION_STATE_UPDATE') {
            setSession(msg.state);
          }
        });
        port.onDisconnect.addListener(() => {
          if (portRef.current === port) portRef.current = null;
          if (!disposed) {
            if (!isExtensionContextValid()) {
              setContextInvalidated(true);
              return;
            }
            reconnectTimer = window.setTimeout(connect, 1000);
          }
        });
        if (snapshotRef.current) {
          port.postMessage({ type: 'EDITOR_SNAPSHOT', snapshot: snapshotRef.current });
        }
      } catch {
        if (!isExtensionContextValid()) {
          setContextInvalidated(true);
          return;
        }
        if (!disposed) {
          reconnectTimer = window.setTimeout(connect, 1500);
        }
      }
    };

    connect();
    return () => {
      disposed = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      portRef.current?.disconnect();
    };
  }, []);

  // Listen to MAIN-world page-bridge messages & forward RPC requests
  useEffect(() => {
    const pendingRpc = new Map<
      string,
      {
        resolve: (res: { ok: boolean; result?: string; error?: string }) => void;
        timer: number;
      }
    >();

    const onWindowMessage = (ev: MessageEvent) => {
      if (ev.source !== window || !ev.data || typeof ev.data !== 'object') return;
      const msg = ev.data as PageToContentMessage;
      if (msg.source !== PAGE_BRIDGE_SOURCE) return;

      if (msg.type === 'EDITOR_SNAPSHOT') {
        setVisible(true);
        setSnapshot(msg.snapshot);
        snapshotRef.current = msg.snapshot;
        sendRuntime({ type: 'EDITOR_SNAPSHOT', snapshot: msg.snapshot });
        maybeAutoStart(msg.snapshot);
      } else if (msg.type === 'PROBLEM_OPENED') {
        setVisible(true);
        setSnapshot(msg.snapshot);
        snapshotRef.current = msg.snapshot;
        setSuggestion(null);
        setHighlight(null);
        sendRuntime({ type: 'EDITOR_SNAPSHOT', snapshot: msg.snapshot });
        sendRuntime({
          type: 'DUCKY_EVENT',
          event: {
            type: 'problem_opened',
            problemId: msg.snapshot.problemId,
            title: msg.snapshot.title,
            difficulty: msg.snapshot.difficulty,
            statement: msg.snapshot.statement,
            language: msg.snapshot.language,
            url: msg.snapshot.url,
          },
        });
        maybeAutoStart(msg.snapshot);
      } else if (msg.type === 'TESTS_RUN') {
        sendRuntime({
          type: 'DUCKY_EVENT',
          event: {
            type: 'tests_run',
            problemId: msg.problemId,
            run: msg.run,
          },
        });
      } else if (msg.type === 'SUGGESTION_ACCEPTED') {
        sendRuntime({
          type: 'DUCKY_EVENT',
          event: { type: 'suggestion_accepted', code: msg.code },
        });
      } else if (msg.type === 'SUGGESTION_STATE') {
        setSuggestion(msg.suggestion);
        setHighlight(msg.highlight);
      } else if (msg.type === 'RPC_RESULT') {
        const pending = pendingRpc.get(msg.requestId);
        if (pending) {
          pendingRpc.delete(msg.requestId);
          window.clearTimeout(pending.timer);
          pending.resolve({ ok: msg.ok, result: msg.result, error: msg.error });
        }
      }
    };

    const onRuntimeMessage = (
      msg: ExtensionRuntimeMessage,
      _sender: chrome.runtime.MessageSender,
      sendResponse: (res?: unknown) => void
    ): boolean | undefined => {
      if (msg.type === 'TOGGLE_WIDGET_DRAWER') {
        setVisible(Boolean(parseLeetCodeSlug(window.location.pathname)));
        setExpanded((v) => !v);
        sendResponse({ ok: true });
        return false;
      }

      if (msg.type === 'REQUEST_SNAPSHOT') {
        postToPage({ source: CONTENT_BRIDGE_SOURCE, type: 'REQUEST_STATE' });
        sendResponse({ snapshot: snapshotRef.current });
        return false;
      }

      if (msg.type === 'EDITOR_RPC_REQUEST') {
        const timer = window.setTimeout(() => {
          pendingRpc.delete(msg.requestId);
          sendResponse({
            type: 'EDITOR_RPC_RESPONSE',
            requestId: msg.requestId,
            ok: false,
            error: 'Timed out waiting for LeetCode editor bridge',
          });
        }, msg.method === 'ducky.runTests' ? 23000 : 7500);

        pendingRpc.set(msg.requestId, {
          timer,
          resolve: (res) => {
            window.clearTimeout(timer);
            sendResponse({
              type: 'EDITOR_RPC_RESPONSE',
              requestId: msg.requestId,
              ...res,
            });
          },
        });

        postToPage({
          source: CONTENT_BRIDGE_SOURCE,
          type: 'RPC_CALL',
          requestId: msg.requestId,
          method: msg.method,
          payload: msg.payload,
        });
        return true;
      }

      return false;
    };

    window.addEventListener('message', onWindowMessage);
    if (isExtensionContextValid()) {
      try {
        chrome.runtime.onMessage.addListener(onRuntimeMessage);
      } catch {
        setContextInvalidated(true);
      }
    }

    let lastPath = window.location.pathname;
    const routeCheck = window.setInterval(() => {
      if (window.location.pathname !== lastPath) {
        lastPath = window.location.pathname;
        const onProblem = Boolean(parseLeetCodeSlug(lastPath));
        setVisible(onProblem);
        if (onProblem) {
          postToPage({ source: CONTENT_BRIDGE_SOURCE, type: 'REQUEST_STATE' });
        } else {
          autoStartedOnPageRef.current = false;
        }
      }
    }, 600);

    postToPage({ source: CONTENT_BRIDGE_SOURCE, type: 'REQUEST_STATE' });

    return () => {
      window.removeEventListener('message', onWindowMessage);
      try {
        chrome.runtime?.onMessage?.removeListener(onRuntimeMessage);
      } catch {
        // Ignore invalidated extension context.
      }
      window.clearInterval(routeCheck);
      for (const pending of pendingRpc.values()) {
        window.clearTimeout(pending.timer);
      }
      pendingRpc.clear();
    };
  }, [sendRuntime, maybeAutoStart]);

  if (!visible) return null;

  return (
    <FloatingWidget
      session={session}
      settings={settings}
      snapshot={snapshot}
      suggestion={suggestion}
      highlight={highlight}
      dark={dark}
      expanded={expanded}
      contextInvalidated={contextInvalidated}
      onExpandedChange={setExpanded}
      onStart={() => sendRuntime({ type: 'START_SESSION', snapshot: snapshot ?? undefined })}
      onStop={() => sendRuntime({ type: 'STOP_SESSION', manual: true })}
      onToggleMic={() => sendRuntime({ type: 'TOGGLE_MIC' })}
      onRotateKey={() => sendRuntime({ type: 'ROTATE_KEY' })}
      onSendChat={(text) => sendRuntime({ type: 'SEND_CHAT', text })}
      onAcceptSuggestion={() =>
        postToPage({ source: CONTENT_BRIDGE_SOURCE, type: 'ACCEPT_SUGGESTION' })
      }
      onDismissSuggestion={() =>
        postToPage({ source: CONTENT_BRIDGE_SOURCE, type: 'DISMISS_SUGGESTION' })
      }
      onOpenMicSetup={() => sendRuntime({ type: 'OPEN_MIC_SETUP' })}
      onSettingsSaved={(next) => {
        setSettings(next);
        settingsRef.current = next;
        const configured = isSettingsConfigured(next);
        sendRuntime({
          type: 'SETTINGS_UPDATED',
          reconnect: configured && (session.connected || session.connecting),
          stopIfUnconfigured: !configured && (session.connected || session.connecting),
          triggerAutoStart:
            !session.connected && !session.connecting && next.autoStart && configured,
        });
      }}
    />
  );
}

function mountWidget() {
  if (document.getElementById('ducky-leetcode-extension-host')) return;
  const host = document.createElement('div');
  host.id = 'ducky-leetcode-extension-host';
  const shadow = host.attachShadow({ mode: 'open' });

  const style = document.createElement('style');
  style.textContent = `:host { all: initial; }\n${widgetCss}`;
  shadow.appendChild(style);

  const container = document.createElement('div');
  shadow.appendChild(container);
  document.documentElement.appendChild(host);

  createRoot(container).render(<DuckyContentRoot />);
}

mountWidget();
