import React, { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  MessageSquare,
  Mic,
  MicOff,
  PhoneOff,
  RefreshCw,
  Send,
  Settings,
  X,
} from 'lucide-react';
import { maskApiKey, parseApiKeys } from '../shared/key-rotator';
import { safeStorageGet, safeStorageSet, saveExtensionSettings } from '../shared/storage';
import {
  DEFAULT_ASSISTANT_NAME,
  DEFAULT_GEMINI_MODEL,
  DEFAULT_GEMINI_VOICE,
  DEFAULT_SETTINGS,
  isSettingsConfigured,
  type EditorSnapshot,
  type ExtensionSettings,
  type Highlight,
  type SessionViewState,
  type Suggestion,
} from '../shared/types';
import { Mascot } from './Mascot';

const POSITION_KEY = 'ducky.position.v1';

interface Position {
  right: number;
  bottom: number;
}

const DEFAULT_POS: Position = { right: 24, bottom: 24 };

const STATE_LABEL: Record<string, string> = {
  disconnected: 'Offline',
  connecting: 'Joining…',
  initializing: 'Waking up…',
  listening: 'Listening',
  thinking: 'Thinking…',
  speaking: 'Speaking',
  idle: 'Listening',
};

interface FloatingWidgetProps {
  session: SessionViewState;
  settings: ExtensionSettings;
  snapshot: EditorSnapshot | null;
  suggestion: Suggestion | null;
  highlight: Highlight | null;
  expanded: boolean;
  contextInvalidated?: boolean;
  onExpandedChange: (next: boolean) => void;
  onStart: () => void;
  onStop: () => void;
  onToggleMic: () => void;
  onRotateKey: () => void;
  onSendChat: (text: string) => void;
  onAcceptSuggestion: () => void;
  onDismissSuggestion: () => void;
  onOpenMicSetup: () => void;
  onSettingsSaved: (next: ExtensionSettings) => void;
}

function clampPosition(pos: Position): Position {
  const maxRight = Math.max(12, window.innerWidth - 110);
  const maxBottom = Math.max(12, window.innerHeight - 110);
  return {
    right: Math.min(Math.max(12, pos.right), maxRight),
    bottom: Math.min(Math.max(12, pos.bottom), maxBottom),
  };
}

