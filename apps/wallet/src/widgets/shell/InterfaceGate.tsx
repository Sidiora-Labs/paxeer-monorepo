'use client';

/**
 * Mounts the layout of the interface written on the root element: the phone layout or the
 * desktop layout, each its own chunk, never rendered on the server. Both chunks use the
 * shell's brand loading state while their code loads.
 */
import dynamic from 'next/dynamic';
import { useMemo, type ComponentType } from 'react';
import { useWalletState } from '@/providers/WalletProvider';
import { getAvatarPath } from '@/lib/avatar';
import type { ShellHeaderAccount } from '@/components/nav/ShellHeader';
import { useInterface } from '@/theme/interface';
import { PHONE_WORDING } from './phoneWording';
import { useShellCore } from './useShell';

export function GateLoading() {
  return (
    <div
      data-shell-gate=""
      role="status"
      className="flex min-h-dvh items-center justify-center bg-pax-surface desktop:bg-pax-page"
    >
      <img
        src="/wallet/paxport_wallet.png"
        alt=""
        width={64}
        height={64}
        className="size-16 object-contain"
      />
      <span className="sr-only">{PHONE_WORDING.loading}</span>
    </div>
  );
}

const PhoneShellLayout = dynamic(() => import('./ShellLayout').then((m) => m.ShellLayout), {
  ssr: false,
  loading: GateLoading,
});

const DesktopShellLayout = dynamic<Record<string, never>>(
  () =>
    // The desktop chrome owns this module; it is imported only here, as its own chunk.
    import('./desktop/DesktopShellLayout') as Promise<{
      default: ComponentType<Record<string, never>>;
    }>,
  { ssr: false, loading: GateLoading }
);

export function InterfaceGate(): JSX.Element | null {
  const iface = useInterface();
  const { openSheet } = useShellCore();
  const { activeAccount } = useWalletState();
  const account = useMemo<ShellHeaderAccount>(
    () => ({
      name: activeAccount?.name || PHONE_WORDING.accountFallback,
      address: activeAccount?.address ?? '',
      avatarSrc: getAvatarPath(activeAccount?.address || ''),
      onPress: () => openSheet({ name: 'accounts' }),
    }),
    [activeAccount?.address, activeAccount?.name, openSheet]
  );
  if (iface === null) return null;
  return (
    <>{iface === 'desktop' ? <DesktopShellLayout /> : <PhoneShellLayout account={account} />}</>
  );
}
