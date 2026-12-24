import { type ComponentProps, type FormEvent, type ReactNode, useId, useState } from 'react';
import { EyeIcon, EyeOffIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { maskApiKey, parseApiKeys } from '../shared/key-rotator';
import { type ProviderTab, normalizeSettings, providerTab } from '../shared/settings-form';
import {
  DEFAULT_ASSISTANT_NAME,
  DEFAULT_GEMINI_MODEL,
  type ExtensionSettings,
  type TokenMode,
} from '../shared/types';

interface SettingsFormProps {
  initial: ExtensionSettings;
  /** Resolves to an error message, or null once the settings are saved. */
  onSave: (next: ExtensionSettings) => Promise<string | null>;
  onCancel?: () => void;
  /** Extra controls shown above the submit row. */
  children?: ReactNode;
}

const VOICES = ['Puck', 'Charon', 'Kore', 'Fenrir', 'Aoede'];

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className="grid min-w-0 gap-1.5">
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      {children(id)}
      {hint && <div className="text-xs leading-relaxed text-muted-foreground">{hint}</div>}
    </div>
  );
}

function SecretInput(props: ComponentProps<typeof Input>) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <Input
        {...props}
        type={visible ? 'text' : 'password'}
        autoComplete="off"
        className="h-8 pr-9 text-sm md:text-sm"
      />
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        className="absolute top-1 right-1"
        aria-label={visible ? 'Hide value' : 'Show value'}
        onClick={() => setVisible((v) => !v)}
      >
        {visible ? <EyeOffIcon /> : <EyeIcon />}
      </Button>
    </div>
  );
}