export function FloatingWidget({
  session,
  settings: externalSettings,
  snapshot,
  suggestion,
  highlight,
  expanded,
  contextInvalidated = false,
  onExpandedChange,
  onStart,
  onStop,
  onToggleMic,
  onRotateKey,
  onSendChat,
  onAcceptSuggestion,
  onDismissSuggestion,
  onOpenMicSetup,
  onSettingsSaved,
}: FloatingWidgetProps) {
  const [position, setPosition] = useState<Position>(DEFAULT_POS);
  const [viewport, setViewport] = useState(() => ({
    w: window.innerWidth,
    h: window.innerHeight,
  }));
  const [panelMounted, setPanelMounted] = useState(expanded);
  const [panelClosing, setPanelClosing] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showSecret, setShowSecret] = useState(false);
  const [showChatInput, setShowChatInput] = useState(false);
  const [chatDraft, setChatDraft] = useState('');
  const [draftSettings, setDraftSettings] = useState<ExtensionSettings>(externalSettings);
  const [savedNotice, setSavedNotice] = useState(false);

  const transcriptRef = useRef<HTMLDivElement | null>(null);
  const savedTimerRef = useRef<number | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const latestDragPosRef = useRef<Position>(DEFAULT_POS);
  const dragRef = useRef<{
    startX: number;
    startY: number;
    origRight: number;
    origBottom: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    if (!showSettings) {
      setDraftSettings(externalSettings);
    }
  }, [externalSettings, showSettings]);

  useEffect(() => {
    void safeStorageGet<Position>(POSITION_KEY).then((saved) => {
      if (saved && typeof saved.right === 'number' && typeof saved.bottom === 'number') {
        const clamped = clampPosition(saved);
        latestDragPosRef.current = clamped;
        setPosition(clamped);
      }
    });
  }, []);

  useEffect(() => {
    const onResize = () => {
      setViewport({ w: window.innerWidth, h: window.innerHeight });
      setPosition((p) => clampPosition(p));
    };
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      dragCleanupRef.current?.();
      if (savedTimerRef.current !== null) {
        window.clearTimeout(savedTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (expanded) {
      setPanelClosing(false);
      setPanelMounted(true);
      return;
    }
    if (!panelMounted) return;
    setPanelClosing(true);
    const timer = window.setTimeout(() => {
      setPanelMounted(false);
      setPanelClosing(false);
    }, 160);
    return () => window.clearTimeout(timer);
  }, [expanded, panelMounted]);

  useEffect(() => {
    const el = transcriptRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [session.messages, session.agentState, expanded, showSettings]);

  const startDrag = (e: React.PointerEvent, isLauncher: boolean) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button, input, select, textarea, label')) {
      if (!isLauncher) return;
    }
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origRight: position.right,
      origBottom: position.bottom,
      moved: false,
    };
    latestDragPosRef.current = position;

    const onMove = (ev: PointerEvent) => {
      if (!dragRef.current) return;
      const dx = ev.clientX - dragRef.current.startX;
      const dy = ev.clientY - dragRef.current.startY;
      if (Math.hypot(dx, dy) > 5) {
        dragRef.current.moved = true;
      }
      if (dragRef.current.moved) {
        const next = clampPosition({
          right: dragRef.current.origRight - dx,
          bottom: dragRef.current.origBottom - dy,
        });
        latestDragPosRef.current = next;
        setPosition(next);
      }
    };

    const cleanupDrag = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (dragCleanupRef.current === cleanupDrag) {
        dragCleanupRef.current = null;
      }
    };

    const onUp = () => {
      cleanupDrag();
      const drag = dragRef.current;
      dragRef.current = null;
      if (!drag) return;
      if (drag.moved) {
        void safeStorageSet({ [POSITION_KEY]: latestDragPosRef.current });
      } else if (isLauncher) {
        onExpandedChange(!expanded);
      }
    };

    dragCleanupRef.current?.();
    dragCleanupRef.current = cleanupDrag;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned: ExtensionSettings = {
      ...DEFAULT_SETTINGS,
      ...draftSettings,
      assistantName: draftSettings.assistantName.trim() || DEFAULT_ASSISTANT_NAME,
      geminiApiKeys: draftSettings.geminiApiKeys.trim(),
      geminiModel: draftSettings.geminiModel.trim() || DEFAULT_GEMINI_MODEL,
      geminiVoice: draftSettings.geminiVoice.trim() || DEFAULT_GEMINI_VOICE,
      livekitUrl: draftSettings.livekitUrl.trim(),
      livekitApiKey: draftSettings.livekitApiKey.trim(),
      livekitApiSecret: draftSettings.livekitApiSecret.trim(),
      tokenEndpoint: draftSettings.tokenEndpoint.trim() || DEFAULT_SETTINGS.tokenEndpoint,
      tokenServerId: draftSettings.tokenServerId.trim(),
      directUrl: draftSettings.directUrl.trim(),
      directToken: draftSettings.directToken.trim(),
      agentName: draftSettings.agentName.trim() || 'ducky',
    };
    await saveExtensionSettings(cleaned);
    onSettingsSaved(cleaned);
    setSavedNotice(true);
    if (savedTimerRef.current !== null) {
      window.clearTimeout(savedTimerRef.current);
    }
    savedTimerRef.current = window.setTimeout(() => {
      savedTimerRef.current = null;
      setSavedNotice(false);
      setShowSettings(false);
    }, 550);
  };

  const resetPosition = async () => {
    latestDragPosRef.current = DEFAULT_POS;
    setPosition(DEFAULT_POS);
    await safeStorageSet({ [POSITION_KEY]: DEFAULT_POS });
  };

  const handleChatSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatDraft.trim()) return;
    onSendChat(chatDraft);
    setChatDraft('');
  };

  const panelWidth = Math.min(368, viewport.w - 24);
  const panelRight = Math.min(
    Math.max(12, position.right),
    Math.max(12, viewport.w - panelWidth - 12)
  );
  const openBelow = position.bottom > viewport.h * 0.62;
  const panelStyle: React.CSSProperties = openBelow
    ? {
        right: `${panelRight}px`,
        top: `${Math.max(12, viewport.h - position.bottom + 14)}px`,
        maxHeight: `${Math.max(240, position.bottom - 28)}px`,
        transformOrigin: 'top right',
      }
    : {
        right: `${panelRight}px`,
        bottom: `${Math.min(viewport.h - 100, position.bottom + 94)}px`,
        maxHeight: `${Math.max(240, viewport.h - position.bottom - 108)}px`,
        transformOrigin: 'bottom right',
      };

  const diffClass = snapshot?.difficulty?.toLowerCase() ?? '';
  const lastRun = snapshot?.lastRun ?? null;
  const isPass =
    Boolean(lastRun) &&
    !lastRun?.fatalError &&
    (lastRun?.total ?? 0) > 0 &&
    lastRun?.passed === lastRun?.total;
  const configured = isSettingsConfigured(externalSettings);
  const displayName = externalSettings.assistantName?.trim() || DEFAULT_ASSISTANT_NAME;

  return (
    <div
      className="ducky-root"
      style={{ right: `${position.right}px`, bottom: `${position.bottom}px` }}
      onKeyDown={(e) => e.stopPropagation()}
      onKeyUp={(e) => e.stopPropagation()}
      onKeyPress={(e) => e.stopPropagation()}
    >
      {panelMounted && (
        <section
          className={`ducky-panel ${panelClosing ? 'closing' : ''}`}
          style={panelStyle}
          aria-label={`${displayName} LeetCode Mentor`}
        >
          <header className="ducky-header" onPointerDown={(e) => startDrag(e, false)}>
            <Mascot size={30} agentState={session.agentState} />
            <div className="ducky-header-title">
              <span className="ducky-name">{displayName}</span>
              <span className="ducky-state-label">
                {(session.connected || session.connecting) && (
                  <span className={`ducky-status-dot ${session.agentState}`} />
                )}
                {STATE_LABEL[session.agentState] ?? session.agentState}
              </span>
            </div>

            {(session.connected || session.connecting) && (
              <div
                className={`ducky-viz ${
                  session.agentState === 'speaking'
                    ? ''
                    : session.agentState === 'thinking' ||
                        session.agentState === 'connecting' ||
                        session.agentState === 'initializing'
                      ? 'thinking'
                      : 'wave'
                }`}
                aria-hidden="true"
              >
                {session.audioLevels.map((lvl, idx) => (
                  <span
                    key={idx}
                    className="ducky-viz-bar"
                    style={
                      session.agentState === 'speaking'
                        ? { height: `${Math.round(4 + lvl * 14)}px` }
                        : undefined
                    }
                  />
                ))}
              </div>
            )}

            <button
              type="button"
              className={`ducky-icon-btn ${showSettings ? 'active' : ''}`}
              title="API & Extension Settings"
              onClick={() => setShowSettings((s) => !s)}
            >
              <Settings size={15} />
            </button>
            <button
              type="button"
              className="ducky-icon-btn"
              title="Minimize"
              onClick={() => onExpandedChange(false)}
            >
              <ChevronDown size={17} />
            </button>
          </header>

          {(session.connecting ||
            session.agentState === 'initializing' ||
            session.agentState === 'thinking') && <div className="ducky-activity-bar" />}

          {/* Detected LeetCode Problem Strip */}
          <div className="ducky-context">
            <span className="ducky-problem-title" title={snapshot?.title}>
              {snapshot?.title || 'Waiting for LeetCode problem…'}
            </span>
            {session.activeKeyInfo && (
              <button
                type="button"
                className="ducky-key-pill"
                disabled={session.connecting || session.activeKeyInfo.total <= 1}
                title={
                  session.activeKeyInfo.total > 1
                    ? `Active ${session.activeKeyInfo.provider === 'livekit' ? 'LiveKit' : `Gemini key ${session.activeKeyInfo.masked}`} (${session.activeKeyInfo.strategy}) — click to rotate`
                    : `Active ${session.activeKeyInfo.provider === 'livekit' ? 'LiveKit' : `Gemini key ${session.activeKeyInfo.masked}`}`
                }
                onClick={onRotateKey}
              >
                <RefreshCw size={10} />
                {session.activeKeyInfo.provider === 'livekit' ? 'LiveKit' : 'Gemini'}{' '}
                {session.activeKeyInfo.index}/{session.activeKeyInfo.total}
              </button>
            )}
            {snapshot?.difficulty && (
              <span className={`ducky-badge ${diffClass}`}>{snapshot.difficulty}</span>
            )}
            {snapshot?.language && <span className="ducky-badge">{snapshot.language}</span>}
          </div>

          {lastRun && (
            <div className={`ducky-run-strip ${isPass ? 'pass' : 'fail'}`}>
              <span>
                {lastRun.fatalError
                  ? `${lastRun.status || 'Error'}: ${lastRun.fatalError.slice(0, 60)}`
                  : `${lastRun.status ? `${lastRun.status} · ` : ''}${lastRun.passed}/${lastRun.total} tests passed`}
              </span>
            </div>
          )}

          {suggestion && (
            <div className="ducky-suggestion-bar">
              <span className="ducky-suggestion-code" title={suggestion.code}>
                L{suggestion.line}: {suggestion.code}
              </span>
              <button type="button" className="ducky-mini-btn gold" onClick={onAcceptSuggestion}>
                Tab · Accept
              </button>
              <button
                type="button"
                className="ducky-mini-btn"
                onClick={onDismissSuggestion}
                aria-label="Dismiss suggestion"
              >
                <X size={12} />
              </button>
            </div>
          )}

          {!suggestion && highlight && (
            <div className="ducky-suggestion-bar">
              <span className="ducky-suggestion-code">
                L{highlight.line}: {highlight.note || 'Check this line'}
              </span>
            </div>
          )}

          {/* Main Content Area */}
          <div className="ducky-body">
            {showSettings ? (
              <form className="ducky-settings" onSubmit={(e) => void saveSettings(e)}>
                <div className="ducky-field">
                  <label htmlFor="ducky-display-name">Mentor Display Name</label>
                  <input
                    id="ducky-display-name"
                    type="text"
                    value={draftSettings.assistantName}
                    onChange={(e) =>
                      setDraftSettings((s) => ({ ...s, assistantName: e.target.value }))
                    }
                    placeholder={DEFAULT_ASSISTANT_NAME}
                  />
                </div>

                <div className="ducky-field">
                  <label>API Provider Mode</label>
                  <div className="ducky-mode-tabs" role="tablist" aria-label="API Provider Mode">
                    <button
                      type="button"
                      className={`ducky-mode-tab ${draftSettings.tokenMode === 'geminiLive' ? 'active' : ''}`}
                      onClick={() => setDraftSettings((s) => ({ ...s, tokenMode: 'geminiLive' }))}
                    >
                      Gemini
                    </button>
                    <button
                      type="button"
                      className={`ducky-mode-tab ${draftSettings.tokenMode === 'hybrid' ? 'active' : ''}`}
                      onClick={() => setDraftSettings((s) => ({ ...s, tokenMode: 'hybrid' }))}
                    >
                      Hybrid
                    </button>
                    <button
                      type="button"
                      className={`ducky-mode-tab ${draftSettings.tokenMode === 'apiKeys' ? 'active' : ''}`}
                      onClick={() => setDraftSettings((s) => ({ ...s, tokenMode: 'apiKeys' }))}
                    >
                      LiveKit
                    </button>
                    <button
                      type="button"
                      className={`ducky-mode-tab ${
                        draftSettings.tokenMode === 'endpoint' ||
                        draftSettings.tokenMode === 'sandbox' ||
                        draftSettings.tokenMode === 'direct'
                          ? 'active'
                          : ''
                      }`}
                      onClick={() =>
                        setDraftSettings((s) => ({
                          ...s,
                          tokenMode:
                            s.tokenMode === 'endpoint' ||
                            s.tokenMode === 'sandbox' ||
                            s.tokenMode === 'direct'
                              ? s.tokenMode
                              : 'endpoint',
                        }))
                      }
                    >
                      Other
                    </button>
                  </div>
                </div>

                {(draftSettings.tokenMode === 'endpoint' ||
                  draftSettings.tokenMode === 'sandbox' ||
                  draftSettings.tokenMode === 'direct') && (
                  <div className="ducky-field">
                    <label htmlFor="ducky-mode">LiveKit Connection Method</label>
                    <select
                      id="ducky-mode"
                      value={draftSettings.tokenMode}
                      onChange={(e) =>
                        setDraftSettings((s) => ({
                          ...s,
                          tokenMode: e.target.value as ExtensionSettings['tokenMode'],
                        }))
                      }
                    >
                      <option value="endpoint">Local Token Endpoint (web/api/token)</option>
                      <option value="sandbox">LiveKit Cloud Sandbox ID</option>
                      <option value="direct">Direct Room URL + Token</option>
                    </select>
                  </div>
                )}

                {draftSettings.tokenMode === 'apiKeys' && (
                  <button
                    type="button"
                    className="ducky-quick-switch"
                    onClick={() => setDraftSettings((s) => ({ ...s, tokenMode: 'hybrid' }))}
                  >
                    + Add Gemini Live API Keys (Enable Hybrid Rotator)
                  </button>
                )}

                {draftSettings.tokenMode === 'hybrid' && (
                  <div className="ducky-field">
                    <label htmlFor="ducky-hybrid-strategy">Cross-Provider Rotation</label>
                    <select
                      id="ducky-hybrid-strategy"
                      value={draftSettings.hybridStrategy}
                      onChange={(e) =>
                        setDraftSettings((s) => ({
                          ...s,
                          hybridStrategy: e.target
                            .value as ExtensionSettings['hybridStrategy'],
                        }))
                      }
                    >
                      <option value="gemini-then-livekit">Gemini Keys → LiveKit Fallback</option>
                      <option value="round-robin-all">Round-Robin All (Gemini + LiveKit)</option>
                    </select>
                  </div>
                )}

                {(draftSettings.tokenMode === 'geminiLive' ||
                  draftSettings.tokenMode === 'hybrid') && (
                  <>
                    <div className="ducky-field">
                      <div className="ducky-label-row">
                        <label htmlFor="ducky-gemini-keys">
                          Gemini API Keys (comma or line separated)
                        </label>
                        <span className="ducky-key-count">
                          {parseApiKeys(draftSettings.geminiApiKeys).length} slot
                          {parseApiKeys(draftSettings.geminiApiKeys).length === 1 ? '' : 's'}
                        </span>
                      </div>
                      <textarea
                        id="ducky-gemini-keys"
                        value={draftSettings.geminiApiKeys}
                        onChange={(e) =>
                          setDraftSettings((s) => ({ ...s, geminiApiKeys: e.target.value }))
                        }
                        placeholder={'AIzaSy..., AIzaSy...\n(or one per line)'}
                        spellCheck={false}
                      />
                      {parseApiKeys(draftSettings.geminiApiKeys).length > 0 && (
                        <div className="ducky-slot-list">
                          {parseApiKeys(draftSettings.geminiApiKeys).map((k, idx) => (
                            <span key={`${k}-${idx}`} className="ducky-slot-chip">
                              #{idx + 1} {maskApiKey(k)}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="ducky-field-row">
                      <div className="ducky-field">
                        <label htmlFor="ducky-rotation">Key Rotator</label>
                        <select
                          id="ducky-rotation"
                          value={draftSettings.geminiRotationStrategy}
                          onChange={(e) =>
                            setDraftSettings((s) => ({
                              ...s,
                              geminiRotationStrategy: e.target
                                .value as ExtensionSettings['geminiRotationStrategy'],
                            }))
                          }
                        >
                          <option value="round-robin">Round-Robin</option>
                          <option value="failover">Failover on 429</option>
                        </select>
                      </div>
                      <div className="ducky-field">
                        <label htmlFor="ducky-voice">Voice</label>
                        <select
                          id="ducky-voice"
                          value={draftSettings.geminiVoice}
                          onChange={(e) =>
                            setDraftSettings((s) => ({ ...s, geminiVoice: e.target.value }))
                          }
                        >
                          <option value="Puck">Puck</option>
                          <option value="Charon">Charon</option>
                          <option value="Kore">Kore</option>
                          <option value="Fenrir">Fenrir</option>
                          <option value="Aoede">Aoede</option>
                        </select>
                      </div>
                    </div>

                    <div className="ducky-field">
                      <label htmlFor="ducky-gemini-model">Gemini Live Model</label>
                      <input
                        id="ducky-gemini-model"
                        type="text"
                        value={draftSettings.geminiModel}
                        onChange={(e) =>
                          setDraftSettings((s) => ({ ...s, geminiModel: e.target.value }))
                        }
                        placeholder={DEFAULT_GEMINI_MODEL}
                      />
                    </div>
                  </>
                )}

                {(draftSettings.tokenMode === 'apiKeys' ||
                  draftSettings.tokenMode === 'hybrid') && (
                  <>
                    <div className="ducky-field">
                      <label htmlFor="ducky-lk-url">LiveKit URL</label>
                      <input
                        id="ducky-lk-url"
                        type="text"
                        value={draftSettings.livekitUrl}
                        onChange={(e) =>
                          setDraftSettings((s) => ({ ...s, livekitUrl: e.target.value }))
                        }
                        placeholder="wss://your-project.livekit.cloud"
                      />
                    </div>
                    <div className="ducky-field">
                      <label htmlFor="ducky-lk-key">LiveKit API Key</label>
                      <input
                        id="ducky-lk-key"
                        type="text"
                        value={draftSettings.livekitApiKey}
                        onChange={(e) =>
                          setDraftSettings((s) => ({ ...s, livekitApiKey: e.target.value }))
                        }
                        placeholder="API..."
                      />
                    </div>
                    <div className="ducky-field">
                      <label htmlFor="ducky-lk-secret">LiveKit API Secret</label>
                      <div className="ducky-input-row">
                        <input
                          id="ducky-lk-secret"
                          type={showSecret ? 'text' : 'password'}
                          value={draftSettings.livekitApiSecret}
                          onChange={(e) =>
                            setDraftSettings((s) => ({ ...s, livekitApiSecret: e.target.value }))
                          }
                          placeholder="Your LiveKit API secret"
                        />
                        <button
                          type="button"
                          className="ducky-input-eye"
                          onClick={() => setShowSecret((v) => !v)}
                          aria-label={showSecret ? 'Hide secret' : 'Show secret'}
                        >
                          {showSecret ? <EyeOff size={14} /> : <Eye size={14} />}
                        </button>
                      </div>
                    </div>
                    <span className="ducky-field-note">
                      {draftSettings.tokenMode === 'hybrid'
                        ? 'Rotates across Gemini keys and LiveKit automatically on 429/quota or click ↻ in the panel.'
                        : 'Stored locally in Chrome storage to sign LiveKit room tokens directly inside the extension.'}
                    </span>
                  </>
                )}

                {draftSettings.tokenMode === 'endpoint' && (
                  <div className="ducky-field">
                    <label htmlFor="ducky-endpoint">Token Endpoint URL</label>
                    <input
                      id="ducky-endpoint"
                      type="url"
                      value={draftSettings.tokenEndpoint}
                      onChange={(e) =>
                        setDraftSettings((s) => ({ ...s, tokenEndpoint: e.target.value }))
                      }
                      placeholder="http://localhost:3000/api/token"
                    />
                  </div>
                )}

                {draftSettings.tokenMode === 'sandbox' && (
                  <div className="ducky-field">
                    <label htmlFor="ducky-sandbox">LiveKit Sandbox / Token Server ID</label>
                    <input
                      id="ducky-sandbox"
                      type="text"
                      value={draftSettings.tokenServerId}
                      onChange={(e) =>
                        setDraftSettings((s) => ({ ...s, tokenServerId: e.target.value }))
                      }
                      placeholder="your-sandbox-id"
                    />
                  </div>
                )}

                {draftSettings.tokenMode === 'direct' && (
                  <>
                    <div className="ducky-field">
                      <label htmlFor="ducky-url">LiveKit Server URL</label>
                      <input
                        id="ducky-url"
                        type="text"
                        value={draftSettings.directUrl}
                        onChange={(e) =>
                          setDraftSettings((s) => ({ ...s, directUrl: e.target.value }))
                        }
                        placeholder="wss://your-project.livekit.cloud"
                      />
                    </div>
                    <div className="ducky-field">
                      <label htmlFor="ducky-token">Participant JWT Token</label>
                      <input
                        id="ducky-token"
                        type="password"
                        value={draftSettings.directToken}
                        onChange={(e) =>
                          setDraftSettings((s) => ({ ...s, directToken: e.target.value }))
                        }
                        placeholder="eyJ..."
                      />
                    </div>
                  </>
                )}

                {draftSettings.tokenMode !== 'geminiLive' && (
                  <div className="ducky-field">
                    <label htmlFor="ducky-agent-name">LiveKit Agent Name (worker)</label>
                    <input
                      id="ducky-agent-name"
                      type="text"
                      value={draftSettings.agentName}
                      onChange={(e) =>
                        setDraftSettings((s) => ({ ...s, agentName: e.target.value }))
                      }
                      placeholder="ducky"
                    />
                  </div>
                )}

                <label className="ducky-toggle-row">
                  <div className="ducky-toggle-copy">
                    <span className="ducky-toggle-title">Auto-start on LeetCode</span>
                    <span className="ducky-toggle-sub">
                      Connect automatically when opening any problem
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={draftSettings.autoStart}
                    onChange={(e) =>
                      setDraftSettings((s) => ({ ...s, autoStart: e.target.checked }))
                    }
                  />
                </label>

                <div className="ducky-settings-actions">
                  <button type="button" className="ducky-btn-secondary" onClick={onOpenMicSetup}>
                    Mic Permission
                  </button>
                  <button
                    type="button"
                    className="ducky-btn-secondary"
                    onClick={() => void resetPosition()}
                  >
                    Reset Position
                  </button>
                </div>

                <div className="ducky-settings-actions">
                  <button
                    type="button"
                    className="ducky-btn-secondary"
                    onClick={() => {
                      if (savedTimerRef.current !== null) {
                        window.clearTimeout(savedTimerRef.current);
                        savedTimerRef.current = null;
                      }
                      setSavedNotice(false);
                      setShowSettings(false);
                    }}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="ducky-btn-primary">
                    {savedNotice
                      ? 'Saved!'
                      : draftSettings.autoStart || session.connected || session.connecting
                        ? 'Save & Connect'
                        : 'Save Settings'}
                  </button>
                </div>
              </form>
            ) : !session.connected ? (
              <div className="ducky-welcome">
                <Mascot
                  size={78}
                  agentState={session.connecting ? 'connecting' : 'disconnected'}
                  showHalo
                />
                <h2>{configured ? `Meet ${displayName}` : 'Connect Your API'}</h2>
                <p>
                  {configured
                    ? `Your senior dev on a voice call. ${displayName} sees this LeetCode problem, your code, and test runs without spoiling the answer.`
                    : `Add your Gemini Live API key(s) (or LiveKit credentials) once—${displayName} will automatically start whenever you open a LeetCode problem.`}
                </p>

                {contextInvalidated && (
                  <div className="ducky-error-box">
                    <div>Extension updated or reloaded. Refresh this LeetCode page to reconnect.</div>
                    <button
                      type="button"
                      className="ducky-error-link"
                      onClick={() => window.location.reload()}
                    >
                      Refresh LeetCode page →
                    </button>
                  </div>
                )}

                {!contextInvalidated && session.error && (
                  <div className="ducky-error-box">
                    <div>{session.error}</div>
                    <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                      {(session.micPermission !== 'granted' ||
                        /microphone/i.test(session.error)) && (
                        <button
                          type="button"
                          className="ducky-error-link"
                          onClick={onOpenMicSetup}
                        >
                          Allow microphone →
                        </button>
                      )}
                      <button
                        type="button"
                        className="ducky-error-link"
                        onClick={() => setShowSettings(true)}
                      >
                        Check API settings →
                      </button>
                    </div>
                  </div>
                )}

                {configured ? (
                  <>
                    <button
                      type="button"
                      className="ducky-cta"
                      disabled={session.connecting || contextInvalidated}
                      onClick={onStart}
                    >
                      <Mic size={15} />
                      {session.connecting ? 'Connecting…' : `Talk to ${displayName}`}
                    </button>
                    {session.connecting && (
                      <button
                        type="button"
                        className="ducky-error-link"
                        onClick={onStop}
                      >
                        Cancel connection
                      </button>
                    )}
                  </>
                ) : (
                  <button
                    type="button"
                    className="ducky-cta"
                    onClick={() => setShowSettings(true)}
                  >
                    <Settings size={15} />
                    Configure API Keys
                  </button>
                )}
                <span className="ducky-hint-foot">
                  {configured && externalSettings.autoStart
                    ? 'Auto-start is enabled for LeetCode problem pages.'
                    : 'Say "just tell me the line" when you\'re stuck.'}
                </span>
              </div>
            ) : (
              <>
                <div className="ducky-transcript" ref={transcriptRef}>
                  {session.error && (
                    <div className="ducky-error-box">
                      <div>{session.error}</div>
                      <button
                        type="button"
                        className="ducky-error-link"
                        onClick={() => setShowSettings(true)}
                      >
                        Check API settings →
                      </button>
                    </div>
                  )}
                  {session.messages.length === 0 ? (
                    <div className="ducky-empty-chat">
                      <Mascot size={56} agentState={session.agentState} showHalo />
                      <span>
                        {session.agentConnected
                          ? `Connected! Start talking through your approach or ask ${displayName} about an edge case.`
                          : `Room connected. Waiting for ${displayName} Python agent to join…`}
                      </span>
                    </div>
                  ) : (
                    session.messages.map((m) => (
                      <div key={m.id} className={`ducky-msg-row ${m.sender}`}>
                        <div className="ducky-msg-bubble">{m.text}</div>
                      </div>
                    ))
                  )}
                  {session.agentState === 'thinking' && (
                    <div className="ducky-thinking">
                      <Mascot size={22} agentState="thinking" />
                      <span>{displayName} is thinking</span>
                      <span className="ducky-dots" aria-hidden="true">
                        <span />
                        <span />
                        <span />
                      </span>
                    </div>
                  )}
                </div>

                {showChatInput && (
                  <form className="ducky-chat-form" onSubmit={handleChatSubmit}>
                    <input
                      className="ducky-chat-input"
                      value={chatDraft}
                      onChange={(e) => setChatDraft(e.target.value)}
                      placeholder={`Type a message to ${displayName}…`}
                    />
                    <button type="submit" className="ducky-icon-btn active" title="Send">
                      <Send size={15} />
                    </button>
                  </form>
                )}

                <div className="ducky-controls">
                  <div className="ducky-ctrl-group">
                    <button
                      type="button"
                      className={`ducky-ctrl-btn ${session.micMuted ? 'muted' : ''}`}
                      onClick={onToggleMic}
                      title={session.micMuted ? 'Unmute microphone' : 'Mute microphone'}
                    >
                      {session.micMuted ? <MicOff size={15} /> : <Mic size={15} />}
                      {session.micMuted ? 'Muted' : 'Mic'}
                    </button>
                    <button
                      type="button"
                      className={`ducky-ctrl-btn ${showChatInput ? 'active' : ''}`}
                      onClick={() => setShowChatInput((v) => !v)}
                      title="Toggle text chat"
                    >
                      <MessageSquare size={15} />
                      Chat
                    </button>
                  </div>
                  <button type="button" className="ducky-leave-btn" onClick={onStop}>
                    <PhoneOff size={14} />
                    End
                  </button>
                </div>
              </>
            )}
          </div>
        </section>
      )}

      {/* Floating Mascot + Dark Pill Launcher (Reference UI) */}
      <div
        className="ducky-launcher"
        role="button"
        tabIndex={0}
        aria-expanded={expanded}
        aria-label={expanded ? `Collapse ${displayName} mentor` : `Open ${displayName} mentor`}
        onPointerDown={(e) => startDrag(e, true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onExpandedChange(!expanded);
          }
        }}
      >
        <div className="ducky-launcher-mascot">
          <Mascot size={56} agentState={session.agentState} showHalo />
        </div>
        <div
          className={`ducky-pill ${
            session.connected
              ? 'ducky-pill-live'
              : session.connecting
                ? 'ducky-pill-connecting'
                : ''
          }`}
        >
          {(session.connected || session.connecting) && (
            <span className={`ducky-status-dot ${session.agentState}`} />
          )}
          <span>{displayName}</span>
          {session.connected && session.agentState === 'speaking' ? (
            <span className="ducky-pill-eq" aria-hidden="true">
              {session.audioLevels.slice(0, 3).map((lvl, idx) => (
                <span
                  key={idx}
                  className="ducky-pill-eq-bar"
                  style={{ height: `${Math.round(4 + lvl * 8)}px` }}
                />
              ))}
            </span>
          ) : session.connecting ||
            session.agentState === 'thinking' ||
            session.agentState === 'initializing' ? (
            <span className="ducky-pill-thinking" aria-hidden="true">
              <span />
              <span />
              <span />
            </span>
          ) : session.connected &&
            (session.agentState === 'listening' || session.agentState === 'idle') ? (
            <span className="ducky-pill-eq listening" aria-hidden="true">
              <span className="ducky-pill-eq-bar" />
              <span className="ducky-pill-eq-bar" />
              <span className="ducky-pill-eq-bar" />
            </span>
          ) : (
            <ChevronRight
              size={14}
              className={`ducky-chevron ${expanded ? 'open' : ''}`}
              strokeWidth={2.6}
            />
          )}
        </div>
      </div>
    </div>
  );
}
