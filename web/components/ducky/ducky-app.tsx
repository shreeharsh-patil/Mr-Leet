'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTheme } from 'next-themes';
import { PlayIcon, RotateCcwIcon } from 'lucide-react';
import { toast } from 'sonner';
import { useAgent, useSessionContext } from '@livekit/components-react';
import { ThemeToggle } from '@/components/app/theme-toggle';
import { CodeEditor, type Highlight, type Suggestion } from '@/components/ducky/code-editor';
import { MentorPanel } from '@/components/ducky/mentor-panel';
import { ProblemPanel } from '@/components/ducky/problem-panel';
import { ProblemSelect } from '@/components/ducky/problem-select';
import { TestResults } from '@/components/ducky/test-results';
import { Button } from '@/components/ui/button';
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable';
import { Spinner } from '@/components/ui/spinner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { compactRun, sendDuckyEvent, useDuckyBridge } from '@/hooks/useDuckyBridge';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { PROBLEMS, getProblem } from '@/lib/problems';
import { type RunSummary, runTests } from '@/lib/runner';

const STORAGE_KEY = 'ducky.code.v1';

function loadSaved(): Record<string, string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    if (!saved || typeof saved !== 'object') return {};
    return Object.fromEntries(
      Object.entries(saved).filter((entry): entry is [string, string] => {
        return typeof entry[1] === 'string';
      })
    );
  } catch {
    return {};
  }
}

function save(codes: Record<string, string>) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(codes));
  } catch {
    // Storage can be unavailable (private mode); the editor still works.
  }
}

