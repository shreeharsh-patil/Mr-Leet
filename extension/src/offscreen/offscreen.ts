import {
  ConnectionState,
  ParticipantKind,
  Room,
  RoomEvent,
  RpcError,
  TokenSource,
  Track,
  type Participant,
  type RemoteTrack,
} from 'livekit-client';
import { createLiveKitJwt } from '../shared/livekit-token';
import { HybridProviderRotator, type ProviderTarget } from '../shared/provider-rotator';
import { safeStorageGet, safeStorageSet } from '../shared/storage';
import {
  DEFAULT_SETTINGS,
  INITIAL_SESSION_STATE,
  ROTATOR_CURSOR_KEY,
  TOPIC_CHAT,
  TOPIC_EDITOR,
  TOPIC_EVENT,
  TOPIC_TRANSCRIPTION,
  isLiveKitConfigured,
  normalizeLiveKitUrl,
  type AgentState,
  type CompactRun,
  type EditorSnapshot,
  type ExtensionRuntimeMessage,
  type ExtensionSettings,
  type SessionViewState,
  type TranscriptMessage,
} from '../shared/types';
import { GeminiLiveSession } from './gemini-live';

const MAX_CODE_CHARS = 8000;
const MAX_STATEMENT_CHARS = 4000;

let state: SessionViewState = { ...INITIAL_SESSION_STATE };
let room: Room | null = null;
let geminiSession: GeminiLiveSession | null = null;
let hybridRotator: HybridProviderRotator | null = null;
let activeTarget: ProviderTarget | null = null;
let lastRotatorCursor = -1;
let cursorLoaded = false;
let manualStopping = false;
let rotationInFlight = false;
let sessionEpoch = 0;
let latestSnapshot: EditorSnapshot | null = null;
let cachedSettings: ExtensionSettings | null = null;
let audioCtx: AudioContext | null = null;
let analyserTimer: number | null = null;
let agentWaitTimer: number | null = null;
const attachedAudioElements = new Set<HTMLMediaElement>();
let lifecycleQueue: Promise<void> = Promise.resolve();

function runLifecycle(task: () => Promise<void>): Promise<void> {
  const next = lifecycleQueue.then(task, task);
  lifecycleQueue = next.catch(() => {});
  return next;
}

async function ensureRotatorCursorLoaded(): Promise<number> {
  if (cursorLoaded) return lastRotatorCursor;
  cursorLoaded = true;
  const saved = await safeStorageGet<number>(ROTATOR_CURSOR_KEY);
  if (typeof saved === 'number' && Number.isInteger(saved) && saved >= -1) {
    lastRotatorCursor = saved;
    return lastRotatorCursor;
  }
  try {
    const res = (await chrome.runtime.sendMessage({ type: 'GET_ROTATOR_CURSOR' })) as
      | { cursor?: number }
      | undefined;
    if (typeof res?.cursor === 'number' && Number.isInteger(res.cursor) && res.cursor >= -1) {
      lastRotatorCursor = res.cursor;
    }
  } catch {
    // Ignore when background is unreachable.
  }
  return lastRotatorCursor;
}

function persistRotatorCursor(cursor: number): void {
  lastRotatorCursor = cursor;
  cursorLoaded = true;
  void safeStorageSet({ [ROTATOR_CURSOR_KEY]: cursor }).then((ok) => {
    if (ok) return;
    const msg: ExtensionRuntimeMessage = { type: 'SET_ROTATOR_CURSOR', cursor };
    if (bgPort) {
      try {
        bgPort.postMessage(msg);
        return;
      } catch {
        bgPort = null;
      }
    }
    void chrome.runtime.sendMessage(msg).catch(() => {});
  });
}

let bgPort: chrome.runtime.Port | null = null;

function connectPort() {
  if (bgPort) return;
  try {
    const port = chrome.runtime.connect({ name: 'ducky-offscreen' });
    bgPort = port;
    port.onDisconnect.addListener(() => {
      if (bgPort === port) {
        bgPort = null;
      }
      const delay = state.connected || state.connecting ? 250 : 1000;
      window.setTimeout(connectPort, delay);
    });
    port.onMessage.addListener((msg: ExtensionRuntimeMessage) => {
      void handleRuntimeMessage(msg);
    });
    pushState();
  } catch {
    window.setTimeout(connectPort, 1000);
  }
}

function pushState() {
  const payload: ExtensionRuntimeMessage = {
    type: 'SESSION_STATE_UPDATE',
    state,
  };
  if (bgPort) {
    try {
      bgPort.postMessage(payload);
      return;
    } catch {
      bgPort = null;
    }
  }
  void chrome.runtime.sendMessage(payload).catch(() => {});
}

