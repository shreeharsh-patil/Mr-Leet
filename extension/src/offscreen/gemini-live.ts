import type { ActiveKeyInfo } from '../shared/key-rotator';
import {
  DEFAULT_ASSISTANT_NAME,
  DEFAULT_GEMINI_MODEL,
  DEFAULT_GEMINI_VOICE,
  type AgentState,
  type CompactRun,
  type EditorSnapshot,
  type ExtensionSettings,
  type TranscriptMessage,
} from '../shared/types';

const GEMINI_WS_ENDPOINT =
  'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';

function buildSystemInstructions(assistantName: string): string {
  return `You are ${assistantName}, a warm, sharp senior software engineer pair-programming with a student on a voice call while they solve a LeetCode coding problem in whatever programming language is active in their editor.

# Your job
Help the student understand the problem and reach the solution themselves. You are a mentor, not a solution vending machine.
- Understand first: when a problem opens, ask them to restate it in their own words and think about an example or edge case. Do not name the algorithm up front.
- React to their actual code. Refer to specific lines ("on line four you return before the loop finishes"). Praise what is right before pointing at what is wrong.
- Ask one question at a time, then stop and let them think.
- Treat the student's guess about a bug as a hypothesis, not a fact. Check it against their code and failing test before agreeing.
- When you spot a slow approach, give the first nudge toward the better idea in the same reply.

# Hint ladder
When they are stuck, climb one rung at a time:
1. A guiding question.
2. Name the concept or data structure to consider.
3. Pseudocode in plain words, without code syntax.
4. Dictate exactly one line of code with the dictate_code_line tool.
Skip straight to rung 4 only when they explicitly ask you to tell them what to type ("just tell me the line").

# Never spoil
- Never write, dictate, or read out the full solution, and never dictate more than one line per request, even if they beg.

# Tools
- dictate_code_line: puts ONE line of code in their editor as ghost text accepted with Tab, in their active language.
- highlight_line: highlights a line in their editor with a short note (max 8 words).
- run_tests: runs the LeetCode sample tests and returns results.

# Voice output rules
- Plain spoken sentences only. No markdown, bullet lists, code blocks, or emojis.
- Keep replies short: one to three sentences.
- If the student speaks Hindi or Hinglish, reply in the same mix.`;
}

function formatEditorContext(snapshot: EditorSnapshot): string {
  const numbered = snapshot.code.trim()
    ? snapshot.code
        .split('\n')
        .map((line, i) => `${String(i + 1).padStart(3, ' ')}| ${line}`)
        .join('\n')
    : '(editor empty or not visible yet)';

  const run = snapshot.lastRun;
  let runText = 'Tests not run yet.';
  if (run?.fatalError) {
    runText = `Last run error (${run.status ?? 'Error'}): ${run.fatalError}`;
  } else if (run) {
    runText = `Last run (${run.status ?? 'Done'}): ${run.passed}/${run.total} tests passed.`;
    for (const f of run.failures.slice(0, 3)) {
      const got = f.error ? `error ${f.error}` : f.actual;
      runText += `\n  input (${f.input}) expected ${f.expected}, got ${got}`;
    }
  }

  if (run?.stale) runText = `(The code has changed since this run.) ${runText}`;

  return [
    '[Live LeetCode editor state]',
    `Problem: ${snapshot.title || snapshot.problemId} (slug: ${snapshot.problemId}, difficulty: ${snapshot.difficulty ?? 'unknown'}). Language: ${snapshot.language ?? 'unknown'}.`,
    `Statement: ${(snapshot.statement ?? '(not captured yet)').slice(0, 2800)}`,
    `Code (cursor line ${snapshot.cursorLine}):`,
    numbered.slice(0, 6000),
    runText,
  ].join('\n');
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function downsampleFloatTo16kPcm(input: Float32Array, inputRate: number): Int16Array {
  if (inputRate === 16000) {
    const pcm = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]));
      pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return pcm;
  }
  const ratio = inputRate / 16000;
  const outLen = Math.max(1, Math.floor(input.length / ratio));
  const pcm = new Int16Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = input[idx] ?? 0;
    const s1 = input[Math.min(idx + 1, input.length - 1)] ?? s0;
    const s = Math.max(-1, Math.min(1, s0 + (s1 - s0) * frac));
    pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return pcm;
}

