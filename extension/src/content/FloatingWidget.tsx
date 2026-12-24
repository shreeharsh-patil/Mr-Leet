import {
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  ArrowLeftIcon,
  KeyboardIcon,
  MicIcon,
  MicOffIcon,
  PhoneOffIcon,
  RefreshCwIcon,
  SendHorizontalIcon,
  SettingsIcon,
  XIcon,
} from 'lucide-react';
import { Logo } from '@/components/logo';
import { SettingsForm } from '@/components/settings-form';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { cn } from '@/lib/utils';
import { sessionLabel } from '../shared/session-label';
import { safeStorageGet, safeStorageSet, saveExtensionSettings } from '../shared/storage';
import {
  DEFAULT_ASSISTANT_NAME,
  isSettingsConfigured,
  type CompactRun,
  type EditorSnapshot,
  type ExtensionSettings,
  type Highlight,
  type SessionViewState,
  type Suggestion,
} from '../shared/types';
import {
  DEFAULT_POSITION,
  clampPosition,
  placePanel,
  type Position,
  type Viewport,
} from './placement';

const POSITION_KEY = 'ducky.position.v1';

interface FloatingWidgetProps {
  session: SessionViewState;
  settings: ExtensionSettings;
  snapshot: EditorSnapshot | null;
  suggestion: Suggestion | null;
  highlight: Highlight | null;
  dark: boolean;
  expanded: boolean;
  contextInvalidated?: boolean;
  onExpandedChange: (next: boolean) => void;
  onStart: () => void;
  onStop: () => void;
  onToggleMic: () => void;
  onRotateKey: () => void;
  onSendChat: (text: string) => void;
  onAcceptSuggestion: () => void;
  onDismissSuggestion: () => void;
  onOpenMicSetup: () => void;
  onSettingsSaved: (next: ExtensionSettings) => void;
}

function currentViewport(): Viewport {
  return { width: window.innerWidth, height: window.innerHeight };
}

/** Follows the pointer, and reports whether the last press was a drag rather than a click. */
function useDraggablePosition() {
  const [viewport, setViewport] = useState(currentViewport);
  const [position, setPosition] = useState<Position>(DEFAULT_POSITION);
  const wasDragged = useRef(false);
  const stopDrag = useRef<(() => void) | null>(null);

  useEffect(() => {
    void safeStorageGet<Position>(POSITION_KEY).then((saved) => {
      if (saved && typeof saved.right === 'number' && typeof saved.bottom === 'number') {
        setPosition(saved);
      }
    });
    const onResize = () => setViewport(currentViewport());
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('resize', onResize);
      stopDrag.current?.();
    };
  }, []);

  // The saved position is kept as is, so a widened window puts the launcher back.
  const clamped = clampPosition(position, viewport);

  const startDrag = (e: ReactPointerEvent) => {
    wasDragged.current = false;
    if (e.button !== 0) return;
    const start = { x: e.clientX, y: e.clientY, ...clamped };
    let next = clamped;

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - start.x;
      const dy = ev.clientY - start.y;
      if (!wasDragged.current && Math.hypot(dx, dy) <= 5) return;
      wasDragged.current = true;
      next = clampPosition(
        { right: start.right - dx, bottom: start.bottom - dy },
        currentViewport()
      );
      setPosition(next);
    };
    const stop = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
      stopDrag.current = null;
      if (wasDragged.current) void safeStorageSet({ [POSITION_KEY]: next });
    };

    stopDrag.current?.();
    stopDrag.current = stop;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  };

  const reset = () => {
    setPosition(DEFAULT_POSITION);
    void safeStorageSet({ [POSITION_KEY]: DEFAULT_POSITION });
  };

  return { position: clamped, viewport, startDrag, wasDragged, reset };
}

