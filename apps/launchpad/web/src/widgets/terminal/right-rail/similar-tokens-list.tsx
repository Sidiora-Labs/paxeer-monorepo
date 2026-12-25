'use client';
import { displayCoinText } from '@/utils/coin-text';
import { ArrowDownUp } from 'lucide-react';
import { AgeChip, Avatar, Button, DropdownMenu, EmptyState, ErrorState, Tooltip, UnavailableState } from '@/ui/primitives';
import { formatCompactUsd } from '@/utils/format';
import { sortSimilar, useSimilarTokens, type SimilarRow, type SimilarSort } from './similar-tokens';
import { userFacingMessage } from '@/core/user-facing-error';
import { TerminalCoinLink, type TerminalCoinPreview } from '../terminal-navigation';

const sortLabels: Record<SimilarSort, string> = { liq: 'Liquidity', vol: 'Volume', mc: 'Market cap' };

function Figure({ raw, unit, name, reason }: { raw: string | null; unit: string; name: string; reason: string }) {
  return (
    <span className="flex items-baseline justify-end gap-1 text-xs tabular-nums">
      {raw === null ? (
        <Tooltip content={reason}><span tabIndex={0} className="font-bold text-text-faint" aria-label={`${name} not available yet: ${reason}`}>-</span></Tooltip>
      ) : <span className="font-bold text-text">{formatCompactUsd(raw, { raw: true, compact: true })}</span>}
      <span data-figure-unit className="w-11 whitespace-nowrap text-2xs text-text-faint">{unit}</span>
    </span>
  );
}

function Row({ row, liqReason }: { row: SimilarRow; liqReason: string }) {
  row = { ...row, name: displayCoinText(row.name, row.tokenAddress ?? row.poolAddress), symbol: displayCoinText(row.symbol, row.tokenAddress ?? row.poolAddress) };
  const preview: TerminalCoinPreview = { poolAddress: row.poolAddress, tokenAddress: row.tokenAddress, name: row.name, symbol: row.symbol, image: row.image, mcapRaw: row.mcapRaw, liquidityRaw: row.liquidityRaw, volumeRaw: row.volumeRaw, priceRaw: row.price ?? null, change24h: row.change24h ?? null, createdAtMs: row.createdAtMs };
  return (
    <li className="sl-hairline">
      <TerminalCoinLink href={row.href} preview={preview} className="flex items-center gap-2 bg-surface-1 p-2 transition-colors duration-fast hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">
        <Avatar src={row.image} name={row.symbol} size="lg" shape="square" decorative />
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex min-w-0 items-baseline gap-1">
            <span className="truncate text-sm font-semibold text-text" title={row.symbol}>{row.symbol}</span>
            <span className="truncate text-xs text-text-muted" title={row.name}>{row.name}</span>
          </span>
          {row.createdAtMs !== null ? <AgeChip iso={row.createdAtMs} compact /> : <span className="text-2xs text-text-faint">—</span>}
        </span>
        <span className="flex shrink-0 flex-col gap-0.5">
          <Figure raw={row.liquidityRaw} unit="Liq." name="Liquidity" reason={liqReason} />
          <Figure raw={row.volumeRaw} unit="Vol." name="Volume" reason="Volume is not available yet" />
          <Figure raw={row.mcapRaw} unit="Mkt cap" name="Market cap" reason="Market cap is not available yet" />
        </span>
      </TerminalCoinLink>
    </li>
  );
}

export function SimilarSortMenu({ sort, onChange }: { sort: SimilarSort; onChange: (sort: SimilarSort) => void }) {
  return (
    <DropdownMenu
      label={`Sort similar coins, currently ${sortLabels[sort]}`}
      size="sm"
      align="end"
      trigger={<span className="inline-flex items-center gap-1 text-xs font-bold">{sortLabels[sort]}<ArrowDownUp aria-hidden="true" className="size-3" /></span>}
      triggerClassName="h-6 border border-transparent bg-transparent px-2 text-text-muted hover:bg-surface-hover"
      items={(Object.keys(sortLabels) as SimilarSort[]).map(value => ({ id: value, label: value === 'liq' ? 'Liquidity' : value === 'vol' ? '24h volume' : 'Market cap', selected: value === sort, onSelect: () => onChange(value) }))}
    />
  );
}

export function SimilarTokensList({ poolAddress, symbol, sort, symbolPending = false, symbolError, onRetrySymbol }: { poolAddress: string; symbol: string | null; sort: SimilarSort; symbolPending?: boolean; symbolError?: unknown; onRetrySymbol?: () => void }) {
  const state = useSimilarTokens(poolAddress, symbol);
  if (!symbol?.trim()) {
    if (symbolPending) return <p role="status" className="text-xs text-text-faint">Loading...</p>;
    if (symbolError) return <ErrorState variant="inline" message={`Similar coins can't load right now. ${userFacingMessage(symbolError)}`} onRetry={onRetrySymbol} />;
    return <><EmptyState variant="inline" title="Similar coins are not available yet." body="This coin has no symbol to search for." />{onRetrySymbol ? <Button size="sm" variant="secondary" onClick={onRetrySymbol}>Refresh coin</Button> : null}</>;
  }
  if (state.search.state === 'loading') return <p role="status" className="text-xs text-text-faint">Loading...</p>;
  if (state.search.state === 'unsupported') return <UnavailableState variant="inline" title="Similar coins" operation={state.search.operation} status={state.search.status} notServed={state.search.notServed} />;
  if (state.search.state === 'error') return <ErrorState variant="inline" message={`Similar coins can't load right now. ${userFacingMessage(state.search.error)}`} onRetry={state.search.retry} />;
  if (state.rows.length === 0) return <EmptyState variant="inline" title="No similar coins yet" body={`No other coin uses the symbol ${displayCoinText(symbol, poolAddress)}.`} />;
  const liqReason = state.stats.state === 'unsupported'
    ? 'Liquidity is not available yet'
    : state.stats.state === 'error'
      ? `Liquidity can't load right now. ${userFacingMessage(state.stats.error)}`
      : state.stats.state === 'loading' ? 'Loading...' : 'Liquidity is not available yet';
  return (
    <ul aria-busy={state.enrichmentPending || undefined} className="flex flex-col">
      {sortSimilar(state.rows, sort).map(row => <Row key={row.poolAddress} row={row} liqReason={liqReason} />)}
    </ul>
  );
}
