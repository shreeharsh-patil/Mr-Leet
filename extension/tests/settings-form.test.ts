import { describe, expect, it } from 'vitest';
import { normalizeSettings, providerTab } from '../src/shared/settings-form';
import { DEFAULT_SETTINGS } from '../src/shared/types';

describe('settings form', () => {
  it('trims values and restores defaults for required fields', () => {
    const next = normalizeSettings({
      ...DEFAULT_SETTINGS,
      assistantName: '  ',
      geminiApiKeys: ' key \n',
      geminiModel: '',
      agentName: ' ',
    });
    expect(next.assistantName).toBe(DEFAULT_SETTINGS.assistantName);
    expect(next.geminiApiKeys).toBe('key');
    expect(next.geminiModel).toBe(DEFAULT_SETTINGS.geminiModel);
    expect(next.agentName).toBe('ducky');
  });

  it('groups the less common token sources under one tab', () => {
    expect(providerTab('hybrid')).toBe('hybrid');
    expect(providerTab('sandbox')).toBe('other');
    expect(providerTab('direct')).toBe('other');
  });
});