function StatusDot({ session }: { session: SessionViewState }) {
  if (!session.connected && !session.connecting) return null;
  return (
    <span
      aria-hidden="true"
      className={cn(
        'size-2 shrink-0 rounded-full',
        session.connecting || session.micMuted ? 'bg-amber-500' : 'bg-emerald-500'
      )}
    />
  );
}

function AudioLevels({ levels }: { levels: number[] }) {
  return (
    <span className="flex h-4 items-center gap-0.5" aria-hidden="true">
      {levels.map((level, i) => (
        <span
          key={i}
          className="w-0.5 rounded-full bg-foreground"
          style={{ height: `${Math.round(3 + level * 13)}px` }}
        />
      ))}
    </span>
  );
}

function RunSummary({ run }: { run: CompactRun }) {
  const passed = !run.fatalError && run.total > 0 && run.passed === run.total;
  const text = run.fatalError
    ? `${run.status || 'Error'}: ${run.fatalError}`
    : `${run.passed} of ${run.total} tests passed`;
  return (
    <p
      title={text}
      className={cn(
        'truncate text-xs',
        run.stale
          ? 'text-muted-foreground'
          : passed
            ? 'text-emerald-700 dark:text-emerald-400'
            : 'text-destructive'
      )}
    >
      {text}
      {run.stale && ', before your latest edits'}
    </p>
  );
}

