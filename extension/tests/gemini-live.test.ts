import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GeminiLiveSession } from '../src/offscreen/gemini-live';
import { isInvalidKeyError, isRateLimitOrQuotaError } from '../src/shared/key-rotator';
import { DEFAULT_SETTINGS, type EditorSnapshot } from '../src/shared/types';

class FakeWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: FakeWebSocket[] = [];

  readyState = FakeWebSocket.CONNECTING;
  sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((ev: { code: number; reason: string }) => void) | null = null;

  constructor(public url: string) {
    FakeWebSocket.instances.push(this);
  }

  send(data: string) {
    this.sent.push(data);
  }

  close(code = 1000, reason = '') {
    this.readyState = FakeWebSocket.CLOSED;
    this.onclose?.({ code, reason });
  }
}

function setupBrowserMocks() {
  const playerPort = {
    onmessage: null as ((ev: { data: unknown }) => void) | null,
    postMessage: vi.fn(),
  };
  const capturePort = {
    onmessage: null as ((ev: { data: unknown }) => void) | null,
    postMessage: vi.fn(),
  };

  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('WebSocket', FakeWebSocket);
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'iccplcgomaancomnejfphffelgphflkp',
      getURL: (p: string) => `chrome-extension://iccplcgomaancomnejfphffelgphflkp/${p}`,
    },
  });
  vi.stubGlobal('navigator', {
    mediaDevices: {
      getUserMedia: vi.fn(async () => ({
        getTracks: () => [{ stop: vi.fn() }],
      })),
    },
  });
  vi.stubGlobal(
    'AudioContext',
    class {
      state = 'running';
      destination = {};
      onstatechange: (() => void) | null = null;
      audioWorklet = { addModule: vi.fn(async () => {}) };
      resume = vi.fn(async () => {});
      close = vi.fn(async () => {});
      createMediaStreamSource = vi.fn(() => ({ connect: vi.fn() }));
      createGain = vi.fn(() => ({ gain: { value: 1 }, connect: vi.fn() }));
      createAnalyser = vi.fn(() => ({
        fftSize: 64,
        smoothingTimeConstant: 0.65,
        frequencyBinCount: 32,
        connect: vi.fn(),
        getByteFrequencyData: vi.fn(),
      }));
    }
  );
  vi.stubGlobal(
    'AudioWorkletNode',
    class {
      port: typeof playerPort;
      connect = vi.fn();
      disconnect = vi.fn();
      constructor(_ctx: unknown, name: string) {
        this.port = name === 'ducky-pcm-player' ? playerPort : capturePort;
      }
    }
  );

  return { playerPort, capturePort };
}

