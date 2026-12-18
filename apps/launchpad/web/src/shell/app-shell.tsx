'use client';

import { type ReactNode, useState, useEffect, useLayoutEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { usePathname, useRouter } from 'next/navigation';
import NotFound from '@/app/not-found';
import { clearPrivateFoundationCache } from '@/core/app-foundation/private-cache';
import { routeForPath, safeExternalDestination } from '@/core/app-foundation/navigation';
import '@/core/app-foundation/design-tokens.css';
import { installPointerFocus } from '@/core/app-foundation/pointer-focus';
import { installNavigationHistory } from '@/core/app-foundation/history-context';
import { Button } from '@/ui/primitives';
import { SquiCircleFilterStatic } from '@/new-components/SkiperSquiCircleFilterLayout';
import { useWalletToasts } from '@/hooks/ui/use-wallet-toasts';
import { cn } from '@/lib/utils';
import { setCrashSession } from '@/core/app-foundation/client-crash';
import { accountSession, subscribeAccount } from '@/widgets/profile/account-transport';
import { RegionBoundary } from './region-boundary';
import SidebarNav, { useRailState } from './sidebar-nav';
import TopBar from './top-bar';
import { BalanceVisibilityProvider } from '@/widgets/profile/balance-visibility';
import TickerStrip from './ticker-strip';
import MobileBottomNav from './mobile-bottom-nav';
import { SHELL_TOP_VARS } from './nav-config';
import { ShellFooter } from './platform-metrics';
import { startCoinTap } from '@/widgets/trading/chart-tap';
import './shell.css';

export default function AppShell({ children }: { children: ReactNode }) {
  return <BalanceVisibilityProvider><ShellContent>{children}</ShellContent></BalanceVisibilityProvider>;
}

function ShellContent({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  // Prefetch only on intent. The board can contain hundreds of coin links.
  const warmCoin = (event: React.SyntheticEvent) => {
    const link = event.target instanceof Element ? event.target.closest('a') : null;
    const href = link?.getAttribute('href');
    if (href && /^\/coin\/0x[0-9a-f]{40}$/i.test(href)) router.prefetch(href);
  };
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  const queryClient = useQueryClient();
  const [privateEpoch, setPrivateEpoch] = useState(0);
  const [linkBlocked, setLinkBlocked] = useState(false);
  const previousPath = useRef(pathname);
  const { expanded: railExpanded } = useRailState();
  const shellRef = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const element = topRef.current;
    if (!element) return;
    const update = () => {
      const height = element.offsetHeight;
      shellRef.current?.style.setProperty('--shell-top', `${height}px`);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (previousPath.current === pathname) return;
    document.getElementById('main-content')?.focus({ preventScroll: true });
    previousPath.current = pathname;
  }, [pathname]);

  useEffect(() => {
    const clear = (event: Event) => {
      if (event instanceof CustomEvent && event.detail?.restoring) return;
      // The anonymous create form already carries its draft into the first wallet.
      if (event instanceof CustomEvent && event.detail?.firstWallet && pathname === '/create') return;
      setPrivateEpoch((epoch) => epoch + 1);
    };
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) void clearPrivateFoundationCache(queryClient);
    };
    window.addEventListener('kindle:private-state-cleared', clear);
    window.addEventListener('pageshow', restored);
    return () => {
      window.removeEventListener('kindle:private-state-cleared', clear);
      window.removeEventListener('pageshow', restored);
    };
  }, [queryClient, pathname]);
  useEffect(() => {
    const guard = (event: MouseEvent) => {
      const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (!(anchor instanceof HTMLAnchorElement)) return;
      let target: URL;
      try {
        target = new URL(anchor.href);
      } catch {
        event.preventDefault();
        event.stopPropagation();
        setLinkBlocked(true);
        return;
      }
      if (
        target.origin === window.location.origin &&
        target.protocol === window.location.protocol &&
        !target.username &&
        !target.password
      )
        return;
      const approved = safeExternalDestination(anchor.href);
      if (!approved) {
        event.preventDefault();
        event.stopPropagation();
        setLinkBlocked(true);
        return;
      }
      anchor.href = approved;
      anchor.rel = 'noopener noreferrer';
      anchor.referrerPolicy = 'no-referrer';
    };
    document.addEventListener('click', guard, true);
    document.addEventListener('auxclick', guard, true);
    return () => {
      document.removeEventListener('click', guard, true);
      document.removeEventListener('auxclick', guard, true);
    };
  }, []);
  useEffect(() => {
    const sync = () => setCrashSession(Boolean(accountSession()));
    sync();
    return subscribeAccount(sync);
  }, []);
  useEffect(() => installNavigationHistory(), []);
  useEffect(() => installPointerFocus(document), []);
  useEffect(() => {
    window.dispatchEvent(new Event('kindle:navigation-complete'));
  }, [pathname]);
  useWalletToasts();

  const route = routeForPath(pathname);
  // --shell-top is the fixed header stack height: measured once mounted, and
  // before that the CSS default (top bar, plus the ticker from md up).

  return (
    <div
      ref={shellRef}
      onClickCapture={event => {
        if (event.button || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
        const link = event.target instanceof Element ? event.target.closest('a') : null;
        if (link?.origin === location.origin && !link.target && !link.hasAttribute('download'))
          startCoinTap(link.pathname);
      }}
      onFocusCapture={(event) => {
        const control = event.target;
        if (
          !(control instanceof HTMLElement) ||
          !control.closest('[data-shell-main]') ||
          !control.matches(':focus-visible')
        )
          return;
        if (typeof control.scrollIntoView !== 'function') return;
        requestAnimationFrame(() => {
          control.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
          const headerBottom = topRef.current?.getBoundingClientRect().bottom ?? 0;
          const rect = control.getBoundingClientRect();
          const navigation = document.querySelector('nav[aria-label="Mobile navigation"]');
          const navigationTop =
            navigation instanceof HTMLElement && navigation.getClientRects().length > 0
              ? navigation.getBoundingClientRect().top
              : window.innerHeight;
          const cookieBanner = document.querySelector('[data-cookie-banner]');
          let visibleBottom = Math.min(
            navigationTop,
            cookieBanner instanceof HTMLElement
              ? cookieBanner.getBoundingClientRect().top
              : window.innerHeight
          );
          const floatingAction = document.querySelector('[data-floating-action]');
          if (
            floatingAction instanceof HTMLElement &&
            floatingAction.getClientRects().length > 0 &&
            !floatingAction.contains(control)
          ) {
            const actionRect = floatingAction.getBoundingClientRect();
            if (rect.right > actionRect.left && rect.left < actionRect.right) {
              visibleBottom = Math.min(visibleBottom, actionRect.top);
            }
          }
          if (rect.top < headerBottom || rect.height > visibleBottom - headerBottom) {
            window.scrollBy({ top: rect.top - headerBottom, behavior: 'instant' });
          } else if (rect.bottom > visibleBottom) {
            window.scrollBy({ top: rect.bottom - visibleBottom, behavior: 'instant' });
          }
        });
      }}
      data-shell-ready={ready ? '' : undefined}
      data-shell-pathname={pathname}
      data-shell-route-id={route?.id || 'unknown'}
      className={cn('foundation-shell min-w-0 max-w-full bg-canvas text-text [--sl-ticker-height:calc(var(--sl-control-height-md)+var(--sl-space-2))]', SHELL_TOP_VARS)}
    >
      <a
        href="#main-content"
        className="fixed left-3 top-3 z-[var(--sl-z-tooltip)] min-h-touch-target-min -translate-y-[calc(100%+var(--sl-space-6))] rounded-sm bg-surface-3 p-3 text-sm text-text focus:translate-y-0"
      >
        Skip to content
      </a>
      <SquiCircleFilterStatic />
      <RegionBoundary region="sidebar" pathname={pathname}><SidebarNav /></RegionBoundary>
      <div
        className={cn(
          'flex min-h-screen flex-col md:ml-rail-width',
          railExpanded && 'xl:ml-rail-expanded-width'
        )}
      >
        <div
          ref={topRef}
          className={cn(
            'fixed left-0 right-0 top-0 z-[var(--sl-z-header)] flex flex-col bg-canvas md:left-rail-width',
            railExpanded && 'xl:left-rail-expanded-width'
          )}
        >
          <RegionBoundary region="top-bar" pathname={pathname}><TopBar /></RegionBoundary>
          <RegionBoundary region="ticker" pathname={pathname}><TickerStrip /></RegionBoundary>
        </div>

        <main
          id="main-content"
          tabIndex={-1}
          data-shell-main=""
          onMouseOver={warmCoin}
          onTouchStart={warmCoin}
          onFocus={warmCoin}
          className={cn(
            'flex min-h-dvh min-w-0 flex-1 flex-col pt-[var(--shell-top)] pb-[calc(var(--sl-bottom-nav-height)+env(safe-area-inset-bottom,0rem)+var(--sl-cookie-banner-height,0px))] md:pb-[var(--sl-cookie-banner-height,0px)]',
            route?.id === 'discovery' && 'h-dvh flex-none'
          )}
        >
          {linkBlocked ? (
            <p
              role="alert"
              className="flex items-center gap-2 bg-warning-soft px-4 py-2 text-sm text-text"
            >
              This link can't be opened
              <Button variant="ghost" size="sm" onClick={() => setLinkBlocked(false)}>
                Dismiss
              </Button>
            </p>
          ) : null}
          {route ? (
            <div
              key={privateEpoch}
              data-shell-content=""
              className={cn(
                'flex min-w-0 flex-1 flex-col',
                route.id === 'discovery' && 'min-h-0',
                route.id === 'chat' && pathname.startsWith('/chat/') &&
                  'min-h-[calc(100vh-var(--sl-space)*15)]',
                (route.id === 'coin' || route.id === 'create' || (route.id === 'token' && pathname !== '/token')) &&
                  'min-h-[calc(100dvh-var(--shell-top))]',
                (route.id === 'swap' || route.id === 'legacy-swap' || route.id === 'orders') &&
                  'min-h-[calc(100dvh-var(--sl-space-8)*2)]'
              )}
            >
              <RegionBoundary region="page" pathname={pathname}>{children}</RegionBoundary>
            </div>
          ) : (
            <section data-shell-content="" className="flex flex-1 flex-col">
              <NotFound />
            </section>
          )}
          {route?.id === 'terminal' || route?.id === 'holder-rewards' || route?.id === 'leaderboard' ? null : <RegionBoundary region="footer" pathname={pathname}><ShellFooter /></RegionBoundary>}
        </main>
      </div>
      <RegionBoundary region="bottom-bar" pathname={pathname}><MobileBottomNav /></RegionBoundary>
    </div>
  );
}
