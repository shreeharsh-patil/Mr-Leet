import {
  DEFAULT_ASSISTANT_NAME,
  DEFAULT_GEMINI_MODEL,
  DEFAULT_GEMINI_VOICE,
  DEFAULT_SETTINGS,
  type ExtensionSettings,
  type TokenMode,
} from './types';

/** The four top-level choices; `other` groups the less common LiveKit token sources. */
export type ProviderTab = 'geminiLive' | 'hybrid' | 'apiKeys' | 'other';

export function providerTab(mode: TokenMode): ProviderTab {
  return mode === 'geminiLive' || mode === 'hybrid' || mode === 'apiKeys' ? mode : 'other';
}

/** Trims user input and falls back to defaults for fields that can't be empty. */
export function normalizeSettings(draft: ExtensionSettings): ExtensionSettings {
  return {
    ...DEFAULT_SETTINGS,
    ...draft,
    assistantName: draft.assistantName.trim() || DEFAULT_ASSISTANT_NAME,
    geminiApiKeys: draft.geminiApiKeys.trim(),
    geminiModel: draft.geminiModel.trim() || DEFAULT_GEMINI_MODEL,
    geminiVoice: draft.geminiVoice.trim() || DEFAULT_GEMINI_VOICE,
    livekitUrl: draft.livekitUrl.trim(),
    livekitApiKey: draft.livekitApiKey.trim(),
    livekitApiSecret: draft.livekitApiSecret.trim(),
    tokenEndpoint: draft.tokenEndpoint.trim() || DEFAULT_SETTINGS.tokenEndpoint,
    tokenServerId: draft.tokenServerId.trim(),
    directUrl: draft.directUrl.trim(),
    directToken: draft.directToken.trim(),
    agentName: draft.agentName.trim() || DEFAULT_SETTINGS.agentName,
  };
}
