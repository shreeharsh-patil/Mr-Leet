'use client';

import { CheckIcon, XIcon } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Kbd, KbdGroup } from '@/components/ui/kbd';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Spinner } from '@/components/ui/spinner';
import type { RunSummary, TestResult } from '@/lib/runner';
import { cn } from '@/lib/shadcn/utils';

interface TestResultsProps {
  run: RunSummary | null;
  running: boolean;
  /** The code changed after this run. */
  stale: boolean;
  modKey: string;
}

function ResultRow({ result }: { result: TestResult }) {
  return (
    <li className="flex items-start gap-3 px-4 py-2.5">
      {result.passed ? (
        <CheckIcon
          aria-label="Passed"
          className="mt-0.5 size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400"
        />
      ) : (
        <XIcon aria-label="Failed" className="text-destructive mt-0.5 size-3.5 shrink-0" />
      )}
      <div className="min-w-0 flex-1 font-mono text-xs leading-5">
        <div className="break-all">{result.input}</div>
        {!result.passed && (
          <dl className="text-muted-foreground mt-1 grid grid-cols-[auto_1fr] gap-x-3">
            <dt>Expected</dt>
            <dd className="text-foreground break-all">{result.expected}</dd>
            <dt>{result.error ? 'Error' : 'Received'}</dt>
            <dd className="text-destructive break-all">{result.error ?? result.actual}</dd>
          </dl>
        )}
      </div>
    </li>
  );
}

export function TestResults({ run, running, stale, modKey }: TestResultsProps) {
  const accepted = run && !run.fatalError && run.passed === run.total;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-2 border-b px-4 text-sm" role="status">
        <h2 className="font-medium">Tests</h2>
        {running ? (
          <span className="text-muted-foreground flex items-center gap-1.5 text-xs">
            <Spinner className="size-3" /> Running
          </span>
        ) : (
          run && (
            <>
              <span
                className={cn(
                  'text-xs',
                  accepted ? 'text-emerald-700 dark:text-emerald-400' : 'text-destructive'
                )}
              >
                {run.fatalError ? 'Could not run' : `${run.passed} of ${run.total} passed`}
              </span>
              {stale && (
                <Badge variant="secondary" className="ml-auto font-normal">
                  Code changed since this run
                </Badge>
              )}
            </>
          )
        )}
      </div>

      <ScrollArea className={cn('min-h-0 flex-1', (running || stale) && 'opacity-60')}>
        {!run ? (
          <p className="text-muted-foreground flex flex-wrap items-center gap-1.5 p-4 text-sm">
            Press
            <KbdGroup>
              <Kbd>{modKey}</Kbd>
              <Kbd>Enter</Kbd>
            </KbdGroup>
            to run the tests.
          </p>
        ) : run.fatalError ? (
          <p className="text-destructive p-4 font-mono text-xs leading-5 break-words">
            {run.fatalError}
          </p>
        ) : (
          <ul className="divide-y">
            {run.results.map((r) => (
              <ResultRow key={r.index} result={r} />
            ))}
          </ul>
        )}
      </ScrollArea>
    </div>
  );
}
