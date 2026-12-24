'use client';
import { displayCoinText } from '@/utils/coin-text';
import { useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { useAccount } from 'wagmi';
import { Megaphone, Zap } from 'lucide-react';
import { Chip, EmptyState, ErrorState, Skeleton, TabStrip, Toggle, Tooltip, type TabItem } from '@/ui/primitives';
import { cn } from '@/lib/utils';
import { usePoolSnapshot } from '@/core/market/use-pool-snapshot';
import { priceNumber } from '@/page-modules/token/market-presentation';
import HoldersTable, { HolderStatsContext } from '@/widgets/coin/holders-table';
import { HotCalloutsPanel } from '@/widgets/social/hot-callouts-panel';
import { useTerminalLive } from '../live-context';
import { fillFilterOptions, type FillFilter, type FillFilterWallets } from './fills';
import { useInstantTrade } from './instant-trade';
import { OrdersPanel } from './orders-panel';
import { PositionsPanel, SignedOutPositions } from './positions-panel';
import { useAccountSession } from '@/widgets/profile/use-account-session';
import { TradesPanel, type FillsToken } from './trades-panel';
import { userFacingMessage } from '@/core/user-facing-error';
import { tradePreviewStatsEnabled } from '@/page-modules/token/trade-preview';

export type ActivityTab = 'trades' | 'positions' | 'orders' | 'holders' | 'top-traders' | 'dev-tokens';
const idPrefix = 'terminal-activity';
const unverifiedToken: FillsToken = { decimals: null, decimalsQuality: 'unavailable' };

/** Holder count from the served stats projection; undefined (hidden) when not served. */
export function holderCountOf(raw: string | null | undefined): number | undefined {
  if (raw === null || raw === undefined || !/^(0|[1-9][0-9]{0,15})$/.test(raw)) return undefined;
  return Number(raw);
}

function FillFilterChips({ value, onChange, wallets }: { value: FillFilter; onChange: (next: FillFilter) => void; wallets: FillFilterWallets }) {
  return (
    <div role="group" aria-label="Fill filter" className="flex flex-wrap items-center gap-1">
      {fillFilterOptions(wallets).map(option => {
        if (option.unavailable) {
          return (
            <Tooltip key={option.value} content={option.unavailable}>
              <Chip pressed={false} aria-disabled="true" onClick={() => undefined} className="h-6 cursor-not-allowed px-2.5 text-xs text-text-disabled hover:bg-surface-2 hover:text-text-disabled">
                {option.label}<span className="sr-only">, unavailable: {option.unavailable}</span>
              </Chip>
            </Tooltip>
          );
        }
        return <Chip key={option.value} pressed={value === option.value} onClick={() => onChange(option.value)} className="h-6 px-2.5 text-xs">{option.label}</Chip>;
      })}
    </div>
  );
}

function SwitchRow({ id, label, icon, checked, onChange }: { id: string; label: string; icon: ReactNode; checked: boolean; onChange: (next: boolean) => void }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-pill bg-surface-2 py-0.5 pl-2 pr-1 text-xs font-bold text-text-muted">
      <span aria-hidden="true" className={cn('inline-flex [&>svg]:size-3.5', checked && 'text-accent')}>{icon}</span>
      <span id={id}>{label}</span>
      <Toggle size="sm" checked={checked} onChange={onChange} labelledBy={id} />
    </span>
  );
}

