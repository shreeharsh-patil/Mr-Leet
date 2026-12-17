function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function encodeJsonBase64Url(obj: unknown): string {
  return toBase64Url(new TextEncoder().encode(JSON.stringify(obj)));
}

export interface CreateLiveKitTokenInput {
  apiKey: string;
  apiSecret: string;
  roomName: string;
  participantIdentity: string;
  participantName?: string;
  agentName?: string;
  ttlSeconds?: number;
  nowSeconds?: number;
}

/**
 * Generates a LiveKit AccessToken JWT locally via WebCrypto HMAC-SHA256, matching
 * livekit-server-sdk's AccessToken claim structure (video grant + roomConfig).
 */
export async function createLiveKitJwt(input: CreateLiveKitTokenInput): Promise<string> {
  const apiKey = input.apiKey.trim();
  const apiSecret = input.apiSecret.trim();
  if (!apiKey || !apiSecret) {
    throw new Error('LiveKit API Key and API Secret are required.');
  }

  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  const ttl = input.ttlSeconds ?? 15 * 60;

  const header = { alg: 'HS256', typ: 'JWT' };
  const payload: Record<string, unknown> = {
    iss: apiKey,
    sub: input.participantIdentity,
    name: input.participantName ?? 'user',
    jti: input.participantIdentity,
    nbf: now,
    exp: now + ttl,
    video: {
      room: input.roomName,
      roomJoin: true,
      canPublish: true,
      canPublishData: true,
      canSubscribe: true,
    },
  };

  const agentName = input.agentName?.trim();
  if (agentName) {
    payload.roomConfig = {
      agents: [{ agentName }],
    };
  }

  const signingInput = `${encodeJsonBase64Url(header)}.${encodeJsonBase64Url(payload)}`;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(apiSecret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(signingInput)
  );
  return `${signingInput}.${toBase64Url(new Uint8Array(signature))}`;
}
