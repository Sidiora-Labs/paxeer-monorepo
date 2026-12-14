'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';
import ErrorBoundary from '@/ui/common/error-boundary';
import { IconButton } from '@/ui/primitives';
import { cn } from '@/lib/utils';
import { useAccountSession } from '@/widgets/profile/use-account-session';
import GlobalSearch from './global-search';
import { useShortcutLabel } from './global-search-parts';
import WalletButton from './wallet-button';
import PasteAddress from './paste-address';
import { BrandMark } from './brand-logo';
import { PRODUCT_NAME } from '@/core/brand';

const DEPTH_KEY = 'sidioraShellDepth';

/**
 * Older browsers lack same-origin history traversal information. Each new entry gets a
 * depth stamped into history.state; entries reached by back/forward keep
 * theirs, so a depth above zero means history.back() stays inside the app.
 */
function useInAppHistory(pathname: string): boolean {
  const [canGoBack, setCanGoBack] = useState(false);
  const previous = useRef<number | null>(null);
  useEffect(() => {
    // Avoid another replaceState per switch on browsers with the Navigation API.
    const navigation = (window as Window & { navigation?: { canGoBack: boolean } }).navigation;
    if (typeof navigation?.canGoBack === 'boolean') {
      setCanGoBack(navigation.canGoBack);
      return;
    }
    const state: unknown = window.history.state;
    const stamped =
      state && typeof state === 'object'
        ? (state as Record<string, unknown>)[DEPTH_KEY]
        : undefined;
    if (typeof stamped === 'number' && Number.isSafeInteger(stamped) && stamped >= 0) {
      previous.current = stamped;
      setCanGoBack(stamped > 0);
      return;
    }
    const depth = previous.current === null ? 0 : previous.current + 1;
    if (state === null || typeof state === 'object') {
      window.history.replaceState(
        { ...((state as Record<string, unknown> | null) ?? {}), [DEPTH_KEY]: depth },
        '',
        window.location.href
      );
    }
    previous.current = depth;
    setCanGoBack(depth > 0);
  }, [pathname]);
  return canGoBack;
}

/**
 * The search field: 40 px high, 12 px radius, one step lighter than the bar, the word in the
 * muted role. The palette trigger fills it; its own shortcut hint gives way to the chips the bar
 * draws inside the right end (paste, then the shortcut at desktop width), so the trigger keeps
 * room for them on its right. With the chips there the field says one word, "Search", whole;
 * the trigger's name keeps the full phrase and its shortcut.
 */
const searchField =
  'relative min-w-0 items-center [&>button]:h-10 [&>button]:min-h-10 [&>button]:w-full [&>button]:py-0 [&>button]:rounded-sm [&>button]:bg-surface-2 [&>button]:hover:bg-surface-hover [&>button]:ps-3 [&>button]:pe-14 lg:[&>button]:pe-32 [&>button]:text-base [&>button]:text-text-muted [&>button>svg]:size-icon-lg [&>button>span]:hidden [&>button_kbd]:hidden';

/**
 * The field's word, drawn where the trigger's words would start: past the 12 px inset, the 20 px
 * icon and the trigger's 8 px gap (40 px in all).
 */
const searchWord =
  'pointer-events-none absolute inset-y-0 start-10 flex items-center whitespace-nowrap text-base text-text-muted';

/** Round 36 px search button (signed in, below lg), on the same surface as the other round buttons. */
const searchIcon =
  '[&>button]:size-9 [&>button]:min-h-9 [&>button]:py-0 [&>button]:rounded-pill [&>button]:bg-surface-2 [&>button]:text-text-muted [&>button]:hover:bg-surface-hover [&>button>svg]:size-icon-lg';

/**
 * Top bar anatomy at each width:
 * - phone (< md): the mark; signed out, the search field filling the bar and sign in;
 *   signed in, the balance pair, round search and deposit buttons and the avatar.
 *   Create lives in the bottom tab bar.
 * - tablet (md to lg): the rail carries the mark; back away from home, then as on a phone,
 *   with the round create (and watchlist when signed in) added.
 * - desktop (lg and up): the 320 px search field with the paste and shortcut chips inside its
 *   right end; at the right, signed out, a quiet round create and the accent sign-in; signed in,
 *   the balance pair, round deposit, watchlist and create buttons, and the avatar.
 */
export default function TopBar() {
  const pathname = usePathname();
  const router = useRouter();
  const canGoBack = useInAppHistory(pathname);
  const atHome = pathname === '/';
  const { session } = useAccountSession();
  const signedIn = !!session?.session.wallet;
  const shortcut = useShortcutLabel();

  const back = () => {
    if (canGoBack) router.back();
    else router.push('/');
  };

  return (
    <header className="sl-top-bar sl-hairline flex min-h-header-height items-center gap-2 bg-canvas px-3 sm:px-4 lg:gap-3">
      <Link
        prefetch={false}
        href="/"
        aria-label={`${PRODUCT_NAME} home`}
        className="flex shrink-0 items-center min-h-touch-target-min min-w-touch-target-min justify-center rounded-sm p-1 md:hidden"
      >
        <BrandMark />
      </Link>
      {atHome && !canGoBack ? null : (
        <IconButton
          className="hidden md:inline-flex lg:hidden"
          label={canGoBack ? 'Back' : 'Back to home'}
          icon={<ChevronLeft />}
          variant="ghost"
          size="md"
          onClick={back}
        />
      )}
      <div
        data-search-field=""
        className={cn(
          searchField,
          signedIn ? 'hidden lg:flex lg:w-80 lg:flex-none' : 'flex flex-1 lg:w-80 lg:flex-none'
        )}
      >
        <ErrorBoundary area="global-search">
          <GlobalSearch />
        </ErrorBoundary>
        <span aria-hidden="true" data-search-word="" className={searchWord}>
          Search
        </span>
        <div
          data-search-chips=""
          className="pointer-events-none absolute inset-y-0 end-1.5 flex items-center gap-1.5"
        >
          <PasteAddress className="pointer-events-auto" />
          <span
            aria-hidden="true"
            data-shortcut-chip=""
            className="hidden h-7 shrink-0 items-center rounded-xs bg-surface-3 px-2 text-xs font-medium text-text-muted lg:inline-flex"
          >
            {shortcut}
          </span>
        </div>
      </div>
      <div className={cn('flex-1', signedIn && 'max-md:hidden', !signedIn && 'hidden lg:block')} />
      <div data-bar-actions="" className="ms-auto flex min-w-0 items-center">
        <ErrorBoundary area="widget">
          <WalletButton
            search={
              <div data-search-icon="" className={cn('shrink-0 lg:hidden', searchIcon)}>
                <ErrorBoundary area="global-search">
                  <GlobalSearch compact />
                </ErrorBoundary>
              </div>
            }
          />
        </ErrorBoundary>
      </div>
    </header>
  );
}
