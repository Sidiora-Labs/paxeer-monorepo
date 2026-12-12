'use client';
import { useState, type ReactNode } from 'react';
import { PercentPill, SegmentedControl } from '@/ui/primitives';
import type { PoolStats } from '@/core/market/use-stats-batch';
import { changeWindows, statsChange, type ChangeWindow } from '@/core/market/pool-stats-display';
import { usePoolActivity, windowActivity } from '@/core/market/use-pool-activity';
import { formatCount, formatCompactUsd } from '@/utils/format';
import { cn } from '@/lib/utils';

function money(raw: bigint | null, signed = false): string {
  return raw === null ? '—' : formatCompactUsd(raw, { raw: true, compact: true, signed });
}

function Figure({ label, children, tone }: { label: string; children: ReactNode; tone?: 'buy' | 'sell' }) {
  return (
    <div className="flex min-w-0 flex-col items-center gap-0.5 text-center">
      <dt className="text-2xs text-text-faint">{label}</dt>
      <dd className={cn('text-xs font-bold tabular-nums', tone === 'buy' ? 'text-success' : tone === 'sell' ? 'text-danger' : 'text-text')}>{children}</dd>
    </div>
  );
}

export function WindowStatsCard({ stats }: { stats: PoolStats | null }) {
  const [selected, setSelected] = useState<ChangeWindow>('24h');
  const activity = usePoolActivity(stats);
  const { volume, buys, sells, buy, sell, net } = windowActivity(stats, activity.data, selected);
  const options = changeWindows.map(window => {
    const { value, reason } = statsChange(stats, window);
    return {
      value: window,
      label: (
        <span className="flex flex-col items-center leading-tight">
          <span>{window.toUpperCase()}</span>
          {value === null ? <span className="text-2xs text-text-faint" title={reason ?? undefined}>—</span> : <PercentPill value={value} decimals={2} variant="text" size="sm" />}
        </span>
      ),
    };
  });
  const reason = statsChange(stats, selected).reason;
  return (
    <section aria-label="Window stats" className="sl-hairline flex flex-col gap-2 bg-surface-1 p-2">
      <SegmentedControl<ChangeWindow> options={options} value={selected} onChange={setSelected} label="Stats window" size="md" shape="sm" className="[&>button]:px-0.5 [&>button]:min-w-0 [&>button]:shrink" compact fullWidth />
      <dl className="grid grid-cols-4 gap-1 rounded-sm bg-surface-2 px-1 py-2">
        <Figure label="Volume">{money(volume)}</Figure>
        <Figure label="Buys" tone="buy">{buys === null ? '—' : formatCount(BigInt(buys))} / {money(buy)}</Figure>
        <Figure label="Sells" tone="sell">{sells === null ? '—' : formatCount(BigInt(sells))} / {money(sell)}</Figure>
        <Figure label="Net vol." tone={net && net > 0n ? 'buy' : net && net < 0n ? 'sell' : undefined}>{money(net, true)}</Figure>
      </dl>
      {reason && <p className="text-xs text-text-muted">{reason}</p>}
      {!activity.data && <p role="status" className="text-xs text-text-muted">{volume === null ? 'Window totals' : 'Buy and sell volumes'} {activity.isFetching ? 'loading' : 'unavailable'}</p>}
    </section>
  );
}
