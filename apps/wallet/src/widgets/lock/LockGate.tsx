'use client';

import {
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { Lock } from 'lucide-react';
import { registerPaletteItems } from '@/widgets/shell/desktop/palette/registry';
import { useWallet } from '@/wallet/WalletProvider';
import { LockScreen } from './LockScreen';
import { useLockHeld } from './suspension';
import { useLockWords } from './wording';

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/**
 * Shows the lock when the provider says the wallet is locked and renders its children otherwise. It does not
 * decide when to lock. While locked nothing of the account is readable: the last unlocked view stays mounted
 * (so a page keeps its place) but inert, hidden from assistive technology and not painted; a cold start shows
 * only the lock. An embedded session without a device lock has no lock to show and keeps today's sign-in.
 */
export function LockGate({ children }: { children: ReactNode }): JSX.Element {
  const W = useLockWords().lock;
  const { status, mode, embeddedLock, lockLocal, lockEmbedded } = useWallet();
  const held = useLockHeld();
  const [attempting, setAttempting] = useState(false);
  const [navigating, setNavigating] = useState(false);
  const custody: 'local' | 'embedded' = mode === 'embedded' ? 'embedded' : 'local';
  const lockable = mode === 'local' || (mode === 'embedded' && embeddedLock !== null);
  const locked =
    attempting || (navigating && status !== 'ready') || (status === 'locked' && lockable && !held);
  // While one of this module's steps holds the lock back, the view it ran in stays as it was.
  const holding = held && status !== 'ready';

  const last = useRef<ReactNode>(null);
  if (!locked && !holding) last.current = children;
  const shown = locked || holding ? last.current : children;

  // Desktop palette: "Lock wallet" while there is a lock to show.
  useEffect(() => {
    if (status !== 'ready' || !lockable) return;
    return registerPaletteItems('lock', [
      {
        id: 'lock.lock-wallet',
        group: 'actions',
        title: W.lockWallet,
        hint: W.lockWalletHint,
        keywords: ['lock', 'pin', 'security'],
        icon: <Lock aria-hidden="true" />,
        run: () => (mode === 'embedded' ? lockEmbedded() : lockLocal()),
      },
    ]);
  }, [lockEmbedded, lockLocal, lockable, mode, status, W]);

  const onAttempt = useCallback((running: boolean) => setAttempting(running), []);
  const onNavigate = useCallback((running: boolean) => setNavigating(running), []);
  useEffect(() => {
    if (status === 'ready') setNavigating(false);
  }, [status]);

  return (
    <>
      {locked ? shown ? <Behind>{shown}</Behind> : null : shown}
      {locked && <LockLayer custody={custody} onAttempt={onAttempt} onNavigate={onNavigate} />}
    </>
  );
}

/** The view behind the lock: mounted, inert, hidden from assistive technology and not painted. */
function Behind({ children }: { children: ReactNode }) {
  const node = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    node.current?.setAttribute('inert', '');
  }, []);
  return (
    <div ref={node} aria-hidden="true" className="invisible" data-part="lock-behind">
      {children}
    </div>
  );
}

/** The lock as a modal layer above every sheet and dialog: focus stays inside, Escape does nothing. */
function LockLayer({
  custody,
  onAttempt,
  onNavigate,
}: {
  custody: 'local' | 'embedded';
  onAttempt(running: boolean): void;
  onNavigate(running: boolean): void;
}) {
  const W = useLockWords().lock;
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<Element | null>(null);

  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node) return;
    opener.current = typeof document !== 'undefined' ? document.activeElement : null;
    if (typeof node.showModal === 'function' && !node.open) {
      try {
        node.showModal();
      } catch {
        node.setAttribute('open', '');
      }
    } else if (!node.open) node.setAttribute('open', '');
    return () => {
      if (typeof node.close === 'function' && node.open) node.close();
    };
  }, []);

  // A Tab trap for browsers without a modal top layer (and for cases); the top layer traps by itself.
  const onKeyDown = (event: KeyboardEvent<HTMLDialogElement>) => {
    if (event.key !== 'Tab' || !dialog.current) return;
    const items = Array.from(dialog.current.querySelectorAll<HTMLElement>(FOCUSABLE));
    if (items.length === 0) return;
    const first = items[0];
    const lastItem = items[items.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      lastItem.focus();
    } else if (!event.shiftKey && document.activeElement === lastItem) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <dialog
      ref={dialog}
      aria-label={W.region}
      aria-modal="true"
      data-part="lock-layer"
      onCancel={(event) => event.preventDefault()}
      onKeyDown={onKeyDown}
      className="fixed inset-0 z-lock m-0 h-full max-h-none w-full max-w-none overflow-y-auto bg-pax-page p-0 text-pax-primary backdrop:bg-pax-page"
    >
      <LockScreen custody={custody} onAttempt={onAttempt} onNavigate={onNavigate} />
    </dialog>
  );
}