describe('GeminiLiveSession', () => {
  beforeEach(() => {
    FakeWebSocket.instances = [];
    setupBrowserMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('preserves close reason when ws.onerror fires immediately before ws.onclose', async () => {
    const session = new GeminiLiveSession('bad-key', null, DEFAULT_SETTINGS, {
      onStatePatch: vi.fn(),
      onMessage: vi.fn(),
      onRpc: vi.fn(async () => 'ok'),
      onUnexpectedClose: vi.fn(),
    });

    const startPromise = session.start();
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    const ws = FakeWebSocket.instances[0];

    ws.onerror?.();
    ws.onclose?.({ code: 1008, reason: 'API key not valid. Please pass a valid API key.' });

    let capturedError: Error | null = null;
    try {
      await startPromise;
    } catch (err) {
      capturedError = err as Error;
    }
    expect(capturedError).not.toBeNull();
    expect(capturedError?.message).toContain('API key not valid');
    expect(isInvalidKeyError(capturedError?.message ?? '')).toBe(true);
  });

  it('triggers onUnexpectedClose on mid-session error payloads and syncs tests_run / problem_opened state', async () => {
    const onUnexpectedClose = vi.fn();
    const onStatePatch = vi.fn();
    const snapshot: EditorSnapshot = {
      problemId: 'two-sum',
      title: '1. Two Sum',
      code: 'function twoSum() {}',
      cursorLine: 1,
      lastRun: null,
    };

    const session = new GeminiLiveSession('AIzaValidKey1234', null, DEFAULT_SETTINGS, {
      onStatePatch,
      onMessage: vi.fn(),
      onRpc: vi.fn(async () => 'ok'),
      onUnexpectedClose,
    });

    const startPromise = session.start(snapshot);
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    const ws = FakeWebSocket.instances[0];
    ws.readyState = FakeWebSocket.OPEN;
    ws.onopen?.();
    ws.onmessage?.({ data: JSON.stringify({ setupComplete: {} }) });
    await startPromise;

    const sentAfterGreeting = ws.sent.length;
    // Cursor-only snapshot update should NOT send clientContent
    session.updateSnapshot({ ...snapshot, cursorLine: 2 });
    expect(ws.sent.length).toBe(sentAfterGreeting);

    // tests_run updates snapshot.lastRun before formatting context
    session.handleEvent({
      type: 'tests_run',
      problemId: 'two-sum',
      run: { passed: 1, total: 3, status: 'Wrong Answer', failures: [] },
    });
    const testsMsg = JSON.parse(ws.sent[ws.sent.length - 1]);
    expect(testsMsg.clientContent.turns[0].parts[0].text).toContain('Wrong Answer');
    expect(testsMsg.clientContent.turns[0].parts[0].text).toContain('1/3 tests passed');

    // problem_opened replaces previous problem context cleanly
    session.handleEvent({
      type: 'problem_opened',
      problemId: 'valid-parentheses',
      title: '20. Valid Parentheses',
      difficulty: 'Easy',
    });
    const probMsg = JSON.parse(ws.sent[ws.sent.length - 1]);
    expect(probMsg.clientContent.turns[0].parts[0].text).toContain('20. Valid Parentheses');
    expect(probMsg.clientContent.turns[0].parts[0].text).not.toContain('function twoSum');

    // Mid-session quota error triggers onUnexpectedClose so key rotator rotates
    ws.onmessage?.({
      data: JSON.stringify({ error: { message: '429 RESOURCE_EXHAUSTED quota exceeded' } }),
    });
    await vi.waitFor(() => expect(onUnexpectedClose).toHaveBeenCalledTimes(1));
    expect(isRateLimitOrQuotaError(onUnexpectedClose.mock.calls[0][0])).toBe(true);

    await session.stop();
  });

  it('aborts cleanly if stop() is called while getUserMedia is still pending', async () => {
    let resolveMic!: (stream: { getTracks: () => Array<{ stop: ReturnType<typeof vi.fn> }> }) => void;
    const trackStop = vi.fn();
    (navigator.mediaDevices.getUserMedia as ReturnType<typeof vi.fn>).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveMic = resolve;
        })
    );

    const session = new GeminiLiveSession('AIzaValidKey1234', null, DEFAULT_SETTINGS, {
      onStatePatch: vi.fn(),
      onMessage: vi.fn(),
      onRpc: vi.fn(async () => 'ok'),
      onUnexpectedClose: vi.fn(),
    });

    const startPromise = session.start();
    await session.stop();
    resolveMic({ getTracks: () => [{ stop: trackStop }] });

    await expect(startPromise).rejects.toThrow('Session stopped.');
    expect(trackStop).toHaveBeenCalledTimes(1);
    expect(FakeWebSocket.instances).toHaveLength(0);
  });

  it('sanitizes dictate_code_line to a single line and skips duplicate context after tool run', async () => {
    const onRpc = vi.fn(async (method: string) =>
      method === 'ducky.runTests' ? JSON.stringify({ passed: 2, total: 2, failures: [] }) : 'shown'
    );
    const snapshot: EditorSnapshot = {
      problemId: 'two-sum',
      title: '1. Two Sum',
      code: 'function twoSum() {}',
      cursorLine: 1,
      lastRun: null,
    };

    const session = new GeminiLiveSession('AIzaValidKey1234', null, DEFAULT_SETTINGS, {
      onStatePatch: vi.fn(),
      onMessage: vi.fn(),
      onRpc,
      onUnexpectedClose: vi.fn(),
    });

    const startPromise = session.start(snapshot);
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    const ws = FakeWebSocket.instances[0];
    ws.readyState = FakeWebSocket.OPEN;
    ws.onopen?.();
    ws.onmessage?.({ data: JSON.stringify({ setupComplete: {} }) });
    await startPromise;

    ws.onmessage?.({
      data: JSON.stringify({
        toolCall: {
          functionCalls: [
            {
              id: 'call-1',
              name: 'dictate_code_line',
              args: { line_number: 0, code: '\r\n  const seen = new Map();\r\n  return [];' },
            },
            {
              id: 'call-2',
              name: 'run_tests',
              args: {},
            },
          ],
        },
      }),
    });

    await vi.waitFor(() => expect(onRpc).toHaveBeenCalledTimes(2));
    expect(onRpc).toHaveBeenNthCalledWith(1, 'ducky.suggestLine', {
      line: 1,
      code: '  const seen = new Map();',
    });

    const runPayload = { passed: 2, total: 2, failures: [] };
    session.handleEvent({ type: 'tests_run', problemId: 'two-sum', run: runPayload });
    const countAfterToolRunEvent = ws.sent.length;
    // Matching snapshot with same run should not re-inject duplicate editor context
    session.updateSnapshot({ ...snapshot, lastRun: runPayload });
    expect(ws.sent.length).toBe(countAfterToolRunEvent);

    await session.stop();
  });

  it('does not send idle nudges once problem is solved and limits to one nudge per idle stretch', async () => {
    vi.useFakeTimers();
    const session = new GeminiLiveSession('AIzaValidKey1234', null, DEFAULT_SETTINGS, {
      onStatePatch: vi.fn(),
      onMessage: vi.fn(),
      onRpc: vi.fn(async () => 'ok'),
      onUnexpectedClose: vi.fn(),
    });

    const snapshot: EditorSnapshot = {
      problemId: 'two-sum',
      title: '1. Two Sum',
      code: 'function twoSum() {}',
      cursorLine: 1,
      lastRun: null,
    };

    const startPromise = session.start(snapshot);
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    const ws = FakeWebSocket.instances[0];
    ws.readyState = FakeWebSocket.OPEN;
    ws.onopen?.();
    ws.onmessage?.({ data: JSON.stringify({ setupComplete: {} }) });
    await startPromise;

    const initialSent = ws.sent.length;
    // Advance 90s -> should fire at most ONCE because user has not interacted since nudge
    await vi.advanceTimersByTimeAsync(90_000);
    expect(ws.sent.length).toBe(initialSent + 1);
    expect(ws.sent[ws.sent.length - 1]).toContain('System nudge');

    // Mark problem as solved -> idle timer should not nudge again even after 60s
    session.updateSnapshot({
      ...snapshot,
      lastRun: { passed: 3, total: 3, status: 'Accepted', failures: [] },
    });
    const afterSolvedCount = ws.sent.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ws.sent.length).toBe(afterSolvedCount);

    await session.stop();
  });

  it('resumes nudging once a solved run is out of date', async () => {
    vi.useFakeTimers();
    const session = new GeminiLiveSession('AIzaValidKey1234', null, DEFAULT_SETTINGS, {
      onStatePatch: vi.fn(),
      onMessage: vi.fn(),
      onRpc: vi.fn(async () => 'ok'),
      onUnexpectedClose: vi.fn(),
    });
    const startPromise = session.start({
      problemId: 'two-sum',
      title: '1. Two Sum',
      code: 'function twoSum() {}',
      cursorLine: 1,
      lastRun: { passed: 3, total: 3, status: 'Accepted', failures: [], stale: true },
    });
    await vi.waitFor(() => expect(FakeWebSocket.instances).toHaveLength(1));
    const ws = FakeWebSocket.instances[0];
    ws.readyState = FakeWebSocket.OPEN;
    ws.onopen?.();
    ws.onmessage?.({ data: JSON.stringify({ setupComplete: {} }) });
    await startPromise;
    await vi.advanceTimersByTimeAsync(90_000);
    expect(ws.sent.at(-1)).toContain('System nudge');
    await session.stop();
  });
});
