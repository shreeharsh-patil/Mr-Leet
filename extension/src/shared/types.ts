import {
  parseApiKeys,
  type ActiveKeyInfo,
  type HybridStrategy,
  type RotationStrategy,
} from './key-rotator';

export const TOPIC_EDITOR = 'ducky.editor';
export const TOPIC_EVENT = 'ducky.event';
export const TOPIC_CHAT = 'lk.chat';
export const TOPIC_TRANSCRIPTION = 'lk.transcription';

export const PAGE_BRIDGE_SOURCE = 'ducky-page-bridge';
export const CONTENT_BRIDGE_SOURCE = 'ducky-content-bridge';

export interface CompactFailure {
  input: string;
  expected: string;
  actual: string;
  error?: string;
  stdout?: string;
}

export interface CompactRun {
  passed: number;
  total: number;
  status?: string;
  fatalError?: string;
  failures: CompactFailure[];
  /** The code was edited after this run, so it no longer describes what's in the editor. */
  stale?: boolean;
}

export interface EditorSnapshot {
  problemId: string;
  title: string;
  difficulty?: string;
  statement?: string;
  language?: string;
  url?: string;
  code: string;
  cursorLine: number;
  lastRun: CompactRun | null;
}

export interface Suggestion {
  line: number;
  code: string;
}

export interface Highlight {
  line: number;
  note: string;
}

export type TokenMode = 'geminiLive' | 'hybrid' | 'apiKeys' | 'endpoint' | 'sandbox' | 'direct';

export const DEFAULT_ASSISTANT_NAME = 'Mr Leet';
export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash-native-audio-preview-12-2025';
export const DEFAULT_GEMINI_VOICE = 'Puck';

export interface ExtensionSettings {
  assistantName: string;
  tokenMode: TokenMode;
  geminiApiKeys: string;
  geminiModel: string;
  geminiVoice: string;
  geminiRotationStrategy: RotationStrategy;
  hybridStrategy: HybridStrategy;
  livekitUrl: string;
  livekitApiKey: string;
  livekitApiSecret: string;
  tokenEndpoint: string;
  tokenServerId: string;
  directUrl: string;
  directToken: string;
  agentName: string;
  autoStart: boolean;
}

export const SETTINGS_STORAGE_KEY = 'ducky.settings.v1';
export const ROTATOR_CURSOR_KEY = 'ducky.geminiCursor.v1';

export const DEFAULT_SETTINGS: ExtensionSettings = {
  assistantName: DEFAULT_ASSISTANT_NAME,
  tokenMode: 'geminiLive',
  geminiApiKeys: '',
  geminiModel: DEFAULT_GEMINI_MODEL,
  geminiVoice: DEFAULT_GEMINI_VOICE,
  geminiRotationStrategy: 'round-robin',
  hybridStrategy: 'gemini-then-livekit',
  livekitUrl: '',
  livekitApiKey: '',
  livekitApiSecret: '',
  tokenEndpoint: 'http://localhost:3000/api/token',
  tokenServerId: '',
  directUrl: '',
  directToken: '',
  agentName: 'ducky',
  autoStart: true,
};

