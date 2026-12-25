'use client';
import { launchpadMedia } from '@/app/presentation-tokens';
import { useMediaQuery } from '@/widgets/explore/use-visible';
import { MobileTradeSheet } from '@/widgets/trading/mobile-trade-drawer';
import { tradeActionClass, type TradeSide } from '@/widgets/trading/trade-panel-parts';
import { useEffect, useState } from 'react';
import { ChevronDown, Settings, X } from 'lucide-react';
import { IconButton, SegmentedControl } from '@/ui/primitives';
import StatsAuditPanel from '@/widgets/coin/stats-audit-panel';
import { usePoolSnapshot } from '@/core/market/use-pool-snapshot';
import { useMarketTrades } from '@/page-modules/token/market-session-context';
import { cn } from '@/lib/utils';
import { useTerminalEarlyHolderCount, useTerminalLive } from '../live-context';
import { presetIds, useTradePresets, type PresetId } from '../presets-store';
import { AccordionCard, useAccordion } from './accordion';
import { PositionSummary } from './position-summary';
import { PresetEditor } from './preset-editor';
import { QuickTradeCard } from './quick-trade-card';
import { SimilarSortMenu, SimilarTokensList } from './similar-tokens-list';
import type { SimilarSort } from './similar-tokens';
import { WindowStatsCard } from './window-stats-card';
import type { PoolActivityProjection } from '@/core/market/use-pool-activity';
import { tradePreviewStatsEnabled } from '@/page-modules/token/trade-preview';
import type { TerminalCoinPreview } from '../terminal-navigation';

/** Terminal right column: position, presets + trade card, window stats, token data and similar tokens. */
export default function TerminalRightRail({ poolAddress, preview }: { poolAddress: string; preview?: TerminalCoinPreview | null }) {
  const pool = poolAddress.toLowerCase();
  const live = useTerminalLive(pool);
  const earlyHolder = useTerminalEarlyHolderCount(pool);
  const trades = useMarketTrades(pool);
  const { session } = live;
  useEffect(() => { if (trades.data) session.mergePage(trades.data.data.items, trades.data.revision); }, [trades.data, session]);
  const snapshot = usePoolSnapshot(pool);
  const stats = live.state.stats ?? snapshot.data?.stats ?? null;
  const activityProjection: PoolActivityProjection = {
    servedStats: live.session.getStatsBase() ?? snapshot.data?.stats ?? null,
    previews: tradePreviewStatsEnabled() ? live.allPreviews : [],
    overlays: live.session.getProjectionOverlays(),
  };
  const tokenAddress = snapshot.data?.pool.tokenAddress.toLowerCase() ?? preview?.tokenAddress ?? null;
  const symbol = snapshot.data?.token?.symbol?.trim() || snapshot.data?.metadata?.token.symbol?.trim() || preview?.symbol?.trim() || null;

  const { active, presets, setActive, updatePreset } = useTradePresets();
  const [editorOpen, setEditorOpen] = useState(false);
  const [tradeOpen, setTradeOpen] = useAccordion('trade');
  const [sort, setSort] = useState<SimilarSort>('liq');

  const wide = useMediaQuery(launchpadMedia.large);
  const [side, setSide] = useState<TradeSide | null>(null);
  if (wide && side !== null) setSide(null);

  const card = (
    <section aria-label="Trade" className="flex min-w-0 flex-col gap-2 rounded-md border border-surface-3 bg-surface-1 p-3">
      <div className="flex min-h-control-height-md flex-wrap items-center gap-2">
        <IconButton label="Edit trade presets" icon={<Settings />} size="md" onClick={() => setEditorOpen(true)} />
        <SegmentedControl<`${PresetId}`>
          options={presetIds.map(id => ({ value: `${id}` as `${PresetId}`, label: `P${id}` }))}
          value={`${active}`}
          onChange={value => setActive(Number(value) as PresetId)}
          label="Active trade preset"
          size="md"
          compact
          fullWidth
          className="flex-1"
        />
        {wide ? (
          <IconButton
            label={tradeOpen ? 'Collapse trade card' : 'Expand trade card'}
            icon={<ChevronDown className={cn('transition-transform duration-fast', tradeOpen && 'rotate-180')} />}
            size="md"
            aria-expanded={tradeOpen}
            onClick={() => setTradeOpen(!tradeOpen)}
          />
        ) : (
          <IconButton label="Close trade drawer" icon={<X />} size="md" onClick={() => setSide(null)} />
        )}
      </div>
      {!wide || tradeOpen ? (
        <QuickTradeCard
          key={pool}
          initialSide={side ?? undefined}
          poolAddress={pool}
          preview={preview}
          preset={presets[active]}
          onSlippageChange={bps => updatePreset(active, { slippageBps: bps })}
        />
      ) : null}
    </section>
  );

  return (
    <div className="flex flex-col gap-0">
      <PositionSummary poolAddress={pool} tokenAddress={tokenAddress} />

      {wide ? card : (
        <MobileTradeSheet
          open={side !== null}
          onClose={() => setSide(null)}
          actions={(
            <div className="flex gap-2">
              {(['buy', 'sell'] as const).map(action => (
                <button
                  key={action}
                  type="button"
                  className={tradeActionClass(action, 'lg')}
                  aria-expanded={side === action}
                  aria-controls="mobile-trade-drawer"
                  aria-haspopup="dialog"
                  onClick={() => setSide(action)}
                >
                  {action === 'buy' ? 'Buy' : 'Sell'}
                </button>
              ))}
            </div>
          )}
        >
          {card}
        </MobileTradeSheet>
      )}

      <WindowStatsCard stats={stats} projection={activityProjection} />

      <AccordionCard id="security" title="Coin info and safety">
        <StatsAuditPanel poolAddress={pool} liveStats={stats} projection={activityProjection} earlyHolderCount={earlyHolder.count} />
      </AccordionCard>

      <AccordionCard id="similar" title="Similar coins" trailing={<SimilarSortMenu sort={sort} onChange={setSort} />}>
        <SimilarTokensList poolAddress={pool} symbol={symbol} sort={sort} symbolPending={snapshot.isPending} symbolError={snapshot.error} onRetrySymbol={() => { void snapshot.refetch(); }} />
      </AccordionCard>

      <PresetEditor open={editorOpen} onClose={() => setEditorOpen(false)} presets={presets} initial={active} onSave={(id, preset) => { updatePreset(id, preset); }} />
    </div>
  );
}