function updateState(partial: Partial<SessionViewState>) {
  state = { ...state, ...partial };
  pushState();
}

function upsertMessage(next: TranscriptMessage) {
  const idx = state.messages.findIndex((m) => m.id === next.id);
  const messages = [...state.messages];
  if (idx >= 0) {
    messages[idx] = next;
  } else {
    messages.push(next);
  }
  if (messages.length > 100) {
    messages.splice(0, messages.length - 100);
  }
  updateState({ messages });
}

async function resolveSettings(incoming?: ExtensionSettings): Promise<ExtensionSettings> {
  if (incoming) {
    cachedSettings = { ...DEFAULT_SETTINGS, ...incoming };
    return cachedSettings;
  }
  try {
    const res = (await chrome.runtime.sendMessage({ type: 'GET_SETTINGS' })) as
      | { settings?: ExtensionSettings }
      | undefined;
    if (res?.settings) {
      cachedSettings = { ...DEFAULT_SETTINGS, ...res.settings };
      return cachedSettings;
    }
  } catch {
    // Ignore and fall back to cached/default settings.
  }
  return cachedSettings ?? DEFAULT_SETTINGS;
}

async function queryMicPermission(): Promise<'granted' | 'prompt' | 'denied' | 'unknown'> {
  try {
    const status = await navigator.permissions.query({ name: 'microphone' as PermissionName });
    return status.state;
  } catch {
    return 'unknown';
  }
}

async function fetchLiveKitConnectionDetails(settings: ExtensionSettings) {
  const agentName = settings.agentName.trim() || undefined;
  const hasApiKeys = Boolean(
    normalizeLiveKitUrl(settings.livekitUrl) &&
      settings.livekitApiKey.trim() &&
      settings.livekitApiSecret.trim()
  );

  if (settings.tokenMode === 'apiKeys' || (settings.tokenMode === 'hybrid' && hasApiKeys)) {
    const serverUrl = normalizeLiveKitUrl(settings.livekitUrl);
    const apiKey = settings.livekitApiKey.trim();
    const apiSecret = settings.livekitApiSecret.trim();
    if (!serverUrl || !apiKey || !apiSecret) {
      throw new Error('Configure LiveKit URL, API Key, and API Secret in Settings.');
    }
    const suffix = Math.floor(10000 + Math.random() * 90000);
    const participantToken = await createLiveKitJwt({
      apiKey,
      apiSecret,
      roomName: `ducky_leetcode_${suffix}`,
      participantIdentity: `ducky_user_${suffix}`,
      participantName: 'user',
      agentName,
    });
    return { serverUrl, participantToken };
  }

  if (
    settings.tokenMode === 'sandbox' ||
    (settings.tokenMode === 'hybrid' && settings.tokenServerId.trim())
  ) {
    const id = settings.tokenServerId.trim();
    if (!id) throw new Error('Enter a LiveKit Sandbox / Token Server ID in Settings.');
    const source = TokenSource.developmentTokenServer(id);
    return source.fetch({ agentName });
  }

  if (
    settings.tokenMode === 'direct' ||
    (settings.tokenMode === 'hybrid' && settings.directUrl.trim() && settings.directToken.trim())
  ) {
    const serverUrl = normalizeLiveKitUrl(settings.directUrl);
    const participantToken = settings.directToken.trim();
    if (!serverUrl || !participantToken) {
      throw new Error('Enter both LiveKit Server URL and Participant Token in Settings.');
    }
    return { serverUrl, participantToken };
  }

  const endpoint = settings.tokenEndpoint.trim() || DEFAULT_SETTINGS.tokenEndpoint;
  const source = TokenSource.endpoint(endpoint);
  return source.fetch({ agentName });
}

function clearAgentWaitTimer() {
  if (agentWaitTimer !== null) {
    window.clearTimeout(agentWaitTimer);
    agentWaitTimer = null;
  }
}

