'use client';

import { CheckCircleIcon } from '@phosphor-icons/react/dist/ssr';
import type { Problem } from '@/lib/problems';
import { cn } from '@/lib/shadcn/utils';

interface ProblemPanelProps {
  problems: Problem[];
  current: Problem;
  solved: Record<string, boolean>;
  onSelect: (id: string) => void;
}

/** Renders `inline code` spans inside plain text. */
function RichText({ text }: { text: string }) {
  return (
    <>
      {text.split(/(`[^`]+`)/g).map((part, i) =>
        part.startsWith('`') ? (
          <code key={i} className="bg-muted rounded px-1 py-0.5 font-mono text-[0.85em]">
            {part.slice(1, -1)}
          </code>
        ) : (
          <span key={i}>{part}</span>
        )
      )}
    </>
  );
}

export function ProblemPanel({ problems, current, solved, onSelect }: ProblemPanelProps) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <nav className="border-border flex flex-col gap-0.5 border-b p-2">
        {problems.map((p, i) => (
          <button
            key={p.id}
            onClick={() => onSelect(p.id)}
            className={cn(
              'flex items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm transition-colors',
              p.id === current.id
                ? 'bg-muted text-foreground font-semibold'
                : 'text-muted-foreground hover:bg-muted/60'
            )}
          >
            <span className="text-muted-foreground w-4 font-mono text-xs">{i + 1}</span>
            <span className="flex-1 truncate">{p.title}</span>
            {solved[p.id] ? (
              <CheckCircleIcon weight="fill" className="size-4 shrink-0 text-emerald-500" />
            ) : (
              <span
                className={cn(
                  'shrink-0 text-[10px] font-semibold uppercase',
                  p.difficulty === 'Easy'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-amber-600 dark:text-amber-400'
                )}
              >
                {p.difficulty}
              </span>
            )}
          </button>
        ))}
      </nav>

      <article className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5 text-sm leading-6">
        <header>
          <h1 className="text-lg font-semibold">{current.title}</h1>
          <p className="text-muted-foreground text-xs">
            {current.difficulty} · {current.topic}
          </p>
        </header>
        {current.description.split('\n\n').map((para, i) => (
          <p key={i}>
            <RichText text={para} />
          </p>
        ))}
        {current.examples.map((ex, i) => (
          <div key={i} className="bg-muted/60 rounded-lg p-3 font-mono text-xs leading-5">
            <div className="text-muted-foreground mb-1 font-sans text-[11px] font-semibold uppercase">
              Example {i + 1}
            </div>
            <div>
              <span className="text-muted-foreground">Input: </span>
              {ex.input}
            </div>
            <div>
              <span className="text-muted-foreground">Output: </span>
              {ex.output}
            </div>
            {ex.explanation && (
              <div className="text-muted-foreground font-sans">{ex.explanation}</div>
            )}
          </div>
        ))}
        <div>
          <div className="text-muted-foreground mb-1 text-[11px] font-semibold uppercase">
            Constraints
          </div>
          <ul className="list-disc space-y-0.5 pl-5 text-xs">
            {current.constraints.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </div>
      </article>
    </div>
  );
}
