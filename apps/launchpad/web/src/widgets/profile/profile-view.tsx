'use client';

import { poolPath } from '@/core/app-foundation/navigation';
import { shortAddress } from '@/utils/format';
import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { ChevronRight, Trophy, UserX } from 'lucide-react';
import { Button, EmptyState, NoticeBar, humanError } from '@/ui/primitives';
import { FollowButton } from '@/widgets/social/follow-button';
import AccountPanel from './account-panel';
import { BalanceVisibilityProvider } from './balance-visibility';
import ProfileEditModal from './profile-edit-modal';
import ProfileHeader, { type ProfileEditField } from './profile-header';
import ProfileLayout, { ownerCardSizes } from './profile-layout';
import ProfileStats from './profile-stats';
import ProfileTabs, { type ProfileTabKey } from './profile-tabs';
import ShareProfileButton from './share-profile-button';
import { useAccountSession } from './use-account-session';
import { useProfileData } from './use-profile-data';
import { ProfileIssuesNotice, ProfileIssuesProvider, useProfileIssue } from './profile-issues';
import WalletsExpander from './wallets-expander';

// ProfileTabs mounts only the selected panel. Keep inactive owner tools off the first render path.
const RewardsView = dynamic(() => import('../rewards/rewards-view'));
const WatchlistWidget = dynamic(() => import('../home/watchlist-widget').then(module => module.WatchlistWidget));
const AccountPreferences = dynamic(() => import('./account-preferences'));
const PositionsTab = dynamic(() => import('./positions-tab'));
const ReferralsTab = dynamic(() => import('./referrals-tab'));

/** Blocks later packages contribute, built per wallet once ownership is known. */
export interface ProfileBlocks {
  /** Right card content under the owner's account panel (top trades). */
  rightExtra?: ReactNode;
  /** Value and history summary at the top of the money card. */
  headerSummary?: ReactNode;
  /** Small cards in the person card's stack, under the wallets card (realized and unrealized result). */
  centerExtra?: ReactNode;
  /** Tab panels; owner-only panels are added by the view itself. */
  panels?: Partial<Record<ProfileTabKey, ReactNode>>;
  placesIssueNotice?: boolean;
}

export interface ProfileViewProps {
  walletAddress: string;
  blocks?: (context: { wallet: string; isOwner: boolean; issueNotice: ReactNode }) => ProfileBlocks;
}

/** Hands the published-profile read failure to the page notice (renders nothing). */
function ProfileReadIssue({ error, retry }: { error: string | null; retry: () => void }) {
  useProfileIssue('published-profile', error ? { label: 'Profile', error, retry } : null);
  return null;
}