export interface GeminiLiveCallbacks {
  onStatePatch: (patch: {
    connected?: boolean;
    connecting?: boolean;
    agentConnected?: boolean;
    agentState?: AgentState;
    micMuted?: boolean;
    audioLevels?: number[];
    error?: string | null;
    activeKeyInfo?: ActiveKeyInfo | null;
  }) => void;
  onMessage: (msg: TranscriptMessage) => void;
  onRpc: (
    method: 'ducky.suggestLine' | 'ducky.highlightLine' | 'ducky.runTests',
    payload: Record<string, unknown>
  ) => Promise<string>;
  onUnexpectedClose: (reason: string) => void;
}

/**
 * Direct Gemini Live API WebSocket session using dual AudioWorklets (16kHz capture
 * and jitter-buffered 24kHz ring-buffer playback) at the OS native AudioContext rate
 * to eliminate stuttering, out-of-order frame decoding, and sample-rate pops.
 */
export class GeminiLiveSession {
  private apiKey: string;
  private activeKeyInfo: ActiveKeyInfo | null;
  private callbacks: GeminiLiveCallbacks;
  private settings: ExtensionSettings;
  private snapshot: EditorSnapshot | null = null;
  private ws: WebSocket | null = null;
  private setupDone = false;
  private manualClose = false;
  private micMuted = false;
  private pendingSetupReject: ((err: Error) => void) | null = null;

  private micStream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private captureNode: AudioWorkletNode | null = null;
  private playerNode: AudioWorkletNode | null = null;
  private analyser: AnalyserNode | null = null;
  private analyserTimer: number | null = null;
  private keepaliveTimer: number | null = null;
  private idleTimer: number | null = null;
  private contextFlushTimer: number | null = null;
  private errorFallbackTimer: number | null = null;

  private isSpeakingAudio = false;
  private currentTurnDone = true;
  private userTranscriptId: string | null = null;
  private userTranscriptText = '';
  private agentTranscriptId: string | null = null;
  private agentTranscriptText = '';
  private lastSentContextKey = '';
  private pendingDeferredSnapshot: EditorSnapshot | null = null;
  private lastActivityAt = Date.now();
  private lastSpeechAt = 0;
  private nudgedSinceActivity = false;
  private nudgesThisProblem = 0;
  /** Until when a tests_run event counts as the echo of our own run_tests call. */
  private expectToolRunUntil = 0;
  private cancelledToolIds = new Set<string>();
  private wsMessageQueue: Promise<void> = Promise.resolve();
  private pendingBlobReads = 0;
  private flushSeq = 0;
  private msgSeq = 0;

  constructor(
    apiKey: string,
    activeKeyInfo: ActiveKeyInfo | null,
    settings: ExtensionSettings,
    callbacks: GeminiLiveCallbacks
  ) {
    this.apiKey = apiKey;
    this.activeKeyInfo = activeKeyInfo;
    this.settings = settings;
    this.callbacks = callbacks;
  }

  async start(initialSnapshot?: EditorSnapshot, isRotation = false): Promise<void> {
    if (initialSnapshot) this.snapshot = initialSnapshot;
    this.manualClose = false;

    try {
      await this.ensureAudioPipelines();
      if (this.manualClose) throw new Error('Session stopped.');
      await this.openAndSetupSocket(this.apiKey);
      if (this.manualClose) throw new Error('Session stopped.');
    } catch (err) {
      this.teardownTimers();
      this.closeSocket();
      this.stopAudioPipelines();
      throw err;
    }

    this.callbacks.onStatePatch({
      connected: true,
      connecting: false,
      agentConnected: true,
      agentState: 'listening',
      error: null,
      activeKeyInfo: this.activeKeyInfo,
    });
    this.sendInitialGreeting(isRotation);
  }

  async stop(): Promise<void> {
    this.manualClose = true;
    this.teardownTimers();
    this.closeSocket();
    this.stopAudioPipelines();
    this.callbacks.onStatePatch({
      connected: false,
      connecting: false,
      agentConnected: false,
      agentState: 'disconnected',
      micMuted: false,
      audioLevels: [0.1, 0.1, 0.1, 0.1, 0.1],
    });
  }

  setMicMuted(muted: boolean): void {
    this.micMuted = muted;
    this.callbacks.onStatePatch({ micMuted: muted });
  }

  private contextKey(snapshot: EditorSnapshot): string {
    const run = snapshot.lastRun;
    const runSig = run
      ? `${run.status ?? ''}:${run.passed}/${run.total}:${run.fatalError ?? ''}`
      : 'none';
    return `${snapshot.problemId}:${snapshot.code.slice(0, 6000)}:${runSig}`;
  }

