'use client';

/**
 * The header of the desktop interface: brand, the four page links, search (the command palette),
 * network, theme and the account control, on the page grid's track, one 64 row at every desktop
 * width. It scrolls with the page (no fill, no edge). What gives when space runs short: the search
 * field shrinks (an icon button below 1280), the network and account names show from 1024 and
 * 1280, the product name from 1024. Only at enlarged text (200 %) the tools wrap to a row of
 * their own instead of pushing the page sideways.
 * `brand-only` keeps the brand alone (first run, a page that must not lead elsewhere).
 * It needs no shell provider: on pages outside the shell the links lead into the wallet, the
 * search control is left out and the account control becomes a link (or "Sign in").
 */
import { useContext, useEffect, useState, type MouseEvent } from 'react';
import { Search } from 'lucide-react';
import { serializeRoute } from '@/domains/shell';
import { ShellCoreContext } from '@/widgets/shell/context';
import { useDesktopCopy } from '@/widgets/shell/desktop/copy';
import { DESKTOP_VAR } from '@/widgets/shell/desktop/presentation';
import { FOCUS, HEADER_CIRCLE, HAIRLINE } from '@/widgets/shell/desktop/styles';
import { AccountControl } from './AccountControl';
import { NetworkControl } from './NetworkControl';
import { PageLinks } from './PageLinks';
import { ThemeButton } from './ThemeButton';
import { useTabNavigation } from './items';

/** The product name beside the mark (a name, not wording). */
export const BRAND_NAME = 'Paxeer Wallet';
const BRAND_MARK = '/wallet/paxport_wallet.png';

/** The palette is loaded on demand so that a page outside the shell installs no shortcut. */
function openSearch() {
  void import('@/widgets/shell/desktop/palette/registry').then((m) => m.openPalette());
}

function isMac(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
  );
}

export function DesktopHeader(p: { variant?: 'full' | 'brand-only' }): JSX.Element {
  const variant = p.variant ?? 'full';
  const inShell = useContext(ShellCoreContext) !== null;
  const navigateTab = useTabNavigation();
  const Brand = variant === 'brand-only' ? 'div' : 'a';
  const copy = useDesktopCopy();
  const [mac, setMac] = useState(false);
  useEffect(() => setMac(isMac()), []);
  return (
    <header
      data-desktop-header={variant}
      className="relative w-full text-pax-primary"
      style={{ zIndex: DESKTOP_VAR.zHeader }}
    >
      <div
        className="mx-auto flex min-h-desktop-header w-full min-w-0 flex-wrap items-center gap-x-6 gap-y-2 px-gutter-desktop py-2.5"
        style={{ maxWidth: DESKTOP_VAR.gridMax }}
      >
        <Brand
          href={variant === 'full' ? serializeRoute({ name: 'portfolio' }) : undefined}
          aria-label={BRAND_NAME}
          role={variant === 'brand-only' ? 'img' : undefined}
          onClick={(event: MouseEvent<HTMLElement>) => {
            if (
              !inShell ||
              variant !== 'full' ||
              event.metaKey ||
              event.ctrlKey ||
              event.shiftKey ||
              event.altKey ||
              event.button !== 0
            )
              return;
            event.preventDefault();
            navigateTab('portfolio');
          }}
          data-brand=""
          // Hit area by padding with a matching negative margin: the mark stays at the gutter, the target is 44×44.
          className={`-mx-2 flex min-h-hit min-w-hit shrink-0 items-center gap-2 px-2 rounded-control text-body font-semibold text-pax-strong ${FOCUS}`}
        >
          <img src={BRAND_MARK} alt="" className="size-icon-28 shrink-0 rounded-8" />
          <span className="hidden whitespace-nowrap lg:inline">{BRAND_NAME}</span>
        </Brand>
        {variant === 'full' ? (
          <>
            <PageLinks />
            <div
              className="ms-auto flex min-w-0 grow flex-nowrap items-center justify-end gap-2"
              data-header-end=""
            >
              {inShell ? (
                <button
                  type="button"
                  data-header-search=""
                  aria-keyshortcuts="Control+K Meta+K /"
                  onClick={openSearch}
                  aria-label={copy.desktop.search}
                  className={`${HEADER_CIRCLE} xl:min-w-hit xl:max-w-header-search xl:grow xl:shrink xl:justify-start xl:gap-2 xl:bg-pax-container xl:px-3 xl:text-pax-secondary ${HAIRLINE}`}
                >
                  <Search aria-hidden="true" className="size-icon-18 shrink-0" />
                  <span className="hidden min-w-0 flex-1 truncate text-start text-callout xl:inline">
                    {copy.desktop.search}
                  </span>
                  <kbd
                    aria-hidden="true"
                    data-header-search-key=""
                    className="hidden h-5 shrink-0 items-center rounded-4 bg-pax-control px-1.5 font-sans text-caption font-medium text-pax-secondary xl:inline-flex"
                  >
                    {mac ? '⌘K' : 'Ctrl K'}
                  </kbd>
                </button>
              ) : null}
              <NetworkControl />
              <ThemeButton />
              {/* The account resolves after load: its slot keeps the sign-in pill's width so the controls beside it stay put. */}
              <div data-header-account="" className="flex min-w-22 shrink-0 justify-end">
                <AccountControl />
              </div>
            </div>
          </>
        ) : null}
      </div>
    </header>
  );
}
