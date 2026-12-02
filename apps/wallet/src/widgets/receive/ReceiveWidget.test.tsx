// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { rootNetwork } from '@/lib/networks';
import { LocaleProvider } from '@/providers/LocaleProvider';
import type { Interface } from '@/theme/interface';
import { walletAccount, type WalletStatus } from '@/wallet/WalletProvider';
import { ShellProvider } from '@/widgets/shell/ShellProvider';
import { ReceiveAddressView } from './ReceiveWidget';
import { RECEIVE_WORDS } from './wording';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const account = walletAccount('local', '0x0000000000000000000000000000000000000001', 'Savings');
let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  window.history.replaceState(null, '', '/');
});

async function renderAddress(status: WalletStatus, iface: Interface, withAccount = false) {
  await act(async () => {
    root.render(
      <LocaleProvider>
        <ShellProvider interface={iface}>
          <ReceiveAddressView
            network={rootNetwork()}
            mode="local"
            status={status}
            activeAccount={withAccount ? account : null}
          />
        </ShellProvider>
      </LocaleProvider>
    );
  });
}

async function receiveLoadingUsesSizedPlaceholdersUntilTheAccountArrives() {
  for (const iface of ['phone', 'desktop'] as const) {
    for (const status of ['loading', 'connecting', 'ready'] as const) {
      await renderAddress(status, iface);
      const region = container.querySelector('[data-receive-page="loading"]');
      expect(region?.getAttribute('aria-busy')).toBe('true');
      const skeletons = region?.querySelectorAll('span[aria-hidden="true"]');
      expect(skeletons).toHaveLength(7);
      expect(region?.querySelector(iface === 'phone' ? '.size-qr' : '.size-qr-lg')).not.toBeNull();
      expect(region?.querySelector('[data-ui="qr-card"]')).toBeNull();
      expect(container.querySelector('[role="status"]')?.getAttribute('aria-label')).toBe(
        RECEIVE_WORDS.loading
      );
      const actions = container.querySelectorAll('[data-shell-pinned] button');
      expect(actions).toHaveLength(1);
      expect(actions[0].textContent).toBe(RECEIVE_WORDS.loading);
      expect(actions[0].hasAttribute('disabled')).toBe(true);
    }
    await renderAddress('ready', iface, true);
    expect(container.querySelector('[data-receive-page="loading"]')).toBeNull();
    expect(container.querySelector('[data-ui="qr-card"] svg')).not.toBeNull();
    expect(container.textContent).toContain(account.name);
    expect(container.querySelector('[data-receive-address]')?.textContent).toContain(
      account.address.slice(0, 21)
    );
  }
}

async function receiveLockedAndSignedOutReplaceAddressActionsWithRecovery() {
  for (const iface of ['phone', 'desktop'] as const) {
    for (const status of ['locked', 'signed-out'] as const) {
      for (const withAccount of [false, true]) {
        await renderAddress(status, iface, withAccount);
        expect(container.querySelector('[data-ui="qr-card"]')).toBeNull();
        expect(container.querySelector('[data-receive-address]')).toBeNull();
        expect(container.textContent).not.toContain(account.name);
        expect(container.textContent).not.toContain(account.address);
        const locked = status === 'locked';
        expect(container.querySelector('[data-ui="notice"]')?.textContent).toBe(
          locked ? RECEIVE_WORDS.locked : RECEIVE_WORDS.signedOut
        );
        const actions = container.querySelectorAll<HTMLButtonElement>('[data-shell-pinned] button');
        expect(actions).toHaveLength(1);
        expect(actions[0].textContent).toBe(locked ? RECEIVE_WORDS.unlock : RECEIVE_WORDS.signIn);
        expect(actions[0].disabled).toBe(false);
      }
    }
  }
}

async function receiveWithoutSystemShareShowsOnlyFullWidthCopy() {
  expect(typeof navigator.share).toBe('undefined');
  for (const iface of ['phone', 'desktop'] as const) {
    await renderAddress('ready', iface, true);
    const actions = container.querySelectorAll<HTMLButtonElement>('[data-shell-pinned] button');
    expect(actions).toHaveLength(1);
    expect(actions[0].getAttribute('aria-label')).toBe('Copy address');
    expect(actions[0].disabled).toBe(false);
    expect(actions[0].parentElement?.className).toContain('w-full');
    expect(actions[0].parentElement?.className).toContain('[&>button]:flex-1');
    expect(container.querySelector('[data-ui="qr-card"] svg')).not.toBeNull();
  }
}

test(
  receiveLoadingUsesSizedPlaceholdersUntilTheAccountArrives.name,
  receiveLoadingUsesSizedPlaceholdersUntilTheAccountArrives
);
test(
  receiveLockedAndSignedOutReplaceAddressActionsWithRecovery.name,
  receiveLockedAndSignedOutReplaceAddressActionsWithRecovery
);
test(
  receiveWithoutSystemShareShowsOnlyFullWidthCopy.name,
  receiveWithoutSystemShareShowsOnlyFullWidthCopy
);
