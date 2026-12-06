// @vitest-environment jsdom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { KonstaRoot } from '@/theme/KonstaRoot';
import { portfolioFiltersRepository } from '@/platform/storage/repositories';
import type { PortfolioHolding } from './holdingTypes';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ADDRESS = '0x00000000000000000000000000000000000000cc';
const ALPHA = '0x00000000000000000000000000000000000000a1';
const BETA = '0x00000000000000000000000000000000000000b2';
const GAMMA = '0x00000000000000000000000000000000000000c3';
const holdings: PortfolioHolding[] = [
  {
    contract_address: ALPHA,
    symbol: 'ALP',
    name: 'Alpha coin',
    balance_raw: '3',
    decimals: 0,
    value_usd: '30',
  },
  {
    contract_address: BETA,
    symbol: 'BET',
    name: 'Beta coin',
    balance_raw: '4',
    decimals: 0,
    value_usd: '40',
  },
  {
    contract_address: GAMMA,
    symbol: 'GAM',
    name: 'Gamma coin',
    balance_raw: '5',
    decimals: 0,
    value_usd: '0.5',
  },
];

// The views read the shared portfolio cache; the cases supply it directly.
const portfolio = { native_balance: { balance_raw: '0' }, token_holdings: holdings };
vi.mock('@/providers/WalletProvider', () => ({
  useWalletState: () => ({ activeAccount: { address: ADDRESS } }),
  useWallet: () => ({ chainId: null }),
}));
vi.mock('@/lib/queries', () => ({
  usePortfolioQuery: () => ({
    data: portfolio,
    isPending: false,
    isError: false,
    refetch: vi.fn(),
  }),
  useBalanceQuery: () => ({ data: null, isPending: false, isError: false, refetch: vi.fn() }),
  usePaxPriceQuery: () => ({ data: { latest: 0 } }),
}));
vi.mock('./useApplyPendingSend', () => ({ useApplyPendingSend: () => undefined }));

const { ManageTokensSheet } = await import('./ManageTokensSheet');
const { PortfolioWidget } = await import('./PortfolioWidget');

let root: Root | null = null;
let client: QueryClient;
let container: HTMLDivElement;

async function render(element: ReactElement) {
  await act(async () => {
    root ??= createRoot(container);
    root.render(
      <QueryClientProvider client={client}>
        <KonstaRoot>{element}</KonstaRoot>
      </QueryClientProvider>
    );
  });
}

function sheet() {
  return container.querySelector('[data-sheet]')!;
}

async function search(value: string) {
  const input = sheet().querySelector<HTMLInputElement>('input[type="search"]')!;
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

function visibleRows() {
  return Array.from(sheet().querySelectorAll('li[data-token-id]')).map((row) =>
    row.getAttribute('data-token-id')
  );
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  portfolioFiltersRepository.update(() => ({ hideDust: false, hiddenTokens: [] }));
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  client.clear();
  container.remove();
});

describe('Manage tokens sheet', () => {
  it('search by a name prefix filters the rows', async () => {
    await render(
      <div data-sheet>
        <ManageTokensSheet />
      </div>
    );
    expect(visibleRows()).toEqual([ALPHA, BETA, GAMMA]);
    await search('be');
    expect(visibleRows()).toEqual([BETA]);
    await search('GAM');
    expect(visibleRows()).toEqual([GAMMA]);
  });

  it('a query with no match shows "No matching tokens" and hides the dust group', async () => {
    await render(
      <div data-sheet>
        <ManageTokensSheet />
      </div>
    );
    expect(sheet().querySelector('input[aria-label="Hide dust (<$1)"]')).not.toBeNull();
    await search('zzz');
    expect(sheet().textContent).toContain('No matching tokens');
    expect(sheet().querySelector('input[aria-label="Hide dust (<$1)"]')).toBeNull();
  });

  it('a switch persists through the repository and the Wallet tab list drops the token', async () => {
    await render(
      <>
        <PortfolioWidget onNavigate={() => {}} />
        <div data-sheet>
          <ManageTokensSheet />
        </div>
      </>
    );
    const tokens = () => container.querySelector('[aria-label="Tokens"]')!.textContent ?? '';
    expect(tokens()).toContain('Beta coin');
    const betaSwitch = sheet().querySelector<HTMLInputElement>('input[aria-label="Show BET"]')!;
    expect(betaSwitch.getAttribute('aria-checked')).toBe('true');
    await act(async () => betaSwitch.click());
    expect(portfolioFiltersRepository.read().hiddenTokens).toEqual([BETA]);
    expect(
      sheet().querySelector('input[aria-label="Show BET"]')!.getAttribute('aria-checked')
    ).toBe('false');
    expect(tokens()).not.toContain('Beta coin');
    expect(container.textContent).toContain('1 token hidden by filter');

    await act(async () =>
      sheet().querySelector<HTMLInputElement>('input[aria-label="Hide dust (<$1)"]')!.click()
    );
    expect(portfolioFiltersRepository.read().hideDust).toBe(true);
    expect(tokens()).not.toContain('Gamma coin');
    expect(visibleRows()).toContain(GAMMA);
    expect(container.textContent).toContain('2 tokens hidden by filter');
  });
});
