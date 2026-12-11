// @vitest-environment jsdom
import React, { act } from 'react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WagmiProvider, createConfig, http } from 'wagmi';
import { injected } from 'wagmi/connectors';
import { defineChain } from 'viem';
import { WalletRuntimeProvider } from '@/core/wallet-sdk/runtime';
import SignInModal, { NO_BROWSER_WALLET_NOTE_WALLET_ONLY } from './sign-in-modal';
import { closeAuthModal, openAuthModal } from './auth-modal-store';

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

// Real modal, real wagmi with the app's generic injected connector and a closed
// local RPC port; the browser wallet is a small EIP-1193 object on window.
const chain = defineChain({ id: 125, name: 'Closed local boundary', nativeCurrency: { name: 'PAX', symbol: 'PAX', decimals: 18 }, rpcUrls: { default: { http: ['http://127.0.0.1:1'] } } });
const makeConfig = () => createConfig({ chains: [chain], connectors: [injected()], transports: { 125: http('http://127.0.0.1:1', { retryCount: 0, timeout: 500 }) }, ssr: true, multiInjectedProviderDiscovery: false });
const ACCOUNT = '0x1111111111111111111111111111111111111111';

class FixtureWallet {
  readonly isRabby = true;
  constructor(private readonly chainHex = '0x7d') {}
  async request({ method }: { method: string }): Promise<unknown> {
    switch (method) {
      case 'eth_chainId': return this.chainHex;
      case 'eth_accounts':
      case 'eth_requestAccounts': return [ACCOUNT];
      case 'wallet_requestPermissions': return [{ parentCapability: 'eth_accounts', caveats: [{ type: 'restrictReturnedAccounts', value: [ACCOUNT] }] }];
      default: throw Object.assign(new Error(`Unsupported method ${method}`), { code: 4200 });
    }
  }
  on() { return this; }
  removeListener() { return this; }
}

type EthereumWindow = { ethereum?: unknown };
const mounted: Array<{ root: Root; container: HTMLElement; queries: QueryClient }> = [];

function mountOpen() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  act(() => {
    openAuthModal();
    root.render(
      <WagmiProvider config={makeConfig()}>
        <QueryClientProvider client={queries}>
          <WalletRuntimeProvider><SignInModal /></WalletRuntimeProvider>
        </QueryClientProvider>
      </WagmiProvider>
    );
  });
  mounted.push({ root, container, queries });
}

const dialog = () => document.body.querySelector<HTMLElement>('[role="dialog"]')!;
const slot = (name: string) => dialog().querySelector<HTMLElement>(`[data-slot="${name}"]`);
const settle = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 0)); });
const before = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

afterEach(() => {
  for (const { root, container, queries } of mounted.splice(0)) { act(() => root.unmount()); container.remove(); queries.clear(); }
  act(() => closeAuthModal());
  delete (window as unknown as EthereumWindow).ethereum;
  document.cookie.split(';').forEach(cookie => { document.cookie = `${cookie.split('=')[0]!.trim()}=; expires=Thu, 01 Jan 1970 00:00:00 GMT`; });
  try { localStorage.clear(); } catch { /* storage optional */ }
});

