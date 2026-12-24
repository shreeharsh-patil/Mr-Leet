import { describe, expect, it } from 'vitest';
import { downsampleFloatTo16kPcm } from '../src/offscreen/gemini-live';
import {
  GeminiKeyRotator,
  isInvalidKeyError,
  isRateLimitOrQuotaError,
  maskApiKey,
  parseApiKeys,
} from '../src/shared/key-rotator';

describe('parseApiKeys & maskApiKey', () => {
  it('parses newline, comma, and semicolon separated keys and strips comments/dups', () => {
    const raw = `
      # personal keys
      AIzaKeyOne1234567890
      AIzaKeyTwo1234567890, AIzaKeyThree1234567890;
      AIzaKeyOne1234567890
    `;
    expect(parseApiKeys(raw)).toEqual([
      'AIzaKeyOne1234567890',
      'AIzaKeyTwo1234567890',
      'AIzaKeyThree1234567890',
    ]);
  });

  it('masks keys safely', () => {
    expect(maskApiKey('AIzaSyD1234567890ABCD')).toBe('AIzaSy…ABCD');
    expect(maskApiKey('short')).toBe('****');
  });
});

describe('GeminiKeyRotator', () => {
  it('rotates round-robin across healthy keys', () => {
    const rotator = new GeminiKeyRotator('AIzaKeyA1111\nAIzaKeyB2222\nAIzaKeyC3333', 'round-robin');
    expect(rotator.acquire(1000)?.key).toBe('AIzaKeyA1111');
    expect(rotator.getActiveInfo()).toEqual({
      provider: 'gemini',
      index: 1,
      total: 3,
      masked: 'AIzaKe…1111',
      strategy: 'round-robin',
    });
    expect(rotator.acquire(2000)?.key).toBe('AIzaKeyB2222');
    expect(rotator.acquire(3000)?.key).toBe('AIzaKeyC3333');
    expect(rotator.acquire(4000)?.key).toBe('AIzaKeyA1111');
  });

  it('keeps active key in failover mode until failure or forceAdvance', () => {
    const rotator = new GeminiKeyRotator('AIzaKeyA1111\nAIzaKeyB2222', 'failover');
    expect(rotator.acquire(1000)?.key).toBe('AIzaKeyA1111');
    expect(rotator.acquire(2000)?.key).toBe('AIzaKeyA1111');
    expect(rotator.acquire(3000, true)?.key).toBe('AIzaKeyB2222');
  });

  it('cools down rate-limited keys, recovers after cooldown, and quarantines invalid keys', () => {
    const rotator = new GeminiKeyRotator('AIzaKeyA1111\nAIzaKeyB2222', 'round-robin');
    const first = rotator.acquire(1000);
    expect(first?.key).toBe('AIzaKeyA1111');
    rotator.reportFailure('429 RESOURCE_EXHAUSTED quota exceeded', 1000);

    // Next acquire skips A (in 60s cooldown) and gives B
    expect(rotator.acquire(5000)?.key).toBe('AIzaKeyB2222');

    // Mark B invalid
    rotator.reportFailure('API key not valid', 5000);
    expect(rotator.acquire(10_000)).toBeNull();
    expect(rotator.nextCooldownWaitSeconds(10_000)).toBe(51);

    // After 61s, A recovers while B stays invalid
    expect(rotator.acquire(62_000)?.key).toBe('AIzaKeyA1111');
    expect(rotator.snapshotSlots(62_000)[1].status).toBe('invalid');
  });

  it('detects quota and invalid key error patterns', () => {
    expect(isRateLimitOrQuotaError('Quota exceeded (429)')).toBe(true);
    expect(isInvalidKeyError('API_KEY_INVALID: API key not valid')).toBe(true);
    expect(isInvalidKeyError('API_KEY_INVALID')).toBe(true);
    expect(isInvalidKeyError('API key expired. Please renew the API key.')).toBe(true);
  });

  it('does not mistake digits inside other numbers for status codes', () => {
    expect(isRateLimitOrQuotaError('request 14290 failed')).toBe(false);
    expect(isInvalidKeyError('trace 940312')).toBe(false);
  });
});

describe('downsampleFloatTo16kPcm', () => {
  it('downsamples 48kHz float audio to 16kHz Int16 PCM', () => {
    const input = new Float32Array([0, 0.25, 0.5, 0.75, 1.0, -1.0]);
    const pcm = downsampleFloatTo16kPcm(input, 48000);
    expect(pcm).toBeInstanceOf(Int16Array);
    expect(pcm.length).toBe(2);
    expect(pcm[0]).toBe(0);
    expect(pcm[1]).toBe(Math.floor(0.75 * 0x7fff));
  });
});

