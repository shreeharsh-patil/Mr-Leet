export {};

declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
  process(
    inputs: Float32Array[][],
    outputs: Float32Array[][],
    parameters: Record<string, Float32Array>
  ): boolean;
}
declare function registerProcessor(name: string, processorCtor: new () => AudioWorkletProcessor): void;

class PcmPlayerProcessor extends AudioWorkletProcessor {
  private ring: Float32Array;
  private readIdx = 0;
  private writeIdx = 0;
  private count = 0;
  private primed = false;
  private turnEnding = false;
  private lastOut = 0;
  private fadeOutSamples = 0;
  private totalFadeSamples = 1;
  private fadeStartSample = 0;
  private readonly basePrebufferSamples: number;
  private readonly maxPrebufferSamples: number;
  private readonly underrunStepSamples: number;
  private prebufferSamples: number;
  private underrunsThisTurn = 0;

  private prevInSample = 0;
  private hasPrevIn = false;
  private inFrac = 0;
  private pendingFlushId: number | undefined;

  constructor() {
    super();
    const capacity = Math.max(48000, Math.floor(sampleRate * 30));
    this.ring = new Float32Array(capacity);
    this.basePrebufferSamples = Math.floor(sampleRate * 0.16);
    this.maxPrebufferSamples = Math.floor(sampleRate * 0.34);
    this.underrunStepSamples = Math.floor(sampleRate * 0.06);
    this.prebufferSamples = this.basePrebufferSamples;

    this.port.onmessage = (ev: MessageEvent) => {
      const data = ev.data as
        | { type: 'pcm'; samples: Float32Array; inputRate: number }
        | { type: 'flush'; flushId?: number }
        | { type: 'clear' };

      if (data.type === 'clear') {
        this.readIdx = 0;
        this.writeIdx = 0;
        this.count = 0;
        this.primed = false;
        this.turnEnding = false;
        this.pendingFlushId = undefined;
        this.hasPrevIn = false;
        this.inFrac = 0;
        this.underrunsThisTurn = 0;
        this.prebufferSamples = this.basePrebufferSamples;
        if (Math.abs(this.lastOut) > 1e-4) {
          this.totalFadeSamples = Math.max(1, Math.floor(sampleRate * 0.006));
          this.fadeOutSamples = this.totalFadeSamples;
          this.fadeStartSample = this.lastOut;
        } else {
          this.fadeOutSamples = 0;
          this.lastOut = 0;
        }
        return;
      }

      if (data.type === 'flush') {
        this.turnEnding = true;
        this.pendingFlushId = data.flushId;
        if (this.hasPrevIn) {
          this.pushSample(this.prevInSample);
          this.hasPrevIn = false;
          this.inFrac = 0;
        }
        if (this.count > 0) {
          this.primed = true;
        } else {
          this.turnEnding = false;
          this.primed = false;
          this.underrunsThisTurn = 0;
          this.prebufferSamples = this.basePrebufferSamples;
          this.emitDrained();
        }
        return;
      }

      if (data.type === 'pcm' && data.samples.length > 0) {
        this.turnEnding = false;
        this.pendingFlushId = undefined;
        this.enqueueResampled(data.samples, data.inputRate || 24000);
        if (!this.primed && this.count >= this.prebufferSamples) {
          this.primed = true;
        }
      }
    };
  }

  private emitDrained(): void {
    const flushId = this.pendingFlushId;
    this.pendingFlushId = undefined;
    this.port.postMessage(flushId !== undefined ? { type: 'drained', flushId } : { type: 'drained' });
  }

  private pushSample(s: number): void {
    if (this.count >= this.ring.length) {
      this.readIdx = (this.readIdx + 1) % this.ring.length;
      this.count -= 1;
    }
    this.ring[this.writeIdx] = s;
    this.writeIdx = (this.writeIdx + 1) % this.ring.length;
    this.count += 1;
  }

  private enqueueResampled(samples: Float32Array, inputRate: number): void {
    const step = inputRate / sampleRate;
    if (Math.abs(step - 1) < 1e-4) {
      for (let i = 0; i < samples.length; i++) {
        this.pushSample(samples[i]);
      }
      this.prevInSample = samples[samples.length - 1];
      this.hasPrevIn = false;
      this.inFrac = 0;
      return;
    }

    if (!this.hasPrevIn) {
      this.prevInSample = samples[0];
      this.hasPrevIn = true;
      this.inFrac = 0;
    }

    // Virtual array: [prevInSample, samples[0], ..., samples[N-1]]
    // Iterating pos < samples.length guarantees exact C0 continuity across chunk boundaries.
    let pos = this.inFrac;
    while (pos < samples.length) {
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = idx === 0 ? this.prevInSample : samples[idx - 1];
      const s1 = samples[idx];
      this.pushSample(s0 + (s1 - s0) * frac);
      pos += step;
    }
    this.inFrac = pos - samples.length;
    this.prevInSample = samples[samples.length - 1];
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
    const out = outputs[0]?.[0];
    if (!out) return true;

    if (this.fadeOutSamples > 0) {
      for (let i = 0; i < out.length; i++) {
        if (this.fadeOutSamples > 0) {
          this.fadeOutSamples -= 1;
          this.lastOut = this.fadeStartSample * (this.fadeOutSamples / this.totalFadeSamples);
          out[i] = this.lastOut;
        } else {
          this.lastOut = 0;
          out[i] = 0;
        }
      }
      if (this.fadeOutSamples === 0) {
        this.lastOut = 0;
      }
      return true;
    }

    if (!this.primed) {
      out.fill(0);
      return true;
    }

    for (let i = 0; i < out.length; i++) {
      if (this.count > 0) {
        const s = this.ring[this.readIdx];
        this.readIdx = (this.readIdx + 1) % this.ring.length;
        this.count -= 1;
        this.lastOut = s;
        out[i] = s;
      } else {
        this.lastOut *= 0.85;
        out[i] = Math.abs(this.lastOut) < 1e-4 ? 0 : this.lastOut;
      }
    }

    if (this.count === 0 && this.primed) {
      this.primed = false;
      if (this.turnEnding) {
        this.turnEnding = false;
        this.hasPrevIn = false;
        this.inFrac = 0;
        this.underrunsThisTurn = 0;
        this.prebufferSamples = this.basePrebufferSamples;
        this.emitDrained();
      } else {
        // Mid-turn jitter underrun: keep fractional resampler phase intact and bump jitter buffer
        this.underrunsThisTurn += 1;
        this.prebufferSamples = Math.min(
          this.maxPrebufferSamples,
          this.basePrebufferSamples + this.underrunsThisTurn * this.underrunStepSamples
        );
      }
    }

    return true;
  }
}

registerProcessor('ducky-pcm-player', PcmPlayerProcessor);
