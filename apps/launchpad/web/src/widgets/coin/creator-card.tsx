'use client';
import Link from 'next/link';
import { Avatar, ShortAddress, Skeleton, UnavailableState } from '@/ui/primitives';
import { usePoolSnapshot } from '@/core/market/use-pool-snapshot';
import { useWalletIdentities } from '@/core/market/use-wallet-identities';
import { safeExternalDestination } from '@/core/app-foundation/navigation';
import { FollowButton } from '@/widgets/social/follow-button';
import { shortAddress } from '@/utils/format';
import { formatShare, statsShare } from '@/core/market/pool-stats-display';
import { StatDash } from '@/ui/shared/stat-value';
import GoLiveEntry from '@/widgets/live/go-live-entry';

/** Creator attribution: avatar, display name linked to the profile, wallet, follow control and the creator-only broadcast entry. */
export default function CreatorCard({ poolAddress }: { poolAddress: string }) {
  const snapshot = usePoolSnapshot(poolAddress);
  const creator = snapshot.data?.creator?.toLowerCase() ?? null;
  const identities = useWalletIdentities(creator ? [creator] : []);
  const identity = creator ? identities.identities[creator] : undefined;
  const displayName = identity?.displayName?.trim() || null;
  // Without a display name the short address is the name, shown once and never cut again.
  const name = displayName ?? (creator ? shortAddress(creator) : '');
  const avatar = identity?.avatarUrl ?? null;
  const stats = snapshot.data?.stats ?? null;
  // PoolStats.creatorHoldingShareBps: the creator wallet's share of total supply (the creator holding).
  const share = stats ? statsShare(stats, 'creator') : null;
  return (
    <section data-coin-section="creator" aria-labelledby="creator-card-title" className="flex flex-col gap-3 p-4">
      <h2 id="creator-card-title" className="text-base font-semibold text-text">Creator</h2>
      {snapshot.isPending ? <Skeleton variant="rows" rows={2} label="creator" /> : null}
      {snapshot.isSuccess && !creator ? <UnavailableState variant="inline" title="Creator info" operation={snapshot.data.unavailable.registry?.operation ?? 'IF_POOL_DETAIL'} status={snapshot.data.unavailable.registry?.status ?? null} /> : null}
      {snapshot.isError ? <UnavailableState variant="chip" wrap title="Creator info" plural="auto" operation="IF_POOL_STATS" status={null} onRetry={() => { void snapshot.refetch(); }} className="self-start" /> : null}
      {creator ? (
        // One row from 360 up: avatar, then name and address truncating in the column, then follow; nothing wraps.
        <div className="flex items-center gap-3">
          <Link prefetch={false} href={`/profile/${creator}`} className="inline-flex items-center justify-center shrink-0 rounded-pill focus-visible:outline-2 focus-visible:outline-accent" aria-label={`${name} profile`}>
            <Avatar src={avatar} name={name} size="lg" decorative loading={identity?.resolution === 'pending'} />
          </Link>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <Link prefetch={false} href={`/profile/${creator}`} className="relative block min-h-0! text-sm font-semibold text-text hover:underline after:absolute after:left-1/2 after:top-1/2 after:h-full after:min-h-touch-target-min after:w-full after:-translate-x-1/2 after:-translate-y-1/2 after:content-['']">{displayName ? <span className="block truncate" title={name}>{name}</span> : <span className="block whitespace-nowrap" title={creator}>{name}</span>}</Link>
            {displayName ? <ShortAddress address={creator} explorerHref={safeExternalDestination(`https://paxscan.paxeer.app/address/${creator}`)} className="flex-nowrap [&>span]:min-w-0 [&>span]:truncate" /> : null}
            {share ? (
              <span data-creator-share className="inline-flex items-center gap-1 text-xs text-text-faint">
                Holds {share.value === null ? <StatDash reason={share.reason ?? 'Not available yet'} subject="Creator share" align="start" /> : <span data-numeric className="font-bold tabular-nums text-text-muted">{formatShare(share.value)}</span>} of supply
              </span>
            ) : null}
          </div>
          <FollowButton wallet={creator} handle={identity?.displayName ?? undefined} size="sm" className="shrink-0" />
        </div>
      ) : null}
      {creator ? <GoLiveEntry poolAddress={poolAddress} className="w-full" /> : null}
    </section>
  );
}
