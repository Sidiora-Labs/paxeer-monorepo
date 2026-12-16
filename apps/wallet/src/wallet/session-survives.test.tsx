// @vitest-environment jsdom
import { webcrypto } from 'node:crypto';
import { act, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ethers } from 'ethers';
import { WalletProvider, useWallet, type WalletContextValue } from './WalletProvider';
import { createMemoryStore } from '@/lib/wallet/v2/store';
import { LockGate } from '@/widgets/lock/LockGate';
import { LocaleProvider } from '@/providers/LocaleProvider';
import { startGateway, EMAIL, EMAIL_CODE, type TestGateway } from './test/gateway';
import { EMBEDDED_LOCK_KEY } from './identity-store';

const PHRASE = `${'test '.repeat(11)}junk`;
const PIN = '593827';
const peers = new Set<Channel>();
class Channel extends EventTarget {
  constructor(readonly name: string) {
    super();
    peers.add(this);
  }
  postMessage(data: unknown) {
    for (const peer of peers)
      if (peer !== this && peer.name === this.name)
        peer.dispatchEvent(new MessageEvent('message', { data: structuredClone(data) }));
  }
  close() {
    peers.delete(this);
  }
}
class Page extends EventTarget {
  BroadcastChannel = Channel;
}
class Document extends EventTarget {
  hidden = false;
}
let store: ReturnType<typeof createMemoryStore>;
const mounted: Array<{ root: Root; container: HTMLDivElement }> = [];
let gateway: TestGateway | undefined;
async function mount(
  service = false,
  options: {
    waitForBootstrap?: boolean;
    onReady?: (wallet: WalletContextValue) => void;
  } = {}
) {
  let current!: WalletContextValue;
  const statuses: WalletContextValue['status'][] = [];
  function Probe() {
    const wallet = useWallet();
    useLayoutEffect(() => {
      current = wallet;
      statuses.push(wallet.status);
      if (wallet.status === 'ready') options.onReady?.(wallet);
    });
    return (
      <LockGate>
        <p data-ready="">Wallet</p>
      </LockGate>
    );
  }
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const entry = { root, container };
  mounted.push(entry);
  await act(async () =>
    root.render(
      <LocaleProvider>
        <WalletProvider
          config={service ? gateway!.config : null}
          identity={service ? undefined : null}
          identityStorage={localStorage}
          eventTarget={new EventTarget()}
          confirm={() => true}
          local={{ store, now: () => 1000, window: new Page(), document: new Document() }}
        >
          <Probe />
        </WalletProvider>
      </LocaleProvider>
    )
  );
  if (options.waitForBootstrap !== false)
    await vi.waitFor(() => expect(current.status).not.toBe('loading'));
  return {
    wallet: () => current,
    statuses,
    container,
    async close() {
      await act(async () => root.unmount());
      container.remove();
      mounted.splice(mounted.indexOf(entry), 1);
    },
  };
}
beforeEach(() => {
  const bytes = structuredClone(new Uint8Array());
  vi.stubGlobal('Uint8Array', bytes.constructor);
  vi.stubGlobal('ArrayBuffer', bytes.buffer.constructor);
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.clear();
  sessionStorage.clear();
  store = createMemoryStore();
  gateway = undefined;
});
afterEach(async () => {
  for (const { root, container } of mounted.splice(0)) {
    await act(async () => root.unmount());
    container.remove();
  }
  for (const channel of peers) channel.close();
  await gateway?.close();
  vi.unstubAllGlobals();
});

test('provider_remount_keeps_the_wallet_unlocked', async () => {
  const first = await mount();
  await act(async () => first.wallet().restoreLocalWallet(PHRASE, PIN));
  const account = first.wallet().activeAccount!;
  await first.close();
  const second = await mount();
  expect(second.wallet().status).toBe('ready');
  expect(second.statuses).not.toContain('signed-out');
  expect(second.statuses).not.toContain('locked');
  expect(second.wallet().activeAccount?.id).toBe(account.id);
  expect(second.container.querySelector('[data-part="lock-layer"]')).toBeNull();
  expect(
    ethers.verifyMessage('After reload', await second.wallet().signMessage('After reload'))
  ).toBe(account.address);
  await expect(second.wallet().checkProof({ kind: 'pin', pin: '957382' })).rejects.toThrow(
    'PIN_REFUSED'
  );
});

