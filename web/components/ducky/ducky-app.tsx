'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTheme } from 'next-themes';
import { useAgent, useSessionContext } from '@livekit/components-react';
import { PlayIcon } from '@phosphor-icons/react/dist/ssr';
import { ThemeToggle } from '@/components/app/theme-toggle';
import {
  CodeEditor,
  type Highlight,
  type Suggestion,
  applySuggestion,
} from '@/components/ducky/code-editor';
import { MentorPanel } from '@/components/ducky/mentor-panel';
import { ProblemPanel } from '@/components/ducky/problem-panel';
import { TestResults } from '@/components/ducky/test-results';
import { Button } from '@/components/ui/button';
import { compactRun, sendDuckyEvent, useDuckyBridge } from '@/hooks/useDuckyBridge';
import { PROBLEMS, getProblem } from '@/lib/problems';
import { type RunSummary, runTests } from '@/lib/runner';

const STORAGE_KEY = 'ducky.code.v1';

function loadSaved(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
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
  const [cursorLine, setCursorLine] = useState(2);
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  const [highlight, setHighlight] = useState<Highlight | null>(null);

  useEffect(() => setCodes(loadSaved()), []);

  const problem = getProblem(problemId);
  const code = codes[problemId] ?? problem.starterCode;
  const lastRun = runs[problemId] ?? null;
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

  const handleRun = useCallback(async () => {
    const { problem: p, code: c } = latest.current;
    setRunning(true);
    const run = await runTests(p, c);
    setRuns((prev) => ({ ...prev, [p.id]: run }));
    setRunning(false);
    sendDuckyEvent(session.room, { type: 'tests_run', problemId: p.id, run: compactRun(run) });
    return run;
  }, [session.room]);

  const openProblem = useCallback(
    (id: string) => {
      const p = PROBLEMS.find((x) => x.id === id);
      if (!p) return null;
      setProblemId(p.id);
      setSuggestion(null);
      setHighlight(null);
      sendDuckyEvent(session.room, { type: 'problem_opened', problemId: p.id });
      return p.title;
    },
    [session.room]
  );

  const acceptSuggestion = useCallback(() => {
    if (!suggestion) return;
    const result = applySuggestion(latest.current.code, suggestion);
    setCode(result.code);
    setSuggestion(null);
    sendDuckyEvent(session.room, { type: 'suggestion_accepted', code: suggestion.code });
  }, [suggestion, setCode, session.room]);

  useDuckyBridge(
    session.room,
    session.isConnected,
    agent.isConnected,
    { problemId, title: problem.title, code, cursorLine, lastRun: compactRun(lastRun) },
    {
      suggestLine: (line, c) => setSuggestion({ line, code: c }),
      highlightLine: (line, note) => setHighlight({ line, note }),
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

  // ⌘/Ctrl + Enter runs tests from anywhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        // Capture phase + stopPropagation keeps Monaco from also inserting a line.
        e.preventDefault();
        e.stopPropagation();
        void handleRun();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [handleRun]);

  return (
    <div className="bg-background text-foreground grid h-svh grid-rows-[auto_1fr]">
      <header className="border-border flex items-center gap-3 border-b px-4 py-2.5">
        <span className="text-xl" aria-hidden>
          🦆
        </span>
        <span className="font-semibold tracking-tight">Ducky</span>
        <span className="text-muted-foreground hidden text-sm whitespace-nowrap xl:inline">
          · practice with a voice mentor
        </span>
        <span className="text-muted-foreground ml-auto hidden font-mono text-[11px] tracking-wider uppercase md:inline">
          Built with LiveKit Agents
        </span>
        <ThemeToggle className="w-auto shrink-0" />
      </header>

      <div className="grid min-h-0 grid-cols-1 lg:grid-cols-[minmax(260px,22rem)_1fr_minmax(280px,22rem)]">
        <aside className="border-border hidden min-h-0 border-r lg:block">
          <ProblemPanel
            problems={PROBLEMS}
            current={problem}
            solved={solved}
            onSelect={openProblem}
          />
        </aside>

        <section className="grid min-h-0 grid-rows-[auto_1fr_minmax(140px,30%)]">
          <div className="border-border flex items-center gap-2 border-b px-3 py-2">
            <select
              value={problemId}
              onChange={(e) => openProblem(e.target.value)}
              className="bg-background border-border rounded-md border px-2 py-1 text-sm lg:hidden"
            >
              {PROBLEMS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
            <span className="text-muted-foreground hidden font-mono text-xs lg:inline">
              solution.js
            </span>
            <Button
              variant="ghost"
              size="sm"
              className="ml-auto"
              onClick={() => {
                setCode(problem.starterCode);
                setSuggestion(null);
                setHighlight(null);
              }}
            >
              Reset
            </Button>
            <Button size="sm" onClick={() => void handleRun()} disabled={running}>
              <PlayIcon weight="fill" /> Run tests
            </Button>
          </div>

          <div className="min-h-0">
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
              onAcceptSuggestion={acceptSuggestion}
              onDismissSuggestion={() => setSuggestion(null)}
              dark={resolvedTheme === 'dark'}
            />
          </div>

          <div className="border-border min-h-0 overflow-y-auto border-t">
            <TestResults run={lastRun} running={running} />
          </div>
        </section>

        <aside className="border-border min-h-0 border-t lg:border-t-0 lg:border-l">
          <MentorPanel />
        </aside>
      </div>
    </div>
  );
}
