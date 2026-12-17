import {
  GeminiKeyRotator,
  type ActiveKeyInfo,
  type HybridStrategy,
  type KeySlot,
  type RotationStrategy,
} from './key-rotator';

export type ProviderTarget =
  | { kind: 'gemini'; slot: KeySlot }
  | { kind: 'livekit' };

export interface HybridRotatorConfig {
  geminiKeysRaw: string;
  geminiStrategy: RotationStrategy;
  hasLiveKit: boolean;
  hybridStrategy: HybridStrategy;
  initialCursor?: number;
}

/**
 * Coordinates cross-provider rotation between a pool of Gemini API keys and a
 * LiveKit backend. Supports both failover (`gemini-then-livekit`) and full
 * cross-provider cycling (`round-robin-all`).
 */
export class HybridProviderRotator {
  readonly gemini: GeminiKeyRotator;
  private hasLiveKit: boolean;
  private hybridStrategy: HybridStrategy;
  private liveKitCooldownUntil = 0;
  private liveKitFailures = 0;
  private currentProvider: 'gemini' | 'livekit' | null = null;
  private cycleCursor: number;

  constructor(config: HybridRotatorConfig) {
    const validCursor =
      typeof config.initialCursor === 'number' &&
      Number.isInteger(config.initialCursor) &&
      config.initialCursor >= -1
        ? config.initialCursor
        : -1;
    this.gemini = new GeminiKeyRotator(
      config.geminiKeysRaw,
      config.geminiStrategy,
      validCursor
    );
    this.hasLiveKit = config.hasLiveKit;
    this.hybridStrategy = config.hybridStrategy;
    this.cycleCursor = validCursor;
  }

  get totalSlots(): number {
    return this.gemini.total + (this.hasLiveKit ? 1 : 0);
  }

  get cursor(): number {
    if (this.hybridStrategy === 'round-robin-all') {
      return this.cycleCursor;
    }
    return this.gemini.lastCursor;
  }

  private isLiveKitHealthy(now: number): boolean {
    return this.hasLiveKit && now >= this.liveKitCooldownUntil;
  }

  private acquireGeminiDirectly(now: number, forceAdvance: boolean): ProviderTarget | null {
    const slot = this.gemini.acquire(now, forceAdvance);
    if (!slot) return null;
    this.currentProvider = 'gemini';
    return { kind: 'gemini', slot };
  }

  acquire(now = Date.now(), forceAdvance = false): ProviderTarget | null {
    const total = this.totalSlots;
    if (total === 0) return null;

    if (this.hybridStrategy === 'gemini-then-livekit') {
      if (forceAdvance && this.currentProvider === 'gemini') {
        // Check without mutating cursor whether a higher-index healthy Gemini key remains
        const currentIdx = this.gemini.activeSlot?.index ?? this.gemini.lastCursor;
        const snap = this.gemini.snapshotSlots(now);
        const hasLaterGemini = snap.some(
          (s) => s.index > currentIdx && (s.status === 'ready' || s.status === 'active')
        );
        if (hasLaterGemini) {
          const nextGemini = this.gemini.acquire(now, true);
          if (nextGemini) {
            this.currentProvider = 'gemini';
            return { kind: 'gemini', slot: nextGemini };
          }
        }
        if (this.isLiveKitHealthy(now)) {
          this.currentProvider = 'livekit';
          return { kind: 'livekit' };
        }
        const wrappedGemini = this.gemini.acquire(now, true);
        if (wrappedGemini) {
          this.currentProvider = 'gemini';
          return { kind: 'gemini', slot: wrappedGemini };
        }
        return null;
      } else if (forceAdvance && this.currentProvider === 'livekit') {
        const g = this.acquireGeminiDirectly(now, true);
        if (g) return g;
        if (this.isLiveKitHealthy(now)) {
          this.currentProvider = 'livekit';
          return { kind: 'livekit' };
        }
        return null;
      }

      const geminiTarget = this.acquireGeminiDirectly(now, forceAdvance);
      if (geminiTarget) return geminiTarget;
      if (this.isLiveKitHealthy(now)) {
        this.currentProvider = 'livekit';
        return { kind: 'livekit' };
      }
      return null;
    }

    // round-robin-all: [Gemini #0, Gemini #1, ..., LiveKit]
    const slotsCount = total;
    const lkIndex = this.gemini.total;
    const start = (this.cycleCursor + 1 + slotsCount) % slotsCount;

    for (let offset = 0; offset < slotsCount; offset++) {
      const idx = (start + offset) % slotsCount;
      if (this.hasLiveKit && idx === lkIndex) {
        if (this.isLiveKitHealthy(now)) {
          this.cycleCursor = idx;
          this.currentProvider = 'livekit';
          return { kind: 'livekit' };
        }
      } else {
        const snap = this.gemini.snapshotSlots(now);
        const candidate = snap[idx];
        if (candidate && (candidate.status === 'ready' || candidate.status === 'active')) {
          // Align Gemini cursor right before idx so acquire() selects idx cleanly
          this.gemini.configure(
            snap.map((s) => s.key).join('\n'),
            'round-robin',
            (idx - 1 + this.gemini.total) % this.gemini.total
          );
          const acquired = this.gemini.acquire(now, true);
          if (acquired) {
            this.cycleCursor = idx;
            this.currentProvider = 'gemini';
            return { kind: 'gemini', slot: acquired };
          }
        }
      }
    }

    return null;
  }

  reportSuccess(target: ProviderTarget): void {
    if (target.kind === 'livekit') {
      this.liveKitFailures = 0;
      this.liveKitCooldownUntil = 0;
      this.currentProvider = 'livekit';
    } else {
      this.gemini.reportSuccess(target.slot.index);
      this.currentProvider = 'gemini';
    }
  }

  reportFailure(target: ProviderTarget, reason: string, now = Date.now()): void {
    if (target.kind === 'livekit') {
      this.liveKitFailures += 1;
      const backoff = Math.min(3 * 60_000, 30_000 * Math.pow(2, Math.min(this.liveKitFailures - 1, 2)));
      this.liveKitCooldownUntil = now + backoff;
      if (this.currentProvider === 'livekit') {
        this.currentProvider = null;
      }
    } else {
      this.gemini.reportFailure(reason, now, target.slot.index);
      if (this.currentProvider === 'gemini') {
        this.currentProvider = null;
      }
    }
  }

  getActiveInfo(target: ProviderTarget | null): ActiveKeyInfo | null {
    if (!target) return null;
    if (target.kind === 'livekit') {
      return {
        provider: 'livekit',
        index: this.totalSlots,
        total: this.totalSlots,
        masked: 'LiveKit',
        strategy: this.hybridStrategy,
      };
    }
    return {
      provider: 'gemini',
      index: target.slot.index + 1,
      total: this.totalSlots,
      masked: target.slot.masked,
      strategy: this.hybridStrategy,
    };
  }

  nextWaitSeconds(now = Date.now()): number | null {
    const gWait = this.gemini.nextCooldownWaitSeconds(now);
    const lkWait =
      this.hasLiveKit && this.liveKitCooldownUntil > now
        ? Math.ceil((this.liveKitCooldownUntil - now) / 1000)
        : null;
    if (gWait != null && lkWait != null) return Math.min(gWait, lkWait);
    return gWait ?? lkWait;
  }
}
