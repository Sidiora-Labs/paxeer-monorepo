'use client';

import { useLayoutEffect, useRef, type CSSProperties } from 'react';
import type { TabRoute } from '@/domains/shell';
import { SETTINGS_ITEM, TAB_ITEMS } from '@/components/nav/items';
import {
  CHROME,
  CHROME_TYPE,
  FOCUS_RING,
  KitTabGlyph,
  CHROME_GLASS,
  CHROME_PRESS,
  TAB_CLEARANCE,
  cn,
} from '@/widgets/shell/kit';
import { PHONE_WORDING } from '@/widgets/shell/phoneWording';

export interface BottomNavProps {
  active: TabRoute;
  /** Tap of an inactive tab. */
  onNavigate: (tab: TabRoute) => void;
  onOpenSettings?: () => void;
  /** Tap of the active tab (scroll to top, then pop to the root). */
  onRetap?: (tab: TabRoute) => void;
  /** Hidden (keyboard open or a view's reason): slides down out of view. */
  hidden?: boolean;
  /** A sheet or a pushed flow covers the bar: it leaves and takes no input. */
  covered?: boolean;
}

/** The four destinations, in order (re-exported from the shared list). */
export { TAB_ITEMS };

/** Distance the bar travels when it leaves: its own height, its inset and the safe edge. */
const LEAVE = `translateY(calc(${CHROME.tabBar} + ${CHROME.tabBarInset} + ${CHROME.safeBottom}))`;

/**
 * The floating tab bar: a glass capsule 64 high, 16 from the sides and from the bottom safe
 * edge, five labelled destinations, a capsule behind the current tab. Pages keep the 96
 * clearance above the safe edge (published as `--bottom-nav-height` on the parent).
 */
export function BottomNav({
  active,
  onNavigate,
  onOpenSettings,
  onRetap,
  hidden = false,
  covered = false,
}: BottomNavProps) {
  const nav = useRef<HTMLElement>(null);
  const away = hidden || covered;
  useLayoutEffect(() => {
    const parent = nav.current?.parentElement;
    if (!parent) return;
    parent.style.setProperty('--bottom-nav-height', TAB_CLEARANCE);
    return () => {
      parent.style.removeProperty('--bottom-nav-height');
    };
  }, []);
  useLayoutEffect(() => {
    const element = nav.current;
    if (!element) return;
    if (away) element.setAttribute('inert', '');
    else element.removeAttribute('inert');
  }, [away]);
  const index = Math.max(
    0,
    TAB_ITEMS.findIndex((item) => item.route === active)
  );
  const count = TAB_ITEMS.length + 1;
  const style: CSSProperties = {
    position: 'fixed',
    left: 0,
    right: 0,
    bottom: `calc(${CHROME.safeBottom} + ${CHROME.tabBarInset})`,
    marginInline: 'auto',
    width: `calc(100% - 2 * ${CHROME.tabBarInset})`,
    maxWidth: `calc(${CHROME.column} - 2 * ${CHROME.tabBarInset})`,
    height: CHROME.tabBar,
    zIndex: CHROME.zTabBar,
    transform: away ? LEAVE : 'translateY(0)',
    transition: 'transform var(--motion-normal) var(--motion-ease-standard)',
  };
  return (
    <nav
      ref={nav}
      aria-label={PHONE_WORDING.primaryNavigation}
      aria-hidden={away ? 'true' : undefined}
      data-hidden={hidden ? 'true' : undefined}
      data-covered={covered ? 'true' : undefined}
      className={cn('pax-bottom-nav rounded-full', CHROME_GLASS)}
      style={style}
    >
      <div
        className="relative grid h-full"
        style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))`, padding: CHROME.gap }}
      >
        <span
          aria-hidden="true"
          data-tab-indicator={TAB_ITEMS[index].route}
          className="pointer-events-none absolute rounded-full bg-pax-control"
          style={{
            top: CHROME.gap,
            bottom: CHROME.gap,
            left: `calc(${CHROME.gap} + (100% - 2 * ${CHROME.gap}) / ${count} * ${index})`,
            width: `calc((100% - 2 * ${CHROME.gap}) / ${count})`,
          }}
        />
        {TAB_ITEMS.map(({ route, labelKey, icon }) => {
          const label = PHONE_WORDING.tab(labelKey);
          const isActive = active === route;
          return (
            <button
              key={route}
              type="button"
              aria-current={isActive ? 'page' : undefined}
              data-tab={route}
              onClick={() => {
                if (isActive) onRetap?.(route);
                else onNavigate(route);
              }}
              className={cn(
                'relative flex min-w-hit flex-col items-center justify-center rounded-full',
                FOCUS_RING,
                CHROME_PRESS,
                isActive ? 'text-pax-action-text' : 'text-pax-tertiary'
              )}
            >
              <KitTabGlyph name={icon} current={isActive} />
              <span className={cn('whitespace-nowrap', CHROME_TYPE.tabLabel)}>{label}</span>
            </button>
          );
        })}
        <button
          type="button"
          data-tab="settings"
          onClick={onOpenSettings}
          className={cn(
            'relative flex min-w-hit flex-col items-center justify-center rounded-full',
            FOCUS_RING,
            CHROME_PRESS,
            'text-pax-tertiary'
          )}
        >
          <KitTabGlyph name={SETTINGS_ITEM.icon} current={false} />
          <span className={cn('whitespace-nowrap', CHROME_TYPE.tabLabel)}>
            {PHONE_WORDING.tab(SETTINGS_ITEM.labelKey)}
          </span>
        </button>
      </div>
    </nav>
  );
}
