'use client';

import { Hydrate, WagmiContext, type Config, type State } from 'wagmi';
import { createContext, useEffect, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { createReadConfig } from '@/core/read-config';
import { useAuthModal } from '@/shell/auth-modal-store';

type Entry = typeof import('./wallet-entry');
export const WalletEntry = createContext<Entry | null>(null);

export default function Web3Provider({ children, initialState, fixture }: { children: ReactNode; initialState?: State; fixture?: Config }) {
  const [reads] = useState(createReadConfig);
  const [entry, setEntry] = useState<Entry | null>(null);
  const [failed, setFailed] = useState(false);
  const { open } = useAuthModal();
  const path = usePathname() ?? '';
  const embeddedPage = path === '/auth/callback' || path.startsWith('/agents');
  useEffect(() => {
    if (entry) return;
    let live = true;
    let loading = false;
    const activate = () => {
      if (loading) return;
      loading = true;
      void import('./wallet-entry').then(module => {
        if (live) setEntry(module);
      }).catch(() => {
        loading = false;
        if (live) setFailed(true);
      });
    };
    const intent = (event: Event) => {
      const control = event.target instanceof Element && event.target.closest('button,a,[role="button"]');
      if (control && (/^(sign in|buy|sell|create|connect wallet)\b/i.test(control.textContent?.trim() ?? '') ||
        /^(sign in|buy|sell|create|connect wallet)\b/i.test(control.getAttribute('aria-label') ?? '') ||
        control.getAttribute('href') === '/create')) activate();
    };
    const events = ['pointerover', 'touchstart', 'focusin', 'pointerdown'];
    for (const event of events) document.addEventListener(event, intent, true);
    let frame = 0;
    if (open || embeddedPage || fixture) activate();
    else if (/(?:^|;\s*)__Host-kindle_csrf=[a-f0-9]{64}(?:;|$)/i.test(document.cookie)) {
      frame = requestAnimationFrame(() => { frame = requestAnimationFrame(activate); });
    }
    return () => {
      live = false;
      cancelAnimationFrame(frame);
      for (const event of events) document.removeEventListener(event, intent, true);
    };
  }, [entry, open, embeddedPage, fixture]);

  // Mount Hydrate only for the persistent config. Switching context values
  // preserves the chart, amount input and query observers across activation.
  const config = fixture ?? entry?.getWagmiConfig();
  return (
    <WagmiContext.Provider value={config ?? reads}>
      {config && <Hydrate config={config} initialState={initialState}><></></Hydrate>}
      <WalletEntry.Provider value={entry}>
        {entry && embeddedPage ? <entry.PaxeerProvider>{children}</entry.PaxeerProvider> : children}
        {failed && !entry && <p role="alert">Wallet unavailable. Reload to try again.</p>}
      </WalletEntry.Provider>
    </WagmiContext.Provider>
  );
}