function scheduleAgentWaitWarning(currentRoom: Room, epoch = sessionEpoch) {
  clearAgentWaitTimer();
  const isHybrid = Boolean(hybridRotator && activeTarget?.kind === 'livekit');
  const waitMs = isHybrid ? 10_000 : 12_000;
  agentWaitTimer = window.setTimeout(() => {
    agentWaitTimer = null;
    if (
      epoch !== sessionEpoch ||
      room !== currentRoom ||
      state.agentConnected ||
      currentRoom.state !== ConnectionState.Connected
    ) {
      return;
    }

    // In hybrid mode, automatically fail over to a healthy Gemini key if LiveKit agent didn't join
    if (
      hybridRotator &&
      activeTarget?.kind === 'livekit' &&
      cachedSettings &&
      hybridRotator.gemini.total > 0 &&
      !rotationInFlight
    ) {
      const reason = `LiveKit agent did not join within ${Math.round(waitMs / 1000)}s`;
      hybridRotator.reportFailure(activeTarget, reason);
      void runLifecycle(async () => {
        if (epoch !== sessionEpoch || rotationInFlight || !hybridRotator || !cachedSettings) return;
        rotationInFlight = true;
        try {
          await connectNextRotatorTarget(cachedSettings, true, true, epoch, reason);
        } catch (err) {
          if (epoch !== sessionEpoch) return;
          await cleanupRoom();
          updateState({
            connected: false,
            connecting: false,
            agentConnected: false,
            agentState: 'disconnected',
            error: err instanceof Error ? err.message : reason,
            activeKeyInfo: null,
          });
        } finally {
          rotationInFlight = false;
        }
      });
      return;
    }

    updateState({
      error:
        'No mentor agent joined this room yet. Run agent/native_host/install.ps1 once for auto-launch, or switch to Gemini Live API in Settings.',
    });
  }, waitMs);
}

function syncAgentFromRoom(currentRoom: Room) {
  let agentParticipant: Participant | undefined;
  for (const p of currentRoom.remoteParticipants.values()) {
    if (p.isAgent || p.kind === ParticipantKind.AGENT || Boolean(p.attributes?.['lk.agent.state'])) {
      agentParticipant = p;
      break;
    }
  }
  if (!agentParticipant) {
    updateState({
      agentConnected: false,
      agentState: currentRoom.state === ConnectionState.Connected ? 'initializing' : 'disconnected',
    });
    if (currentRoom.state === ConnectionState.Connected && agentWaitTimer === null && !state.error) {
      scheduleAgentWaitWarning(currentRoom);
    }
    return;
  }
  clearAgentWaitTimer();
  if (hybridRotator && activeTarget?.kind === 'livekit') {
    hybridRotator.reportSuccess(activeTarget);
  }
  const attrState = agentParticipant.attributes?.['lk.agent.state'] as AgentState | undefined;
  const wasConnected = state.agentConnected;
  updateState({
    agentConnected: true,
    agentState: attrState ?? 'listening',
    error: null,
  });
  if (!wasConnected && latestSnapshot) {
    void sendEditorSnapshot(latestSnapshot);
  }
}

function startAudioVisualizer(track: RemoteTrack) {
  stopAudioVisualizer();
  const mediaStreamTrack = track.mediaStreamTrack;
  if (!mediaStreamTrack) return;

  try {
    audioCtx = new AudioContext();
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume().catch(() => {});
    }
    const stream = new MediaStream([mediaStreamTrack]);
    const source = audioCtx.createMediaStreamSource(stream);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 64;
    analyser.smoothingTimeConstant = 0.65;
    source.connect(analyser);

    const data = new Uint8Array(analyser.frequencyBinCount);
    analyserTimer = window.setInterval(() => {
      if (state.agentState !== 'speaking') {
        if (state.audioLevels.some((v) => v > 0.12)) {
          updateState({ audioLevels: [0.1, 0.1, 0.1, 0.1, 0.1] });
        }
        return;
      }
      analyser.getByteFrequencyData(data);
      const bands = [0, 1, 2, 3, 4].map((i) => {
        const val = data[Math.min(i, data.length - 1)] ?? 0;
        return Math.max(0.14, Math.min(1, val / 190));
      });
      updateState({ audioLevels: bands });
    }, 85);
  } catch {
    // Visualizer is purely cosmetic; ignore WebAudio errors.
  }
}

function stopAudioVisualizer() {
  if (analyserTimer !== null) {
    window.clearInterval(analyserTimer);
    analyserTimer = null;
  }
  if (audioCtx) {
    void audioCtx.close().catch(() => {});
    audioCtx = null;
  }
  state = { ...state, audioLevels: [0.1, 0.1, 0.1, 0.1, 0.1] };
}

async function sendTextTopic(topic: string, payload: unknown) {
  if (!room || room.state !== ConnectionState.Connected) return;
  try {
    await room.localParticipant.sendText(JSON.stringify(payload), { topic });
  } catch (err) {
    console.warn(`[ducky-offscreen] failed to send ${topic}`, err);
  }
}

async function sendEditorSnapshot(snapshot: EditorSnapshot) {
  latestSnapshot = snapshot;
  const trimmed: EditorSnapshot = {
    ...snapshot,
    code: snapshot.code.slice(0, MAX_CODE_CHARS),
    statement: snapshot.statement?.slice(0, MAX_STATEMENT_CHARS),
  };
  await sendTextTopic(TOPIC_EDITOR, trimmed);
}

