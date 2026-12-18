import { describe, expect, it } from 'vitest';
import { HybridProviderRotator } from '../src/shared/provider-rotator';

describe('HybridProviderRotator', () => {
  it('fails over from exhausted Gemini keys to LiveKit and recovers after cooldown', () => {
    const rotator = new HybridProviderRotator({
      geminiKeysRaw: 'AIzaKeyA1111\nAIzaKeyB2222',
      geminiStrategy: 'round-robin',
      hasLiveKit: true,
      hybridStrategy: 'gemini-then-livekit',
    });

    const t1 = rotator.acquire(1000);
    expect(t1?.kind).toBe('gemini');
    if (t1?.kind === 'gemini') {
      expect(t1.slot.key).toBe('AIzaKeyA1111');
      rotator.reportFailure(t1, '429 RESOURCE_EXHAUSTED', 1000);
    }

    const t2 = rotator.acquire(2000);
    expect(t2?.kind).toBe('gemini');
    if (t2?.kind === 'gemini') {
      expect(t2.slot.key).toBe('AIzaKeyB2222');
      rotator.reportFailure(t2, '429 RESOURCE_EXHAUSTED', 2000);
    }

    // All Gemini keys in cooldown -> seamlessly falls back to LiveKit
    const t3 = rotator.acquire(3000);
    expect(t3).toEqual({ kind: 'livekit' });
    expect(rotator.getActiveInfo(t3)).toEqual({
      provider: 'livekit',
      index: 3,
      total: 3,
      masked: 'LiveKit',
      strategy: 'gemini-then-livekit',
    });

    // After Gemini cooldown expires, Gemini is usable again
    const t4 = rotator.acquire(65_000);
    expect(t4?.kind).toBe('gemini');
  });

  it('cycles round-robin across Gemini keys and LiveKit and skips cooling slots', () => {
    const rotator = new HybridProviderRotator({
      geminiKeysRaw: 'AIzaKeyA1111\nAIzaKeyB2222',
      geminiStrategy: 'round-robin',
      hasLiveKit: true,
      hybridStrategy: 'round-robin-all',
    });

    const s1 = rotator.acquire(1000);
    expect(s1?.kind === 'gemini' && s1.slot.key).toBe('AIzaKeyA1111');

    const s2 = rotator.acquire(2000);
    expect(s2?.kind === 'gemini' && s2.slot.key).toBe('AIzaKeyB2222');

    const s3 = rotator.acquire(3000);
    expect(s3).toEqual({ kind: 'livekit' });

    // Cool down LiveKit and verify round-robin skips back to Gemini #1
    if (s3) rotator.reportFailure(s3, 'agent timeout', 3000);
    const s4 = rotator.acquire(4000);
    expect(s4?.kind === 'gemini' && s4.slot.key).toBe('AIzaKeyA1111');
  });

  it('allows manual step from Gemini to LiveKit in gemini-then-livekit mode', () => {
    const rotator = new HybridProviderRotator({
      geminiKeysRaw: 'AIzaKeyA1111',
      geminiStrategy: 'round-robin',
      hasLiveKit: true,
      hybridStrategy: 'gemini-then-livekit',
    });

    const first = rotator.acquire(1000);
    expect(first?.kind).toBe('gemini');

    const second = rotator.acquire(2000, true);
    expect(second).toEqual({ kind: 'livekit' });

    const third = rotator.acquire(3000, true);
    expect(third?.kind).toBe('gemini');
  });

  it('does not skip Gemini #1 after manual step from last Gemini key to LiveKit and back', () => {
    const rotator = new HybridProviderRotator({
      geminiKeysRaw: 'AIzaKeyA1111, AIzaKeyB2222',
      geminiStrategy: 'round-robin',
      hasLiveKit: true,
      hybridStrategy: 'gemini-then-livekit',
    });

    const first = rotator.acquire(1000);
    expect(first?.kind === 'gemini' && first.slot.key).toBe('AIzaKeyA1111');

    const second = rotator.acquire(2000, true);
    expect(second?.kind === 'gemini' && second.slot.key).toBe('AIzaKeyB2222');

    const third = rotator.acquire(3000, true);
    expect(third).toEqual({ kind: 'livekit' });

    const fourth = rotator.acquire(4000, true);
    expect(fourth?.kind === 'gemini' && fourth.slot.key).toBe('AIzaKeyA1111');
  });

  it('tracks cursor across gemini-then-livekit sessions for round-robin persistence', () => {
    const rotator = new HybridProviderRotator({
      geminiKeysRaw: 'AIzaKeyA1111, AIzaKeyB2222',
      geminiStrategy: 'round-robin',
      hasLiveKit: false,
      hybridStrategy: 'gemini-then-livekit',
      initialCursor: 0,
    });
    const next = rotator.acquire(1000);
    expect(next?.kind === 'gemini' && next.slot.key).toBe('AIzaKeyB2222');
    expect(rotator.cursor).toBe(1);
  });

  it('guards invalid initialCursor values cleanly', () => {
    const rotator = new HybridProviderRotator({
      geminiKeysRaw: 'AIzaKeyA1111, AIzaKeyB2222',
      geminiStrategy: 'round-robin',
      hasLiveKit: false,
      hybridStrategy: 'round-robin-all',
      initialCursor: Number.NaN,
    });
    const first = rotator.acquire(1000);
    expect(first?.kind === 'gemini' && first.slot.key).toBe('AIzaKeyA1111');
    expect(rotator.cursor).toBe(0);
  });
});
