// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { WalletContextValue } from '@/wallet/WalletProvider';
import { custodyChoiceRepository } from '@/platform/storage/repositories';
import { signInDraftRepository } from '@/components/onboarding/sign-in-state';
import { ShellWidget } from './ShellWidget';

type EntryWallet = Pick<
  WalletContextValue,
  | 'status'
  | 'mode'
  | 'embeddedLock'
  | 'hasLocalWallet'
  | 'localState'
  | 'embeddedAvailable'
  | 'localAvailable'
  | 'injected'
  | 'busy'
  | 'error'
  | 'configError'
>;

const state = vi.hoisted(() => ({ wallet: {} as EntryWallet }));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/wallet/WalletProvider', () => ({
  useWallet: () => state.wallet,
  useWalletState: () => ({
    activeAccount: state.wallet.status === 'ready'
      ? { address: '0x1111111111111111111111111111111111111111', name: 'Account 1' }
      : null,
  }),
}));
vi.mock('./ShellServices', () => ({ ShellServices: () => null }));
vi.mock('./InterfaceGate', () => ({ InterfaceGate: () => null }));
vi.mock('./ShellSessionHosts', () => ({ ShellSessionHosts: () => null }));
vi.mock('./routeRegistry', () => ({}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  custodyChoiceRepository.remove();
  signInDraftRepository.remove();
  window.history.replaceState(null, '', '/wallet/');
  state.wallet = {
    status: 'signed-out',
    mode: null,
    embeddedLock: null,
    hasLocalWallet: false,
    localState: {
      hasWallet: false,
      accounts: [],
      activeId: null,
      address: null,
      kind: null,
      hasPasskey: false,
      locked: true,
      waitSeconds: 0,
    },
    embeddedAvailable: true,
    localAvailable: true,
    injected: [],
    busy: false,
    error: null,
    configError: null,
  };
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  custodyChoiceRepository.remove();
  signInDraftRepository.remove();
});

async function render() {
  await act(async () => root.render(<ShellWidget />));
}

test('opens email sign-in for a signed-out embedded choice without a device wallet', async () => {
  custodyChoiceRepository.write('embedded');
  await render();
  expect(container.querySelector('h1')?.textContent).toBe('Sign in to Paxeer');
  expect(container.querySelector('input[type="email"]')).not.toBeNull();
  expect(container.querySelector('[data-view="welcome"]')).toBeNull();

  const back = container.querySelector<HTMLButtonElement>('button[aria-label="Back"]');
  expect(back).not.toBeNull();
  await act(async () => back!.click());
  expect(container.querySelector('h1')?.textContent).toBe('Paxeer Wallet');
  expect(custodyChoiceRepository.read()).toBe('embedded');
});

test('opens the welcome for a fresh profile', async () => {
  await render();
  expect(container.querySelector('h1')?.textContent).toBe('Paxeer Wallet');
  expect(container.querySelector('input[type="email"]')).toBeNull();
});

test('keeps the email choice after logout clears session records and on a new launch', async () => {
  custodyChoiceRepository.write('embedded');
  state.wallet = { ...state.wallet, status: 'ready', mode: 'embedded' };
  await render();
  const notNow = Array.from(container.querySelectorAll('button')).find(
    (button) => button.textContent?.trim() === 'Not now'
  );
  expect(notNow).toBeDefined();
  await act(async () => notNow!.click());

  state.wallet = { ...state.wallet, status: 'signed-out', mode: null, busy: true };
  await render();
  expect(container.querySelector('h1')?.textContent).toBe('Sign in to Paxeer');

  custodyChoiceRepository.remove();
  state.wallet = { ...state.wallet, busy: false };
  await render();
  expect(custodyChoiceRepository.read()).toBe('embedded');
  expect(container.querySelector('h1')?.textContent).toBe('Sign in to Paxeer');

  await act(async () => root.unmount());
  window.history.replaceState(null, '', '/wallet/');
  root = createRoot(container);
  await render();
  expect(container.querySelector('h1')?.textContent).toBe('Sign in to Paxeer');
  expect(container.querySelector('input[type="email"]')).not.toBeNull();
});

test.each(['local', 'injected'] as const)('keeps the welcome for the %s custody choice', async (choice) => {
  custodyChoiceRepository.write(choice);
  await render();
  expect(container.querySelector('h1')?.textContent).toBe('Paxeer Wallet');
  expect(container.querySelector('input[type="email"]')).toBeNull();
});

test.each([
  { hasLocalWallet: true, hasWallet: false },
  { hasLocalWallet: false, hasWallet: true },
  { hasLocalWallet: true, hasWallet: true },
])('keeps device-wallet access when either wallet flag is set: %j', async ({ hasLocalWallet, hasWallet }) => {
  custodyChoiceRepository.write('embedded');
  state.wallet = {
    ...state.wallet,
    hasLocalWallet,
    localState: { ...state.wallet.localState, hasWallet },
  };
  await render();
  expect(container.querySelector('h1')?.textContent).toBe('Paxeer Wallet');
  expect(container.querySelector('input[type="email"]')).toBeNull();
  expect(container.querySelector('button[aria-label="Unlock the wallet on this device"]')).not.toBeNull();
});
