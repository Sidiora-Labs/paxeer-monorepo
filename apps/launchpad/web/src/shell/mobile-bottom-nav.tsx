'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAccount } from 'wagmi';
import { CircleEllipsis, CirclePlus, X, type LucideIcon } from 'lucide-react';
import { isRouteActive, routeForPath } from '@/core/app-foundation/navigation';
import { ModalDialog } from '@/core/app-foundation/modal-dialog';
import { useAccountSession } from '@/widgets/profile/use-account-session';
import { ColorModeControl, IconButton } from '@/ui/primitives';
import { SheetHandle } from '@/ui/primitives/sheet';
import { cn } from '@/lib/utils';
import { RegionBoundary } from './region-boundary';
import { createItem, isNavItemEligible, navItems, type NavItem } from './nav-config';

/**
 * Phone-only bottom navigation (< md, 768). From md up the icon rail is the
 * navigation. Five destinations as 20 px icons without words (each keeps its
 * accessible name and a title), evenly spread on a bar one step lighter than the
 * page with a hairline on top. The current one is drawn filled in the accent, the
 * others as line icons in the muted text colour. More opens the other
 * destinations and the colour mode choice.
 */
export const BOTTOM_NAV_BREAKPOINT_PX = 768;

/** Bar height above the safe-area inset (`h-14`); fixed overlays below the breakpoint offset by this. */
export const BOTTOM_NAV_HEIGHT_PX = 56;

/** Bottom bar targets in order; ids refer to nav-config. */
export const BOTTOM_NAV_IDS = ['home', 'explore', 'create', 'bounties'] as const;

function configured(id: string): NavItem {
  const item = id === createItem.id ? createItem : navItems.find((entry) => entry.id === id);
  if (!item) throw new Error(`Navigation item ${id} is not configured`);
  return item;
}

export interface MoreSheetGroup {
  id: 'browse' | 'account' | 'resources';
  label: string;
  items: NavItem[];
}

/**
 * Destinations listed in the More sheet: every rail item that is not already a
 * bottom-bar target. Wallet and session requirements match the desktop rail.
 */
export function moreSheetGroups(walletReady: boolean, sessionReady: boolean): MoreSheetGroup[] {
  const pinned = new Set<string>(BOTTOM_NAV_IDS);
  const pick = (section: NavItem['section']) =>
    navItems.filter(
      (item) =>
        item.section === section &&
        !pinned.has(item.id) &&
        isNavItemEligible(item, walletReady, sessionReady)
    );
  const groups: MoreSheetGroup[] = [
    { id: 'browse', label: 'Browse', items: pick('main') },
    { id: 'account', label: 'Your account', items: pick('signed-in') },
    { id: 'resources', label: 'Resources', items: pick('bottom') },
  ];
  return groups.filter((group) => group.items.length > 0);
}

/** Create uses a circled plus, so it fills like the other round destinations. */
const barIcon: Partial<Record<string, LucideIcon>> = { create: CirclePlus };

/**
 * A line icon drawn filled: a solid copy of the icon in the current colour, with the icon's
 * inner strokes laid over it in the bar's surface colour as cut-outs. The outer shape is the
 * icon's first element, except for those listed here, which draw it last.
 */
const outerShapeLast = new Set(['home', 'explore']);

const targetClass = (active: boolean) =>
  cn(
    'flex min-h-touch-target-min min-w-touch-target-min items-center justify-center rounded-sm transition-colors duration-fast active:bg-surface-active',
    active ? 'text-accent' : 'text-text-muted'
  );

function BarIcon({ id, icon: Icon, active }: { id: string; icon: LucideIcon; active: boolean }) {
  if (!active) return <Icon aria-hidden="true" className="size-icon-lg shrink-0" strokeWidth={1.75} />;
  return (
    <span aria-hidden="true" className="grid size-icon-lg shrink-0 [&>svg]:col-start-1 [&>svg]:row-start-1">
      <Icon aria-hidden="true" data-filled="" className="size-icon-lg [&>*]:fill-current" strokeWidth={2} />
      <Icon
        aria-hidden="true"
        data-filled=""
        className={cn(
          'size-icon-lg [&>*]:stroke-surface-1',
          outerShapeLast.has(id) ? '[&>:last-child]:hidden' : '[&>:first-child]:hidden'
        )}
        strokeWidth={2}
      />
    </span>
  );
}

