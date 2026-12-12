'use client';

import { useState } from 'react';
import { parseAbi, parseEventLogs, type Log, type Hex } from 'viem';
import { CORE_DEPLOYMENT } from '@/core/network/deployment';
import { getPublicClient } from '@/core/wallet-sdk/client';
import { formatUnitsExact } from '@/utils/units';
import { MaskedAmount } from './balance-visibility';
import type { ActivityEvent } from './activity-transport';

const swapAbi = parseAbi([
  'event Swap(bytes32 indexed poolId, address indexed sender, bool isBuy, uint256 amountIn, uint256 amountOut, uint256 fee, uint256 price, uint256 timestamp, uint256 blockNumber)',
]);

/** Match the token leg, never infer a trade from a transfer alone. */
export function matchingSwap(logs: Log[], wallet: string, pool: string, amount: bigint) {
  const swaps = parseEventLogs({ abi: swapAbi, logs }).filter(({ address, args }) =>
    address.toLowerCase() === CORE_DEPLOYMENT.eventEmitter.toLowerCase() &&
    args.sender.toLowerCase() === wallet.toLowerCase() &&
    BigInt(args.poolId) === BigInt(pool) &&
    amount === (args.isBuy ? args.amountOut : -args.amountIn));
  if (swaps.length !== 1) return null;
  const { isBuy, amountIn, amountOut, fee, timestamp } = swaps[0].args;
  return { isBuy, fee, timestamp, tokens: isBuy ? amountOut : amountIn, usdl: isBuy ? amountIn : amountOut };
}

export function ActivityReceipt({ event, wallet, pool, decimals }: {
  event: ActivityEvent; wallet: string; pool: string; decimals: number;
}) {
  const [trade, setTrade] = useState<ReturnType<typeof matchingSwap>>();
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  async function read() {
    if (trade !== undefined || status === 'loading') return;
    setStatus('loading');
    try {
      const receipt = await getPublicClient().getTransactionReceipt({ hash: event.txHash as Hex });
      setTrade(matchingSwap(receipt.logs, wallet, pool, event.amountRaw));
      setStatus('idle');
    } catch {
      setStatus('error');
    }
  }
  return (
    <details className="text-xs text-text-muted" onToggle={e => { if (e.currentTarget.open) void read(); }}>
      <summary className="cursor-pointer py-1">Receipt</summary>
      {trade ? (
        <MaskedAmount className="block break-words tabular-nums">
          {trade.isBuy ? 'Buy' : 'Sell'} {formatUnitsExact(trade.tokens, decimals)} tokens for {formatUnitsExact(trade.usdl, 6)} USDL
          {' · '}Average price ${formatUnitsExact(trade.usdl * 10n ** BigInt(decimals + 12) / trade.tokens, 18)}
          {' · '}Fee {formatUnitsExact(trade.fee, trade.isBuy ? 6 : decimals)} {trade.isBuy ? 'USDL' : 'tokens'}
          {' · '}{new Date(Number(trade.timestamp) * 1000).toISOString()}
        </MaskedAmount>
      ) : trade === null ? 'No matching swap.' : status === 'error' ? 'Receipt unavailable. Reopen to retry.' : 'Loading receipt…'}
    </details>
  );
}