/** Terminal centre-column activity card: Trades, Positions, Orders, Holders, Top Traders, Dev Tokens. */
export default function TerminalActivityTabs({ poolAddress }: { poolAddress: string }) {
  const pool = poolAddress.toLowerCase();
  const live = useTerminalLive(pool);
  const snapshot = usePoolSnapshot(pool);
  const account = useAccount();
  const { session: accountSession } = useAccountSession();
  const [tab, setTab] = useState<ActivityTab>('trades');
  const [filter, setFilter] = useState<FillFilter>('all');
  const [instant, setInstant] = useInstantTrade();
  const [callouts, setCallouts] = useState(false);
  const [projectedHolderCount, setProjectedHolderCount] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (tab !== 'holders') setProjectedHolderCount(null);
  }, [pool, tab]);

  const mine = account.isConnected && account.address ? account.address.toLowerCase() : null;
  const dev = snapshot.data?.creator ? snapshot.data.creator.toLowerCase() : null;
  const wallets = useMemo<FillFilterWallets>(() => ({ mine, dev }), [mine, dev]);
  const activeFilter: FillFilter = fillFilterOptions(wallets).find(option => option.value === filter)?.unavailable ? 'all' : filter;

  const token: FillsToken = snapshot.data?.token ?? unverifiedToken;
  const tokenAddress = snapshot.data?.pool.tokenAddress ?? null;
  const symbol = displayCoinText(snapshot.data?.token?.symbol ?? snapshot.data?.metadata?.token.symbol, snapshot.data?.pool.tokenAddress);
  const holders = holderCountOf((live.state.stats ?? snapshot.data?.stats)?.holderCount);
  const fillsKnown = live.state.watermark !== null || live.state.rows.length > 0;
  const earlyEnabled = tradePreviewStatsEnabled();

  const tabs: TabItem<ActivityTab>[] = [
    { id: 'trades', label: 'Trades', ...(fillsKnown ? { count: live.state.rows.length } : {}) },
    { id: 'positions', label: 'Positions' },
    { id: 'orders', label: 'Orders' },
    { id: 'holders', label: 'Holders', ...((earlyEnabled && tab === 'holders' && projectedHolderCount !== null) ? { count: projectedHolderCount } : holders !== undefined ? { count: holders } : {}) },
    { id: 'top-traders', label: 'Top Traders' },
    { id: 'dev-tokens', label: 'Creator coins' },
  ];

  function panel() {
    if (tab === 'top-traders') return <EmptyState title="Top traders are coming soon" body="Traders will appear here when rankings are available." />;
    if (tab === 'dev-tokens') return <EmptyState title="Other coins by this creator are coming soon" body="Creator coins will appear here when available." />;
    if (tab === 'holders') return <div className="p-2"><HolderStatsContext.Provider value={live.state.stats}><HoldersTable poolAddress={pool} price={priceNumber(live.state.price)} previews={live.allPreviews} earlyEnabled={earlyEnabled} onProjectedCount={setProjectedHolderCount} /></HolderStatsContext.Provider></div>;
    if (tab === 'orders') return <OrdersPanel poolAddress={pool} />;
    if (tab === 'positions' && !accountSession) return <SignedOutPositions />;
    if (tab === 'trades') return <TradesPanel poolAddress={pool} token={token} live={live} filter={activeFilter} wallets={wallets} />;
    if (snapshot.isPending) return <Skeleton variant="rows" rows={5} label={tab} />;
    if (snapshot.isError) return <ErrorState variant="inline" title="This coin can't load right now" message={userFacingMessage(snapshot.error)} onRetry={() => { void snapshot.refetch(); }} />;
    return tokenAddress ? <PositionsPanel tokenAddress={tokenAddress} token={token} symbol={symbol} /> : null;
  }

  return (
    <section aria-label="Pair activity" className="sl-hairline flex min-h-0 shrink-0 flex-col bg-surface-1">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2 py-1">
        <TabStrip idPrefix={idPrefix} variant="underline" manual label="Pair activity" tabs={tabs} active={tab} onChange={setTab} className="min-w-0 flex-1 basis-64 min-[835px]:basis-0 [&_[role=tab]]:min-h-control-height-md [&_[role=tab]]:py-1 [&_[role=tab]]:text-sm" />
        <div className="flex flex-wrap items-center gap-2">
          {tab === 'trades' ? <FillFilterChips value={activeFilter} onChange={setFilter} wallets={wallets} /> : null}
          <SwitchRow id={`${idPrefix}-instant`} label="Instant trade" icon={<Zap />} checked={instant} onChange={setInstant} />
          <SwitchRow id={`${idPrefix}-callouts`} label="Show callouts" icon={<Megaphone />} checked={callouts} onChange={setCallouts} />
        </div>
      </div>
      <div className="flex min-h-0 flex-1">
        <div id={`${idPrefix}-panel-${tab}`} role="tabpanel" aria-labelledby={`${idPrefix}-tab-${tab}`} className="min-w-0 flex-1 overflow-auto">
          {panel()}
        </div>
        {callouts
          ? (
            <aside aria-label="Callouts" className="flex w-85 max-w-1/2 shrink-0 flex-col overflow-auto bg-surface-2">
              <HotCalloutsPanel poolAddress={pool} initialFeed="coin" />
            </aside>
          )
          : null}
      </div>
    </section>
  );
}
