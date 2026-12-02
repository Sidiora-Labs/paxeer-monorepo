'use client';

/**
 * The network control of the desktop header: a status dot and the active network's name; it
 * opens a popover with the network switcher. While the browser is offline it says so.
 */
import { useEffect, useRef, useState } from 'react';
import { NetworkSwitcher, useActiveNetwork } from '@/components/NetworkSwitcher';
import { Popover } from '@/components/ui/overlay';
import { useDesktopCopy } from '@/widgets/shell/desktop/copy';
import { HEADER_PILL, HAIRLINE, OPEN_EDGE } from '@/widgets/shell/desktop/styles';

/** The browser's online state (true on the server and before it is read). */
export function useOnline(): boolean {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const read = () => setOnline(navigator.onLine !== false);
    read();
    window.addEventListener('online', read);
    window.addEventListener('offline', read);
    return () => {
      window.removeEventListener('online', read);
      window.removeEventListener('offline', read);
    };
  }, []);
  return online;
}

/** The 8 dot of the network state: success while online, warning while offline. */
export function NetworkDot({ online }: { online: boolean }): JSX.Element {
  return (
    <span
      aria-hidden="true"
      data-network-dot=""
      className={`size-dot shrink-0 rounded-full ${online ? 'bg-pax-success' : 'bg-pax-warning'}`}
    />
  );
}

export function NetworkControl(): JSX.Element | null {
  const copy = useDesktopCopy();
  const network = useActiveNetwork();
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const word = online ? network.name : copy.desktop.offline;
  return (
    <>
      <button
        ref={anchor}
        type="button"
        data-network-control=""
        data-network-state={online ? 'online' : 'offline'}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${copy.desktop.network}: ${word}`}
        onClick={() => setOpen((value) => !value)}
        className={`${HEADER_PILL} max-lg:w-hit max-lg:justify-center max-lg:px-0 max-w-network-pill shrink-0 ${open ? `bg-pax-control ${OPEN_EDGE}` : HAIRLINE}`}
      >
        <NetworkDot online={online} />
        <span className="hidden min-w-0 truncate lg:inline">{word}</span>
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} width={320} label={copy.desktop.network} align="end">
        <NetworkSwitcher />
      </Popover>
    </>
  );
}
