'use client';

/**
 * Mounts the layout of the interface written on the root element: the phone layout or the
 * desktop layout, each its own chunk, never rendered on the server. Until the attribute is
 * read the interface-neutral loading state shows (the same on both interfaces).
 */
import dynamic from 'next/dynamic';
import { useMemo, type ComponentType } from 'react';
import { useWalletState } from '@/providers/WalletProvider';
import { getAvatarPath } from '@/lib/avatar';
import type { ShellHeaderAccount } from '@/components/nav/ShellHeader';
import { useInterface } from '@/theme/interface';
import { KitSpinner } from './kit';
import { InterfaceWatch } from './InterfaceWatch';
import { useShellCore } from './useShell';

function GateLoading() {
  return (
    <div
      data-shell-gate=""
      className="flex min-h-screen items-center justify-center"
      style={{ backgroundColor: 'var(--color-surface-raised)' }}
    >
      <KitSpinner size={32} label="Loading wallet" />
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
    import('./desktop/DesktopShellLayout') as Promise<{ default: ComponentType<Record<string, never>> }>,
  { ssr: false, loading: GateLoading }
);

export function InterfaceGate(): JSX.Element {
  const iface = useInterface();
  const { openSheet } = useShellCore();
  const { activeAccount } = useWalletState();
  const account = useMemo<ShellHeaderAccount>(
    () => ({
      name: activeAccount?.name || 'Account 1',
      avatarSrc: getAvatarPath(activeAccount?.address || ''),
      onPress: () => openSheet({ name: 'accounts' }),
    }),
    [activeAccount?.address, activeAccount?.name, openSheet]
  );
  if (iface === null) return <GateLoading />;
  return (
    <>
      <InterfaceWatch />
      {iface === 'desktop' ? <DesktopShellLayout /> : <PhoneShellLayout account={account} />}
    </>
  );
}
