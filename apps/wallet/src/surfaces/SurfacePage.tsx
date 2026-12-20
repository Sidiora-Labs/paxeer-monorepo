'use client';

import { useEffect, useId, useMemo, useState, type CSSProperties } from 'react';
import { usePathname } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';
import { EndpointClient, KernelAvailability, type KernelAvailabilityState } from '@sidioralabs/paxeer-wallet';
import { DesktopFooter } from '@/components/nav/DesktopFooter';
import { DesktopHeader } from '@/components/nav/DesktopHeader';
import {
  ShellHeader,
  fallbackBackTarget,
  headerHeight,
  standaloneBack,
} from '@/components/nav/ShellHeader';
import { Chip } from '@/components/ui';
import { TYPE } from '@/components/ui/kit-styles';
import { PAGE_HEADING, TEXT_BUTTON } from '@/widgets/shell/desktop/styles';
import { useInterface } from '@/theme/interface';
import { useKeyboardInset } from '@/widgets/shell/useKeyboardInset';
import { ApprovedWalletProvider } from '@/wallet/approval/ApprovalHost';
import { resolveWalletConfig } from '@/wallet/config';
import { cn } from '@/lib/cn';
import { processSidRate } from './config';
import { BridgeView } from './BridgeView';
import { ExchangeView } from './ExchangeView';
import { FeesView } from './FeeChoice';
import { InferenceView } from './InferenceView';
import { LaunchpadView } from './LaunchpadView';
import { SURFACE_ROUTES, type SurfaceId } from './routes';
import { WebDataView } from './WebDataView';
import { useWebDataCaps } from './useSurface';

export function useKernelState(): KernelAvailabilityState | null {
  const [state, setState] = useState<KernelAvailabilityState | null>(null);
  const availability = useMemo(() => {
    const resolved = resolveWalletConfig();
    return resolved.ok
      ? new KernelAvailability(new EndpointClient({ url: resolved.config.rpcUrl }))
      : null;
  }, []);
  useEffect(() => {
    let alive = true;
    if (!availability) {
      setState({ available: false, reason: 'not_configured', backend: null });
      return undefined;
    }
    availability.current().then(
      (current) => {
        if (alive) setState(current);
      },
      () => {
        if (alive) setState({ available: false, reason: 'unreachable', backend: null });
      }
    );
    return () => {
      alive = false;
    };
  }, [availability]);
  return state;
}

function WebDataSurface({ sidRate }: { sidRate: string | null }) {
  const { caps, refreshCaps } = useWebDataCaps();
  return <WebDataView sidRate={sidRate} caps={caps} refreshCaps={refreshCaps} />;
}

function SurfaceView({ surface, sidRate }: { surface: SurfaceId; sidRate: string | null }) {
  switch (surface) {
    case 'exchange':
      return <ExchangeView sidRate={sidRate} />;
    case 'bridge':
      return <BridgeView sidRate={sidRate} />;
    case 'launchpad':
      return <LaunchpadView sidRate={sidRate} />;
    case 'fees':
      return <FeesView sidRate={sidRate} />;
    case 'web-data':
      return <WebDataSurface sidRate={sidRate} />;
    case 'inference':
      return <InferenceView sidRate={sidRate} />;
  }
}

/** The visible title element: the page's one h1 on the desktop, a plain line where the phone bar holds the h1. */
function DesktopHeading({
  title,
  titleId,
  heading,
}: {
  title: string;
  titleId: string;
  heading: boolean;
}) {
  const pathname = usePathname() ?? '/';
  const Title = heading ? 'h1' : 'p';
  return (
    <div className="hidden desktop:flex desktop:flex-col desktop:items-start desktop:gap-2">
      <button
        type="button"
        onClick={() => standaloneBack(fallbackBackTarget(pathname))}
        className={cn('-ms-2', TEXT_BUTTON)}
      >
        <ChevronLeft aria-hidden="true" className="size-icon-sm" />
        Back
      </button>
      <Title
        id={heading ? titleId : undefined}
        tabIndex={heading ? -1 : undefined}
        className={PAGE_HEADING}
      >
        {title}
      </Title>
    </div>
  );
}

/** Room the pushed header with its large title takes above the page. */
const PHONE_HEADER = headerHeight({ variant: 'pushed', largeTitle: true });

export function SurfacePage({ surface }: { surface: SurfaceId }) {
  const sidRate = useMemo(() => processSidRate(), []);
  const route = SURFACE_ROUTES.find((entry) => entry.id === surface) ?? SURFACE_ROUTES[0]!;
  const titleId = useId();
  const ui = useInterface();
  // the pinned main button of a page outside the shell rides above the on-screen keyboard (R33)
  useKeyboardInset();
  const desktop = ui === 'desktop';
  useEffect(() => {
    // the title takes focus for screen readers without drawing a ring on load
    document
      .getElementById(titleId)
      ?.focus({ preventScroll: true, focusVisible: false } as FocusOptions);
  }, [titleId, desktop]);
  return (
    <ApprovedWalletProvider>
      <div className="desktop:hidden">
        {!desktop && (
          <ShellHeader variant="pushed" largeTitle title={route.label} titleId={titleId} />
        )}
      </div>
      <div className="hidden desktop:block desktop:min-h-desktop-header">
        {desktop && <DesktopHeader variant="full" />}
      </div>
      <main
        style={{ '--surface-header': PHONE_HEADER } as CSSProperties}
        className={cn(
          'mx-auto min-h-dvh w-full max-w-column bg-pax-page phone:pt-[var(--surface-header)]',
          'desktop:min-h-0 desktop:max-w-grid-max desktop:bg-transparent desktop:px-gutter-desktop desktop:pb-12 desktop:pt-8'
        )}
      >
        <DesktopHeading title={route.label} titleId={titleId} heading={desktop} />
        <nav
          aria-label="Paxeer X"
          className="mt-1.5 flex gap-2 overflow-x-auto px-4 no-scrollbar desktop:mt-4 desktop:flex-wrap desktop:overflow-visible desktop:px-0"
          onFocus={(event) => {
            event.target.scrollIntoView({
              block: 'nearest',
              inline: 'nearest',
              behavior: 'instant',
            });
          }}
        >
          {SURFACE_ROUTES.map((entry) => (
            <Chip key={entry.id} href={entry.href} current={entry.id === surface}>
              {entry.label}
            </Chip>
          ))}
        </nav>
        <p
          className={cn(
            'mt-1 px-4 text-pax-secondary desktop:max-w-settings-pane desktop:px-0',
            TYPE.rowSub
          )}
        >
          {route.description}
        </p>
        <SurfaceView surface={surface} sidRate={sidRate} />
      </main>
      <div className="hidden desktop:block">{desktop && <DesktopFooter variant="full" />}</div>
    </ApprovedWalletProvider>
  );
}
