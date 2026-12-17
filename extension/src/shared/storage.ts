import { DEFAULT_SETTINGS, SETTINGS_STORAGE_KEY, type ExtensionSettings } from './types';

export function isExtensionContextValid(): boolean {
  try {
    return typeof chrome !== 'undefined' && Boolean(chrome.runtime?.id);
  } catch {
    return false;
  }
}

export function isLocalStorageAvailable(): boolean {
  try {
    return isExtensionContextValid() && Boolean(chrome.storage?.local);
  } catch {
    return false;
  }
}

export async function safeStorageGet<T>(key: string): Promise<T | undefined> {
  if (!isLocalStorageAvailable()) return undefined;
  try {
    const result = await chrome.storage.local.get(key);
    return result?.[key] as T | undefined;
  } catch {
    return undefined;
  }
}

export async function safeStorageSet(items: Record<string, unknown>): Promise<boolean> {
  if (!isLocalStorageAvailable()) return false;
  try {
    await chrome.storage.local.set(items);
    return true;
  } catch {
    return false;
  }
}

export function safeSubscribeStorageChanges(
  listener: (changes: Record<string, chrome.storage.StorageChange>, areaName: string) => void
): () => void {
  try {
    if (!isExtensionContextValid() || !chrome.storage?.onChanged) {
      return () => {};
    }
    chrome.storage.onChanged.addListener(listener);
    return () => {
      try {
        chrome.storage?.onChanged?.removeListener(listener);
      } catch {
        // Ignore invalidated extension context.
      }
    };
  } catch {
    return () => {};
  }
}

export async function loadExtensionSettings(): Promise<ExtensionSettings> {
  const stored = await safeStorageGet<Partial<ExtensionSettings>>(SETTINGS_STORAGE_KEY);
  return {
    ...DEFAULT_SETTINGS,
    ...(stored ?? {}),
  };
}

export async function saveExtensionSettings(settings: ExtensionSettings): Promise<boolean> {
  return safeStorageSet({ [SETTINGS_STORAGE_KEY]: settings });
}
