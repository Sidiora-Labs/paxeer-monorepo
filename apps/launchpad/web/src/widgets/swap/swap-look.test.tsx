// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TokenInfo } from './swap-token-source';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const hex = (digit: string) => `0x${digit.repeat(40)}`;
const COINS: TokenInfo[] = [
  { poolAddress: hex('a'), tokenAddress: hex('1'), name: 'Alpha Coin', symbol: 'ALPHA', logo: null, price: 0.5, marketCap: 125000 },
  { poolAddress: hex('b'), tokenAddress: hex('2'), name: 'Bravo Coin', symbol: 'BRAVO', logo: null, price: null, marketCap: null },
];

const wallet = { address: undefined as `0x${string}` | undefined, isConnected: false, chainId: undefined as number | undefined };

vi.mock('./swap-token-source', async (load) => ({
  ...(await load<typeof import('./swap-token-source')>()),
  useSwapTokenList: () => ({ tokens: COINS, loading: false, hasMore: false, loadingMore: false, error: null, retry: vi.fn(), loadMore: vi.fn() }),
  useSwapTokenSearch: () => ({ tokens: [], status: 'idle', retry: vi.fn() }),
}));
vi.mock('@/core/market/operations', () => ({ useOperations: () => ({ call: vi.fn() }) }));
vi.mock('wagmi', async (load) => ({
  ...(await load<typeof import('wagmi')>()),
  useAccount: () => wallet,
  usePublicClient: () => undefined,
  useSwitchChain: () => ({ switchChainAsync: vi.fn() }),
  useWalletClient: () => ({ data: undefined }),
}));
vi.mock('@/hooks/tx/use-optimistic-receipt', () => ({
  useOptimisticReceipt: () => ({ receipt: undefined, isPending: false, state: 'idle', error: undefined, retry: vi.fn(), inspectReplacement: vi.fn() }),
}));
vi.mock('@/core/network/contracts', async (load) => {
  const read = () => ({ data: undefined, error: null, refetch: vi.fn(), isSuccess: false, isFetching: false, dataUpdatedAt: 0 });
  const write = () => ({ writeContractAsync: vi.fn(), error: null, reset: vi.fn(), isPending: false, data: undefined });
  return {
    ...(await load<typeof import('@/core/network/contracts')>()),
    useReadErc20Allowance: read,
    useReadErc20Balance: read,
    useReadErc20Decimals: read,
    useReadQuoterQuoteMultihop: read,
    useWriteRouterSwapTokenForToken: write,
    useWriteErc20Approve: write,
  };
});

const { default: SwapPanel } = await import('./swap-panel');

let mounted: { root: Root; container: HTMLDivElement } | null = null;
function render(): HTMLDivElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => { root.render(<SwapPanel />); });
  mounted = { root, container };
  return container;
}
beforeEach(() => { document.documentElement.style.setProperty('--sl-space-2', '8px'); });
afterEach(() => {
  Object.assign(wallet, { address: undefined, isConnected: false, chainId: undefined });
  if (!mounted) return;
  const { root, container } = mounted;
  act(() => { root.unmount(); });
  container.remove();
  mounted = null;
});