export function SettingsForm({ initial, onSave, onCancel, children }: SettingsFormProps) {
  const [draft, setDraft] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const autoStartId = useId();

  const set = <K extends keyof ExtensionSettings>(key: K, value: ExtensionSettings[K]) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setResult(null);
  };

  const text = (key: Exclude<keyof ExtensionSettings, 'autoStart'>) => ({
    value: draft[key],
    onChange: (e: { target: { value: string } }) => set(key, e.target.value as never),
  });

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const next = normalizeSettings(draft);
    setDraft(next);
    try {
      const error = await onSave(next);
      setResult(error ? { ok: false, text: error } : { ok: true, text: 'Settings saved' });
    } catch (err) {
      setResult({ ok: false, text: err instanceof Error ? err.message : 'Could not save' });
    } finally {
      setSaving(false);
    }
  };

  const mode = draft.tokenMode;
  const tab = providerTab(mode);
  const keys = parseApiKeys(draft.geminiApiKeys);
  const inputClass = 'h-8 text-sm md:text-sm';

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="grid gap-4">
      <div className="grid gap-1.5">
        <span className="text-xs font-medium">Provider</span>
        <Tabs
          value={tab}
          onValueChange={(v) => {
            const next = v as ProviderTab;
            set('tokenMode', next === 'other' ? 'endpoint' : next);
          }}
        >
          <TabsList className="w-full group-data-[orientation=horizontal]/tabs:h-8">
            <TabsTrigger value="geminiLive" className="text-xs">
              Gemini
            </TabsTrigger>
            <TabsTrigger value="apiKeys" className="text-xs">
              LiveKit
            </TabsTrigger>
            <TabsTrigger value="hybrid" className="text-xs">
              Both
            </TabsTrigger>
            <TabsTrigger value="other" className="text-xs">
              Other
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      {tab === 'other' && (
        <Field label="Connection method">
          {(id) => (
            <NativeSelect
              id={id}
              size="sm"
              value={mode}
              onChange={(e) => set('tokenMode', e.target.value as TokenMode)}
            >
              <NativeSelectOption value="endpoint">Token endpoint</NativeSelectOption>
              <NativeSelectOption value="sandbox">LiveKit token server ID</NativeSelectOption>
              <NativeSelectOption value="direct">Room URL and token</NativeSelectOption>
            </NativeSelect>
          )}
        </Field>
      )}

      {mode === 'hybrid' && (
        <Field label="When to use LiveKit">
          {(id) => (
            <NativeSelect id={id} size="sm" {...text('hybridStrategy')}>
              <NativeSelectOption value="gemini-then-livekit">
                When Gemini keys run out
              </NativeSelectOption>
              <NativeSelectOption value="round-robin-all">
                In turn with Gemini keys
              </NativeSelectOption>
            </NativeSelect>
          )}
        </Field>
      )}

      {(mode === 'geminiLive' || mode === 'hybrid') && (
        <>
          <Field
            label="Gemini API keys"
            hint={
              keys.length > 0 ? (
                <ul className="font-mono">
                  {keys.map((k, i) => (
                    <li key={`${k}-${i}`}>
                      {i + 1}. {maskApiKey(k)}
                    </li>
                  ))}
                </ul>
              ) : (
                'One per line. Extra keys take over when one hits its limit.'
              )
            }
          >
            {(id) => (
              <Textarea
                id={id}
                {...text('geminiApiKeys')}
                placeholder="AIza..."
                spellCheck={false}
                className="min-h-16 font-mono text-xs md:text-xs"
              />
            )}
          </Field>
          <div className="grid grid-cols-2 gap-3 **:data-[slot=native-select-wrapper]:w-full">
            <Field label="Key order">
              {(id) => (
                <NativeSelect id={id} size="sm" {...text('geminiRotationStrategy')}>
                  <NativeSelectOption value="round-robin">Take turns</NativeSelectOption>
                  <NativeSelectOption value="failover">First until limited</NativeSelectOption>
                </NativeSelect>
              )}
            </Field>
            <Field label="Voice">
              {(id) => (
                <NativeSelect id={id} size="sm" {...text('geminiVoice')}>
                  {VOICES.map((v) => (
                    <NativeSelectOption key={v} value={v}>
                      {v}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              )}
            </Field>
          </div>
          <Field label="Model">
            {(id) => (
              <Input
                id={id}
                {...text('geminiModel')}
                placeholder={DEFAULT_GEMINI_MODEL}
                className={inputClass}
              />
            )}
          </Field>
        </>
      )}

      {(mode === 'apiKeys' || mode === 'hybrid') && (
        <>
          <Field label="LiveKit URL">
            {(id) => (
              <Input
                id={id}
                {...text('livekitUrl')}
                placeholder="wss://your-project.livekit.cloud"
                className={inputClass}
              />
            )}
          </Field>
          <Field label="LiveKit API key">
            {(id) => <Input id={id} {...text('livekitApiKey')} className={inputClass} />}
          </Field>
          <Field label="LiveKit API secret" hint="Stored on this computer.">
            {(id) => <SecretInput id={id} {...text('livekitApiSecret')} />}
          </Field>
        </>
      )}

      {mode === 'endpoint' && (
        <Field label="Token endpoint">
          {(id) => (
            <Input
              id={id}
              type="url"
              {...text('tokenEndpoint')}
              placeholder="http://localhost:3000/api/token"
              className={inputClass}
            />
          )}
        </Field>
      )}

      {mode === 'sandbox' && (
        <Field label="Token server ID">
          {(id) => <Input id={id} {...text('tokenServerId')} className={inputClass} />}
        </Field>
      )}

      {mode === 'direct' && (
        <>
          <Field label="Server URL">
            {(id) => (
              <Input
                id={id}
                {...text('directUrl')}
                placeholder="wss://your-project.livekit.cloud"
                className={inputClass}
              />
            )}
          </Field>
          <Field label="Participant token">
            {(id) => <SecretInput id={id} {...text('directToken')} />}
          </Field>
        </>
      )}

      {mode !== 'geminiLive' && (
        <Field label="Agent name">
          {(id) => (
            <Input id={id} {...text('agentName')} placeholder="ducky" className={inputClass} />
          )}
        </Field>
      )}

      <Field label="Mentor name">
        {(id) => (
          <Input
            id={id}
            {...text('assistantName')}
            placeholder={DEFAULT_ASSISTANT_NAME}
            className={inputClass}
          />
        )}
      </Field>

      <div className="flex items-center justify-between gap-4">
        <Label htmlFor={autoStartId} className="text-xs">
          Connect when I open a problem
        </Label>
        <Switch
          id={autoStartId}
          checked={draft.autoStart}
          onCheckedChange={(v) => set('autoStart', v)}
        />
      </div>

      {children}

      <div className="flex items-center gap-2">
        <Button type="submit" size="sm" disabled={saving}>
          {saving && <Spinner />}
          Save
        </Button>
        {onCancel && (
          <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <span
          role="status"
          className={`min-w-0 text-xs ${result && !result.ok ? 'text-destructive' : 'text-muted-foreground'}`}
        >
          {result?.text}
        </span>
      </div>
    </form>
  );
}