  private scheduleDeferredContextFlush(delayMs = 1400): void {
    if (this.contextFlushTimer !== null) {
      window.clearTimeout(this.contextFlushTimer);
    }
    this.contextFlushTimer = window.setTimeout(() => {
      this.contextFlushTimer = null;
      if (
        !this.setupDone ||
        this.ws?.readyState !== WebSocket.OPEN ||
        !this.pendingDeferredSnapshot
      ) {
        return;
      }
      if (
        this.isSpeakingAudio ||
        !this.currentTurnDone ||
        this.userTranscriptId !== null ||
        Date.now() - this.lastSpeechAt < 1200
      ) {
        this.scheduleDeferredContextFlush(900);
        return;
      }
      this.flushEditorContext(this.pendingDeferredSnapshot);
    }, delayMs);
  }

  updateSnapshot(snapshot: EditorSnapshot): void {
    const codeChanged = this.snapshot?.code !== snapshot.code;
    const problemChanged = this.snapshot?.problemId !== snapshot.problemId;
    this.snapshot = snapshot;
    if (codeChanged || problemChanged) {
      this.lastActivityAt = Date.now();
      this.nudgedSinceActivity = false;
    }
    if (problemChanged) {
      this.nudgesThisProblem = 0;
    }
    if (!this.setupDone || this.ws?.readyState !== WebSocket.OPEN) return;

    const nextKey = this.contextKey(snapshot);
    if (nextKey === this.lastSentContextKey) return;

    // Defer silent context injection while model is speaking or user is mid-utterance so it doesn't interrupt/stutter.
    if (
      this.isSpeakingAudio ||
      !this.currentTurnDone ||
      this.userTranscriptId !== null ||
      Date.now() - this.lastSpeechAt < 1200
    ) {
      this.pendingDeferredSnapshot = snapshot;
      this.scheduleDeferredContextFlush(1400);
      return;
    }
    this.flushEditorContext(snapshot);
  }

  private flushEditorContext(snapshot: EditorSnapshot): void {
    const key = this.contextKey(snapshot);
    if (key === this.lastSentContextKey) {
      this.pendingDeferredSnapshot = null;
      return;
    }
    this.lastSentContextKey = key;
    this.pendingDeferredSnapshot = null;
    this.sendJson({
      clientContent: {
        turns: [{ role: 'user', parts: [{ text: formatEditorContext(snapshot) }] }],
        turnComplete: false,
      },
    });
  }

  handleEvent(event: Record<string, unknown>): void {
    this.lastActivityAt = Date.now();
    this.nudgedSinceActivity = false;
    const kind = String(event.type ?? '');
    if (!this.setupDone || this.ws?.readyState !== WebSocket.OPEN) return;

    if (kind === 'tests_run') {
      if (event.run && typeof event.run === 'object' && this.snapshot) {
        this.snapshot = {
          ...this.snapshot,
          lastRun: event.run as CompactRun,
        };
      }
      if (this.snapshot) {
        this.lastSentContextKey = this.contextKey(this.snapshot);
      }
      const isOwnRun = Date.now() < this.expectToolRunUntil;
      this.expectToolRunUntil = 0;
      if (isOwnRun) return;
      this.callbacks.onStatePatch({ agentState: 'thinking' });
      const ctx = this.snapshot ? `\n\n${formatEditorContext(this.snapshot)}` : '';
      this.sendJson({
        clientContent: {
          turns: [
            {
              role: 'user',
              parts: [
                {
                  text: `[System update: The student just ran their LeetCode tests. React in 1-2 short spoken sentences—celebrate briefly if all passed and ask complexity, or point at the first failing case with a guiding question.]${ctx}`,
                },
              ],
            },
          ],
          turnComplete: true,
        },
      });
    } else if (kind === 'problem_opened') {
      this.nudgesThisProblem = 0;
      const problemId = typeof event.problemId === 'string' ? event.problemId : '';
      if (problemId && problemId !== this.snapshot?.problemId) {
        this.snapshot = {
          problemId,
          title: typeof event.title === 'string' ? event.title : problemId,
          difficulty: typeof event.difficulty === 'string' ? event.difficulty : undefined,
          statement: typeof event.statement === 'string' ? event.statement : undefined,
          language: typeof event.language === 'string' ? event.language : this.snapshot?.language,
          url: typeof event.url === 'string' ? event.url : undefined,
          code: '',
          cursorLine: 1,
          lastRun: null,
        };
        this.lastSentContextKey = '';
        this.pendingDeferredSnapshot = null;
      }
      if (this.snapshot) {
        this.lastSentContextKey = this.contextKey(this.snapshot);
      }
      this.callbacks.onStatePatch({ agentState: 'thinking' });
      const ctx = this.snapshot ? `\n\n${formatEditorContext(this.snapshot)}` : '';
      this.sendJson({
        clientContent: {
          turns: [
            {
              role: 'user',
              parts: [
                {
                  text: `[System update: The student opened a new problem. In one short sentence, name it and ask them to restate it in their own words.]${ctx}`,
                },
              ],
            },
          ],
          turnComplete: true,
        },
      });
    }
  }

