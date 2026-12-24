import { useEffect, useState } from 'react';
import { ExternalLinkIcon, MicIcon, PanelRightIcon } from 'lucide-react';
import { createRoot } from 'react-dom/client';
import { Logo } from '@/components/logo';
import { SettingsForm } from '@/components/settings-form';
import { Button } from '@/components/ui/button';
import { sessionLabel } from '../shared/session-label';
import { loadExtensionSettings, saveExtensionSettings } from '../shared/storage';
import {
  DEFAULT_ASSISTANT_NAME,
  isSettingsConfigured,
  type ExtensionSettings,
  type SessionViewState,
} from '../shared/types';

const PROBLEM_URL = /^https:\/\/leetcode\.com\/problems\/[^/]+/;

async function getSession(): Promise<SessionViewState | undefined> {
  const res = (await chrome.runtime.sendMessage({ type: 'GET_STATE' }).catch(() => undefined)) as
    { state?: SessionViewState } | undefined;
  return res?.state;
}

function statusLine(session: SessionViewState | undefined, settings: ExtensionSettings): string {
  if (session?.connected || session?.connecting) {
    const key = session.connected ? session.activeKeyInfo : null;
    const provider = key?.provider === 'livekit' ? 'LiveKit' : 'Gemini';
    return sessionLabel(session) + (key ? `, ${provider} key ${key.index} of ${key.total}` : '');
  }
  if (!isSettingsConfigured(settings)) return 'Add an API key to get started';
  return settings.autoStart ? 'Connects when you open a problem' : 'Ready';
}

function Popup({ initial, tab }: { initial: ExtensionSettings; tab?: chrome.tabs.Tab }) {
  const [settings, setSettings] = useState(initial);
  const [session, setSession] = useState<SessionViewState>();
  const [attachFailed, setAttachFailed] = useState(false);
  const isProblem = PROBLEM_URL.test(tab?.url ?? '');
  const name = settings.assistantName?.trim() || DEFAULT_ASSISTANT_NAME;

  useEffect(() => {
    const refresh = () => void getSession().then(setSession);
    refresh();
    const timer = window.setInterval(refresh, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const handleSave = async (next: ExtensionSettings) => {
    if (!(await saveExtensionSettings(next))) {
      return 'Storage is unavailable. Reload the extension and try again.';
    }
    setSettings(next);
    const live = await getSession();
    const active = Boolean(live?.connected || live?.connecting);
    const configured = isSettingsConfigured(next);
    const res = (await chrome.runtime
      .sendMessage({
        type: 'SETTINGS_UPDATED',
        reconnect: active && configured,
        stopIfUnconfigured: active && !configured,
        triggerAutoStart: isProblem && next.autoStart && configured,
      })
      .catch(() => undefined)) as { ok?: boolean; error?: string } | undefined;
    return res?.ok === false ? res.error || 'Saved, but the session could not restart.' : null;
  };

  const togglePanel = async () => {
    if (tab?.id == null) return;
    try {
      await chrome.tabs.sendMessage(tab.id, { type: 'TOGGLE_WIDGET_DRAWER' });
      window.close();
    } catch {
      setAttachFailed(true);
    }
  };

  return (
    <main className="w-[360px] bg-background font-sans text-sm text-foreground">
      <header className="flex items-center gap-2.5 border-b px-4 py-3">
        <Logo className="size-6 shrink-0" />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-sm leading-tight font-semibold">{name}</h1>
          <p className="truncate text-xs text-muted-foreground" role="status">
            {statusLine(session, settings)}
          </p>
        </div>
        {isProblem ? (
          <Button variant="outline" size="xs" onClick={() => void togglePanel()}>
            <PanelRightIcon /> Panel
          </Button>
        ) : (
          <Button
            variant="outline"
            size="xs"
            onClick={() => {
              void chrome.tabs
                .create({ url: 'https://leetcode.com/problemset/' })
                .then(() => window.close());
            }}
          >
            <ExternalLinkIcon /> LeetCode
          </Button>
        )}
      </header>

      {(attachFailed || session?.error) && (
        <p role="alert" className="border-b px-4 py-2.5 text-xs text-destructive">
          {attachFailed ? 'Refresh the LeetCode tab, then try again.' : session?.error}
        </p>
      )}

      <div className="p-4">
        <SettingsForm initial={initial} onSave={handleSave}>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="justify-self-start"
            onClick={() => void chrome.runtime.sendMessage({ type: 'OPEN_MIC_SETUP' })}
          >
            <MicIcon /> Microphone access
          </Button>
        </SettingsForm>
      </div>
    </main>
  );
}

function followColorScheme() {
  const mql = window.matchMedia('(prefers-color-scheme: dark)');
  const apply = () => document.documentElement.classList.toggle('dark', mql.matches);
  apply();
  mql.addEventListener('change', apply);
}

async function init() {
  followColorScheme();
  const [[tab], settings] = await Promise.all([
    chrome.tabs.query({ active: true, currentWindow: true }),
    loadExtensionSettings(),
  ]);
  createRoot(document.getElementById('root')!).render(<Popup initial={settings} tab={tab} />);
}

void init();