async function forwardRpcToTab(
  method:
    | 'ducky.suggestLine'
    | 'ducky.highlightLine'
    | 'ducky.clearMarks'
    | 'ducky.runTests'
    | 'ducky.openProblem',
  payload: Record<string, unknown>
): Promise<string> {
  const requestId = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const res = (await chrome.runtime.sendMessage({
    type: 'EDITOR_RPC_REQUEST',
    requestId,
    tabId: -1,
    method,
    payload,
  })) as { ok?: boolean; result?: string; error?: string } | undefined;

  if (!res?.ok) {
    throw new RpcError(1603, res?.error || 'LeetCode editor did not respond');
  }
  return res.result ?? '';
}

function registerRoomRpc(targetRoom: Room) {
  const parse = (raw: string) => {
    try {
      return (raw ? JSON.parse(raw) : {}) as Record<string, unknown>;
    } catch {
      throw new RpcError(1600, 'Invalid JSON payload');
    }
  };

  targetRoom.registerRpcMethod('ducky.suggestLine', async (data) => {
    const { line, code } = parse(data.payload);
    if (typeof code !== 'string' || !code.trim()) throw new RpcError(1601, 'code is required');
    return forwardRpcToTab('ducky.suggestLine', { line: Number(line) || 1, code });
  });

  targetRoom.registerRpcMethod('ducky.highlightLine', async (data) => {
    const { line, note } = parse(data.payload);
    return forwardRpcToTab('ducky.highlightLine', {
      line: Number(line) || 1,
      note: String(note ?? ''),
    });
  });

  targetRoom.registerRpcMethod('ducky.clearMarks', async () => {
    return forwardRpcToTab('ducky.clearMarks', {});
  });

  targetRoom.registerRpcMethod('ducky.runTests', async () => {
    return forwardRpcToTab('ducky.runTests', {});
  });

  targetRoom.registerRpcMethod('ducky.openProblem', async (data) => {
    const { problemId } = parse(data.payload);
    return forwardRpcToTab('ducky.openProblem', { problemId: String(problemId ?? '') });
  });
}

function unwrapTimedTranscriptionLine(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return null;
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (parsed && typeof parsed === 'object' && typeof parsed.text === 'string') {
      return parsed.text;
    }
  } catch {
    // Plain text that happens to look like braces.
  }
  return null;
}

function registerTextStreams(targetRoom: Room, epoch: number) {
  const handleStream = async (
    reader: {
      info: { id: string; timestamp: number; topic?: string; attributes?: Record<string, string> };
      [Symbol.asyncIterator](): AsyncIterator<string>;
    },
    participantInfo: { identity: string }
  ) => {
    if (room !== targetRoom || epoch !== sessionEpoch) return;
    const transcribedTrackId = reader.info.attributes?.['lk.transcribed_track_id'];
    const isUser =
      participantInfo.identity === targetRoom.localParticipant.identity ||
      Boolean(
        transcribedTrackId && targetRoom.localParticipant.trackPublications.has(transcribedTrackId)
      );
    const segmentId = reader.info.attributes?.['lk.segment_id'] || reader.info.id;
    const isTranscription = reader.info.topic === TOPIC_TRANSCRIPTION;

    let text = '';
    let jsonMode: boolean | null = isTranscription ? null : false;
    let jsonBuffered = '';

    const decodeChunk = (chunk: string): string => {
      if (jsonMode === null) {
        const trimmed = chunk.trim();
        if (trimmed !== '') {
          jsonMode = trimmed.startsWith('{"');
        }
      }
      if (!jsonMode) return chunk;
      jsonBuffered += chunk;
      const lines = jsonBuffered.split('\n');
      jsonBuffered = lines.pop() ?? '';
      return lines
        .map((line) => unwrapTimedTranscriptionLine(line) ?? `${line}\n`)
        .join('');
    };

    const readFinalAttr = (): boolean | undefined => {
      const raw = reader.info.attributes?.['lk.transcription_final'];
      if (raw === undefined) return undefined;
      return raw === 'true' || raw === '1';
    };

    try {
      for await (const chunk of reader) {
        if (room !== targetRoom || epoch !== sessionEpoch) return;
        text += decodeChunk(chunk);
        if (text.trim()) {
          upsertMessage({
            id: segmentId,
            sender: isUser ? 'user' : 'agent',
            text,
            timestamp: reader.info.timestamp || Date.now(),
            isFinal: readFinalAttr() ?? false,
          });
        }
      }
    } catch {
      // Room or participant disconnected mid-stream; finalize any buffered text if still active.
    }
    if (room !== targetRoom || epoch !== sessionEpoch) return;
    if (jsonMode && jsonBuffered) {
      text += unwrapTimedTranscriptionLine(jsonBuffered) ?? jsonBuffered;
    }
    if (text.trim()) {
      upsertMessage({
        id: segmentId,
        sender: isUser ? 'user' : 'agent',
        text,
        timestamp: reader.info.timestamp || Date.now(),
        isFinal: readFinalAttr() ?? true,
      });
    }
  };

  targetRoom.registerTextStreamHandler(TOPIC_TRANSCRIPTION, handleStream);
  targetRoom.registerTextStreamHandler(TOPIC_CHAT, handleStream);
}