describe('sign-in dialog layout', () => {
  it('header: the mark in a tinted tile, the centred title and subtitle replace the frame title row', async () => {
    mountOpen();
    await settle();
    const header = slot('sign-in-header');
    expect(header).not.toBeNull();
    const tile = header!.querySelector<HTMLElement>('[data-slot="sign-in-mark"]');
    expect(tile).not.toBeNull();
    expect(tile!.className).toContain('size-12');
    expect(tile!.className).toContain('bg-accent-soft');
    expect(tile!.querySelector('img')).not.toBeNull();
    const title = header!.querySelector<HTMLElement>('[data-slot="sign-in-title"]')!;
    expect(title.textContent).toBe('Sign in');
    expect(title.className).toContain('text-center');
    expect(title.className).toContain('font-bold');
    const subtitle = header!.querySelector<HTMLElement>('[data-slot="sign-in-subtitle"]')!;
    expect(subtitle.textContent).toBe('Connect a wallet to sign in');
    expect(before(tile!, title)).toBe(true);
    expect(before(title, subtitle)).toBe(true);
    // The frame's own heading stays as the accessible name and the opening focus, hidden from view.
    const name = document.getElementById(dialog().getAttribute('aria-labelledby')!)!;
    expect(name.tagName).toBe('H2');
    expect(name.textContent).toBe('Sign in');
    expect(name.className).toContain('sr-only');
    expect(document.activeElement).toBe(name);
    // The close button stays, before the header in reading order.
    const close = dialog().querySelector<HTMLButtonElement>('button[aria-label="Close sign-in"]')!;
    expect(close).not.toBeNull();
    expect(before(close, header!)).toBe(true);
  });

  it('nothing to press: one card with the no-wallet title, the explanation and a get-a-wallet row; the mobile note under it', async () => {
    mountOpen();
    await settle();
    const card = slot('sign-in-empty');
    expect(card).not.toBeNull();
    expect(card!.className).toContain('border-surface-3');
    expect(card!.className).toContain('rounded-sm');
    expect(card!.querySelector('svg')).not.toBeNull();
    expect(card!.querySelector('[data-slot="sign-in-empty-title"]')?.textContent).toBe('No wallet found in this browser');
    expect(card!.textContent).toContain(NO_BROWSER_WALLET_NOTE_WALLET_ONLY);
    const links = Array.from(card!.querySelectorAll<HTMLAnchorElement>('a[data-slot="sign-in-get-wallet"]'));
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) {
      expect(link.target).toBe('_blank');
      expect(link.rel.split(' ')).toEqual(expect.arrayContaining(['noopener', 'noreferrer']));
      expect(link.className).toContain('w-full');
    }
    expect(links[0]!.textContent).toContain('How to get a wallet');
    const mobile = slot('sign-in-mobile-note')!;
    expect(mobile.textContent).toBe('Mobile wallets are not supported yet. Use a browser wallet');
    expect(mobile.className).toContain('text-xs');
    expect(before(card!, mobile)).toBe(true);
    expect(dialog().querySelectorAll('[aria-label="Wallets"] button')).toHaveLength(0);
    expect(slot('sign-in-rule')).toBeNull();
  });

  it('wallet found: a 50 px row with a 28 px mark, the name and a badge pill at the right; no empty card', async () => {
    (window as unknown as EthereumWindow).ethereum = new FixtureWallet();
    mountOpen();
    await settle();
    expect(slot('sign-in-empty')).toBeNull();
    const rows = Array.from(dialog().querySelectorAll<HTMLButtonElement>('[aria-label="Wallets"] [data-slot="sign-in-wallet-row"]'));
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.className).toContain('min-h-12.5');
    expect(row.className).toContain('border-surface-3');
    expect(row.className).toContain('rounded-sm');
    expect(row.firstElementChild!.className).toContain('size-7');
    const name = row.querySelector<HTMLElement>('[data-slot="sign-in-wallet-name"]')!;
    expect(name.textContent).toBe('Rabby');
    const badge = row.querySelector<HTMLElement>('[data-slot="sign-in-wallet-badge"]')!;
    expect(badge.textContent).toBe('Detected');
    expect(badge.className).toContain('rounded-pill');
    expect(before(name, badge)).toBe(true);
    expect(slot('sign-in-mobile-note')).not.toBeNull();
  });

  it('sign step: the same header, the connected row at 50 px and the accent main action at 40 px', async () => {
    (window as unknown as EthereumWindow).ethereum = new FixtureWallet();
    mountOpen();
    await settle();
    await act(async () => { dialog().querySelector<HTMLButtonElement>('[data-slot="sign-in-wallet-row"]')!.click(); });
    await settle();
    expect(slot('sign-in-title')!.textContent).toBe('Sign in with your wallet');
    expect(slot('sign-in-subtitle')!.textContent).toBe('Sign one free message to log in. It is not a transaction');
    const connected = slot('sign-in-connected')!;
    expect(connected.className).toContain('min-h-12.5');
    expect(connected.textContent).toContain('Rabby');
    const action = slot('sign-in-main-action')!;
    expect(action.textContent).toContain('Sign in with Rabby');
    expect(action.className).toContain('bg-accent');
    expect(action.className).toContain('text-on-accent');
    expect(action.className).toContain('min-h-10');
    expect(before(connected, action)).toBe(true);
  });

  it('network step: the error notice sits directly under the header and the switch action is the accent main action', async () => {
    (window as unknown as EthereumWindow).ethereum = new FixtureWallet('0x1');
    mountOpen();
    await settle();
    await act(async () => { dialog().querySelector<HTMLButtonElement>('[data-slot="sign-in-wallet-row"]')!.click(); });
    await settle();
    const header = slot('sign-in-header')!;
    expect(slot('sign-in-title')!.textContent).toBe('Switch network');
    const notices = slot('sign-in-notices')!;
    expect(header.nextElementSibling).toBe(notices);
    expect(notices.textContent).toContain('Your wallet is on another network. Switch to Paxeer to continue');
    expect(notices.querySelector('[role="alert"]')).not.toBeNull();
    const action = slot('sign-in-main-action')!;
    expect(action.textContent).toContain('Switch to Paxeer');
    expect(action.className).toContain('bg-accent');
    expect(action.className).toContain('min-h-10');
    expect(slot('sign-in-connected')).not.toBeNull();
  });
});
