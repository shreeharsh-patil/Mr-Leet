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

const TARGET_RATE = 16000;
const CHUNK_SAMPLES = 640; // 40ms at 16kHz

class PcmCaptureProcessor extends AudioWorkletProcessor {
  private phase = 0;
  private hasPrev = false;
  private prevSample = 0;
  private lpState = 0;
  private filtered = new Float32Array(256);
  private outBuf = new Int16Array(CHUNK_SAMPLES);
  private outLen = 0;
  private energySum = 0;

  process(inputs: Float32Array[][]): boolean {
    const channel = inputs[0]?.[0];
    if (!channel || channel.length === 0) return true;

    const ratio = sampleRate / TARGET_RATE;

    if (Math.abs(ratio - 1) < 1e-4) {
      for (let i = 0; i < channel.length; i++) {
        const s = Math.max(-1, Math.min(1, channel[i]));
        this.energySum += Math.abs(s);
        this.outBuf[this.outLen++] = s < 0 ? s * 0x8000 : s * 0x7fff;
        if (this.outLen >= CHUNK_SAMPLES) this.flush();
      }
      return true;
    }

    // Anti-aliasing 7kHz single-pole lowpass filter before downsampling to 16kHz
    if (this.filtered.length < channel.length) {
      this.filtered = new Float32Array(channel.length);
    }
    const alpha = 1 - Math.exp((-2 * Math.PI * 7000) / sampleRate);
    let lp = this.lpState;
    for (let i = 0; i < channel.length; i++) {
      lp += alpha * (channel[i] - lp);
      this.filtered[i] = lp;
    }
    this.lpState = lp;

    if (!this.hasPrev) {
      this.prevSample = this.filtered[0];
      this.hasPrev = true;
    }

    // Virtual array: index 0 = prevSample, indices 1..N = filtered[0..N-1]
    // Stepping while pos < channel.length ensures idx + 1 is always valid without clamping.
    let pos = this.phase;
    while (pos < channel.length) {
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = idx === 0 ? this.prevSample : this.filtered[idx - 1];
      const s1 = this.filtered[idx];
      const interp = Math.max(-1, Math.min(1, s0 + (s1 - s0) * frac));
      this.energySum += Math.abs(interp);
      this.outBuf[this.outLen++] = interp < 0 ? interp * 0x8000 : interp * 0x7fff;
      if (this.outLen >= CHUNK_SAMPLES) this.flush();
      pos += ratio;
    }
    this.phase = pos - channel.length;
    this.prevSample = this.filtered[channel.length - 1];

    return true;
  }

  private flush(): void {
    const copy = this.outBuf.slice(0, this.outLen);
    const rms = this.energySum / Math.max(1, this.outLen);
    this.port.postMessage({ type: 'pcm', buffer: copy.buffer, rms }, [copy.buffer]);
    this.outLen = 0;
    this.energySum = 0;
  }
}

registerProcessor('ducky-pcm-capture', PcmCaptureProcessor);
