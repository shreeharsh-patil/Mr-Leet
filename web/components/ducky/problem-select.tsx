'use client';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import type { Problem } from '@/lib/problems';

interface ProblemSelectProps {
  problems: Problem[];
  value: string;
  solved: Record<string, boolean>;
  onSelect: (id: string) => void;
}

export function ProblemSelect({ problems, value, solved, onSelect }: ProblemSelectProps) {
  return (
    <Select value={value} onValueChange={onSelect}>
      <SelectTrigger size="sm" aria-label="Problem" className="max-w-80 min-w-0 shadow-none">
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper" align="start">
        {problems.map((p, i) => (
          <SelectItem key={p.id} value={p.id}>
            <span className="truncate">
              {i + 1}. {p.title}
            </span>
            {solved[p.id] && (
              <span className="text-xs text-emerald-700 dark:text-emerald-400">Solved</span>
            )}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