test.each(['reload', 'new-tab'] as const)(
  'kept_session_waits_for_delayed_bootstrap_before_adoption: %s',
  async (view) => {
    const first = await mount();
    await act(async () => first.wallet().restoreLocalWallet(PHRASE, PIN));
    const account = first.wallet().activeAccount!;
    if (view === 'reload') await first.close();

    const device = store;
    let enter!: () => void;
    let release!: () => void;
    const entered = new Promise<void>((resolve) => {
      enter = resolve;
    });
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let paused = false;
    store = {
      ...device,
      async get<T>(key: string): Promise<T | undefined> {
        if (key === EMBEDDED_LOCK_KEY && !paused) {
          paused = true;
          enter();
          await released;
        }
        return device.get<T>(key);
      },
    };
    let firstReadyEpoch: number | undefined;
    let signature: Promise<string> | undefined;
    const second = await mount(false, {
      waitForBootstrap: false,
      onReady(wallet) {
        if (signature) return;
        firstReadyEpoch = wallet.writeEpoch;
        signature = wallet.signMessage('After bootstrap');
        void signature.catch(() => {});
      },
    });
    try {
      await act(async () => {
        await entered;
        // Keep bootstrap pending while the restored session's notification is processed.
        await new Promise((resolve) => setTimeout(resolve, 100));
      });
      expect(second.wallet().status).toBe('loading');
      expect(second.statuses.every((status) => status === 'loading')).toBe(true);
      expect(second.container.querySelector('[data-part="lock-layer"]')).toBeNull();
    } finally {
      await act(async () => release());
    }
    await vi.waitFor(() => expect(second.wallet().status).toBe('ready'));
    expect(second.wallet().activeAccount?.id).toBe(account.id);
    expect(signature).toBeDefined();
    expect(ethers.verifyMessage('After bootstrap', await signature!)).toBe(account.address);
    expect(second.wallet().writeEpoch).toBe(firstReadyEpoch);
    const ready = second.statuses.indexOf('ready');
    expect(second.statuses.slice(ready).every((status) => status === 'ready')).toBe(true);
    expect(second.statuses).not.toContain('locked');
    expect(second.statuses).not.toContain('signed-out');
  }
);

test('second_tab_starts_unlocked_and_unlock_never_locks_another_tab', async () => {
  const first = await mount();
  await act(async () => first.wallet().restoreLocalWallet(PHRASE, PIN));
  const second = await mount();
  expect(second.wallet().status).toBe('ready');
  expect(second.wallet().address).toBe(first.wallet().address);
  await act(async () => second.wallet().unlockLocalPin(PIN));
  expect(first.wallet().status).toBe('ready');
  expect(second.wallet().status).toBe('ready');
  expect(ethers.verifyMessage('Other tab', await first.wallet().signMessage('Other tab'))).toBe(
    first.wallet().address
  );
  await act(async () => {
    second.wallet().lockLocal();
    await vi.waitFor(async () => expect(await store.get('vault-kept-session')).toBeUndefined());
  });
  expect(first.wallet().status).toBe('locked');
  expect(second.wallet().status).toBe('locked');
  expect(await store.get('vault-kept-session')).toBeUndefined();
  await act(async () => second.wallet().unlockLocalPin(PIN));
  await vi.waitFor(() => expect(first.wallet().status).toBe('ready'));
  expect(
    ethers.verifyMessage('Unlocked again', await first.wallet().signMessage('Unlocked again'))
  ).toBe(first.wallet().address);
});

test('service_kept_account_shows_no_lock_screen_without_its_device_lock', async () => {
  gateway = await startGateway();
  const first = await mount(true);
  await act(async () => first.wallet().verifyEmailCode(EMAIL, EMAIL_CODE));
  const address = first.wallet().address;
  expect(first.wallet().status).toBe('ready');
  await first.close();
  const second = await mount(true);
  await vi.waitFor(() => expect(second.wallet().status).toBe('ready'));
  expect(second.wallet().address).toBe(address);
  expect(second.wallet().embeddedLock).toBeNull();
  expect(second.container.querySelector('[data-part="lock-layer"]')).toBeNull();
  await act(async () => second.wallet().setEmbeddedLock(PIN));
  await second.close();
  const third = await mount(true);
  await vi.waitFor(() => expect(third.wallet().status).toBe('ready'));
  await act(async () => third.wallet().lockEmbedded());
  expect(third.wallet().status).toBe('locked');
  expect(third.container.querySelector('[data-part="lock-layer"]')).not.toBeNull();
});
