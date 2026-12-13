'use client';

import { useQuery } from '@tanstack/react-query';
import { erc20Abi, parseAbi, type Address } from 'viem';
import { CORE_DEPLOYMENT } from '@/core/network/deployment';
import { getPublicClient } from '@/core/wallet-sdk/client';
import { formatTokenAmount } from '@/utils/format';
import { MaskedAmount } from './balance-visibility';

const poolAbi = parseAbi(['function paused() view returns (bool)']);

// Share the viem client so a page of pool reads uses one multicall.
let poolClient: ReturnType<typeof getPublicClient> | undefined;

export function PoolStatus({ pool, owner }: { pool: string; owner: boolean }) {
  const { data } = useQuery({
    queryKey: ['portfolio-pause', '125', pool],
    queryFn: () => (poolClient ??= getPublicClient()).readContract({
      address: pool as Address, abi: poolAbi, functionName: 'paused',
    }),
    retry: false,
  });
  if (data) return <span className="text-xs text-warning">Pool paused</span>;
  return owner && data === false ? <span className="text-xs font-medium text-text-muted">Sell</span> : null;
}

/** Wallet cash is independent of the indexed coin portfolio. Never add it to the total. */
export function PortfolioUnavailable({ wallet, stale, retry }: { wallet: string; stale: boolean; retry?: () => void }) {
  const balances = useQuery({
    queryKey: ['portfolio-cash', '125', wallet.toLowerCase()],
    queryFn: async ({ signal }) => {
      const client = getPublicClient(undefined, signal);
      const address = wallet as Address;
      return Promise.allSettled([
        client.getBalance({ address }),
        client.readContract({ address: CORE_DEPLOYMENT.usdl as Address, abi: erc20Abi, functionName: 'balanceOf', args: [address] }),
      ]);
    },
    retry: false,
  });
  const [pax, usdl] = balances.data ?? [];
  return (
    <div role="status" className="flex flex-wrap gap-2 text-sm text-text-muted">
      <p className="w-full text-warning">Portfolio service unavailable.{stale ? ' Showing the last available figures.' : ''}</p>
      {retry ? <button type="button" className="font-medium underline" onClick={retry}>Try again</button> : null}
      {pax?.status === 'fulfilled' ? <MaskedAmount>{formatTokenAmount(pax.value, 18)} PAX</MaskedAmount> : null}
      {usdl?.status === 'fulfilled' ? <MaskedAmount>{formatTokenAmount(usdl.value, CORE_DEPLOYMENT.usdlDecimals)} USDL</MaskedAmount> : null}
    </div>
  );
}
