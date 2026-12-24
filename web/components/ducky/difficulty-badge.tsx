import { Badge } from '@/components/ui/badge';
import type { Difficulty } from '@/lib/problems';
import { cn } from '@/lib/shadcn/utils';

export function DifficultyBadge({ difficulty }: { difficulty: Difficulty }) {
  return (
    <Badge
      variant="outline"
      className={cn(
        'font-normal',
        difficulty === 'Easy'
          ? 'text-emerald-700 dark:text-emerald-400'
          : 'text-amber-700 dark:text-amber-400'
      )}
    >
      {difficulty}
    </Badge>
  );
}
