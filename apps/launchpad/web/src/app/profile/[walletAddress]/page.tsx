import type { Metadata } from 'next';
import { cache } from 'react';
import { HydrationBoundary } from '@tanstack/react-query';
import { backendConfiguration } from '@/core/backend-origins';
import { fetchTokenMetadataBatch } from '@/core/clients/metadata';
import { queryKeys } from '@/core/query-keys';
import { isWalletAddress as isWallet, readUserProfile, readPublicPortfolio } from '@/widgets/profile/public-profile';
import { parseOperationStats } from '@/widgets/social/social-transport';
import { publicReads, publicState } from '../../public-reads';
import { shortAddress } from '@/utils/format';
import ProfileWalletModule from '@/page-modules/profile/wallet';
import { PRODUCT_NAME } from '@/core/brand';

interface Props { params: Promise<{ walletAddress: string }>; }

/** In descriptions only: the root layout's title template adds the brand to every title. */
const APP_NAME = PRODUCT_NAME;
const profile = cache((wallet: string) => readUserProfile(wallet, AbortSignal.timeout(2500)));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { walletAddress } = await params;
  if (!isWallet(walletAddress)) return { title: 'Profile', robots: { index: false, follow: false } };
  const name = (await profile(walletAddress.toLowerCase()).catch(() => null))?.displayName?.trim() || shortAddress(walletAddress, 6, 4);
  return { title: name, description: `Public profile and trading activity of ${name} on ${APP_NAME}.` };
}

export default async function ProfilePage({ params }: Props) {
  const { walletAddress } = await params;
  const { origins } = backendConfiguration();
  const page = <ProfileWalletModule walletAddress={walletAddress} />;
  if (!origins || !isWallet(walletAddress)) return page;
  const wallet = walletAddress.toLowerCase();
  const { client, operations } = publicReads(origins, origins.gateway);
  const signal = AbortSignal.timeout(2500);
  void client.prefetchQuery({ queryKey: queryKeys.userProfile(wallet), queryFn: () => profile(wallet) });
  void client.prefetchQuery({
    queryKey: [...queryKeys.followStats(wallet), 'anonymous'],
    queryFn: async () => parseOperationStats(await operations.call('IF_FOLLOW_STATS', { path: { wallet } }, { signal }), wallet),
  });
  const portfolio = await client.fetchQuery({
    queryKey: queryKeys.publicPortfolio(wallet, null),
    queryFn: () => readPublicPortfolio(wallet, undefined, signal),
  }).catch(() => null);
  const tokens = [...new Set(portfolio?.data.positions
    .filter(position => BigInt(position.balanceRaw) > 0n)
    .map(position => position.tokenAddress.toLowerCase()))];
  if (tokens.length) void client.prefetchQuery({
    queryKey: queryKeys.tokenMetadataBatch(tokens),
    queryFn: () => fetchTokenMetadataBatch(tokens, AbortSignal.timeout(2500)),
  });
  return <HydrationBoundary state={publicState(client)}>{page}</HydrationBoundary>;
}