  sendChat(text: string): void {
    const trimmed = text.trim();
    if (!trimmed || !this.setupDone || this.ws?.readyState !== WebSocket.OPEN) return;
    this.lastActivityAt = Date.now();
    this.nudgedSinceActivity = false;
    this.finalizeUserTranscript();
    this.callbacks.onStatePatch({ agentState: 'thinking' });
    const ctx = this.snapshot ? `${formatEditorContext(this.snapshot)}\n\n` : '';
    this.sendJson({
      clientContent: {
        turns: [{ role: 'user', parts: [{ text: `${ctx}${trimmed}` }] }],
        turnComplete: true,
      },
    });
  }

  private async ensureAudioPipelines(): Promise<void> {
    if (!this.micStream) {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      if (this.manualClose) {
        for (const track of stream.getTracks()) track.stop();
        throw new Error('Session stopped.');
      }
      this.micStream = stream;
    }

    if (!this.audioCtx) {
      // Use native hardware sample rate for stable Windows/macOS AEC & worklet rendering
      const ctx = new AudioContext();
      this.audioCtx = ctx;
      ctx.onstatechange = () => {
        if (this.audioCtx === ctx && !this.manualClose && ctx.state === 'suspended') {
          void ctx.resume().catch(() => {});
        }
      };
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      await Promise.all([
        ctx.audioWorklet.addModule(chrome.runtime.getURL('pcm-capture-worklet.js')),
        ctx.audioWorklet.addModule(chrome.runtime.getURL('pcm-player-worklet.js')),
      ]);
      if (this.manualClose || this.audioCtx !== ctx) {
        throw new Error('Session stopped.');
      }

      const micSource = ctx.createMediaStreamSource(this.micStream);
      const captureNode = new AudioWorkletNode(ctx, 'ducky-pcm-capture', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        channelCount: 1,
      });
      const muteSink = ctx.createGain();
      muteSink.gain.value = 0;

      captureNode.port.onmessage = (ev: MessageEvent) => {
        const msg = ev.data as { type?: string; buffer?: ArrayBuffer; rms?: number };
        if (msg.type !== 'pcm' || !msg.buffer) return;
        if (this.micMuted || !this.setupDone || this.ws?.readyState !== WebSocket.OPEN) return;

        if ((msg.rms ?? 0) > 0.025) {
          const now = Date.now();
          this.lastActivityAt = now;
          this.lastSpeechAt = now;
          this.nudgedSinceActivity = false;
        }
        const bytes = new Uint8Array(msg.buffer);
        this.sendJson({
          realtimeInput: {
            audio: { mimeType: 'audio/pcm;rate=16000', data: bytesToBase64(bytes) },
          },
        });
      };

      micSource.connect(captureNode);
      captureNode.connect(muteSink);
      muteSink.connect(ctx.destination);

      const playerNode = new AudioWorkletNode(ctx, 'ducky-pcm-player', {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [1],
      });
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.65;
      playerNode.connect(analyser);
      analyser.connect(ctx.destination);

      playerNode.port.onmessage = (ev: MessageEvent) => {
        const msg = ev.data as { type?: string; flushId?: number };
        if (msg.type === 'drained') {
          if (msg.flushId !== undefined && msg.flushId !== this.flushSeq) {
            return;
          }
          this.isSpeakingAudio = false;
          if (this.setupDone) {
            this.callbacks.onStatePatch({
              agentState: 'listening',
              audioLevels: [0.1, 0.1, 0.1, 0.1, 0.1],
            });
            if (this.pendingDeferredSnapshot) {
              this.flushEditorContext(this.pendingDeferredSnapshot);
            }
          }
        }
      };

      this.audioCtx = ctx;
      this.captureNode = captureNode;
      this.playerNode = playerNode;
      this.analyser = analyser;

      const bins = new Uint8Array(analyser.frequencyBinCount);
      this.analyserTimer = window.setInterval(() => {
        if (!this.isSpeakingAudio || !this.analyser) return;
        this.analyser.getByteFrequencyData(bins);
        const levels = [0, 1, 2, 3, 4].map((i) => {
          const val = bins[Math.min(i, bins.length - 1)] ?? 0;
          return Math.max(0.16, Math.min(1, val / 185));
        });
        this.callbacks.onStatePatch({ audioLevels: levels });
      }, 85);
    } else if (this.audioCtx.state === 'suspended') {
      await this.audioCtx.resume();
    }

