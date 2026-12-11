// @vitest-environment jsdom
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { MetadataV2Data } from '@/core/clients/metadata';

const token = '0x2790de0bd1a604b7eff8417147189e43d80cb1ab';
const metadata = {
  revision: '1',
  token: { address: token, name: 'test', symbol: 'test', logoAssetId: null },
} as unknown as MetadataV2Data;

vi.mock('next/navigation', () => ({ useParams: () => ({ tokenAddress: token }), usePathname: () => `/tokens/${token}/metadata` }));
vi.mock('wagmi', () => ({
  useAccount: () => ({ address: undefined, isConnected: false, chainId: undefined }),
  useSignMessage: () => ({ signMessageAsync: async () => '0x' }),
}));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({}) }));
vi.mock('@/hooks/market/use-token-metadata', () => ({
  useMetadataV2: () => ({ data: metadata, isPending: false, isError: false, refetch: async () => undefined }),
}));
vi.mock('@/widgets/profile/use-account-session', () => ({ useAccountSession: () => ({ session: null }) }));
vi.mock('@/widgets/profile/account-transport', () => ({ assertAccount: () => undefined }));
vi.mock('@/core/sdk-config', () => ({ metadataApiUrl: (path: string) => `http://127.0.0.1:18083${path}` }));
vi.mock('@/features/metadata-media/editor', () => ({ MetadataV2Editor: () => null }));
vi.mock('@/features/metadata-media/viewer', () => ({ CreatorMetadataMedia: () => null }));
vi.mock('@/shell/wallet-button', () => ({ default: () => <button type="button">Sign in</button> }));

async function renderPage() {
  const { default: TokenMetadataPage } = await import('./page');
  const container = document.createElement('div');
  container.innerHTML = renderToStaticMarkup(<TokenMetadataPage />);
  return container;
}

describe('coin details page for a guest', () => {
  it('r048ExplainsThatSignInConnectsTheCreatorWallet', async () => {
    const page = await renderPage();
    const prompt = Array.from(page.querySelectorAll('p')).find(node => node.textContent?.includes('Connect the creator wallet'));
    expect(prompt).toBeDefined();
    expect(prompt!.textContent).toMatch(/Sign in/);
    expect(prompt!.textContent).toMatch(/to connect it/);
    const signIn = Array.from(page.querySelectorAll('button')).find(node => node.textContent === 'Sign in');
    expect(signIn).toBeDefined();
  });

  it('r049GivesBackToCoinsAnIconUnderlineAndATouchSizedTarget', async () => {
    const page = await renderPage();
    const back = page.querySelector<HTMLAnchorElement>('a[href="/explore"]');
    expect(back?.textContent).toBe('Back to coins');
    expect(back!.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    const classes = back!.className.split(/\s+/);
    expect(classes).toEqual(expect.arrayContaining(['inline-flex', 'items-center', 'underline', 'min-h-touch-target-min']));
  });

  it('r050LabelsTheFullAddressAsTheCoinAddress', async () => {
    const page = await renderPage();
    const line = Array.from(page.querySelectorAll('p')).find(node => node.textContent?.includes(token));
    expect(line).toBeDefined();
    expect(line!.textContent).toBe(`Coin address ${token}`);
  });
});
