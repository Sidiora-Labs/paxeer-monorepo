'use client';

import { useState, useEffect, useRef, type ReactNode } from 'react';
import { openAuthModal } from '@/shell/auth-modal-store';
import { SheetHandle } from '@/ui/primitives/sheet';
import { useViewerWallet } from '@/widgets/social/use-follow';
import TradePanel from './trade-panel';
import { tradeActionClass } from './trade-panel-parts';

interface MobileTradeDrawerProps {
  poolAddress: string;
}

/** The trade action stays above mobile navigation; authenticated viewers open the trade sheet. */
export default function MobileTradeDrawer({ poolAddress }: MobileTradeDrawerProps) {
  const [open, setOpen] = useState(false);
  const viewer = useViewerWallet();
  return (
    <MobileTradeSheet
      open={open}
      onClose={() => setOpen(false)}
      signedOut={!viewer}
      actions={(
        <button
          type="button"
          className={`${tradeActionClass('buy', 'lg')} hover:bg-accent-hover active:bg-accent-active`}
          aria-expanded={viewer ? open : undefined}
          aria-controls={viewer ? 'mobile-trade-drawer' : undefined}
          onClick={() => { if (viewer) setOpen(true); else openAuthModal('trade'); }}
        >
          {viewer ? 'Trade' : 'Sign in to trade'}
        </button>
      )}
    >
      <TradePanel poolAddress={poolAddress} presentation="sheet" onClose={() => setOpen(false)} />
    </MobileTradeSheet>
  );
}

/** Shared fixed action area, focus handling and bottom sheet for coin and terminal orders. */
export function MobileTradeSheet({ open, onClose, signedOut, actions, children }: {
  open: boolean;
  onClose: () => void;
  signedOut?: boolean;
  actions: ReactNode;
  children: ReactNode;
}) {
  const drawer = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    drawer.current?.querySelector<HTMLElement>('button,input')?.focus();
    return () => previous?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, [open]);

  return (
    <>
      <div data-mobile-trade-cta={signedOut ? 'sign-in' : 'trade'} className="fixed inset-x-0 bottom-[calc(var(--sl-bottom-nav-height)+var(--sl-edge-width)+var(--sl-cookie-banner-height,0px))] z-40 rounded-t-md sl-floating sl-floating-opaque px-4 py-2 md:bottom-[calc(var(--sl-space-4)+var(--sl-cookie-banner-height,0px))] md:left-rail-width lg:hidden" style={{ paddingBottom: 'env(safe-area-inset-bottom, var(--sl-space-1))' }}>
        {actions}
      </div>

      {open ? (
        <div data-trade-scrim className="fixed inset-0 z-50 bg-scrim lg:hidden" onClick={onClose} aria-hidden="true" />
      ) : null}

      <div
        ref={drawer}
        id="mobile-trade-drawer"
        hidden={!open}
        onKeyDown={event => {
          if (event.key === 'Escape') { event.preventDefault(); onClose(); return; }
          if (event.key !== 'Tab' || !open) return;
          const controls = Array.from(drawer.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),a[href]') ?? []).filter(element => element.getClientRects().length > 0);
          const first = controls[0];
          const last = controls[controls.length - 1];
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
          else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
        }}
        role={open ? 'dialog' : undefined}
        aria-modal={open ? true : undefined}
        aria-label={open ? 'Trade' : undefined}
        aria-hidden={!open}
        className={`fixed inset-x-0 bottom-0 z-50 md:left-rail-width transition-transform duration-slow ease-out lg:hidden ${open ? 'translate-y-0' : 'translate-y-full'}`}
      >
        <div className="max-h-[var(--sl-drawer-max-height)] overflow-y-auto rounded-t-[var(--sl-radius-sheet)] sl-floating pb-[calc(var(--sl-space-6)+env(safe-area-inset-bottom,0px)+var(--sl-cookie-banner-height,0px))] [body:has([data-cookie-banner])_&]:max-md:pb-[calc(var(--sl-space-6)+env(safe-area-inset-bottom,0px)+var(--sl-cookie-banner-height,0px)+var(--sl-bottom-nav-height))]">
          <div className="pb-2">
            <SheetHandle />
          </div>
          <div className="px-4">
            {open ? children : null}
          </div>
        </div>
      </div>
    </>
  );
}
