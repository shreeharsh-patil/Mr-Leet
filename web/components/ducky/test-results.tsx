'use client';

import { CheckIcon, XIcon } from '@phosphor-icons/react/dist/ssr';
import type { RunSummary } from '@/lib/runner';
import { cn } from '@/lib/shadcn/utils';

export function TestResults({ run, running }: { run: RunSummary | null; running: boolean }) {
  if (running) {
    return <p className="text-muted-foreground p-4 text-sm">Running tests…</p>;
  }
  if (!run) {
    return (
      <p className="text-muted-foreground p-4 text-sm">
        Press <kbd className="bg-muted rounded px-1.5 py-0.5 font-mono text-xs">⌘ ↵</kbd> or say
        &ldquo;run my tests&rdquo;.
      </p>
    );
  }
  if (run.fatalError) {
    return <p className="p-4 font-mono text-sm text-red-500">{run.fatalError}</p>;
  }

  const allPassed = run.passed === run.total;
  return (
    <div className="space-y-2 p-4">
      <p className={cn('text-sm font-semibold', allPassed ? 'text-emerald-500' : 'text-red-500')}>
        {allPassed ? 'Accepted 🎉' : 'Not yet'} · {run.passed}/{run.total} tests passed
      </p>
      <ul className="grid gap-1.5 font-mono text-xs">
        {run.results.map((r) => (
          <li
            key={r.index}
            className={cn(
              'flex items-start gap-2 rounded-md px-2 py-1.5',
              r.passed ? 'bg-emerald-500/10' : 'bg-red-500/10'
            )}
          >
            {r.passed ? (
              <CheckIcon weight="bold" className="mt-0.5 size-3.5 shrink-0 text-emerald-500" />
            ) : (
              <XIcon weight="bold" className="mt-0.5 size-3.5 shrink-0 text-red-500" />
            )}
            <div className="min-w-0 break-all">
              <span className="text-muted-foreground">({r.input})</span>
              {!r.passed && (
                <div>
                  expected <b>{r.expected}</b>, got{' '}
                  <b>{r.error ? `error: ${r.error}` : r.actual}</b>
                </div>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