export function normalizeLiveKitUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^https:\/\//i.test(trimmed)) return trimmed.replace(/^https:\/\//i, 'wss://');
  if (/^http:\/\//i.test(trimmed)) return trimmed.replace(/^http:\/\//i, 'ws://');
  if (/^wss?:\/\//i.test(trimmed)) return trimmed;
  return `wss://${trimmed}`;
}

export function isLiveKitConfigured(settings: ExtensionSettings): boolean {
  return Boolean(
    (normalizeLiveKitUrl(settings.livekitUrl) &&
      settings.livekitApiKey.trim() &&
      settings.livekitApiSecret.trim()) ||
      settings.tokenServerId.trim() ||
      (normalizeLiveKitUrl(settings.directUrl) && settings.directToken.trim())
  );
}

export function isSettingsConfigured(settings: ExtensionSettings): boolean {
  switch (settings.tokenMode) {
    case 'geminiLive':
      return parseApiKeys(settings.geminiApiKeys).length > 0;
    case 'hybrid':
      return parseApiKeys(settings.geminiApiKeys).length > 0 || isLiveKitConfigured(settings);
    case 'apiKeys':
      return Boolean(
        normalizeLiveKitUrl(settings.livekitUrl) &&
          settings.livekitApiKey.trim() &&
          settings.livekitApiSecret.trim()
      );
    case 'endpoint':
      return Boolean(settings.tokenEndpoint.trim());
    case 'sandbox':
      return Boolean(settings.tokenServerId.trim());
    case 'direct':
      return Boolean(normalizeLiveKitUrl(settings.directUrl) && settings.directToken.trim());
    default:
      return false;
  }
}

export type AgentState =
  | 'disconnected'
  | 'connecting'
  | 'initializing'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'idle';

export interface TranscriptMessage {
  id: string;
  sender: 'user' | 'agent';
  text: string;
  timestamp: number;
  isFinal: boolean;
}

export type MicPermissionState = 'unknown' | 'granted' | 'prompt' | 'denied';

export interface SessionViewState {
  connected: boolean;
  connecting: boolean;
  agentConnected: boolean;
  agentState: AgentState;
  micMuted: boolean;
  audioLevels: number[];
  messages: TranscriptMessage[];
  error: string | null;
  activeTabId: number | null;
  micPermission: MicPermissionState;
  activeKeyInfo?: ActiveKeyInfo | null;
}

export const INITIAL_SESSION_STATE: SessionViewState = {
  connected: false,
  connecting: false,
  agentConnected: false,
  agentState: 'disconnected',
  micMuted: false,
  audioLevels: [0.1, 0.1, 0.1, 0.1, 0.1],
  messages: [],
  error: null,
  activeTabId: null,
  micPermission: 'unknown',
  activeKeyInfo: null,
};

export type PageToContentMessage =
  | {
      source: typeof PAGE_BRIDGE_SOURCE;
      type: 'EDITOR_SNAPSHOT';
      snapshot: EditorSnapshot;
    }
  | {
      source: typeof PAGE_BRIDGE_SOURCE;
      type: 'TESTS_RUN';
      problemId: string;
      run: CompactRun;
    }
  | {
      source: typeof PAGE_BRIDGE_SOURCE;
      type: 'PROBLEM_OPENED';
      snapshot: EditorSnapshot;
    }
  | {
      source: typeof PAGE_BRIDGE_SOURCE;
      type: 'SUGGESTION_ACCEPTED';
      code: string;
    }
  | {
      source: typeof PAGE_BRIDGE_SOURCE;
      type: 'SUGGESTION_STATE';
      suggestion: Suggestion | null;
      highlight: Highlight | null;
    }
  | {
      source: typeof PAGE_BRIDGE_SOURCE;
      type: 'RPC_RESULT';
      requestId: string;
      ok: boolean;
      result?: string;
      error?: string;
    };

export type ContentToPageMessage =
  | { source: typeof CONTENT_BRIDGE_SOURCE; type: 'REQUEST_STATE' }
  | {
      source: typeof CONTENT_BRIDGE_SOURCE;
      type: 'RPC_CALL';
      requestId: string;
      method:
        | 'ducky.suggestLine'
        | 'ducky.highlightLine'
        | 'ducky.clearMarks'
        | 'ducky.runTests'
        | 'ducky.openProblem';
      payload: Record<string, unknown>;
    }
  | { source: typeof CONTENT_BRIDGE_SOURCE; type: 'ACCEPT_SUGGESTION' }
  | { source: typeof CONTENT_BRIDGE_SOURCE; type: 'DISMISS_SUGGESTION' };

export type ExtensionRuntimeMessage =
  | { type: 'GET_STATE' }
  | { type: 'GET_SETTINGS' }
  | {
      type: 'START_SESSION';
      snapshot?: EditorSnapshot;
      auto?: boolean;
      settings?: ExtensionSettings;
    }
  | {
      type: 'RESTART_SESSION';
      snapshot?: EditorSnapshot;
      settings?: ExtensionSettings;
    }
  | { type: 'STOP_SESSION'; manual?: boolean }
  | { type: 'TOGGLE_MIC' }
  | { type: 'ROTATE_KEY' }
  | { type: 'SEND_CHAT'; text: string }
  | { type: 'EDITOR_SNAPSHOT'; snapshot: EditorSnapshot }
  | { type: 'REQUEST_SNAPSHOT' }
  | { type: 'DUCKY_EVENT'; event: Record<string, unknown> }
  | { type: 'MIC_PERMISSION_GRANTED' }
  | { type: 'OPEN_MIC_SETUP' }
  | { type: 'ENSURE_NATIVE_AGENT'; settings: ExtensionSettings }
  | {
      type: 'SETTINGS_UPDATED';
      triggerAutoStart?: boolean;
      reconnect?: boolean;
      stopIfUnconfigured?: boolean;
    }
  | { type: 'TOGGLE_WIDGET_DRAWER' }
  | {
      type: 'EDITOR_RPC_REQUEST';
      requestId: string;
      tabId: number;
      method:
        | 'ducky.suggestLine'
        | 'ducky.highlightLine'
        | 'ducky.clearMarks'
        | 'ducky.runTests'
        | 'ducky.openProblem';
      payload: Record<string, unknown>;
    }
  | {
      type: 'EDITOR_RPC_RESPONSE';
      requestId: string;
      ok: boolean;
      result?: string;
      error?: string;
    }
  | { type: 'OFFSCREEN_READY' }
  | { type: 'GET_OFFSCREEN_STATE' }
  | { type: 'PING_OFFSCREEN' }
  | { type: 'GET_ROTATOR_CURSOR' }
  | { type: 'SET_ROTATOR_CURSOR'; cursor: number }
  | { type: 'SESSION_STATE_UPDATE'; state: SessionViewState };