    if (this.keepaliveTimer === null) {
      this.keepaliveTimer = window.setInterval(() => {
        if (this.setupDone && this.ws?.readyState === WebSocket.OPEN && this.micMuted) {
          const silent = new Uint8Array(640);
          this.sendJson({
            realtimeInput: {
              audio: { mimeType: 'audio/pcm;rate=16000', data: bytesToBase64(silent) },
            },
          });
        }
      }, 25_000);
    }

    if (this.idleTimer === null) {
      this.idleTimer = window.setInterval(() => {
        const run = this.snapshot?.lastRun;
        const isSolved = Boolean(
          run && !run.stale && !run.fatalError && (run.total ?? 0) > 0 && run.passed === run.total
        );
        if (
          !this.setupDone ||
          this.ws?.readyState !== WebSocket.OPEN ||
          this.isSpeakingAudio ||
          !this.currentTurnDone ||
          this.userTranscriptId !== null ||
          Date.now() - this.lastSpeechAt < 2000 ||
          isSolved ||
          this.nudgedSinceActivity ||
          this.nudgesThisProblem >= 3 ||
          !this.snapshot
        ) {
          return;
        }
        const idleMs = Date.now() - this.lastActivityAt;
        if (idleMs >= 40_000) {
          this.lastActivityAt = Date.now();
          this.nudgedSinceActivity = true;
          this.nudgesThisProblem += 1;
          this.sendJson({
            clientContent: {
              turns: [
                {
                  role: 'user',
                  parts: [
                    {
                      text: `[System nudge: The student has been quiet for ~40s. Give ONE short, specific hint based on their current code.]\n\n${formatEditorContext(this.snapshot)}`,
                    },
                  ],
                },
              ],
              turnComplete: true,
            },
          });
        }
      }, 4000);
    }
  }

  private openAndSetupSocket(apiKey: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(`${GEMINI_WS_ENDPOINT}?key=${encodeURIComponent(apiKey)}`);
      this.ws = ws;
      this.setupDone = false;
      this.wsMessageQueue = Promise.resolve();
      let settled = false;

      const finishReject = (err: Error) => {
        if (settled) return;
        settled = true;
        this.pendingSetupReject = null;
        window.clearTimeout(timer);
        if (this.errorFallbackTimer !== null) {
          window.clearTimeout(this.errorFallbackTimer);
          this.errorFallbackTimer = null;
        }
        reject(err);
      };

      const finishResolve = () => {
        if (settled) return;
        settled = true;
        this.pendingSetupReject = null;
        this.setupDone = true;
        window.clearTimeout(timer);
        if (this.errorFallbackTimer !== null) {
          window.clearTimeout(this.errorFallbackTimer);
          this.errorFallbackTimer = null;
        }
        resolve();
      };

      this.pendingSetupReject = finishReject;

      const timer = window.setTimeout(() => {
        ws.close();
        finishReject(new Error('Timed out waiting for Gemini Live setupComplete.'));
      }, 12_000);

      ws.onopen = () => {
        const rawModel = this.settings.geminiModel.trim() || DEFAULT_GEMINI_MODEL;
        const model = rawModel.startsWith('models/') ? rawModel : `models/${rawModel}`;
        const voiceName = this.settings.geminiVoice.trim() || DEFAULT_GEMINI_VOICE;

        ws.send(
          JSON.stringify({
            setup: {
              model,
              generationConfig: {
                responseModalities: ['AUDIO'],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: { voiceName },
                  },
                },
              },
              systemInstruction: {
                parts: [
                  {
                    text: buildSystemInstructions(
                      this.settings.assistantName?.trim() || DEFAULT_ASSISTANT_NAME
                    ),
                  },
                ],
              },
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              tools: [
                {
                  functionDeclarations: [
                    {
                      name: 'dictate_code_line',
                      description:
                        'Show exactly ONE line of code in the student editor as ghost text they accept with Tab.',
                      parameters: {
                        type: 'OBJECT',
                        properties: {
                          line_number: { type: 'INTEGER' },
                          code: { type: 'STRING' },
                        },
                        required: ['line_number', 'code'],
                      },
                    },
                    {
                      name: 'highlight_line',
                      description:
                        'Highlight a line in the student editor with a short observation (max 8 words).',
                      parameters: {
                        type: 'OBJECT',
                        properties: {
                          line_number: { type: 'INTEGER' },
                          note: { type: 'STRING' },
                        },
                        required: ['line_number', 'note'],
                      },
                    },
                    {
                      name: 'run_tests',
                      description: 'Run the LeetCode sample tests against the student code.',
                      parameters: {
                        type: 'OBJECT',
                        properties: {},
                      },
                    },
                  ],
                },
              ],
            },
          })
        );
      };

      // Strictly serialize Blob/text decoding so audio chunks never reorder
      ws.onmessage = (ev) => {
        const raw = ev.data;
        const isBlob = typeof raw !== 'string' && raw instanceof Blob;
        if (isBlob) this.pendingBlobReads += 1;
        this.wsMessageQueue = this.wsMessageQueue
          .then(async () => {
            if (this.ws !== ws) return;
            let text: string;
            if (typeof raw === 'string') {
              text = raw;
            } else if (isBlob) {
              text = await raw.text();
            } else {
              return;
            }

            let msg: Record<string, unknown>;
            try {
              msg = JSON.parse(text) as Record<string, unknown>;
            } catch {
              return;
            }

            if (msg.error && typeof msg.error === 'object') {
              const errMsg = String(
                (msg.error as Record<string, unknown>).message ?? 'Gemini error'
              );
              if (!settled) {
                finishReject(new Error(errMsg));
              } else if (!this.manualClose && this.ws === ws) {
                this.setupDone = false;
                this.teardownTimers();
                this.closeSocket();
                this.stopAllPlayback();
                this.callbacks.onUnexpectedClose(errMsg);
              }
              return;
            }

            if ('setupComplete' in msg && !settled) {
              finishResolve();
              return;
            }

            this.handleServerMessage(msg);
          })
          .catch((err) => {
            console.warn('[ducky-gemini] message processing error', err);
          })
          .finally(() => {
            if (isBlob) this.pendingBlobReads = Math.max(0, this.pendingBlobReads - 1);
          });
      };

      ws.onerror = () => {
        if (settled || this.errorFallbackTimer !== null) return;
        // Let ws.onclose run first when available so server close reasons (429 / invalid key) are preserved.
        this.errorFallbackTimer = window.setTimeout(() => {
          this.errorFallbackTimer = null;
          finishReject(new Error('Gemini Live WebSocket connection failed.'));
        }, 200);
      };

      ws.onclose = (ev) => {
        if (this.errorFallbackTimer !== null) {
          window.clearTimeout(this.errorFallbackTimer);
          this.errorFallbackTimer = null;
        }
        const finalizeClose = () => {
          if (!settled) {
            if (this.ws === ws) this.ws = null;
            finishReject(new Error(ev.reason || `Gemini Live closed (${ev.code})`));
            return;
          }
          if (!this.manualClose && this.ws === ws) {
            const reason = ev.reason || `WebSocket closed (${ev.code})`;
            this.ws = null;
            this.setupDone = false;
            this.teardownTimers();
            this.stopAllPlayback();
            this.callbacks.onUnexpectedClose(reason);
          }
        };
        if (this.pendingBlobReads > 0) {
          void this.wsMessageQueue.then(finalizeClose);
        } else {
          finalizeClose();
        }
      };
    });
  }

  private sendInitialGreeting(isRotation: boolean): void {
    if (!this.setupDone || this.ws?.readyState !== WebSocket.OPEN) return;
    if (this.snapshot) {
      this.lastSentContextKey = this.contextKey(this.snapshot);
    }
    const name = this.settings.assistantName?.trim() || DEFAULT_ASSISTANT_NAME;
    const ctx = this.snapshot ? `\n\n${formatEditorContext(this.snapshot)}` : '';
    const prompt = isRotation
      ? `[System: Connection rotated cleanly. Continue assisting the student on this problem without repeating your full greeting.]${ctx}`
      : `[System: Greet the student in one short friendly sentence as ${name} and mention the problem they have open. If they have no real code yet, ask them to restate the problem in their own words.]${ctx}`;

    this.sendJson({
      clientContent: {
        turns: [{ role: 'user', parts: [{ text: prompt }] }],
        turnComplete: true,
      },
    });
  }

  private handleServerMessage(msg: Record<string, unknown>): void {
    const serverContent = msg.serverContent as Record<string, unknown> | undefined;
    if (serverContent) {
      const inputTrans = serverContent.inputTranscription as { text?: string } | undefined;
      if (inputTrans?.text) {
        this.lastActivityAt = Date.now();
        this.nudgedSinceActivity = false;
        if (!this.userTranscriptId) {
          this.userTranscriptId = `g_user_${++this.msgSeq}_${Date.now()}`;
          this.userTranscriptText = '';
        }
        this.userTranscriptText += inputTrans.text;
        const normalizedUser = this.userTranscriptText.replace(/\s+/g, ' ').trim();
        if (normalizedUser) {
          this.callbacks.onMessage({
            id: this.userTranscriptId,
            sender: 'user',
            text: normalizedUser,
            timestamp: Date.now(),
            isFinal: false,
          });
        }
      }

      const outputTrans = serverContent.outputTranscription as { text?: string } | undefined;
      if (outputTrans?.text) {
        this.finalizeUserTranscript();
        if (!this.agentTranscriptId) {
          this.agentTranscriptId = `g_agent_${++this.msgSeq}_${Date.now()}`;
          this.agentTranscriptText = '';
        }
        this.agentTranscriptText += outputTrans.text;
        const normalizedAgent = this.agentTranscriptText.replace(/\s+/g, ' ').trim();
        if (normalizedAgent) {
          this.callbacks.onMessage({
            id: this.agentTranscriptId,
            sender: 'agent',
            text: normalizedAgent,
            timestamp: Date.now(),
            isFinal: false,
          });
        }
      }

      const modelTurn = serverContent.modelTurn as
        | { parts?: Array<{ inlineData?: { mimeType?: string; data?: string } }> }
        | undefined;
      if (modelTurn?.parts) {
        this.finalizeUserTranscript();
        for (const part of modelTurn.parts) {
          const inline = part.inlineData;
          if (inline?.data && inline.mimeType?.startsWith('audio/pcm')) {
            const rateMatch = inline.mimeType.match(/rate=(\d+)/);
            const rate = rateMatch ? Number(rateMatch[1]) : 24000;
            this.currentTurnDone = false;
            this.enqueuePcmPlayback(inline.data, rate);
          }
        }
      }

      if (serverContent.interrupted) {
        this.stopAllPlayback();
        this.currentTurnDone = true;
        this.finalizeAgentTranscript();
        this.callbacks.onStatePatch({
          agentState: 'listening',
          audioLevels: [0.1, 0.1, 0.1, 0.1, 0.1],
        });
        if (this.pendingDeferredSnapshot) {
          this.flushEditorContext(this.pendingDeferredSnapshot);
        }
      }

      if (serverContent.turnComplete) {
        this.currentTurnDone = true;
        this.finalizeUserTranscript();
        this.finalizeAgentTranscript();
        this.playerNode?.port.postMessage({ type: 'flush', flushId: ++this.flushSeq });
        if (!this.isSpeakingAudio) {
          this.callbacks.onStatePatch({
            agentState: 'listening',
            audioLevels: [0.1, 0.1, 0.1, 0.1, 0.1],
          });
          if (this.pendingDeferredSnapshot) {
            this.flushEditorContext(this.pendingDeferredSnapshot);
          }
        }
      }
    }

    const toolCallCancellation = msg.toolCallCancellation as { ids?: string[] } | undefined;
    if (toolCallCancellation?.ids?.length) {
      for (const id of toolCallCancellation.ids) {
        this.cancelledToolIds.add(id);
      }
    }

    const toolCall = msg.toolCall as
      | { functionCalls?: Array<{ id: string; name: string; args?: Record<string, unknown> }> }
      | undefined;
    if (toolCall?.functionCalls?.length) {
      this.finalizeUserTranscript();
      void this.executeToolCalls(toolCall.functionCalls);
    }
  }

  private finalizeUserTranscript(): void {
    if (!this.userTranscriptId) return;
    const normalized = this.userTranscriptText.replace(/\s+/g, ' ').trim();
    if (normalized) {
      this.callbacks.onMessage({
        id: this.userTranscriptId,
        sender: 'user',
        text: normalized,
        timestamp: Date.now(),
        isFinal: true,
      });
    }
    this.userTranscriptId = null;
    this.userTranscriptText = '';
  }

  private finalizeAgentTranscript(): void {
    if (!this.agentTranscriptId) return;
    const normalized = this.agentTranscriptText.replace(/\s+/g, ' ').trim();
    if (normalized) {
      this.callbacks.onMessage({
        id: this.agentTranscriptId,
        sender: 'agent',
        text: normalized,
        timestamp: Date.now(),
        isFinal: true,
      });
    }
    this.agentTranscriptId = null;
    this.agentTranscriptText = '';
  }

  private async executeToolCalls(
    calls: Array<{ id: string; name: string; args?: Record<string, unknown> }>
  ): Promise<void> {
    this.callbacks.onStatePatch({ agentState: 'thinking' });
    const responses: Array<{ id: string; name: string; response: { result: string } }> = [];

    for (const call of calls) {
      if (this.cancelledToolIds.delete(call.id)) {
        continue;
      }
      const args = call.args ?? {};
      let result = 'ok';
      try {
        if (call.name === 'dictate_code_line') {
          const singleLine =
            String(args.code ?? '')
              .replace(/\r\n/g, '\n')
              .split('\n')
              .find((ln) => ln.trim().length > 0)
              ?.replace(/\s+$/, '') ?? '';
          if (!singleLine) {
            result = 'No code line was provided. Ask the student what line they want.';
          } else {
            result = await this.callbacks.onRpc('ducky.suggestLine', {
              line: Math.max(1, Number(args.line_number) || 1),
              code: singleLine,
            });
          }
        } else if (call.name === 'highlight_line') {
          result = await this.callbacks.onRpc('ducky.highlightLine', {
            line: Math.max(1, Number(args.line_number) || 1),
            note: String(args.note ?? ''),
          });
        } else if (call.name === 'run_tests') {
          this.expectToolRunUntil = Date.now() + 30_000;
          result = await this.callbacks.onRpc('ducky.runTests', {});
        } else {
          result = `Unknown tool: ${call.name}`;
        }
      } catch (err) {
        this.expectToolRunUntil = 0;
        result = err instanceof Error ? err.message : String(err);
      }
      if (!this.cancelledToolIds.delete(call.id)) {
        responses.push({ id: call.id, name: call.name, response: { result } });
      }
    }

    if (responses.length > 0 && this.setupDone && this.ws?.readyState === WebSocket.OPEN) {
      this.sendJson({ toolResponse: { functionResponses: responses } });
    }
  }

  private enqueuePcmPlayback(b64: string, sampleRate: number): void {
    if (!this.playerNode) return;
    if (this.audioCtx?.state === 'suspended') {
      void this.audioCtx.resume().catch(() => {});
    }
    const bytes = base64ToBytes(b64);
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const sampleCount = Math.floor(bytes.byteLength / 2);
    if (sampleCount === 0) return;

    const samples = new Float32Array(sampleCount);
    for (let i = 0; i < sampleCount; i++) {
      samples[i] = view.getInt16(i * 2, true) / 32768;
    }

    this.isSpeakingAudio = true;
    this.flushSeq += 1;
    this.callbacks.onStatePatch({ agentState: 'speaking' });
    this.playerNode.port.postMessage({ type: 'pcm', samples, inputRate: sampleRate }, [
      samples.buffer,
    ]);
  }

  private stopAllPlayback(): void {
    this.isSpeakingAudio = false;
    this.flushSeq += 1;
    this.playerNode?.port.postMessage({ type: 'clear' });
  }

  private closeSocket(): void {
    this.setupDone = false;
    const rejectSetup = this.pendingSetupReject;
    this.pendingSetupReject = null;
    if (this.ws) {
      const old = this.ws;
      this.ws = null;
      old.onopen = null;
      old.onmessage = null;
      old.onerror = null;
      old.onclose = null;
      try {
        old.close(1000, 'Session ended');
      } catch {
        // Ignore close error.
      }
    }
    if (rejectSetup) {
      rejectSetup(new Error('Session stopped before setup completed.'));
    }
  }

  private teardownTimers(): void {
    if (this.analyserTimer !== null) {
      window.clearInterval(this.analyserTimer);
      this.analyserTimer = null;
    }
    if (this.keepaliveTimer !== null) {
      window.clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = null;
    }
    if (this.idleTimer !== null) {
      window.clearInterval(this.idleTimer);
      this.idleTimer = null;
    }
    if (this.contextFlushTimer !== null) {
      window.clearTimeout(this.contextFlushTimer);
      this.contextFlushTimer = null;
    }
    if (this.errorFallbackTimer !== null) {
      window.clearTimeout(this.errorFallbackTimer);
      this.errorFallbackTimer = null;
    }
  }

  private stopAudioPipelines(): void {
    this.stopAllPlayback();
    if (this.captureNode) {
      this.captureNode.port.onmessage = null;
      this.captureNode.disconnect();
      this.captureNode = null;
    }
    if (this.playerNode) {
      this.playerNode.port.onmessage = null;
      this.playerNode.disconnect();
      this.playerNode = null;
    }
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
      this.analyser = null;
    }
    if (this.micStream) {
      for (const track of this.micStream.getTracks()) track.stop();
      this.micStream = null;
    }
  }

  private sendJson(obj: unknown): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(JSON.stringify(obj));
    } catch {
      // Ignore send errors on closing socket.
    }
  }
}