export default function ProfileView({ walletAddress, blocks }: ProfileViewProps) {
  const auth = useAccountSession();
  const data = useProfileData(walletAddress);
  const wallet = walletAddress.toLowerCase();
  const owner = data.isOwner;
  const connectedHere = !owner && data.myAddress?.toLowerCase() === wallet;
  const [edit, setEdit] = useState<{ open: boolean; field: ProfileEditField | null }>({ open: false, field: null });
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  if (!data.isValidWallet) {
    return (
      <div className="mx-auto w-full max-w-content-narrow-max-width p-4 sm:p-6">
        <EmptyState headingLevel={1} icon={UserX} title="This profile does not exist" body="Check the link and try again" action={<Button href="/explore" variant="secondary" size="sm">Browse coins</Button>} className="rounded-lg bg-surface-1" />
      </div>
    );
  }

  const openEdit = (field: ProfileEditField) => setEdit({ open: true, field });

  async function signOut() {
    setSigningOut(true); setSignOutError(null);
    try { await auth.signOut(); } catch (error) { setSignOutError(humanError(error, "Couldn't sign out, try again")); } finally { setSigningOut(false); }
  }

  const issueNotice = <ProfileIssuesNotice />;
  const { headerSummary, centerExtra, rightExtra, panels, placesIssueNotice } = blocks?.({ wallet, isOwner: owner, issueNotice }) ?? {};
  const ownerPanels: Partial<Record<ProfileTabKey, ReactNode>> = owner ? {
    rewards: <RewardsView headingLevel={2} titleClassName="text-xl" />,
    referrals: <ReferralsTab walletAddress={walletAddress} />,
    watchlist: <WatchlistWidget standalone />,
    accounting: <PositionsTab walletAddress={walletAddress} canShare defaultOpen />,
    settings: <AccountPreferences />,
  } : {};

  const person = (
    <ProfileHeader
      wallet={wallet}
      displayName={data.profile?.displayName ?? null}
      bio={data.profile?.bio ?? ''}
      avatarUrl={data.avatarUrl}
      bannerUrl={data.bannerUrl}
      links={data.profile?.socials ?? {}}
      isOwner={owner}
      loading={data.profileLoading}
      onEdit={owner ? openEdit : undefined}
      actions={(
        <>
          {!owner ? <FollowButton wallet={wallet} handle={data.profile?.displayName ?? null} size="md" /> : null}
          <ShareProfileButton wallet={wallet} displayName={data.profile?.displayName ?? null} />
        </>
      )}
      stats={<ProfileStats wallet={wallet} createdAt={data.profile?.createdAt ?? null} />}
      extra={(
        <div data-profile-stack className="flex w-full flex-col gap-3 self-stretch pt-1 text-left">
          {data.profile?.creatorPools?.length ? (
            <details className="rounded-sm bg-surface-2 px-3 py-2 text-sm">
              <summary className="cursor-pointer font-semibold">Created coins ({data.profile.creatorPools.length})</summary>
              <ul className="mt-1">
                {data.profile.creatorPools.map(({ poolAddress, tokenAddress }) => (
                  <li key={poolAddress}>
                    <Link prefetch={false} href={poolPath(125, poolAddress)} className="block py-2 hover:underline" title={tokenAddress}>
                      {shortAddress(tokenAddress, 6, 4)}
                    </Link>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          <WalletsExpander wallet={wallet} isOwner={owner} className="rounded-sm bg-surface-2 px-1" />
          {centerExtra ? <div data-profile-stack-item="pnl" className="[&>section]:p-0">{centerExtra}</div> : null}
          <Link
            prefetch={false}
            href="/leaderboard"
            data-profile-leaderboard-row
            className="flex min-h-12 items-center gap-2 rounded-sm bg-surface-2 px-3 py-2 text-base font-semibold text-text transition-colors duration-fast hover:bg-surface-hover"
          >
            <Trophy aria-hidden="true" className="size-icon-md shrink-0 text-text-muted" />
            <span className="min-w-0 flex-1">Leaderboard</span>
            <ChevronRight aria-hidden="true" className="size-icon-md shrink-0 text-text-muted" />
          </Link>
        </div>
      )}
      className="rounded-none bg-transparent"
    />
  );

  const money = (
    <>
      {headerSummary ? <div data-profile-money-head className="px-4 pb-3 pt-3 md:px-5">{headerSummary}</div> : null}
      <ProfileReadIssue error={data.profileError} retry={data.refreshProfile} />
      {placesIssueNotice ? null : issueNotice}
      {connectedHere ? (
        <NoticeBar tone="info" variant="card" className="mx-4 mt-3 md:mx-5" title="This is your wallet" action={<Button variant="inverse" size="sm" loading={auth.authenticating} disabled={auth.authenticating} onClick={() => { void auth.authenticate(); }}>Sign in to manage</Button>}>
          Sign in to edit your profile and see your private positions and settings.
        </NoticeBar>
      ) : null}
      {auth.error ? <p role="alert" className="px-4 pt-2 text-xs text-danger md:px-5">{humanError(auth.error)}</p> : null}
      <ProfileTabs isOwner={owner} panels={{ ...panels, ...ownerPanels }} />
    </>
  );

  const right = owner ? (
    <>
      <AccountPanel onLinkSocials={() => openEdit('socials')} onSignOut={signOut} signingOut={signingOut} signOutError={signOutError} />
      {rightExtra}
    </>
  ) : rightExtra;

  return (
    <BalanceVisibilityProvider>
      <ProfileIssuesProvider>
        <ProfileLayout className={owner ? ownerCardSizes : undefined} person={person} money={money} right={right} rightLabel={owner ? 'Account and top trades' : 'Top trades'} />
      </ProfileIssuesProvider>
      {owner ? (
        <ProfileEditModal
          key={`${auth.session?.session.sessionId}:${auth.session?.epoch}`}
          open={edit.open}
          initialField={edit.field}
          onClose={() => setEdit({ open: false, field: null })}
          onSaved={data.refreshProfile}
        />
      ) : null}
    </BalanceVisibilityProvider>
  );
}
