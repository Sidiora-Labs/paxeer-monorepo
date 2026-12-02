'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { EndpointClient, KernelAvailability, type KernelAvailabilityState } from '@paxeer/wallet';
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

export function SurfacePage({ surface }: { surface: SurfaceId }) {
  const sidRate = useMemo(() => processSidRate(), []);
  return (
    <ApprovedWalletProvider>
      <main className="mx-auto min-h-dvh max-w-lg">
        <nav
          aria-label="Paxeer X"
          className="flex gap-1 overflow-x-auto px-3 pt-3 no-scrollbar"
          onFocus={(event) => {
            event.target.scrollIntoView({
              block: 'nearest',
              inline: 'nearest',
              behavior: 'instant',
            });
          }}
        >
          <Link
            href="/"
            className="min-h-[var(--touch-target)] inline-flex items-center rounded-lg bg-pax-control px-3 py-1.5 text-size-11 font-medium text-pax-muted focus-visible:ring-2 focus-visible:ring-pax-accent"
          >
            Wallet
          </Link>
          {SURFACE_ROUTES.map((route) => (
            <Link
              key={route.id}
              href={route.href}
              aria-current={route.id === surface ? 'page' : undefined}
              className={cn(
                'min-h-[var(--touch-target)] inline-flex items-center whitespace-nowrap rounded-lg px-3 py-1.5 text-size-11 font-medium focus-visible:ring-2 focus-visible:ring-pax-accent',
                route.id === surface
                  ? 'bg-pax-accent/15 text-pax-accent'
                  : 'bg-pax-control text-pax-muted'
              )}
            >
              {route.label}
            </Link>
          ))}
        </nav>
        <SurfaceView surface={surface} sidRate={sidRate} />
      </main>
    </ApprovedWalletProvider>
  );
}
