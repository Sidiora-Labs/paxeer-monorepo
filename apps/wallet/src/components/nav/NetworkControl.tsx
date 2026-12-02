'use client';

/**
 * The network control of the desktop header: a status dot and the active network's name; it
 * opens a popover with the network switcher. While the browser is offline it says so.
 */
import { useContext, useEffect, useRef, useState } from 'react';
import {
  NetworkSwitcher,
  removeSavedNetwork,
  useActiveNetwork,
  type NetworkSwitcherLabels,
} from '@/components/NetworkSwitcher';
import type { Network } from '@/lib/networks';
import { ShellCoreContext } from '@/widgets/shell/context';
import { AlertDialog, Popover } from '@/components/ui/overlay';
import { useNavigationCopy } from './items';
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
  const words = useNavigationCopy();
  const shell = useContext(ShellCoreContext);
  const network = useActiveNetwork();
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  const [removing, setRemoving] = useState<Network | null>(null);
  const [removeError, setRemoveError] = useState(false);
  const closeOverlay = useRef<(() => void) | null>(null);
  const overlay = shell?.location.overlay ?? null;
  useEffect(() => {
    if (removing && closeOverlay.current && overlay !== 'remove-network') {
      closeOverlay.current = null;
      setRemoving(null);
      setRemoveError(false);
    }
  }, [overlay, removing]);
  const closeRemove = () => {
    const close = closeOverlay.current;
    closeOverlay.current = null;
    setRemoving(null);
    setRemoveError(false);
    close?.();
  };
  const labels: NetworkSwitcherLabels = {
    region: copy.settings.networksRegion,
    networks: copy.settings.networks,
    active: copy.settings.networkActive,
    chainId: copy.settings.networkChainId,
    remove: copy.settings.networkRemove,
    removeTitle: copy.settings.networkRemoveTitle,
    removeNote: copy.settings.networkRemoveNote,
    removeAction: copy.settings.networkRemoveAction,
    cancel: copy.common.cancel,
    addTitle: copy.settings.networkAddTitle,
    addField: copy.settings.networkAddField,
    addAction: copy.settings.networkAddAction,
    checking: copy.settings.networkChecking,
    atLimit: copy.settings.networkAtLimit,
    switched: copy.settings.networkSwitched,
    removed: copy.settings.networkRemoved,
    added: copy.settings.networkAdded,
  };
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
        disabled={!online}
        aria-label={`${copy.desktop.network}: ${word}`}
        onClick={() => setOpen((value) => !value)}
        className={`${HEADER_PILL} max-lg:w-hit max-lg:justify-center max-lg:px-0 max-w-network-pill shrink-0 ${open ? `bg-pax-control ${OPEN_EDGE}` : HAIRLINE}`}
      >
        <NetworkDot online={online} />
        <span className="hidden min-w-0 truncate lg:inline">{word}</span>
      </button>
      <Popover
        open={open}
        onClose={() => setOpen(false)}
        anchor={anchor}
        width={320}
        label={copy.desktop.network}
        align="end"
      >
        <NetworkSwitcher
          labels={labels}
          onSwitched={() => {
            setOpen(false);
            anchor.current?.focus({ preventScroll: true });
          }}
          onRequestRemove={(target) => {
            setOpen(false);
            anchor.current?.focus({ preventScroll: true });
            if (shell) closeOverlay.current = shell.openOverlay('remove-network');
            setRemoveError(false);
            setRemoving(target);
          }}
        />
      </Popover>
      <AlertDialog
        open={removing !== null}
        onClose={closeRemove}
        title={removing ? labels.removeTitle.replace('{name}', removing.name) : ''}
        cancelLabel={labels.cancel}
        actionLabel={labels.removeAction}
        tone="destructive"
        onAction={() => {
          if (!removing) return;
          try {
            removeSavedNetwork(removing.chainId);
            closeRemove();
          } catch {
            setRemoveError(true);
          }
        }}
      >
        <p>{labels.removeNote}</p>
        {removeError ? (
          <p role="alert" className="mt-2 text-pax-danger">
            {words.removeFailed}
          </p>
        ) : null}
      </AlertDialog>
    </>
  );
}