async function cleanupActiveProviderOnly() {
  clearAgentWaitTimer();
  stopAudioVisualizer();
  for (const el of attachedAudioElements) {
    el.pause();
    el.srcObject = null;
    el.remove();
  }
  attachedAudioElements.clear();
  if (geminiSession) {
    await geminiSession.stop();
    geminiSession = null;
  }
  if (room) {
    const oldRoom = room;
    room = null;
    try {
      await oldRoom.disconnect();
    } catch {
      // Ignore disconnect errors.
    }
  }
}

async function cleanupRoom() {
  sessionEpoch += 1;
  manualStopping = true;
  await cleanupActiveProviderOnly();
  if (hybridRotator) {
    persistRotatorCursor(hybridRotator.cursor);
    hybridRotator = null;
  }
  activeTarget = null;
}

async function connectLiveKitRoom(
  settings: ExtensionSettings,
  keyInfo: SessionViewState['activeKeyInfo'] = null,
  epoch = sessionEpoch,
  startMuted = false
) {
  // Ensure native python agent is launched if using self-contained LiveKit API keys in hybrid mode
  if (
    settings.tokenMode === 'hybrid' &&
    normalizeLiveKitUrl(settings.livekitUrl) &&
    settings.livekitApiKey.trim() &&
    settings.livekitApiSecret.trim()
  ) {
    const native = (await chrome.runtime.sendMessage({
      type: 'ENSURE_NATIVE_AGENT',
      settings,
    })) as { ok?: boolean; notInstalled?: boolean; error?: string } | undefined;
    if (epoch !== sessionEpoch) return;
    if (native && !native.ok && !native.notInstalled) {
      throw new Error(native.error || 'Could not start local LiveKit agent.');
    }
  }

  const { serverUrl, participantToken } = await fetchLiveKitConnectionDetails(settings);
  if (epoch !== sessionEpoch) return;

  const nextRoom = new Room({
    adaptiveStream: true,
    dynacast: true,
    audioCaptureDefaults: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });
  room = nextRoom;

  registerRoomRpc(nextRoom);
  registerTextStreams(nextRoom, epoch);

  nextRoom.on(RoomEvent.ConnectionStateChanged, (connState) => {
    if (room !== nextRoom || epoch !== sessionEpoch) return;
    if (connState === ConnectionState.Connected) {
      updateState({ connected: true, connecting: false, error: null, activeKeyInfo: keyInfo });
      syncAgentFromRoom(nextRoom);
    } else if (connState === ConnectionState.Disconnected && !manualStopping) {
      stopAudioVisualizer();
      updateState({
        connected: false,
        connecting: false,
        agentConnected: false,
        agentState: 'disconnected',
      });
    }
  });

  nextRoom.on(RoomEvent.ParticipantConnected, () => {
    if (room === nextRoom && epoch === sessionEpoch) syncAgentFromRoom(nextRoom);
  });
  nextRoom.on(RoomEvent.ParticipantDisconnected, () => {
    if (room === nextRoom && epoch === sessionEpoch) syncAgentFromRoom(nextRoom);
  });
  nextRoom.on(RoomEvent.ParticipantAttributesChanged, () => {
    if (room === nextRoom && epoch === sessionEpoch) syncAgentFromRoom(nextRoom);
  });

  nextRoom.on(RoomEvent.TrackSubscribed, (track) => {
    if (room !== nextRoom || epoch !== sessionEpoch || track.kind !== Track.Kind.Audio) return;
    const audioEl = track.attach();
    audioEl.autoplay = true;
    audioEl.muted = false;
    audioEl.volume = 1;
    document.body.appendChild(audioEl);
    attachedAudioElements.add(audioEl);
    void nextRoom.startAudio().catch(() => {});
    void audioEl.play().catch(() => {});
    startAudioVisualizer(track);
  });

  nextRoom.on(RoomEvent.TrackUnsubscribed, (track) => {
    if (track.kind === Track.Kind.Audio) {
      const detached = track.detach();
      for (const el of detached) {
        attachedAudioElements.delete(el);
        el.pause();
        el.srcObject = null;
        el.remove();
      }
      stopAudioVisualizer();
    }
  });

  nextRoom.on(RoomEvent.Disconnected, () => {
    if (room !== nextRoom || manualStopping || epoch !== sessionEpoch) return;
    void runLifecycle(async () => {
      if (manualStopping || epoch !== sessionEpoch) return;
      await cleanupActiveProviderOnly();
      if (hybridRotator && activeTarget?.kind === 'livekit' && cachedSettings) {
        const reason = 'LiveKit disconnected unexpectedly';
        hybridRotator.reportFailure(activeTarget, reason);
        rotationInFlight = true;
        try {
          await connectNextRotatorTarget(cachedSettings, true, true, epoch, reason);
        } catch (err) {
          if (epoch !== sessionEpoch) return;
          updateState({
            connected: false,
            connecting: false,
            agentConnected: false,
            agentState: 'disconnected',
            error: err instanceof Error ? err.message : reason,
            activeKeyInfo: null,
          });
        } finally {
          rotationInFlight = false;
        }
        return;
      }
      updateState({
        connected: false,
        connecting: false,
        agentConnected: false,
        agentState: 'disconnected',
      });
    });
  });

  await nextRoom.connect(serverUrl, participantToken);
  if (epoch !== sessionEpoch) {
    if (room === nextRoom) room = null;
    await nextRoom.disconnect().catch(() => {});
    return;
  }
  await nextRoom.startAudio().catch(() => {});
  await nextRoom.localParticipant.setMicrophoneEnabled(!startMuted);
  if (epoch !== sessionEpoch) {
    if (room === nextRoom) room = null;
    await nextRoom.disconnect().catch(() => {});
    return;
  }

  updateState({
    connected: true,
    connecting: false,
    micMuted: startMuted,
    micPermission: 'granted',
    activeKeyInfo: keyInfo,
  });
  syncAgentFromRoom(nextRoom);

  if (latestSnapshot) {
    await sendEditorSnapshot(latestSnapshot);
  }
}

