'use client';

/**
 * Confirm-swap drawer body.
 *
 * Shows pay/receive amounts with badges, route metadata, and the minimum
 * received after slippage. Wraps the shared {@link ConfirmDrawer}.
 */

import { ConfirmDrawer } from '@/components/ConfirmDrawer';
import { SvgIcon } from '@/components/ui/SvgIcon';
import type { SwapBuild } from '@/lib/swap/build';
import type { SwapQuote, SwapToken } from '@/lib/swap';
import { TokenBadge } from './TokenBadge';
import { SwapErrorCard } from './SwapErrorCard';
import { minReceived } from './util';

export interface SwapConfirmDialogProps {
  build?: SwapBuild | null;
  open: boolean;
  loading: boolean;
  execError: string;
  bestQuote: SwapQuote;
  fromToken: SwapToken;
  toToken: SwapToken;
  fromAmount: string;
  slippageBps: number;
  onClose: () => void;
  onConfirm: () => void;
}

const impactClass = (pct: number): string => {
  if (pct > 3) return 'text-pax-error font-medium';
  if (pct > 1) return 'text-pax-warning';
  return '';
};

export function SwapConfirmDialog({
  build,
  open,
  loading,
  execError,
  bestQuote,
  fromToken,
  toToken,
  fromAmount,
  slippageBps,
  onClose,
  onConfirm,
}: SwapConfirmDialogProps) {
  bestQuote = build?.quote ?? bestQuote;
  fromToken = bestQuote.tokenIn;
  toToken = bestQuote.tokenOut;
  slippageBps = build?.params.slippageBps ?? slippageBps;
  return (
    <ConfirmDrawer
      open={open}
      onClose={onClose}
      onConfirm={() => {
        if (build) onConfirm();
      }}
      title="Confirm Swap"
      confirmLabel="Confirm Swap"
      cancelLabel="Back"
      loading={loading || !build}
      error={undefined}
    >
      {build && (
        <ol aria-label="Transactions">
          {build.transactions.map((entry, index) => (
            <li key={index}>
              {index + 1}.{' '}
              {entry.kind === 'approval'
                ? `Approval: ${entry.token}, spender ${entry.spender}, amount ${entry.unlimited ? 'Unlimited' : entry.amount.toString()}`
                : 'Swap'}
            </li>
          ))}
        </ol>
      )}
      {execError && <SwapErrorCard error={execError} />}
      <div className="glass-card p-4 wallet-space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-xs text-pax-muted mb-1">You pay</p>
            <p className="text-lg font-bold">
              {fromAmount} <span className="text-sm text-pax-muted">{fromToken.symbol}</span>
            </p>
          </div>
          <TokenBadge token={fromToken} />
        </div>
        <div className="flex justify-center">
          <SvgIcon name="swap" className="w-4 h-4" />
        </div>
        <div className="flex items-center justify-between">
          <div>
            <p className="text-xs text-pax-muted mb-1">You receive</p>
            <p className="text-lg font-bold">
              {bestQuote.amountOutDisplay}{' '}
              <span className="text-sm text-pax-muted">{toToken.symbol}</span>
            </p>
          </div>
          <TokenBadge token={toToken} />
        </div>
      </div>
      <div className="glass-card p-3 wallet-space-y-2 text-xs">
        <div className="flex justify-between">
          <span className="text-pax-muted">Route</span>
          <span className="font-medium text-pax-accent">{bestQuote.protocolLabel}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-pax-muted">Fee</span>
          <span>{bestQuote.feeBps / 100}%</span>
        </div>
        <div className="flex justify-between">
          <span className="text-pax-muted">Slippage</span>
          <span>{slippageBps / 100}%</span>
        </div>
        {bestQuote.priceImpact > 0 && (
          <div className="flex justify-between">
            <span className="text-pax-muted">Price Impact</span>
            <span className={impactClass(bestQuote.priceImpact)}>
              {bestQuote.priceImpact.toFixed(2)}%
            </span>
          </div>
        )}
        <div className="flex justify-between">
          <span className="text-pax-muted">Min. received</span>
          <span>
            {minReceived(bestQuote, slippageBps, toToken.decimals)} {toToken.symbol}
          </span>
        </div>
      </div>
    </ConfirmDrawer>
  );
}
