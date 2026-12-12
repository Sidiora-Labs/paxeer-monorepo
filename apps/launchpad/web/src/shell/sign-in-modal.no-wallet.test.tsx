// @vitest-environment jsdom
import React, { act } from 'react';
import { afterEach, beforeAll, expect, test } from 'vitest';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WagmiProvider, createConfig, http } from 'wagmi';
import { injected } from 'wagmi/connectors';
import { defineChain } from 'viem';
import { WalletRuntimeProvider } from '@/core/wallet-sdk/runtime';
import SignInModal from './sign-in-modal';
import * as layout from './sign-in-layout';
import { closeAuthModal, openAuthModal } from './auth-modal-store';

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

// Real modal, real wagmi with the generic injected connector and a closed local RPC port; no
// browser wallet on window, so the connect step has nothing to press and shows the no-wallet card.
const chain = defineChain({ id: 125, name: 'Closed local boundary', nativeCurrency: { name: 'PAX', symbol: 'PAX', decimals: 18 }, rpcUrls: { default: { http: ['http://127.0.0.1:1'] } } });
const makeConfig = () => createConfig({ chains: [chain], connectors: [injected()], transports: { 125: http('http://127.0.0.1:1', { retryCount: 0, timeout: 500 }) }, ssr: true, multiInjectedProviderDiscovery: false });
const mounted: Array<{ root: Root; container: HTMLElement; queries: QueryClient }> = [];

afterEach(() => {
  for (const { root, container, queries } of mounted.splice(0)) { act(() => root.unmount()); container.remove(); queries.clear(); }
  act(() => closeAuthModal());
});

async function noWalletCardHasNoDeadEndLink() {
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
  await act(async () => { for (let i = 0; i < 5; i++) await new Promise(resolve => setTimeout(resolve, 0)); });

  const card = document.body.querySelector<HTMLElement>('[role="dialog"] [data-slot="sign-in-empty"]');
  expect(card).not.toBeNull();
  expect(card!.querySelector('[data-slot="sign-in-empty-title"]')?.textContent).toBe('No wallet found in this browser');
  // No link out of the card: the product has no page about getting a wallet.
  expect(card!.querySelectorAll('a')).toHaveLength(0);
  expect(card!.querySelector('[data-slot="sign-in-get-wallet"]')).toBeNull();
  expect(card!.textContent).not.toContain('How to get a wallet');
  // One sentence carries the instruction: what to install or where to open the site.
  const sentences = Array.from(card!.querySelectorAll('p')).filter(node => !node.querySelector('[data-slot="sign-in-empty-title"]'));
  expect(sentences.map(node => node.textContent)).toEqual(["Install one or open this page in your wallet's browser"]);
  // The constant that held the help address is gone.
  expect(Object.keys(layout)).not.toContain('WALLET_HELP_HREF');
}
test(noWalletCardHasNoDeadEndLink.name, noWalletCardHasNoDeadEndLink);