function Notice({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <div role="alert" className="grid gap-2 rounded-md border p-3 text-left text-xs">
      <p className="leading-relaxed break-words text-destructive">{children}</p>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function FloatingWidget({
  session,
  settings,
  snapshot,
  suggestion,
  highlight,
  dark,
  expanded,
  contextInvalidated = false,
  onExpandedChange,
  onStart,
  onStop,
  onToggleMic,
  onRotateKey,
  onSendChat,
  onAcceptSuggestion,
  onDismissSuggestion,
  onOpenMicSetup,
  onSettingsSaved,
}: FloatingWidgetProps) {
  const { position, viewport, startDrag, wasDragged, reset } = useDraggablePosition();
  const [showSettings, setShowSettings] = useState(false);
  const [showChat, setShowChat] = useState(false);
  const [chatDraft, setChatDraft] = useState('');
  const transcriptRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = transcriptRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [session.messages, session.agentState, expanded, showSettings]);

  const name = settings.assistantName?.trim() || DEFAULT_ASSISTANT_NAME;
  const configured = isSettingsConfigured(settings);
  const key = session.activeKeyInfo;
  const keyProvider = key?.provider === 'livekit' ? 'LiveKit' : 'Gemini';
  const lastRun = snapshot?.lastRun ?? null;

  const handleSave = async (next: ExtensionSettings) => {
    if (!(await saveExtensionSettings(next))) {
      return 'Storage is unavailable. Refresh the page and try again.';
    }
    onSettingsSaved(next);
    setShowSettings(false);
    return null;
  };

  const handleChatSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!chatDraft.trim()) return;
    onSendChat(chatDraft.trim());
    setChatDraft('');
  };

  const settingsButton = (
    <Button variant="outline" size="xs" onClick={() => setShowSettings(true)}>
      Open settings
    </Button>
  );

  const errorNotice = contextInvalidated ? (
    <Notice
      actions={
        <Button variant="outline" size="xs" onClick={() => window.location.reload()}>
          Refresh page
        </Button>
      }
    >
      The extension was updated. Refresh this page to reconnect.
    </Notice>
  ) : session.error ? (
    <Notice
      actions={
        <>
          {/microphone/i.test(session.error) && (
            <Button variant="outline" size="xs" onClick={onOpenMicSetup}>
              Allow microphone
            </Button>
          )}
          {settingsButton}
        </>
      }
    >
      {session.error}
    </Notice>
  ) : null;

  const idleView = (
    <div className="flex flex-1 flex-col justify-center gap-4 overflow-y-auto p-5">
      {errorNotice}
      <div className="grid gap-1">
        <h2 className="text-sm font-semibold">
          {configured ? 'Talk through this problem' : 'Add an API key'}
        </h2>
        <p className="text-sm leading-relaxed text-muted-foreground">
          {configured
            ? `${name} can see your code and test results, and gives hints without giving the answer away.`
            : `${name} runs on your own Gemini or LiveKit account. Keys are stored on this computer.`}
        </p>
      </div>
      {configured ? (
        <div className="flex gap-2">
          <Button size="sm" disabled={session.connecting || contextInvalidated} onClick={onStart}>
            {session.connecting ? <Spinner /> : <MicIcon />}
            {session.connecting ? 'Connecting' : 'Start session'}
          </Button>
          {session.connecting && (
            <Button variant="ghost" size="sm" onClick={onStop}>
              Cancel
            </Button>
          )}
        </div>
      ) : (
        <Button size="sm" className="self-start" onClick={() => setShowSettings(true)}>
          Set up
        </Button>
      )}
    </div>
  );

  const liveView = (
    <>
      <div ref={transcriptRef} className="flex flex-1 flex-col gap-3 overflow-y-auto p-4">
        {errorNotice}
        {session.messages.length === 0 ? (
          <p className="m-auto max-w-60 text-center text-sm leading-relaxed text-muted-foreground">
            {session.agentConnected
              ? 'Start by explaining the problem in your own words.'
              : `Waiting for ${name} to join.`}
          </p>
        ) : (
          session.messages.map((m) => (
            <div
              key={m.id}
              className={cn(
                'text-sm leading-relaxed break-words whitespace-pre-wrap',
                m.sender === 'user' && 'max-w-[85%] self-end rounded-lg bg-muted px-3 py-2'
              )}
            >
              {m.text}
            </div>
          ))
        )}
        {session.agentState === 'thinking' && (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <Spinner className="size-3" /> Thinking
          </p>
        )}
      </div>

      {showChat && (
        <form className="flex gap-2 border-t p-2" onSubmit={handleChatSubmit}>
          <Input
            autoFocus
            value={chatDraft}
            onChange={(e) => setChatDraft(e.target.value)}
            placeholder="Type a message"
            aria-label={`Message ${name}`}
            className="h-8 text-sm md:text-sm"
          />
          <Button type="submit" size="icon-sm" aria-label="Send" disabled={!chatDraft.trim()}>
            <SendHorizontalIcon />
          </Button>
        </form>
      )}

      <div className="flex items-center gap-1 border-t p-2">
        <Button
          variant="ghost"
          size="sm"
          aria-pressed={session.micMuted}
          className={cn(session.micMuted && 'text-destructive hover:text-destructive')}
          onClick={onToggleMic}
        >
          {session.micMuted ? <MicOffIcon /> : <MicIcon />}
          {session.micMuted ? 'Unmute' : 'Mute'}
        </Button>
        <Button
          variant={showChat ? 'secondary' : 'ghost'}
          size="sm"
          aria-pressed={showChat}
          onClick={() => setShowChat((v) => !v)}
        >
          <KeyboardIcon /> Type
        </Button>
        <Button variant="ghost" size="sm" className="ml-auto" onClick={onStop}>
          <PhoneOffIcon /> End
        </Button>
      </div>
    </>
  );

  return (
    <div
      className={cn('font-sans text-sm text-foreground antialiased', dark && 'dark')}
      // LeetCode has page-wide shortcuts that must not fire while typing here.
      onKeyDown={(e) => e.stopPropagation()}
      onKeyUp={(e) => e.stopPropagation()}
      onKeyPress={(e) => e.stopPropagation()}
    >
      {expanded && (
        <section
          data-testid="panel"
          aria-label={name}
          style={placePanel(position, viewport, !session.connected && !showSettings)}
          className="fixed z-[2147483000] flex flex-col overflow-hidden rounded-xl border bg-background text-foreground shadow-lg"
        >
          <header
            className="flex shrink-0 cursor-move touch-none items-center gap-2 border-b py-2 pr-2 pl-4 select-none"
            onPointerDown={(e) => {
              if (!(e.target as HTMLElement).closest('button')) startDrag(e);
            }}
          >
            {showSettings ? (
              <h1 className="flex-1 text-sm font-semibold">Settings</h1>
            ) : (
              <>
                <h1 className="truncate text-sm font-semibold">{name}</h1>
                <StatusDot session={session} />
                <span role="status" className="flex-1 truncate text-xs text-muted-foreground">
                  {sessionLabel(session)}
                </span>
                {session.agentState === 'speaking' && <AudioLevels levels={session.audioLevels} />}
              </>
            )}
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={showSettings ? 'Back' : 'Settings'}
              onClick={() => setShowSettings((s) => !s)}
            >
              {showSettings ? <ArrowLeftIcon /> : <SettingsIcon />}
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Close panel"
              onClick={() => onExpandedChange(false)}
            >
              <XIcon />
            </Button>
          </header>

          {showSettings ? (
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              <SettingsForm
                initial={settings}
                onSave={handleSave}
                onCancel={() => setShowSettings(false)}
              >
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" size="xs" onClick={onOpenMicSetup}>
                    Microphone access
                  </Button>
                  <Button type="button" variant="outline" size="xs" onClick={reset}>
                    Reset position
                  </Button>
                </div>
              </SettingsForm>
            </div>
          ) : (
            <>
              <div className="grid shrink-0 gap-1 border-b px-4 py-2.5">
                <div className="flex items-center gap-2 text-xs">
                  <span className="min-w-0 flex-1 truncate font-medium" title={snapshot?.title}>
                    {snapshot?.title || 'Waiting for the problem to load'}
                  </span>
                  {key && key.total > 1 && session.connected && (
                    <Button
                      variant="ghost"
                      size="xs"
                      className="-my-1 text-muted-foreground"
                      title={`Using ${keyProvider} key ${key.masked}. Click to switch.`}
                      onClick={onRotateKey}
                    >
                      <RefreshCwIcon /> {keyProvider} {key.index}/{key.total}
                    </Button>
                  )}
                  <span className="text-muted-foreground">{snapshot?.language}</span>
                </div>
                {lastRun && <RunSummary run={lastRun} />}
              </div>

              {suggestion ? (
                <div className="flex shrink-0 items-center gap-2 border-b py-2 pr-2 pl-4">
                  <code
                    className="min-w-0 flex-1 truncate font-mono text-xs"
                    title={suggestion.code}
                  >
                    <span className="text-muted-foreground">{suggestion.line}</span>{' '}
                    {suggestion.code}
                  </code>
                  <Button size="xs" onClick={onAcceptSuggestion}>
                    Insert
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label="Dismiss suggestion"
                    onClick={onDismissSuggestion}
                  >
                    <XIcon />
                  </Button>
                </div>
              ) : (
                highlight && (
                  <p className="shrink-0 border-b px-4 py-2 text-xs">
                    <span className="text-muted-foreground">Line {highlight.line}</span>{' '}
                    {highlight.note}
                  </p>
                )
              )}

              {session.connected ? liveView : idleView}
            </>
          )}
        </section>
      )}

      <button
        type="button"
        data-testid="launcher"
        aria-expanded={expanded}
        aria-label={expanded ? `Close ${name}` : `Open ${name}`}
        style={{ right: position.right, bottom: position.bottom }}
        className="fixed z-[2147483000] flex h-10 max-w-52 touch-none items-center gap-2 rounded-lg border bg-background pr-3.5 pl-2.5 text-sm font-medium text-foreground shadow-md select-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
        onPointerDown={startDrag}
        onClick={() => {
          if (!wasDragged.current) onExpandedChange(!expanded);
          wasDragged.current = false;
        }}
      >
        <Logo className="size-5 shrink-0" />
        <span className="truncate">{name}</span>
        <StatusDot session={session} />
      </button>
    </div>
  );
}
