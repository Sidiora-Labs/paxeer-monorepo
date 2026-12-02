'use client';

/** The swap journal's legs as value rows of 44: label, short hash or "Result unknown", status text. */
import { ListGroup } from '@/components/ui';
import { TYPE } from '@/components/ui/kit-styles';
import { cn } from '@/lib/cn';
import { useLocale } from '@/providers/LocaleProvider';
import type { SwapIntent } from './swapJournal';
import { legRows, legStatusText } from './swapFormat';

const STATUS_INK = {
  confirmed: 'text-pax-success',
  reverted: 'text-pax-error',
  pending: 'text-pax-warning',
} as const;

export function SwapLegList({ intent }: { intent: SwapIntent }) {
  const t = useLocale().t.swap;
  const rows = legRows(intent);
  if (!rows.length) return null;
  return (
    <ListGroup label={t.steps}>
      {rows.map((row) => (
        <div
          key={row.key}
          className="flex min-h-row-compact w-full items-center gap-3 bg-pax-card px-4"
        >
          <span className={cn('min-w-0 flex-1 truncate text-pax-subtle', TYPE.rowSub)}>
            {row.label}
          </span>
          <span className={cn('shrink-0 tabular-nums text-pax-light', TYPE.rowSubStrong)}>
            {row.value}
          </span>
          <span className={cn('shrink-0', TYPE.rowSubStrong, STATUS_INK[row.status])}>
            {legStatusText(row.status)}
          </span>
        </div>
      ))}
    </ListGroup>
  );
}
