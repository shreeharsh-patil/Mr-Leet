import { beforeAll, describe, expect, it } from 'vitest';

interface ProcessorInstance {
  port: {
    onmessage: ((ev: { data: unknown }) => void) | null;
    postMessage: (msg: unknown, transfer?: unknown[]) => void;
  };
  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean;
}

const registered = new Map<string, new () => ProcessorInstance>();

beforeAll(async () => {
  const g = globalThis as Record<string, unknown>;
  g.sampleRate = 48000;
  g.AudioWorkletProcessor = class {
    port = {
      onmessage: null as ((ev: { data: unknown }) => void) | null,
      postMessage: (_msg: unknown) => {},
    };
  };
  g.registerProcessor = (name: string, ctor: new () => ProcessorInstance) => {
    registered.set(name, ctor);
  };

  await import('../src/offscreen/pcm-player-worklet');
  await import('../src/offscreen/pcm-capture-worklet');
});

describe('PcmPlayerProcessor', () => {
  it('immediately posts drained when flush arrives with an empty ring', () => {
    const Ctor = registered.get('ducky-pcm-player')!;
    const proc = new Ctor();
    const posted: unknown[] = [];
    proc.port.postMessage = (msg) => posted.push(msg);

    proc.port.onmessage?.({ data: { type: 'flush' } });
    expect(posted).toEqual([{ type: 'drained' }]);
  });

  it('plays short <160ms utterances on flush and emits drained when finished', () => {
    const Ctor = registered.get('ducky-pcm-player')!;
    const proc = new Ctor();
    const posted: unknown[] = [];
    proc.port.postMessage = (msg) => posted.push(msg);

    // 24 samples at 24kHz = 1ms (48 samples at 48kHz)
    const samples = new Float32Array(24).fill(0.5);
    proc.port.onmessage?.({ data: { type: 'pcm', samples, inputRate: 24000 } });
    proc.port.onmessage?.({ data: { type: 'flush' } });

    const out = new Float32Array(128);
    proc.process([], [[out]]);
    expect(out[0]).toBeCloseTo(0.5, 4);
    expect(posted).toEqual([{ type: 'drained' }]);
  });

  it('preserves resampler continuity on mid-turn jitter underruns and adapts buffer', () => {
    const Ctor = registered.get('ducky-pcm-player')!;
    const proc = new Ctor();
    const posted: unknown[] = [];
    proc.port.postMessage = (msg) => posted.push(msg);

    // Prime with 200ms at 24kHz (4800 samples -> ~9600 at 48kHz)
    const chunk1 = new Float32Array(4800).fill(0.4);
    proc.port.onmessage?.({ data: { type: 'pcm', samples: chunk1, inputRate: 24000 } });

    const out = new Float32Array(128);
    // Drain all queued audio mid-turn without sending flush
    for (let i = 0; i < 80; i++) {
      proc.process([], [[out]]);
    }
    // Should NOT emit drained because turnEnding is false
    expect(posted).toEqual([]);

    // Next chunk arrives after underrun -> adapted prebuffer (~220ms) prevents immediate premature stutter
    const smallBurst = new Float32Array(4000).fill(0.3); // ~166ms (< adapted 220ms)
    proc.port.onmessage?.({ data: { type: 'pcm', samples: smallBurst, inputRate: 24000 } });
    proc.process([], [[out]]);
    // Still buffering to the larger jitter margin
    expect(out[0]).toBe(0);

    // Second burst crosses the adapted 220ms threshold and plays smoothly
    proc.port.onmessage?.({ data: { type: 'pcm', samples: smallBurst, inputRate: 24000 } });
    proc.process([], [[out]]);
    expect(out[0]).toBeGreaterThan(0.25);
  });

  it('ramps down smoothly across multiple render quanta on clear without clicking', () => {
    const Ctor = registered.get('ducky-pcm-player')!;
    const proc = new Ctor();
    const chunk = new Float32Array(4800).fill(0.8);
    proc.port.onmessage?.({ data: { type: 'pcm', samples: chunk, inputRate: 24000 } });

    const block1 = new Float32Array(128);
    proc.process([], [[block1]]);
    expect(block1[127]).toBeCloseTo(0.8, 3);

    proc.port.onmessage?.({ data: { type: 'clear' } });

    const fade1 = new Float32Array(128);
    const fade2 = new Float32Array(128);
    const fade3 = new Float32Array(128);
    proc.process([], [[fade1]]);
    proc.process([], [[fade2]]);
    proc.process([], [[fade3]]);

    // 6ms at 48kHz = 288 samples -> spans fade1, fade2, and first 32 samples of fade3
    expect(fade1[0]).toBeLessThan(0.8);
    expect(fade1[127]).toBeGreaterThan(0.35);
    expect(fade2[0]).toBeLessThan(fade1[127]);
    expect(fade2[127]).toBeGreaterThan(0.05);
    expect(fade3[127]).toBe(0);
  });

  it('does not duplicate the final sample on flush when inputRate equals context sampleRate', () => {
    const Ctor = registered.get('ducky-pcm-player')!;
    const proc = new Ctor();
    const posted: unknown[] = [];
    proc.port.postMessage = (msg) => posted.push(msg);

    const samples = new Float32Array([0.1, 0.2, 0.3, 0.4]);
    proc.port.onmessage?.({ data: { type: 'pcm', samples, inputRate: 48000 } });
    proc.port.onmessage?.({ data: { type: 'flush' } });

    const out = new Float32Array(128);
    proc.process([], [[out]]);
    expect(out[0]).toBeCloseTo(0.1, 5);
    expect(out[1]).toBeCloseTo(0.2, 5);
    expect(out[2]).toBeCloseTo(0.3, 5);
    expect(out[3]).toBeCloseTo(0.4, 5);
    // Decays immediately after sample index 3 instead of repeating 0.4 at index 4
    expect(out[4]).toBeLessThan(0.35);
    expect(posted).toEqual([{ type: 'drained' }]);
  });
});

describe('PcmCaptureProcessor', () => {
  it('downsamples 48kHz audio into 640-sample 16kHz Int16 PCM chunks with anti-aliasing', () => {
    const Ctor = registered.get('ducky-pcm-capture')!;
    const proc = new Ctor();
    const chunks: Array<{ buffer: ArrayBuffer; rms: number }> = [];
    proc.port.postMessage = (msg) => {
      chunks.push(msg as { buffer: ArrayBuffer; rms: number });
    };

    // 1920 samples at 48kHz = 40ms -> 640 samples at 16kHz (15 blocks of 128 samples)
    const block = new Float32Array(128).fill(0.5);
    for (let i = 0; i < 15; i++) {
      proc.process([[block]], []);
    }
    expect(chunks).toHaveLength(1);
    const pcm = new Int16Array(chunks[0].buffer);
    expect(pcm.length).toBe(640);
    // Steady DC 0.5 settles cleanly to ~0.5 * 0x7fff after lowpass transient
    expect(pcm[639]).toBeGreaterThan(16000);
    expect(chunks[0].rms).toBeGreaterThan(0.45);
  });
});