const classes = (node: Element | null | undefined) => (node?.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
const mainAction = (container: HTMLElement) => container.querySelector<HTMLButtonElement>('[data-swap-action]');
const fields = (container: HTMLElement) => Array.from(container.querySelectorAll<HTMLInputElement>('input[aria-label$=" amount"]')).map(input => input.closest('.sl-field')!);

describe('swap look', () => {
  it('swapCardHasAHairlineEdgeAndAHeading', () => {
    const container = render();
    const heading = container.querySelector('h1')!;
    expect(heading.textContent).toBe('Swap');
    expect(classes(heading)).toEqual(expect.arrayContaining(['text-lg', 'font-semibold']));
    expect(classes(heading)).not.toContain('font-bold');
    const card = container.querySelector('[data-swap-card]');
    expect(classes(card)).toEqual(expect.arrayContaining(['border', 'border-surface-3', 'rounded-md', 'bg-surface-1']));
    expect(classes(card).some(name => name.startsWith('shadow-') && name !== 'shadow-none')).toBe(false);
  });

  it('swapAmountRowsAreOneFieldWithACoinChip', () => {
    const container = render();
    const shells = fields(container);
    expect(shells).toHaveLength(2);
    for (const shell of shells) {
      expect(classes(shell)).toEqual(expect.arrayContaining(['sl-field', 'border', 'rounded-sm', 'bg-surface-2']));
      const input = shell.querySelector('input')!;
      expect(classes(input)).toEqual(expect.arrayContaining(['text-md', 'font-semibold', 'tabular-nums']));
      const chip = shell.querySelector('[data-coin-chip]')!;
      expect(chip.tagName).toBe('BUTTON');
      expect(classes(chip)).toEqual(expect.arrayContaining(['h-8', 'rounded-xs', 'bg-surface-3']));
      expect(chip.querySelector('[data-coin-chip-avatar]')).not.toBeNull();
      expect(chip.querySelector('svg.lucide-chevron-down')).not.toBeNull();
      expect(chip.textContent).toContain('Select coin');
    }
    // The switch sits on the seam between the two fields.
    const seam = container.querySelector('[data-swap-seam]')!;
    expect(seam.querySelector('button[aria-label="Switch tokens"]')).not.toBeNull();
    expect(seam.previousElementSibling).toBe(shells[0]);
    expect(seam.nextElementSibling).toBe(shells[1]);
  });

  it('swapMainActionIsAccentInEveryState', () => {
    const signedOut = render();
    const connect = mainAction(signedOut)!;
    expect(connect.textContent).toBe('Connect wallet');
    expect(classes(connect)).toEqual(expect.arrayContaining(['bg-accent', 'text-on-accent', 'h-10', 'rounded-sm', 'w-full']));
    expect(classes(connect)).not.toContain('bg-surface-inverse');
    expect(classes(connect)).not.toContain('opacity-60');
    act(() => { mounted!.root.unmount(); });
    mounted!.container.remove();
    mounted = null;

    Object.assign(wallet, { address: hex('9'), isConnected: true, chainId: 125 });
    const waiting = render();
    const action = mainAction(waiting)!;
    expect(action.textContent).toBe('Select a coin to pay with');
    expect(action.disabled).toBe(true);
    expect(classes(action)).toEqual(expect.arrayContaining(['bg-accent', 'text-on-accent', 'h-10', 'opacity-60']));
    expect(classes(action).filter(name => /^disabled:(opacity-40|bg-|text-text)/.test(name))).toEqual([]);
  });

  it('swapPickerRowsAre56pxWithoutRules', () => {
    const container = render();
    act(() => { container.querySelector<HTMLButtonElement>('[data-coin-chip]')!.click(); });
    const dialog = document.querySelector('dialog')!;
    expect(dialog).not.toBeNull();
    const search = dialog.querySelector<HTMLInputElement>('#swap-coin-search')!;
    expect(search.closest('.sl-field')).not.toBeNull();
    expect(classes(search)).not.toContain('border');
    const list = dialog.querySelector('[data-coin-list]')!;
    expect(list.querySelector('.sl-hairline')).toBeNull();
    const rows = Array.from(list.querySelectorAll<HTMLButtonElement>('button[data-coin-row]'));
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(classes(row)).toEqual(expect.arrayContaining(['min-h-list-row', 'rounded-sm']));
      expect(classes(row.querySelector('[data-coin-row-avatar]'))).toContain('size-9');
      expect(classes(row.querySelector('[data-coin-row-name]'))).toEqual(expect.arrayContaining(['text-base', 'font-semibold']));
      expect(classes(row.querySelector('[data-coin-row-ticker]'))).toEqual(expect.arrayContaining(['text-sm', 'text-text-muted']));
    }
    expect(rows[0].querySelector('[data-coin-row-figure]')?.textContent).toContain('$125');
    expect(rows[0].querySelector(':scope > .flex-1 [data-coin-row-figure]')).toBeNull();
  });

  it('swapDetailsAreMutedLinesUnderTheAction', async () => {
    const { SwapDetailLine } = await import('./swap-panel');
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    mounted = { root, container };
    act(() => { root.render(<div><SwapDetailLine label="Rate" value="1 ALPHA = 2 BRAVO" /></div>); });
    const line = container.querySelector('[data-swap-detail]')!;
    expect(classes(line)).toEqual(expect.arrayContaining(['flex', 'justify-between', 'text-sm']));
    expect(classes(line.firstElementChild)).toContain('text-text-muted');
    expect(line.firstElementChild?.textContent).toBe('Rate');
    expect(line.lastElementChild?.textContent).toBe('1 ALPHA = 2 BRAVO');
    // In the panel the details block follows the main action.
    act(() => { root.unmount(); });
    container.remove();
    mounted = null;
    const panel = render();
    const source = (await import('node:fs')).readFileSync((await import('node:path')).join(process.cwd(), 'src/widgets/swap/swap-panel.tsx'), 'utf8');
    expect(source.indexOf('data-swap-action')).toBeGreaterThan(0);
    expect(source.indexOf('data-swap-details')).toBeGreaterThan(source.indexOf('data-swap-action'));
    expect(mainAction(panel)).not.toBeNull();
  });
});
