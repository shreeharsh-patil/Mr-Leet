export type RotationStrategy = 'round-robin' | 'failover';

export type KeyStatus = 'ready' | 'active' | 'cooldown' | 'invalid';

export interface KeySlot {
  index: number;
  key: string;
  masked: string;
  status: KeyStatus;
  cooldownUntil: number;
  failures: number;
  lastError?: string;
}

export interface ActiveKeyInfo {
  provider: 'gemini' | 'livekit';
  index: number;
  total: number;
  masked: string;
  strategy: RotationStrategy | HybridStrategy;
}

export type HybridStrategy = 'gemini-then-livekit' | 'round-robin-all';

export function parseApiKeys(raw: string): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const keys: string[] = [];
  for (const line of raw.split(/[\r\n,;]+/)) {
    const cleaned = line.trim();
    if (!cleaned || cleaned.startsWith('#')) continue;
    if (!seen.has(cleaned)) {
      seen.add(cleaned);
      keys.push(cleaned);
    }
  }
  return keys;
}

export function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= 8) return '****';
  return `${trimmed.slice(0, 6)}…${trimmed.slice(-4)}`;
}

export function isRateLimitOrQuotaError(message: string): boolean {
  return /\b429\b|resource_exhausted|quota|rate[\s_-]?limit|too many requests|exhausted/i.test(
    message
  );
}

export function isInvalidKeyError(message: string): boolean {
  return /api[\s_-]?key.*(not valid|invalid|expired)|invalid[\s_-]?api[\s_-]?key|api_key_invalid|permission_denied|unauthorized|\b401\b|\b403\b/i.test(
    message
  );
}

/**
 * Manages a pool of Gemini API keys with round-robin distribution, cooldown-based
 * rate-limit backoff, invalid-key quarantine, and manual/automatic rotation.
 */
export class GeminiKeyRotator {
  private slots: KeySlot[] = [];
  private cursor = -1;
  private activeIdx = -1;
  private strategy: RotationStrategy;

  constructor(rawKeys: string, strategy: RotationStrategy = 'round-robin', initialCursor = -1) {
    this.strategy = strategy;
    this.configure(rawKeys, strategy, initialCursor);
  }

  configure(rawKeys: string, strategy: RotationStrategy = 'round-robin', initialCursor = -1): void {
    this.strategy = strategy;
    const prevByKey = new Map(this.slots.map((s) => [s.key, s]));
    const parsed = parseApiKeys(rawKeys);

    this.slots = parsed.map((key, index) => {
      const prev = prevByKey.get(key);
      if (prev) {
        return { ...prev, index, status: prev.status === 'active' ? 'ready' : prev.status };
      }
      return {
        index,
        key,
        masked: maskApiKey(key),
        status: 'ready',
        cooldownUntil: 0,
        failures: 0,
      };
    });

    if (this.slots.length === 0) {
      this.cursor = -1;
      this.activeIdx = -1;
    } else if (initialCursor >= 0) {
      this.cursor = initialCursor % this.slots.length;
    } else if (this.cursor >= this.slots.length) {
      this.cursor = -1;
    }
  }

  get total(): number {
    return this.slots.length;
  }

  get lastCursor(): number {
    return this.cursor;
  }

  get activeSlot(): KeySlot | null {
    if (this.activeIdx < 0 || this.activeIdx >= this.slots.length) return null;
    return this.slots[this.activeIdx];
  }

  getActiveInfo(): ActiveKeyInfo | null {
    const slot = this.activeSlot;
    if (!slot) return null;
    return {
      provider: 'gemini',
      index: slot.index + 1,
      total: this.slots.length,
      masked: slot.masked,
      strategy: this.strategy,
    };
  }

  snapshotSlots(now = Date.now()): KeySlot[] {
    this.refreshCooldowns(now);
    return this.slots.map((s) => ({ ...s }));
  }

  private refreshCooldowns(now: number): void {
    for (const slot of this.slots) {
      if (slot.status === 'cooldown' && now >= slot.cooldownUntil) {
        slot.status = 'ready';
        slot.cooldownUntil = 0;
      }
    }
  }

  /** Selects the next usable API key according to strategy and health state. */
  acquire(now = Date.now(), forceAdvance = false): KeySlot | null {
    if (this.slots.length === 0) return null;
    this.refreshCooldowns(now);

    if (
      !forceAdvance &&
      this.strategy === 'failover' &&
      this.activeIdx >= 0 &&
      this.activeIdx < this.slots.length
    ) {
      const cur = this.slots[this.activeIdx];
      if (cur.status === 'ready' || cur.status === 'active') {
        cur.status = 'active';
        return cur;
      }
    }

    const startOffset =
      this.strategy === 'round-robin' || forceAdvance
        ? (this.cursor + 1 + this.slots.length) % this.slots.length
        : Math.max(0, this.activeIdx);

    for (let i = 0; i < this.slots.length; i++) {
      const idx = (startOffset + i) % this.slots.length;
      const slot = this.slots[idx];
      if (slot.status === 'ready' || slot.status === 'active') {
        for (const s of this.slots) {
          if (s.status === 'active') s.status = 'ready';
        }
        slot.status = 'active';
        this.activeIdx = idx;
        this.cursor = idx;
        return slot;
      }
    }

    return null;
  }

  /** Marks the currently active (or given) key as rate-limited/failed and clears active state. */
  reportFailure(reason: string, now = Date.now(), slotIndex = this.activeIdx): KeySlot | null {
    if (slotIndex < 0 || slotIndex >= this.slots.length) return null;
    const slot = this.slots[slotIndex];
    slot.failures += 1;
    slot.lastError = reason;

    if (isInvalidKeyError(reason)) {
      slot.status = 'invalid';
      slot.cooldownUntil = Number.POSITIVE_INFINITY;
    } else {
      const baseMs = isRateLimitOrQuotaError(reason) ? 60_000 : 20_000;
      const backoffMs = Math.min(5 * 60_000, baseMs * Math.pow(2, Math.min(slot.failures - 1, 3)));
      slot.status = 'cooldown';
      slot.cooldownUntil = now + backoffMs;
    }

    if (this.activeIdx === slotIndex) {
      this.activeIdx = -1;
    }
    return slot;
  }

  reportSuccess(slotIndex = this.activeIdx): void {
    if (slotIndex < 0 || slotIndex >= this.slots.length) return;
    const slot = this.slots[slotIndex];
    slot.failures = 0;
    slot.lastError = undefined;
    slot.cooldownUntil = 0;
    slot.status = 'active';
  }

  nextCooldownWaitSeconds(now = Date.now()): number | null {
    this.refreshCooldowns(now);
    let earliest = Number.POSITIVE_INFINITY;
    for (const s of this.slots) {
      if (s.status === 'cooldown' && s.cooldownUntil < earliest) {
        earliest = s.cooldownUntil;
      }
    }
    if (!Number.isFinite(earliest)) return null;
    return Math.max(1, Math.ceil((earliest - now) / 1000));
  }
}
