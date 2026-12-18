import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  isExtensionContextValid,
  isLocalStorageAvailable,
  loadExtensionSettings,
  safeStorageGet,
  safeStorageSet,
  safeSubscribeStorageChanges,
  saveExtensionSettings,
} from '../src/shared/storage';
import { DEFAULT_ASSISTANT_NAME, DEFAULT_SETTINGS, SETTINGS_STORAGE_KEY } from '../src/shared/types';

describe('safe storage helpers', () => {
  const originalChrome = (globalThis as Record<string, unknown>).chrome;

  afterEach(() => {
    if (originalChrome === undefined) {
      delete (globalThis as Record<string, unknown>).chrome;
    } else {
      (globalThis as Record<string, unknown>).chrome = originalChrome;
    }
  });

  it('never throws when chrome or chrome.storage is undefined (prevents reading local of undefined)', async () => {
    delete (globalThis as Record<string, unknown>).chrome;
    expect(isExtensionContextValid()).toBe(false);
    expect(isLocalStorageAvailable()).toBe(false);
    expect(await safeStorageGet('any')).toBeUndefined();
    expect(await safeStorageSet({ a: 1 })).toBe(false);
    const unsub1 = safeSubscribeStorageChanges(() => {});
    expect(() => unsub1()).not.toThrow();

    (globalThis as Record<string, unknown>).chrome = {
      runtime: { id: 'iccplcgomaancomnejfphffelgphflkp' },
      storage: undefined,
    };
    expect(isExtensionContextValid()).toBe(true);
    expect(isLocalStorageAvailable()).toBe(false);
    expect(await safeStorageGet(SETTINGS_STORAGE_KEY)).toBeUndefined();
    expect(await safeStorageSet({ [SETTINGS_STORAGE_KEY]: DEFAULT_SETTINGS })).toBe(false);
    const unsub2 = safeSubscribeStorageChanges(() => {});
    expect(() => unsub2()).not.toThrow();
    expect((await loadExtensionSettings()).assistantName).toBe(DEFAULT_ASSISTANT_NAME);
  });

  it('handles invalidated extension context (chrome.runtime.id undefined) and rejected promises safely', async () => {
    (globalThis as Record<string, unknown>).chrome = {
      runtime: { id: undefined },
      storage: {
        local: {
          get: vi.fn().mockRejectedValue(new Error('Extension context invalidated.')),
          set: vi.fn().mockRejectedValue(new Error('Extension context invalidated.')),
        },
      },
    };

    expect(isExtensionContextValid()).toBe(false);
    expect(await safeStorageGet('k')).toBeUndefined();
    expect(await safeStorageSet({ k: 'v' })).toBe(false);
  });

  it('reads, merges defaults, and saves settings when chrome.storage.local works', async () => {
    const store: Record<string, unknown> = {
      [SETTINGS_STORAGE_KEY]: { geminiApiKeys: 'AIzaTest123456', autoStart: false },
    };
    (globalThis as Record<string, unknown>).chrome = {
      runtime: { id: 'iccplcgomaancomnejfphffelgphflkp' },
      storage: {
        local: {
          get: vi.fn(async (key: string) => ({ [key]: store[key] })),
          set: vi.fn(async (items: Record<string, unknown>) => {
            Object.assign(store, items);
          }),
        },
      },
    };

    const loaded = await loadExtensionSettings();
    expect(loaded.assistantName).toBe(DEFAULT_ASSISTANT_NAME);
    expect(loaded.geminiApiKeys).toBe('AIzaTest123456');
    expect(loaded.autoStart).toBe(false);

    const next = { ...loaded, assistantName: 'Coach Byte' };
    expect(await saveExtensionSettings(next)).toBe(true);
    expect((await loadExtensionSettings()).assistantName).toBe('Coach Byte');
  });
});
