'use client';

/**
 * The setup flow started from "Add or connect wallet" on the desktop interface (R42). The `add`
 * dialog closes first; the flow then runs in the shell's `WindowLayer` from this host, which the
 * shell keeps mounted beside the proof host, so the flow outlives the dialog and the sheet.
 * Cancelling (the flow's own cancel, Close or Escape) reopens `add`; finishing leaves the page.
 * One flow at a time. The phone keeps the flow inside the `add` page.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { useLocale } from '@/providers/LocaleProvider';
import { useWallet } from '@/wallet/WalletProvider';
import { WindowLayer } from '@/widgets/shell/WindowLayer';
import { useShell } from '@/widgets/shell/useShell';
import { WalletSetup, type SetupFlow } from '@/widgets/walletSetup';
import { Notice } from '@/components/ui';
import { useState } from 'react';
import { W } from './wording';
import { SetupInputGuard } from './SetupInputGuard';

interface Running {
  readonly id: number;
  readonly flow: SetupFlow;
}

let hosts = 0;
let available = false;
let current: Running | null = null;
let sequence = 0;
const listeners = new Set<() => void>();

function set(next: Running | null) {
  current = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const snapshot = () => current;
const serverSnapshot = () => null;

/** True while a host is mounted, so a flow started now outlives the dialog that starts it. */
export function accountSetupHosted(): boolean {
  return hosts > 0;
}

/** Starts a flow in the host. False (nothing started) when no host is mounted or a flow runs. */
export function startAccountSetup(flow: SetupFlow): boolean {
  if (hosts === 0 || current || !available) return false;
  sequence += 1;
  set({ id: sequence, flow });
  return true;
}

/** Test seam: forgets the running flow. */
export function resetAccountSetup(): void {
  set(null);
}

export function AccountSetupHost(): JSX.Element | null {
  const wallet = useWallet();
  const { location, holds, openSheet } = useShell();
  const [returnToAdd, setReturnToAdd] = useState(false);
  available =
    wallet.localAvailable &&
    (!(wallet.hasLocalWallet || wallet.localState.hasWallet) || !wallet.localState.locked);
  useEffect(() => {
    hosts += 1;
    return () => {
      hosts -= 1;
      if (hosts === 0) {
        available = false;
        set(null);
      }
    };
  }, []);
  const running = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  useEffect(() => {
    if (!returnToAdd || running || holds.length > 0) return;
    setReturnToAdd(false);
    openSheet({ name: 'accounts' }, { page: 'add' });
  }, [returnToAdd, running, holds, openSheet]);
  const addOpen = location.sheets.some((sheet) =>
    sheet.some((frame) => frame.route.name === 'accounts' && frame.route.page === 'add')
  );
  return running && !addOpen ? (
    <AccountSetupWindow
      key={running.id}
      flow={running.flow}
      onCancel={() => {
        set(null);
        setReturnToAdd(true);
      }}
    />
  ) : null;
}

function AccountSetupWindow({ flow, onCancel }: { flow: SetupFlow; onCancel(): void }) {
  const { t } = useLocale();
  const wallet = useWallet();
  const [allowed] = useState(
    () =>
      wallet.localAvailable &&
      (!(wallet.hasLocalWallet || wallet.localState.hasWallet) || !wallet.localState.locked)
  );
  return (
    <WindowLayer open onClose={onCancel} label={t.settings.addOrConnect} width={480}>
      {allowed ? (
        <SetupInputGuard onLeave={onCancel}>
          <WalletSetup
            flow={flow}
            host="shell"
            replace={false}
            onDone={() => set(null)}
            onCancel={onCancel}
          />
        </SetupInputGuard>
      ) : (
        <Notice tone="info">{W.localExists}</Notice>
      )}
    </WindowLayer>
  );
}
