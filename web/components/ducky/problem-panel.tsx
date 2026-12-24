'use client';

import { DifficultyBadge } from '@/components/ducky/difficulty-badge';
import { ScrollArea } from '@/components/ui/scroll-area';
import type { Problem } from '@/lib/problems';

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

export function ProblemPanel({ problem }: { problem: Problem }) {
  return (
    <ScrollArea className="h-full">
      <article className="max-w-prose space-y-6 p-5 text-sm leading-6">
        <header className="space-y-2">
          <h1 className="text-lg leading-tight font-semibold tracking-tight">{problem.title}</h1>
          <div className="text-muted-foreground flex items-center gap-2 text-xs">
            <DifficultyBadge difficulty={problem.difficulty} />
            {problem.topic}
          </div>
        </header>

        <div className="space-y-3">
          {problem.description.split('\n\n').map((para, i) => (
            <p key={i}>
              <RichText text={para} />
            </p>
          ))}
        </div>

        {problem.examples.map((ex, i) => (
          <section key={i} className="space-y-2">
            <h2 className="font-medium">Example {i + 1}</h2>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 border-l-2 pl-3 font-mono text-xs leading-5">
              <dt className="text-muted-foreground">Input</dt>
              <dd className="break-words">{ex.input}</dd>
              <dt className="text-muted-foreground">Output</dt>
              <dd className="break-words">{ex.output}</dd>
            </dl>
            {ex.explanation && (
              <p className="text-muted-foreground pl-3.5 text-xs">{ex.explanation}</p>
            )}
          </section>
        ))}

        <section className="space-y-2">
          <h2 className="font-medium">Constraints</h2>
          <ul className="text-muted-foreground list-disc space-y-1 pl-5 text-xs">
            {problem.constraints.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </section>
      </article>
    </ScrollArea>
  );
}
