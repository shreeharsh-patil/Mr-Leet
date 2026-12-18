import { describe, expect, it } from 'vitest';
import { createLiveKitJwt } from '../src/shared/livekit-token';
import {
  DEFAULT_SETTINGS,
  isSettingsConfigured,
  normalizeLiveKitUrl,
} from '../src/shared/types';

function decodeBase64UrlBytes(b64u: string): Uint8Array {
  const b64 = b64u.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64u.length + 3) % 4);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function decodeBase64UrlJson<T>(b64u: string): T {
  return JSON.parse(new TextDecoder().decode(decodeBase64UrlBytes(b64u))) as T;
}

describe('createLiveKitJwt', () => {
  it('signs a valid HS256 LiveKit JWT with video grant and roomConfig agent dispatch', async () => {
    const secret = 'super-secret-livekit-key-123456';
    const token = await createLiveKitJwt({
      apiKey: 'APIkey123',
      apiSecret: secret,
      roomName: 'leetcode_room_42',
      participantIdentity: 'ducky_user_42',
      participantName: 'user',
      agentName: 'ducky',
      nowSeconds: 1_700_000_000,
      ttlSeconds: 900,
    });

    const parts = token.split('.');
    expect(parts).toHaveLength(3);

    const header = decodeBase64UrlJson<Record<string, unknown>>(parts[0]);
    const payload = decodeBase64UrlJson<Record<string, unknown>>(parts[1]);

    expect(header).toEqual({ alg: 'HS256', typ: 'JWT' });
    expect(payload).toEqual({
      iss: 'APIkey123',
      sub: 'ducky_user_42',
      name: 'user',
      jti: 'ducky_user_42',
      nbf: 1_700_000_000,
      exp: 1_700_000_900,
      video: {
        room: 'leetcode_room_42',
        roomJoin: true,
        canPublish: true,
        canPublishData: true,
        canSubscribe: true,
      },
      roomConfig: {
        agents: [{ agentName: 'ducky' }],
      },
    });

    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const sigBytes = decodeBase64UrlBytes(parts[2]);
    const sigCopy = new Uint8Array(sigBytes.length);
    sigCopy.set(sigBytes);
    const valid = await crypto.subtle.verify(
      'HMAC',
      key,
      sigCopy,
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
    );
    expect(valid).toBe(true);
  });

  it('omits roomConfig when agentName is blank', async () => {
    const token = await createLiveKitJwt({
      apiKey: 'k',
      apiSecret: 's',
      roomName: 'r',
      participantIdentity: 'u',
      agentName: '   ',
    });
    const payload = decodeBase64UrlJson<Record<string, unknown>>(token.split('.')[1]);
    expect(payload.roomConfig).toBeUndefined();
  });
});

describe('settings helpers', () => {
  it('normalizes LiveKit WebSocket URLs', () => {
    expect(normalizeLiveKitUrl('https://my-app.livekit.cloud')).toBe('wss://my-app.livekit.cloud');
    expect(normalizeLiveKitUrl('my-app.livekit.cloud')).toBe('wss://my-app.livekit.cloud');
    expect(normalizeLiveKitUrl('ws://localhost:7880')).toBe('ws://localhost:7880');
  });

  it('checks whether connection settings are complete', () => {
    expect(isSettingsConfigured(DEFAULT_SETTINGS)).toBe(false);
    expect(
      isSettingsConfigured({
        ...DEFAULT_SETTINGS,
        tokenMode: 'geminiLive',
        geminiApiKeys: 'AIzaTestKey123456',
      })
    ).toBe(true);
    expect(
      isSettingsConfigured({
        ...DEFAULT_SETTINGS,
        tokenMode: 'hybrid',
        livekitUrl: 'wss://test.livekit.cloud',
        livekitApiKey: 'key',
        livekitApiSecret: 'secret',
      })
    ).toBe(true);
    expect(
      isSettingsConfigured({
        ...DEFAULT_SETTINGS,
        tokenMode: 'apiKeys',
        livekitUrl: 'wss://test.livekit.cloud',
        livekitApiKey: 'key',
        livekitApiSecret: 'secret',
      })
    ).toBe(true);
    expect(
      isSettingsConfigured({
        ...DEFAULT_SETTINGS,
        tokenMode: 'endpoint',
      })
    ).toBe(true);
  });
});
