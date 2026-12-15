'use client';

import { explorerAddressUrl } from '@/core/explorer';
import { surfaceSpacing, launchpadGeometry } from '@/app/presentation-tokens';
import { useEffect, useState, type ReactNode } from 'react';
import { Camera, Pencil } from 'lucide-react';
import { cn } from '@/lib/utils';
import { shortAddress } from '@/utils/format';
import { Avatar, Button, IconButton, ShortAddress, Skeleton } from '@/ui/primitives';

export type ProfileEditField = 'displayName' | 'bio' | 'avatar' | 'banner' | 'socials';

export interface ProfileHeaderLinks {
  website?: string | null;
  twitter?: string | null;
  telegram?: string | null;
  discord?: string | null;
}

export interface ProfileHeaderProps {
  wallet: string;
  displayName: string | null;
  bio: string;
  avatarUrl: string | null;
  bannerUrl: string | null;
  links: ProfileHeaderLinks;
  isOwner: boolean;
  loading?: boolean;
  onEdit?: (field: ProfileEditField) => void;
  /** Action buttons under the figures: Follow for visitors, share for everyone. */
  actions?: ReactNode;
  /** Followers, following and the joined date as a centred row of figures. */
  stats?: ReactNode;
  /** Last block of the card (the stack of small cards). */
  extra?: ReactNode;
  className?: string;
}

const linkLabel: Record<keyof ProfileHeaderLinks, string> = { website: 'Website', twitter: 'X', telegram: 'Telegram', discord: 'Discord' };

function isHttps(value: string | null | undefined): value is string {
  if (!value) return false;
  try { return new URL(value).protocol === 'https:'; } catch { return false; }
}

/**
 * Name the avatar fallback is drawn from: the display name, else the wallet
 * address itself. The Avatar primitive turns a hex address into an
 * address-derived mark, so the header does not derive its own initials.
 */
export function avatarFallbackName(wallet: string, displayName: string | null): string {
  return displayName?.trim() || wallet;
}

export default function ProfileHeader({ wallet, displayName, bio, avatarUrl, bannerUrl, links, isOwner, loading = false, onEdit, actions, stats, extra, className }: ProfileHeaderProps) {
  const [bannerFailed, setBannerFailed] = useState(false);
  useEffect(() => { setBannerFailed(false); }, [bannerUrl]);
  const named = Boolean(displayName?.trim());
  // The owner's wallet is already known. Don't reserve a name and bio they may never have set.
  const placeholderIdentity = loading && !isOwner;
  const name = displayName?.trim() || shortAddress(wallet, 6, 4);
  const showBanner = Boolean(bannerUrl) && !bannerFailed;
  const linkEntries = (Object.keys(linkLabel) as Array<keyof ProfileHeaderLinks>).filter(key => isHttps(links[key]));

  const explorerHref = explorerAddressUrl(wallet);
  const editAction = isOwner && onEdit ? <Button variant="secondary" icon={<Pencil />} onClick={() => onEdit('displayName')}>Edit profile</Button> : null;
  const hasActions = Boolean(editAction) || (actions !== undefined && actions !== null && actions !== false);

  return (
    <header className={cn('flex flex-col pb-4', className)}>
      <div data-profile-banner className="relative h-25 overflow-hidden rounded-t-[calc(var(--sl-radius-sm)-var(--sl-edge-width))] bg-surface-2 md:h-37.5">
        {loading ? <Skeleton variant="block" className="size-full rounded-none" /> : showBanner ? (
          <img src={bannerUrl as string} alt="" width={launchpadGeometry.images.banner.width} height={launchpadGeometry.images.banner.height} decoding="async" className="size-full object-cover" onError={() => setBannerFailed(true)} />
        ) : null}
        {isOwner && onEdit ? (
          <IconButton label="Change banner" icon={<Camera />} variant="on-media" onClick={() => onEdit('banner')} className="absolute end-3 top-3" />
        ) : null}
      </div>
      <div data-profile-avatar className="relative z-[1] mx-auto -mt-9 flex shrink-0 rounded-pill ring-4 ring-surface-1 md:-mt-12">
        <Avatar src={avatarUrl} name={avatarFallbackName(wallet, displayName)} size="2xl" loading={loading} className="max-md:size-18 max-md:text-base md:size-24 md:text-xl" />
      </div>
      <div data-profile-identity className="flex min-w-0 flex-col items-center gap-3 px-4 pt-2 text-center">
        <div className="flex min-w-0 max-w-full flex-col items-center gap-0.5 [&>*]:max-w-full max-md:[&_button]:size-11 max-md:[&_a]:size-11">
          {placeholderIdentity ? (
            <>
              <h1 className="[overflow-wrap:anywhere] text-lg font-bold text-text"><span className="sr-only">Profile</span><Skeleton width={surfaceSpacing(45)} className="h-[1lh]" /></h1>
              <ShortAddress address={wallet} head={4} tail={4} explorerHref={explorerHref} className="text-sm text-text-muted" />
            </>
          ) : named ? (
            <>
              <h1 className="[overflow-wrap:anywhere] text-lg font-bold text-text" title={name}>{name}</h1>
              <ShortAddress address={wallet} head={4} tail={4} explorerHref={explorerHref} className="text-sm text-text-muted" />
            </>
          ) : (
            // A wallet without a name: the address is the heading, shown once, with its copy and explorer controls.
            <h1 className="min-w-0 text-lg font-bold text-text" title={wallet}>
              <ShortAddress address={wallet} head={6} tail={4} explorerHref={explorerHref} className="text-lg font-bold text-text" />
            </h1>
          )}
        </div>
        {placeholderIdentity ? <Skeleton className="max-w-prose h-[1lh] w-full text-sm" /> : bio ? <p className="max-w-full [overflow-wrap:anywhere] whitespace-pre-line text-sm text-text">{bio}</p> : null}
        {!loading && linkEntries.length > 0 ? (
          <ul className="flex flex-wrap justify-center gap-2" aria-label="Links">
            {linkEntries.map(key => (
              <li key={key}>
                <a
                  href={links[key] as string}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="inline-flex h-control-height-sm max-md:min-h-control-height-lg items-center rounded-xs bg-surface-2 px-3 text-sm font-medium text-text-muted transition-colors duration-fast hover:bg-surface-hover hover:text-text"
                >
                  {linkLabel[key]}
                </a>
              </li>
            ))}
          </ul>
        ) : null}
        {stats}
        {hasActions ? (
          <div data-profile-actions className="flex w-full items-center gap-2 self-stretch *:flex-1">
            {editAction}
            {actions}
          </div>
        ) : null}
        {extra}
      </div>
    </header>
  );
}