export function DuckyApp() {
  const session = useSessionContext();
  const agent = useAgent();
  const { resolvedTheme } = useTheme();

  const [problemId, setProblemId] = useState(PROBLEMS[0].id);
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [runs, setRuns] = useState<Record<string, RunSummary>>({});
  const [running, setRunning] = useState(false);
  const [cursorLine, setCursorLine] = useState(1);
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  const [highlight, setHighlight] = useState<Highlight | null>(null);

  const [mobileTab, setMobileTab] = useState('code');
  const isDesktop = useMediaQuery('(min-width: 1024px)', true);
  const [modKey, setModKey] = useState('Ctrl');

  useEffect(() => {
    setCodes(loadSaved());
    if (/Mac|iPhone|iPad/.test(navigator.platform)) setModKey('⌘');
  }, []);

  const problem = getProblem(problemId);
  const code = codes[problemId] ?? problem.starterCode;
  const lastRun = runs[problemId] ?? null;
  const isRunStale = lastRun !== null && lastRun.code !== code;
  const solved = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(runs).map(([id, r]) => [id, !r.fatalError && r.passed === r.total])
      ),
    [runs]
  );

  // Refs give RPC handlers the latest state without re-registering them.
  const latest = useRef({ problem, code });
  latest.current = { problem, code };

  const setCode = useCallback(
    (value: string) => {
      setCodes((prev) => {
        const next = { ...prev, [problemId]: value };
        save(next);
        return next;
      });
    },
    [problemId]
  );

  // A second request for the same code (double shortcut, or the mentor asking while the
  // student clicks) joins the run in progress instead of racing it.
  const inFlight = useRef<{ problemId: string; code: string; run: Promise<RunSummary> } | null>(
    null
  );

  const handleRun = useCallback((): Promise<RunSummary> => {
    const { problem: p, code: c } = latest.current;
    const current = inFlight.current;
    if (current && current.problemId === p.id && current.code === c) return current.run;

    const run = runTests(p, c);
    const entry = { problemId: p.id, code: c, run };
    inFlight.current = entry;
    setRunning(true);
    return run
      .then((result) => {
        // A newer run for the same problem has replaced this one.
        const isLatest = inFlight.current === entry || inFlight.current?.problemId !== p.id;
        if (isLatest) {
          setRuns((prev) => ({ ...prev, [p.id]: result }));
          sendDuckyEvent(session.room, {
            type: 'tests_run',
            problemId: p.id,
            run: compactRun(result),
          });
        }
        return result;
      })
      .finally(() => {
        if (inFlight.current === entry) {
          inFlight.current = null;
          setRunning(false);
        }
      });
  }, [session.room]);

  const openProblem = useCallback(
    (id: string) => {
      const p = PROBLEMS.find((x) => x.id === id);
      if (!p) return null;
      if (p.id !== latest.current.problem.id) setCursorLine(1);
      setProblemId(p.id);
      setSuggestion(null);
      setHighlight(null);
      sendDuckyEvent(session.room, { type: 'problem_opened', problemId: p.id });
      return p.title;
    },
    [session.room]
  );

  const handleSuggestionAccepted = useCallback(
    (accepted: Suggestion) => {
      setSuggestion(null);
      sendDuckyEvent(session.room, { type: 'suggestion_accepted', code: accepted.code });
    },
    [session.room]
  );

  const handleReset = () => {
    const previous = code;
    if (previous === problem.starterCode) return;
    setCode(problem.starterCode);
    setSuggestion(null);
    setHighlight(null);
    toast('Code reset to the starter', {
      action: { label: 'Undo', onClick: () => setCode(previous) },
    });
  };

  useDuckyBridge(
    session.room,
    session.isConnected,
    agent.isConnected,
    { problemId, title: problem.title, code, cursorLine, lastRun: compactRun(lastRun, isRunStale) },
    {
      suggestLine: (line, c) => {
        setSuggestion({ line, code: c });
        setMobileTab('code');
      },
      highlightLine: (line, note) => {
        setHighlight({ line, note });
        setMobileTab('code');
      },
      clearMarks: () => {
        setSuggestion(null);
        setHighlight(null);
      },
      runTests: handleRun,
      openProblem,
    }
  );

  // Dev-only hooks to rehearse editor marks without an agent:
  // duckyDebug.suggest(2, 'const seen = new Map();'), duckyDebug.highlight(3, 'why here?')
  useEffect(() => {
    if (process.env.NODE_ENV === 'production') return;
    const w = window as unknown as Record<string, unknown>;
    w.duckyDebug = {
      suggest: (line: number, c: string) => setSuggestion({ line, code: c }),
      highlight: (line: number, note: string) => setHighlight({ line, note }),
      clear: () => {
        setSuggestion(null);
        setHighlight(null);
      },
    };
    return () => {
      delete w.duckyDebug;
    };
  }, []);

  // Cmd/Ctrl + Enter runs tests from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !e.repeat) {
        // Capture phase + stopPropagation keeps Monaco from also inserting a line.
        e.preventDefault();
        e.stopPropagation();
        void handleRun();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [handleRun]);

  const editor = (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b pr-2 pl-4">
        <span className="text-muted-foreground font-mono text-xs">solution.js</span>
        <Button variant="ghost" size="xs" className="ml-auto" onClick={handleReset}>
          <RotateCcwIcon /> Reset
        </Button>
        <Button
          size="xs"
          onClick={() => void handleRun()}
          disabled={running}
          title={`${modKey} + Enter`}
        >
          {running ? <Spinner className="size-3" /> : <PlayIcon />} Run tests
        </Button>
      </div>
      <div className="min-h-0 flex-1">
        <CodeEditor
          key={problemId}
          value={code}
          onChange={(v) => {
            setCode(v);
            if (highlight) setHighlight(null);
          }}
          onCursorLine={setCursorLine}
          suggestion={suggestion}
          highlight={highlight}
          onAcceptSuggestion={handleSuggestionAccepted}
          onDismissSuggestion={() => setSuggestion(null)}
          dark={resolvedTheme === 'dark'}
        />
      </div>
    </div>
  );

  const workspace = (
    <ResizablePanelGroup orientation="vertical">
      <ResizablePanel defaultSize="68" minSize="25">
        {editor}
      </ResizablePanel>
      <ResizableHandle />
      <ResizablePanel defaultSize="32" minSize="15">
        <TestResults run={lastRun} running={running} stale={isRunStale} modKey={modKey} />
      </ResizablePanel>
    </ResizablePanelGroup>
  );

  return (
    <div className="bg-background text-foreground flex h-svh flex-col">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b px-4">
        <span className="text-sm font-semibold tracking-tight">Ducky</span>
        <ProblemSelect
          problems={PROBLEMS}
          value={problemId}
          solved={solved}
          onSelect={openProblem}
        />
        <div className="ml-auto">
          <ThemeToggle />
        </div>
      </header>

      {isDesktop ? (
        <ResizablePanelGroup orientation="horizontal" className="min-h-0 flex-1">
          <ResizablePanel defaultSize="26" minSize="240px">
            <ProblemPanel key={problemId} problem={problem} />
          </ResizablePanel>
          <ResizableHandle />
          <ResizablePanel defaultSize="49" minSize="360px">
            {workspace}
          </ResizablePanel>
          <ResizableHandle />
          <ResizablePanel defaultSize="25" minSize="280px">
            <MentorPanel />
          </ResizablePanel>
        </ResizablePanelGroup>
      ) : (
        <Tabs
          value={mobileTab}
          onValueChange={setMobileTab}
          className="min-h-0 flex-1 gap-0 **:data-[slot=tabs-content]:min-h-0"
        >
          <div className="shrink-0 border-b p-2">
            <TabsList className="w-full">
              <TabsTrigger value="problem">Problem</TabsTrigger>
              <TabsTrigger value="code">Code</TabsTrigger>
              <TabsTrigger value="mentor">Mentor</TabsTrigger>
            </TabsList>
          </div>
          <TabsContent value="problem">
            <ProblemPanel key={problemId} problem={problem} />
          </TabsContent>
          {/* Stays mounted so switching tabs keeps the undo history and cursor. */}
          <TabsContent value="code" forceMount className="data-[state=inactive]:hidden">
            {workspace}
          </TabsContent>
          <TabsContent value="mentor">
            <MentorPanel />
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}
