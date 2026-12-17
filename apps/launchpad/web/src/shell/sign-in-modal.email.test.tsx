// @vitest-environment jsdom
import React, { act } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WagmiProvider, createConfig, http } from 'wagmi';
import { injected } from 'wagmi/connectors';
import { defineChain } from 'viem';

// The deployment offers the e-mail sign-in: the flag is on and the embedded
// wallet context is present (a fake with no network behind it).
vi.mock('@/core/wagmi-config', async (importOriginal) => ({ ...(await importOriginal<object>()), embeddedWalletConfigured: true }));
vi.mock('@/core/wallet-sdk/embedded_sdk/embedded', async (importOriginal) => {
  const actual = await importOriginal<object>();
  const context = {
    wallet: {}, session: null, user: null, publicWallet: null, isLoading: false, isAuthenticated: false,
    authBusy: false, authError: null,
    signInWithEmail: async () => ({ ok: true }), signInWithOAuth: async () => undefined, signOut: async () => undefined, refresh: () => undefined,
  };
  return { ...actual, usePaxeerOptional: () => context };
});

const { default: SignInModal } = await import('./sign-in-modal');
const { WalletRuntimeProvider } = await import('@/core/wallet-sdk/runtime');
const { closeAuthModal, openAuthModal } = await import('./auth-modal-store');

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

const chain = defineChain({ id: 125, name: 'Closed local boundary', nativeCurrency: { name: 'PAX', symbol: 'PAX', decimals: 18 }, rpcUrls: { default: { http: ['http://127.0.0.1:1'] } } });
const makeConfig = () => createConfig({ chains: [chain], connectors: [injected()], transports: { 125: http('http://127.0.0.1:1', { retryCount: 0, timeout: 500 }) }, ssr: true, multiInjectedProviderDiscovery: false });
const fixtureWallet = {
  isRabby: true,
  async request({ method }: { method: string }) {
    if (method === 'eth_chainId') return '0x7d';
    if (method === 'eth_accounts') return [];
    throw Object.assign(new Error(`Unsupported method ${method}`), { code: 4200 });
  },
  on() { return this; },
  removeListener() { return this; },
};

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
const settle = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 0)); });
const before = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

afterEach(() => {
  for (const { root, container, queries } of mounted.splice(0)) { act(() => root.unmount()); container.remove(); queries.clear(); }
  act(() => closeAuthModal());
  delete (window as unknown as { ethereum?: unknown }).ethereum;
});

describe('sign-in dialog with the e-mail sign-in offered', () => {
  it('e-mail row: field and square arrow button on one 40 px row; the first provider button is the prominent one', async () => {
    mountOpen();
    await settle();
    const form = dialog().querySelector<HTMLFormElement>('form[aria-label="Email sign-in"]')!;
    expect(form).not.toBeNull();
    const row = form.querySelector<HTMLElement>('[data-slot="sign-in-email-row"]')!;
    expect(row.className).toContain('flex');
    const field = row.querySelector<HTMLElement>('[data-slot="sign-in-email-field"]')!;
    expect(field.className).toContain('h-10');
    expect(field.className).toContain('rounded-sm');
    expect(field.querySelector('input[type="email"]')).not.toBeNull();
    const submit = row.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    expect(submit.getAttribute('aria-label')).toBe('Send sign-in link');
    expect(submit.className).toContain('w-10');
    expect(submit.className).toContain('self-stretch');
    expect(submit.querySelector('svg')).not.toBeNull();
    expect(before(field, submit)).toBe(true);
    const providers = Array.from(dialog().querySelectorAll<HTMLButtonElement>('[aria-label="Social sign-in"] button'));
    expect(providers.length).toBeGreaterThan(1);
    expect(providers[0]!.getAttribute('aria-label')).toBe('Continue with Google');
    expect(providers[0]!.className).toContain('bg-surface-inverse');
    for (const provider of providers) expect(provider.className).toContain('min-h-10');
    expect(before(providers[0]!, form)).toBe(true);
  });

  it('e-mail and wallets offered: the rule with centred text sits between the e-mail sign-in and the wallet rows', async () => {
    (window as unknown as { ethereum?: unknown }).ethereum = fixtureWallet;
    mountOpen();
    await settle();
    const form = dialog().querySelector('form[aria-label="Email sign-in"]')!;
    const rule = dialog().querySelector<HTMLElement>('[data-slot="sign-in-rule"]')!;
    expect(rule).not.toBeNull();
    expect(rule.textContent).toBe('or connect a wallet');
    const wallets = dialog().querySelector('[aria-label="Wallets"]')!;
    expect(wallets.querySelectorAll('[data-slot="sign-in-wallet-row"]')).toHaveLength(1);
    expect(before(form, rule)).toBe(true);
    expect(before(rule, wallets)).toBe(true);
  });

  it('e-mail offered and no browser wallet: no rule and no empty card, the note stays', async () => {
    mountOpen();
    await settle();
    expect(dialog().querySelector('[data-slot="sign-in-rule"]')).toBeNull();
    expect(dialog().querySelector('[data-slot="sign-in-empty"]')).toBeNull();
    const note = dialog().querySelector<HTMLElement>('[data-slot="sign-in-wallet-note"]')!;
    expect(dialog().querySelector('[aria-label="Wallets"]')).toBeNull();
    expect(dialog().textContent).toContain('Already use Paxport?');
    expect(note.textContent).toBe('No browser wallet detected. Use Paxeer Wallet above.');
    expect(note.className).toContain('text-sm');
    expect(before(dialog().querySelector('form[aria-label="Email sign-in"]')!, note)).toBe(true);
  });
});
