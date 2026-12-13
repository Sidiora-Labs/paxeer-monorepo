'use client';
import { outageMessage } from '../profile/portfolio-availability';

import { useState } from 'react';
import type { V2ContractTypes } from '@kindle/sdk';
import { pnlApiUrl } from '@/core/sdk-config';
import { Button } from '@/ui/primitives';
import { accountRequest } from '../profile/account-transport';
import { usePrivateAccountQuery } from '../profile/use-private-account-query';
import { rewardAmountWords } from './reward-disclosure';

import { PayoutDetails, type PayoutSummary } from './payout-summary';

export type CashbackResponse = V2ContractTypes['RewardsResponse'] & { summary?: PayoutSummary };

export function CashbackLedger({ headingLevel }: { headingLevel: 2 | 3 }) {
  const Heading = `h${headingLevel}` as const;
  const [cursor, setCursor] = useState<string>();
  const query = usePrivateAccountQuery('rewards-cashback', signal => {
    const params = new URLSearchParams({ programId: 'cashback', limit: '50', summary: '1' });
    if (cursor) params.set('cursor', cursor);
    return accountRequest<CashbackResponse>(pnlApiUrl(`/v2/me/rewards?${params}`), { signal });
  }, cursor ? [cursor] : []);
  const next = query.data?.nextCursor;
  return (
    <section className="flex min-w-0 flex-col gap-2 rounded-md bg-surface-1 p-4" aria-label="Cashback">
      <Heading className="text-base font-semibold">Cashback</Heading>
      {query.outage ? <p role="status" className="text-warning">{outageMessage}</p> : query.isPending && <p role="status">Loading cashback...</p>}
      {query.isError && <Button variant="secondary" size="sm" onClick={() => void query.refetch()}>Retry cashback</Button>}
      {query.data?.data.items.length === 0 && <p className="text-sm text-text-muted">No cashback yet</p>}
      {query.data?.summary && <div className="text-sm"><PayoutDetails summary={query.data.summary} /></div>}
      {!query.data?.summary && query.data?.data.items.map(row => <CashbackAward key={row.rewardId} row={row} />)}
      <div className="flex flex-wrap gap-2">
        {!query.data?.summary && next && <Button variant="secondary" size="sm" onClick={() => setCursor(next)}>Next cashback page</Button>}
        {cursor && <Button variant="ghost" size="sm" onClick={() => setCursor(undefined)}>First cashback page</Button>}
      </div>
    </section>
  );
}

export function CashbackAward({ row }: { row: V2ContractTypes['Reward'] }) {
  const amounts = rewardAmountWords(row.assetAddress, row.claimableRaw, row.claimedRaw);
  return (
    <div className="break-words text-sm text-text-muted">
      {!amounts.usdl && <p className="break-all">Raw units of {row.assetAddress}</p>}
      <p>Funded {amounts.claimable} · Paid {amounts.claimed}</p>
      <p>Cashback goes to your wallet automatically when payouts are active.</p>
    </div>
  );
}