async function connectNextRotatorTarget(
  settings: ExtensionSettings,
  forceAdvance: boolean,
  isRotation: boolean,
  epoch = sessionEpoch,
  initialError?: string
): Promise<void> {
  const rotator = hybridRotator;
  if (!rotator) {
    throw new Error('Provider rotator is not initialized.');
  }

  // Tearing down the old provider resets micMuted. Someone who muted themselves must
  // stay muted when we silently switch keys underneath them.
  const startMuted = isRotation && state.micMuted;

  let attempts = 0;
  const maxAttempts = Math.max(1, rotator.totalSlots);
  let lastError = initialError || 'No healthy Gemini keys or LiveKit fallback available.';

  while (attempts < maxAttempts) {
    if (epoch !== sessionEpoch) return;
    attempts += 1;
    const target = rotator.acquire(Date.now(), forceAdvance || attempts > 1);
    if (!target) break;

    activeTarget = target;
    persistRotatorCursor(rotator.cursor);
    const info = rotator.getActiveInfo(target);

    manualStopping = true;
    await cleanupActiveProviderOnly();
    if (epoch !== sessionEpoch) return;
    manualStopping = false;

    const switchNote =
      target.kind === 'livekit'
        ? 'Rotating to LiveKit agent…'
        : `Rotating to Gemini key #${target.slot.index + 1}…`;

    updateState({
      connecting: true,
      connected: false,
      agentConnected: false,
      agentState: 'connecting',
      error: isRotation ? switchNote : null,
      activeKeyInfo: info,
    });

    try {
      if (target.kind === 'gemini') {
        const session = new GeminiLiveSession(
          target.slot.key,
          info,
          settings,
          {
            onStatePatch: (patch) => {
              if (epoch !== sessionEpoch || geminiSession !== session) return;
              updateState(patch);
            },
            onMessage: (msg) => {
              if (epoch !== sessionEpoch || geminiSession !== session) return;
              upsertMessage(msg);
            },
            onRpc: (method, payload) => {
              if (epoch !== sessionEpoch || geminiSession !== session) {
                return Promise.reject(new Error('Session stopped.'));
              }
              return forwardRpcToTab(method, payload);
            },
            onUnexpectedClose: (reason) => {
              if (
                manualStopping ||
                !hybridRotator ||
                epoch !== sessionEpoch ||
                geminiSession !== session
              ) {
                return;
              }
              hybridRotator.reportFailure(target, reason);
              void runLifecycle(async () => {
                if (manualStopping || !hybridRotator || epoch !== sessionEpoch || geminiSession !== session) {
                  return;
                }
                rotationInFlight = true;
                try {
                  await connectNextRotatorTarget(settings, true, true, epoch, reason);
                } catch (err) {
                  if (epoch !== sessionEpoch) return;
                  await cleanupRoom();
                  updateState({
                    connected: false,
                    connecting: false,
                    agentConnected: false,
                    agentState: 'disconnected',
                    error: err instanceof Error ? err.message : reason,
                    activeKeyInfo: null,
                  });
                } finally {
                  rotationInFlight = false;
                }
              });
            },
          }
        );
        geminiSession = session;
        if (startMuted) session.setMicMuted(true);
        await session.start(latestSnapshot ?? undefined, isRotation);
        if (epoch !== sessionEpoch) {
          if (geminiSession === session) geminiSession = null;
          await session.stop().catch(() => {});
          return;
        }
        rotator.reportSuccess(target);
        return;
      }

      await connectLiveKitRoom(settings, info, epoch, startMuted);
      if (epoch !== sessionEpoch) return;
      return;
    } catch (err) {
      if (epoch !== sessionEpoch) return;
      lastError = err instanceof Error ? err.message : String(err);
      rotator.reportFailure(target, lastError);
      manualStopping = true;
      await cleanupActiveProviderOnly();
      if (epoch !== sessionEpoch) return;
      manualStopping = false;
    }
  }

  const waitSec = rotator.nextWaitSeconds();
  const waitNote = waitSec ? ` Next slot ready in ~${waitSec}s.` : '';
  throw new Error(`${lastError}${waitNote}`);
}

