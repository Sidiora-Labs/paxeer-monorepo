import type { ConnectedPortfolioV3Response } from '@kindle/sdk-v2';
import { pnlApiUrl } from '@/core/sdk-config';
import { normalizeAddress, rawInteger, uint256Revision } from './account-disclosure';
import { AccountApiError, extendedProfile, type ExtendedProfile, type TrackedPortfolio } from './account-transport';

export interface ProfileSocials {
  website?: string | null;
  twitter?: string | null;
  telegram?: string | null;
  discord?: string | null;
}

export interface ProfileIdentity {
  wallet: string;
  displayName: string | null;
  bio: string;
  avatarAssetId: string | null;
  bannerAssetId: string | null;
  website: string | null;
  socials: ProfileSocials;
  /** Present only when media/user publishes it on the v3 presentation. */
  createdAt: string | null;
  revision: string;
  creatorPools: { poolAddress: string; tokenAddress: string; createdAt: string }[];
}

export const isWalletAddress = (value: string) => /^0x[a-fA-F0-9]{40}$/.test(value);

/** Reads the optional `createdAt` the contract added to Profile; the v3 presentation type does not declare it yet. */
export function profileCreatedAt(profile: unknown): string | null {
  if (typeof profile !== 'object' || profile === null) return null;
  const value = (profile as { createdAt?: unknown }).createdAt;
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) return null;
  return value;
}

export function toProfileIdentity(profile: ExtendedProfile): ProfileIdentity {
  return {
    wallet: profile.wallet.toLowerCase(),
    displayName: profile.displayName?.trim() ? profile.displayName : null,
    bio: profile.bio ?? '',
    avatarAssetId: profile.avatarAssetId,
    bannerAssetId: profile.bannerAssetId,
    website: profile.website ?? profile.socials?.website ?? null,
    socials: { website: profile.website ?? profile.socials?.website ?? null, twitter: profile.socials?.twitter ?? null, telegram: profile.socials?.telegram ?? null, discord: profile.socials?.discord ?? null },
    createdAt: profileCreatedAt(profile),
    revision: profile.revision,
    creatorPools: profile.creatorPools ?? [],
  };
}

export async function readUserProfile(walletAddress: string, signal: AbortSignal) {
  try {
    const result = await extendedProfile(walletAddress, signal);
    if (result.data.profile.wallet.toLowerCase() !== walletAddress.toLowerCase()) throw new Error('Profile identity disagreement');
    return toProfileIdentity(result.data.profile);
  } catch (error) {
    if (error instanceof AccountApiError && error.status === 404) return null;
    throw error;
  }
}

async function decodePublic<T>(response: Response): Promise<T> {
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    const row = typeof body === 'object' && body !== null ? body as { code?: unknown; retryable?: unknown; retryAfterMs?: unknown } : {};
    const code = typeof row.code === 'string' ? row.code : `HTTP_${response.status}`;
    const retryAfterMs = typeof row.retryAfterMs === 'number' && Number.isFinite(row.retryAfterMs) && row.retryAfterMs >= 0 ? row.retryAfterMs : null;
    throw new AccountApiError(response.status, code, [], typeof row.retryable === 'boolean' ? row.retryable : null, retryAfterMs);
  }
  return response.json() as Promise<T>;
}

/** Public portfolio projection for any wallet (no session). Same shape as the private read. */
export async function readPublicPortfolio(wallet: string, cursor?: string, signal?: AbortSignal): Promise<TrackedPortfolio> {
  const address = normalizeAddress(wallet);
  const query = new URLSearchParams({ limit: '50' });
  if (cursor) query.set('cursor', cursor);
  const value = await decodePublic<ConnectedPortfolioV3Response>(await fetch(pnlApiUrl(`/v3/wallets/${address}/portfolio?${query}`), { signal, cache: 'no-store', credentials: 'omit' }));
  if (value.data.summary.wallet.toLowerCase() !== address || value.data.positions.length > 50 || value.data.positions.some(row => row.wallet.toLowerCase() !== address || row.chainId !== '125')) throw new Error('Portfolio ownership or page bound mismatch');
  uint256Revision(value.data.summary.watermark.projectionRevision);
  for (const row of value.data.positions) {
    normalizeAddress(row.tokenAddress);
    for (const amount of [row.balanceRaw, row.knownRemainingCostUsdlRaw]) rawInteger(amount);
    for (const amount of [row.remainingCostUsdlRaw, row.realizedPnlRaw, row.unrealizedPnlRaw]) if (amount !== null) rawInteger(amount, true);
  }
  return value;
}

