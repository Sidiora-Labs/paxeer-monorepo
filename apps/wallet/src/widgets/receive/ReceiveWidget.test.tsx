// @vitest-environment jsdom
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { rootNetwork, virtualNetwork } from '@/lib/networks';
import { LocaleProvider } from '@/providers/LocaleProvider';
import type { Interface } from '@/theme/interface';
import { walletAccount, type WalletStatus } from '@/wallet/WalletProvider';
import { ShellProvider } from '@/widgets/shell/ShellProvider';
import { FrameContext } from '@/widgets/shell/context';
import { useShellChrome, useShellCore } from '@/widgets/shell/useShell';
import { COPY_FEEDBACK_MS } from '@/theme/motion';
import { ReceiveAddressView, ReceiveCopyLabel, ReceiveNetworkView } from './ReceiveWidget';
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
      expect(skeletons).toHaveLength(6);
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
      account.address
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

function ReceiveNetworkCase({ page }: { page: string }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const { headers } = useShellChrome();
  const { location } = useShellCore();
  const frame = location.stacks[location.tab][0];
  return (
    <FrameContext.Provider
      value={{
        id: frame.id,
        kind: 'tab-root',
        isTop: true,
        sheetId: null,
        route: frame.route,
        scrollRef,
      }}
    >
      <output data-receive-heading>{headers[frame.id]?.title}</output>
      <ReceiveNetworkView
        page={page}
        networks={[rootNetwork(), virtualNetwork(125000001, 'Garden')]}
        activeAccount={account}
        mode="local"
        status="ready"
      />
    </FrameContext.Provider>
  );
}

async function renderNetwork(page: string, iface: Interface) {
  await act(async () =>
    root.render(
      <LocaleProvider>
        <ShellProvider interface={iface}>
          <ReceiveNetworkCase page={page} />
        </ShellProvider>
      </LocaleProvider>
    )
  );
}

async function receiveUnknownChainShowsNetworkChoicesAndAnInfoNotice() {
  for (const iface of ['phone', 'desktop'] as const) {
    for (const page of ['qr/999', 'qr/no-network', 'qr/125/extra']) {
      await renderNetwork(page, iface);
      expect(container.querySelector('[data-receive-page="networks"]')).not.toBeNull();
      expect(container.querySelector('[data-ui="notice"]')?.textContent).toBe(
        RECEIVE_WORDS.networkUnavailable
      );
      expect(container.querySelector('[data-receive-heading]')?.textContent).toBe('Receive');
      expect(container.querySelector('[data-ui="qr-card"]')).toBeNull();
      expect(container.querySelector('[data-receive-address]')).toBeNull();
      expect(container.textContent).toContain('Paxeer');
      expect(container.textContent).toContain('Garden');
      const logos = container.querySelectorAll('[data-ui="token-logo"]');
      expect(logos).toHaveLength(2);
      expect(logos[0].querySelector('img')).not.toBeNull();
      expect(logos[1].querySelector('img')).toBeNull();
      expect(logos[1].textContent).toBe('GA');
    }
  }
}

async function receiveNetworkQrUsesItsNetworkNameAndArtwork() {
  for (const iface of ['phone', 'desktop'] as const) {
    for (const [chain, name, monogram] of [
      [125, 'Paxeer', null],
      [125000001, 'Garden', 'GA'],
    ] as const) {
      await renderNetwork(`qr/${chain}`, iface);
      expect(container.querySelector('[data-receive-heading]')?.textContent).toBe(
        `Receive on ${name}`
      );
      const qr = container.querySelector('[data-ui="qr-card"]');
      expect(qr?.querySelector('svg')).not.toBeNull();
      const logo = qr?.querySelector('[data-ui="token-logo"]');
      expect(logo).not.toBeNull();
      if (monogram) {
        expect(logo?.textContent).toBe(monogram);
        expect(logo?.querySelector('img')).toBeNull();
      } else {
        expect(logo?.querySelector('img')).not.toBeNull();
      }
      const address = container.querySelector('[data-receive-address] .font-mono');
      expect(address?.textContent).toBe(account.address);
      expect(address?.getAttribute('title')).toBe(account.address);
      expect(
        container.querySelector('[data-receive-page="address"]')?.classList.contains('gap-section')
      ).toBe(true);
      expect(container.querySelector('[data-receive-status]')?.getAttribute('aria-live')).toBe(
        'polite'
      );
    }
  }
}

async function receiveCopyFeedbackReservesBothLabelsAndTheCheckBox() {
  expect(COPY_FEEDBACK_MS).toBe(1200);
  for (const copied of [false, true, false]) {
    await act(async () => root.render(<ReceiveCopyLabel copied={copied} copiedLabel="Copied" />));
    const labels = container.querySelectorAll('.grid > span');
    expect(labels).toHaveLength(2);
    expect(labels[0].textContent).toBe(RECEIVE_WORDS.copyAddress);
    expect(labels[1].textContent).toBe('Copied');
    for (const label of labels) {
      expect(label.classList.contains('col-start-1')).toBe(true);
      expect(label.classList.contains('row-start-1')).toBe(true);
      expect(label.classList.contains('hidden')).toBe(false);
    }
    expect(labels[0].classList.contains('invisible')).toBe(copied);
    expect(labels[1].classList.contains('invisible')).toBe(!copied);
    const check = container.querySelector('svg');
    expect(check?.classList.contains('invisible')).toBe(!copied);
    expect(check?.classList.contains('hidden')).toBe(false);
    expect(check?.classList.contains('shrink-0')).toBe(true);
  }
}

test(
  receiveUnknownChainShowsNetworkChoicesAndAnInfoNotice.name,
  receiveUnknownChainShowsNetworkChoicesAndAnInfoNotice
);
test(
  receiveNetworkQrUsesItsNetworkNameAndArtwork.name,
  receiveNetworkQrUsesItsNetworkNameAndArtwork
);
test(
  receiveCopyFeedbackReservesBothLabelsAndTheCheckBox.name,
  receiveCopyFeedbackReservesBothLabelsAndTheCheckBox
);