async function startSession(
  initialSnapshot?: EditorSnapshot,
  incomingSettings?: ExtensionSettings
) {
  if (initialSnapshot) latestSnapshot = initialSnapshot;
  if (state.connecting || state.connected) return;

  const epoch = ++sessionEpoch;
  manualStopping = false;
  updateState({
    connecting: true,
    error: null,
    agentState: 'connecting',
    messages: [],
    activeKeyInfo: null,
  });

  const micPermission = await queryMicPermission();
  if (epoch !== sessionEpoch) return;
  updateState({ micPermission });

  try {
    const settings = await resolveSettings(incomingSettings);
    if (epoch !== sessionEpoch) return;
    if (settings.tokenMode === 'geminiLive' || settings.tokenMode === 'hybrid') {
      const initialCursor = await ensureRotatorCursorLoaded();
      if (epoch !== sessionEpoch) return;
      hybridRotator = new HybridProviderRotator({
        geminiKeysRaw: settings.geminiApiKeys,
        geminiStrategy: settings.geminiRotationStrategy,
        hasLiveKit: settings.tokenMode === 'hybrid' && isLiveKitConfigured(settings),
        hybridStrategy: settings.hybridStrategy,
        initialCursor,
      });
      if (hybridRotator.totalSlots === 0) {
        throw new Error(
          settings.tokenMode === 'hybrid'
            ? 'Add Gemini API key(s) or LiveKit credentials in Settings.'
            : 'Add at least one Gemini API key in Settings.'
        );
      }
      await connectNextRotatorTarget(settings, false, false, epoch);
      return;
    }

    hybridRotator = null;
    activeTarget = null;
    await connectLiveKitRoom(settings, null, epoch);
  } catch (err) {
    if (epoch !== sessionEpoch) return;
    await cleanupRoom();
    const message = err instanceof Error ? err.message : String(err);
    updateState({
      connected: false,
      connecting: false,
      agentConnected: false,
      agentState: 'disconnected',
      error: message,
      activeKeyInfo: null,
    });
  }
}

async function stopSession() {
  await cleanupRoom();
  updateState({
    connected: false,
    connecting: false,
    agentConnected: false,
    agentState: 'disconnected',
    micMuted: false,
    error: null,
    activeKeyInfo: null,
  });
}

function abortInFlightConnectionNow() {
  sessionEpoch += 1;
  manualStopping = true;
  clearAgentWaitTimer();
  stopAudioVisualizer();
  if (geminiSession) {
    const activeGemini = geminiSession;
    geminiSession = null;
    void activeGemini.stop().catch(() => {});
  }
  if (room) {
    const activeRoom = room;
    room = null;
    void activeRoom.disconnect().catch(() => {});
  }
}

async function toggleMic() {
  if (geminiSession) {
    geminiSession.setMicMuted(!state.micMuted);
    return;
  }
  if (!room || room.state !== ConnectionState.Connected) return;
  const nextMuted = !state.micMuted;
  await room.localParticipant.setMicrophoneEnabled(!nextMuted);
  updateState({ micMuted: nextMuted });
}

