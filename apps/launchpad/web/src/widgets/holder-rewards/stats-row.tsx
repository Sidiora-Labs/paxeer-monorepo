'use client';

import { formatUtc } from '@/utils/utc';
import type { ReactNode } from 'react';
import type { Loadable } from '@/core/market/unsupported';
import { cn } from '@/lib/utils';
import { ErrorState, StateNotice } from '@/ui/primitives';
import type { HolderRewardsStatsResponse } from './holder-rewards-contract';
import { formatCompactUsd } from '@/utils/format';
import { usdlAmountParts } from './holder-rewards-presentation';

export interface StatsRowProps {
  stats: Loadable<HolderRewardsStatsResponse>;
}

type TileState =
  | { kind: 'loading' }
  | { kind: 'value'; value: string; unit?: string }
  | { kind: 'unavailable'; title: string; plural?: boolean };

const numeral = 'scrollbar-none flex min-w-0 items-baseline overflow-x-auto text-xl font-semibold tracking-tight tabular-nums sm:text-2xl';

/** A figure on the canvas, no card: a muted sentence-case label over the figure, a smaller muted unit after it. */
function DisplayTile({ label, state, tone = 'text', className }: { label: string; state: TileState; tone?: 'text' | 'success'; className?: string }) {
  let body: ReactNode;
  if (state.kind === 'loading') {
    body = <span aria-hidden="true" className="sl-skeleton block h-[1lh] w-40 max-w-full" />;
  } else if (state.kind === 'unavailable') {
    // The figure slot keeps its height while totals are unavailable.
    body = <span aria-label="Not available yet" className="text-text-faint">{'\u2014'}</span>;
  } else {
    body = (
      <>
        <span className={cn('shrink-0', tone === 'success' ? 'text-success' : 'text-text')}>{state.value}</span>
        {state.unit ? <span className="ml-1.5 shrink-0 whitespace-nowrap text-base font-semibold tracking-normal text-text-muted">{state.unit}</span> : null}
      </>
    );
  }
  return (
    <div className={cn('flex min-w-0 flex-col gap-1', className)}>
      <dt className="text-sm text-text-muted">{label}</dt>
      <dd data-numeric className={numeral} aria-busy={state.kind === 'loading' || undefined}>{body}</dd>
      {state.kind === 'unavailable' ? (
        <dd className="flex min-w-0"><StateNotice kind="empty" surface={1}>{state.title} {state.plural ? 'are' : 'is'} not available yet</StateNotice></dd>
      ) : null}
    </div>
  );
}

/**
 * Three figures from the holder rewards totals in three equal columns (two and one on a phone).
 *
 * "At today's prices" shows the market value of the cumulative quote-token
 * rewards with the same digits and a dollar sign. It uses the served total and
 * shares its availability: when the total is absent the figure renders the
 * neutral unavailable notice, never an estimate. Under the row one fine-print
 * line says the value is in dollars and when the totals were updated.
 */
export default function StatsRow({ stats }: StatsRowProps) {
  const loading = stats.state === 'loading';
  const data = stats.state === 'ready' ? stats.data.data : null;
  const tile = (value: string | null, missing: { title: string; plural?: boolean }, extra?: { unit?: string }): TileState =>
    loading ? { kind: 'loading' } : value === null ? { kind: 'unavailable', ...missing } : { kind: 'value', value, ...extra };
  const distributed = data ? usdlAmountParts(data.cumulativeDistributedRaw) : null;
  return (
    <section aria-labelledby="holder-rewards-stats-title" className="flex min-w-0 flex-col gap-3">
      <h2 id="holder-rewards-stats-title" className="sr-only">Holder rewards totals</h2>
      <dl className="grid min-w-0 grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
        <DisplayTile label="Holder rewards" tone="success"
          state={tile(distributed?.amount ?? null, { title: 'Holder rewards', plural: true }, { unit: distributed?.unit })} />
        <DisplayTile label="At today's prices"
          state={tile(data ? formatCompactUsd(data.cumulativeDistributedRaw, { raw: true, fractionDigits: 0 }) : null, { title: "Today's value" })} />
        <DisplayTile label="Wallets rewarded"
          state={tile(data ? data.walletsRewarded.toLocaleString('en-US') : null, { title: 'Wallet count' })} />
      </dl>
      <div className="min-h-[var(--sl-leading-xs)]">
        {stats.state === 'error' ? (
          <ErrorState variant="chip" message="Totals can't load right now" onRetry={stats.retry} className="self-start" />
        ) : data ? (
          <p className="text-xs text-text-faint">
            Valued in dollars. Updated <time dateTime={data.generatedAt}>{formatUtc(data.generatedAt)}</time>
          </p>
        ) : null}
      </div>
    </section>
  );
}
