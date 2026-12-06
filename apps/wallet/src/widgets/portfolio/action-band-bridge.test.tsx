// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mount } from '@/account/test/render';
import { BridgeView } from '@/surfaces/BridgeView';
import { click, mountSurface, SurfaceChain, until, type Mounted } from '@/surfaces/test/chain';
import type { Interface } from '@/theme/interface';
import { WalletProvider } from '@/wallet/WalletProvider';
import { ShellProvider } from '@/widgets/shell/ShellProvider';
import { ActionBand } from './ActionBand';
import { useWalletActions } from './PortfolioWidget';

let mounted: Mounted | null = null;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/wallet/');
});

afterEach(async () => {
  await mounted?.unmount();
  mounted = null;
  localStorage.clear();
  sessionStorage.clear();
  document.documentElement.removeAttribute('data-interface');
  window.history.replaceState(null, '', '/wallet/');
});

function WalletActions({ onOpenPage }: { onOpenPage?: (path: string) => void }) {
  const actions = useWalletActions(() => undefined, false, onOpenPage);
  return <ActionBand actions={actions} label="Wallet actions" mark="home-action" />;
}

function BridgeNavigation({
  iface,
  navigation,
  opened,
}: {
  iface: Interface;
  navigation: 'shell' | 'page';
  opened: (path: string) => void;
}) {
  const [path, setPath] = useState<string | null>(null);
  const open = (next: string) => {
    opened(next);
    setPath(next);
  };
  return (
    <ShellProvider interface={iface} routerPush={open}>
      <section aria-label="Wallet">
        <WalletActions onOpenPage={navigation === 'page' ? open : undefined} />
      </section>
      {(path === '/surfaces/bridge/' || path === '/wallet/surfaces/bridge/') && (
        <BridgeView sidRate={null} />
      )}
    </ShellProvider>
  );
}

describe.each(['phone', 'desktop'] as const)('Bridge action on %s', (iface) => {
  it.each(['shell', 'page'] as const)(
    'opens the unavailable surface through %s navigation for a connected wallet',
    async (navigation) => {
      document.documentElement.setAttribute('data-interface', iface);
      const chain = new SurfaceChain();
      const opened = vi.fn();
      mounted = await mountSurface(
        chain,
        <BridgeNavigation iface={iface} navigation={navigation} opened={opened} />
      );
      const { container } = mounted;
      const button = container.querySelector<HTMLButtonElement>('[data-role="home-action-bridge"]');
      expect(button?.textContent).toBe('Bridge');
      expect(button?.disabled).toBe(false);
      expect(container.querySelector('section[aria-label="Bridge"]')).toBeNull();
      await click(button, 'Bridge');
      expect(opened.mock.calls).toEqual([
        [navigation === 'shell' ? '/surfaces/bridge/' : '/wallet/surfaces/bridge/'],
      ]);
      await until(
        () => container.querySelector('[data-role="bridge-unavailable"]') !== null,
        'Bridge unavailable'
      );
      expect(container.querySelector('section[aria-label="Bridge"]')?.textContent).toBe(
        'Bridging is currently unavailable.'
      );
      expect(container.querySelector('[data-surface-form], input, select, [data-action="send"]')).toBeNull();
      expect(chain.sent).toEqual([]);
    }
  );

  it.each(['shell', 'page'] as const)(
    'opens the connection prompt through %s navigation for a disconnected wallet',
    async (navigation) => {
      document.documentElement.setAttribute('data-interface', iface);
      const opened = vi.fn();
      mounted = await mount(
        <WalletProvider config={null} identity={null}>
          <BridgeNavigation iface={iface} navigation={navigation} opened={opened} />
        </WalletProvider>
      );
      const { container } = mounted;
      const button = container.querySelector<HTMLButtonElement>('[data-role="home-action-bridge"]');
      expect(button?.disabled).toBe(false);
      await click(button, 'Bridge');
      expect(opened.mock.calls).toEqual([
        [navigation === 'shell' ? '/surfaces/bridge/' : '/wallet/surfaces/bridge/'],
      ]);
      expect(container.querySelector('[data-role="not-connected"]')?.textContent).toBe(
        'Connect a wallet to use Bridge'
      );
      expect(container.querySelector('[data-role="bridge-unavailable"]')).toBeNull();
      expect(container.querySelector('[data-surface-form], input, select, [data-action="send"]')).toBeNull();
    }
  );
});