export default function MobileBottomNav() {
  const pathname = usePathname() ?? '/';
  const { address, isConnected } = useAccount();
  const { session } = useAccountSession();
  const walletReady = isConnected && !!address;
  // The sheet records the path it was opened on, so any navigation closes it without an effect.
  const [openedOn, setOpenedOn] = useState<string | null>(null);
  const open = openedOn !== null && openedOn === pathname;
  const close = useCallback(() => setOpenedOn(null), []);

  useEffect(() => {
    if (!open) return;
    const wide = window.matchMedia(`(min-width: ${BOTTOM_NAV_BREAKPOINT_PX}px)`);
    const closeWhenWide = () => {
      if (wide.matches) close();
    };
    closeWhenWide();
    wide.addEventListener('change', closeWhenWide);
    return () => wide.removeEventListener('change', closeWhenWide);
  }, [open, close]);

  const groups = moreSheetGroups(walletReady, !!session);
  const moreActive = groups.some((group) =>
    group.items.some((item) => isRouteActive(pathname, item.href))
  );
  const targets = BOTTOM_NAV_IDS.map(configured);

  return (
    <>
      <nav
        aria-label="Mobile navigation"
        className="sl-mobile-destinations fixed inset-x-0 bottom-0 z-[var(--sl-z-rail)] border-t border-surface-3 md:hidden"
        style={{ paddingBottom: 'env(safe-area-inset-bottom, 0rem)' }}
      >
        <ul className="flex h-bottom-nav items-center justify-around px-2">
          {targets.map((item) => {
            const active = isRouteActive(pathname, item.href);
            return (
              <li key={item.id} className="flex min-w-0 flex-1 items-center justify-center">
                <Link prefetch={false}
                  href={item.href}
                  aria-label={item.label}
                  title={item.label}
                  aria-current={active ? 'page' : undefined}
                  data-route-id={routeForPath(item.href)?.id}
                  className={targetClass(active)}
                >
                  <BarIcon id={item.id} icon={barIcon[item.id] ?? item.icon} active={active} />
                </Link>
              </li>
            );
          })}
          <li className="flex min-w-0 flex-1 items-center justify-center">
            <button
              type="button"
              aria-label="More"
              title="More"
              aria-haspopup="dialog"
              aria-expanded={open}
              onClick={() => setOpenedOn(open ? null : pathname)}
              className={targetClass(moreActive)}
            >
              <BarIcon id="more" icon={CircleEllipsis} active={moreActive} />
            </button>
          </li>
        </ul>
      </nav>

      {open ? (
        <RegionBoundary region="more" pathname={pathname}>
        <ModalDialog
          open={open}
          onClose={close}
          aria-label="More"
          className="sl-sheet sl-floating !inset-x-0 !bottom-0 !top-auto !m-0 !w-full !max-w-none flex-col rounded-t-[var(--sl-radius-sheet)] md:hidden"
          // The last row keeps 16 px from the sheet's bottom edge, or the home indicator's inset where larger.
          style={{ paddingBottom: 'max(var(--sl-space-4), env(safe-area-inset-bottom, 0rem))' }}
        >
          <SheetHandle />
          <div className="flex shrink-0 items-center justify-between px-4 pt-1">
            {/* Opening focus lands on the title, as in every sheet built on the frame. Only
                script focuses it, so it is no Tab stop and draws no ring; the important
                outline overrides the page's unlayered :focus-visible rule. */}
            <h2 tabIndex={-1} data-autofocus className="text-md font-semibold text-text outline-none!">
              More
            </h2>
            <IconButton label="Close menu" icon={<X />} variant="ghost" size="md" onClick={close} />
          </div>
          {/* Row fills reach 8 px past the content, which starts 16 px in, as the title does. */}
          <div className="flex min-h-0 flex-col gap-3 overflow-y-auto px-2 pt-1">
            {groups.map((group) => (
              <section key={group.id} aria-label={group.label} className="flex flex-col">
                {group.id === 'browse' ? null : (
                  <h3 className="px-2 pb-1 text-base font-semibold text-text">
                    {group.label}
                  </h3>
                )}
                <ul className="flex flex-col">
                  {group.items.map((item) => {
                    const active = isRouteActive(pathname, item.href);
                    const Icon = item.icon;
                    return (
                      <li key={item.id}>
                        <Link prefetch={false}
                          href={item.href}
                          aria-current={active ? 'page' : undefined}
                          data-route-id={routeForPath(item.href)?.id}
                          onClick={close}
                          className={cn(
                            'flex min-h-12 items-center py-2 gap-3 rounded-sm px-2 text-base font-semibold transition-colors duration-fast active:bg-surface-active',
                            active ? 'bg-surface-2 text-text' : 'text-text-muted hover:bg-surface-hover hover:text-text'
                          )}
                        >
                          <Icon aria-hidden="true" className="size-icon-lg shrink-0" />
                          <span>{item.label}</span>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
            <section aria-label="Colour mode" className="flex flex-col gap-2 px-2 pt-1">
              <h3 className="text-base font-semibold text-text">Colour mode</h3>
              <ColorModeControl />
            </section>
          </div>
        </ModalDialog>
        </RegionBoundary>
      ) : null}
    </>
  );
}