async function sendChat(text: string) {
  const trimmed = text.trim();
  if (!trimmed) return;
  if (geminiSession) {
    const id = `local_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    upsertMessage({
      id,
      sender: 'user',
      text: trimmed,
      timestamp: Date.now(),
      isFinal: true,
    });
    geminiSession.sendChat(trimmed);
    return;
  }
  if (!room || room.state !== ConnectionState.Connected) return;
  const id = `local_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  upsertMessage({
    id,
    sender: 'user',
    text: trimmed,
    timestamp: Date.now(),
    isFinal: true,
  });
  await room.localParticipant.sendText(trimmed, { topic: TOPIC_CHAT });
}

async function handleRuntimeMessage(msg: ExtensionRuntimeMessage) {
  if (msg.type === 'START_SESSION') {
    await runLifecycle(() => startSession(msg.snapshot, msg.settings));
  } else if (msg.type === 'STOP_SESSION') {
    abortInFlightConnectionNow();
    await runLifecycle(() => stopSession());
  } else if (msg.type === 'RESTART_SESSION') {
    abortInFlightConnectionNow();
    await runLifecycle(async () => {
      await stopSession();
      await startSession(msg.snapshot, msg.settings);
    });
  } else if (msg.type === 'TOGGLE_MIC') {
    await toggleMic();
  } else if (msg.type === 'ROTATE_KEY') {
    await runLifecycle(async () => {
      if (hybridRotator && cachedSettings && !rotationInFlight && !manualStopping) {
        rotationInFlight = true;
        const epoch = sessionEpoch;
        try {
          await connectNextRotatorTarget(cachedSettings, true, true, epoch);
        } catch (err) {
          if (epoch !== sessionEpoch) return;
          await cleanupRoom();
          updateState({
            connected: false,
            connecting: false,
            agentConnected: false,
            agentState: 'disconnected',
            error: err instanceof Error ? err.message : String(err),
            activeKeyInfo: null,
          });
        } finally {
          rotationInFlight = false;
        }
      }
    });
  } else if (msg.type === 'SEND_CHAT') {
    await sendChat(msg.text);
  } else if (msg.type === 'EDITOR_SNAPSHOT') {
    latestSnapshot = msg.snapshot;
    if (geminiSession) {
      geminiSession.updateSnapshot(msg.snapshot);
    } else {
      await sendEditorSnapshot(msg.snapshot);
    }
  } else if (msg.type === 'DUCKY_EVENT') {
    if (msg.event.type === 'tests_run' && msg.event.run && latestSnapshot) {
      latestSnapshot = { ...latestSnapshot, lastRun: msg.event.run as CompactRun };
    } else if (
      msg.event.type === 'problem_opened' &&
      typeof msg.event.problemId === 'string' &&
      msg.event.problemId !== latestSnapshot?.problemId
    ) {
      latestSnapshot = {
        problemId: msg.event.problemId,
        title: typeof msg.event.title === 'string' ? msg.event.title : msg.event.problemId,
        difficulty: typeof msg.event.difficulty === 'string' ? msg.event.difficulty : undefined,
        statement: typeof msg.event.statement === 'string' ? msg.event.statement : undefined,
        language: typeof msg.event.language === 'string' ? msg.event.language : latestSnapshot?.language,
        url: typeof msg.event.url === 'string' ? msg.event.url : undefined,
        code: '',
        cursorLine: 1,
        lastRun: null,
      };
    }
    if (geminiSession) {
      geminiSession.handleEvent(msg.event);
    } else {
      await sendTextTopic(TOPIC_EVENT, msg.event);
    }
  }
}

chrome.runtime.onMessage.addListener(
  (msg: ExtensionRuntimeMessage | { type: 'CHECK_MIC_PERMISSION' }, sender, sendResponse) => {
    // Content scripts broadcast to every extension page when their port is down. The
    // background worker relays those here, so acting on the original too would run
    // everything twice (a mic toggle would cancel itself out).
    if (sender.tab) return false;
    if (msg.type === 'CHECK_MIC_PERMISSION') {
      void queryMicPermission().then((permission) => {
        state = { ...state, micPermission: permission };
        sendResponse({ permission });
      });
      return true;
    }
    if (msg.type === 'GET_OFFSCREEN_STATE' || msg.type === 'PING_OFFSCREEN') {
      connectPort();
      sendResponse({ state });
      return false;
    }
    void handleRuntimeMessage(msg as ExtensionRuntimeMessage);
    return false;
  }
);

connectPort();
