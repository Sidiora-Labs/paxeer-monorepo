// @vitest-environment jsdom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KonstaRoot } from '@/theme/KonstaRoot';
import { Toaster } from '@/components/ui/toaster';
import { TokenList } from './TokenList';
import { HeroBalance } from './HeroBalance';
import { setBalanceMasked, toggleBalanceMask } from './balanceMask';
import { compactFigure } from '@/components/ui/amount';
import { ActionBand } from './ActionBand';
import type { PortfolioHolding } from './holdingTypes';
import { TokenTable, sortTokenRows } from './TokenTable';
import { buildTokenRows } from './tokenRows';
import { PortfolioTokenLogo } from './PortfolioTokenLogo';
import { TOKENS } from '@/lib/constants';

/** The figure the total shows: the fitted text without the kit's hidden measuring copy. */
function shownTotal(root: ParentNode): string {
  const figure = root.querySelector('h1 [data-role="total"]');
  if (!figure) throw new Error('no fitted total');
  return figure.textContent ?? '';
}

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TOKEN = '0x00000000000000000000000000000000000000aa';
const ACCOUNT = '0x00000000000000000000000000000000000000bb';
const HOLDINGS: PortfolioHolding[] = [
  {
    contract_address: TOKEN,
    symbol: 'ROWT',
    name: 'Row token',
    balance_raw: '25',
    decimals: 0,
    value_usd: '50',
    price_usd: '2',
  },
];

let root: Root | null = null;
let container: HTMLDivElement;

async function render(element: ReactElement) {
  await act(async () => {
    root ??= createRoot(container);
    root.render(
      <KonstaRoot>
        {element}
        <Toaster />
      </KonstaRoot>
    );
  });
}

function press(row: Element) {
  row.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
}

function sheetButton(label: string) {
  return Array.from(document.body.querySelectorAll('button')).find(
    (item) => item.textContent?.trim() === label
  );
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  setBalanceMasked(false);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  container.remove();
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Wallet tab token list', () => {
  it('lists PAX first with the unit price as the second right line', async () => {
    await render(
      <TokenList
        address={ACCOUNT}
        nativeBalance="1.5"
        nativeValueUsd={3}
        paxPrice={2}
        holdings={HOLDINGS}
      />
    );
    const rows = container.querySelectorAll('[aria-label="Tokens"] li[data-token-id]');
    expect(Array.from(rows).map((row) => row.getAttribute('data-token-id'))).toEqual([
      'pax',
      TOKEN,
    ]);
    expect(rows[0].textContent).toContain('Paxeer');
    expect(rows[0].textContent).toContain('1.5 PAX');
    expect(rows[1].textContent).toContain('25 ROWT');
    expect(rows[1].textContent).toContain('$50.00');
    expect(rows[1].textContent).toContain('$2.00');
  });

  it('a 500 ms press opens the row actions and copy shows a check for 1200 ms', async () => {
    vi.useFakeTimers();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const onHideToken = vi.fn();
    await render(
      <TokenList
        address={ACCOUNT}
        nativeBalance="1.5"
        nativeValueUsd={3}
        paxPrice={2}
        holdings={HOLDINGS}
        onHideToken={onHideToken}
      />
    );
    const row = container.querySelector(`li[data-token-id="${TOKEN}"]`)!;
    await act(async () => {
      press(row);
      vi.advanceTimersByTime(499);
    });
    expect(sheetButton('View details')).toBeUndefined();
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(sheetButton('View details')).toBeDefined();
    expect(sheetButton('Copy contract address')).toBeDefined();
    expect(sheetButton('Hide token')).toBeDefined();
    await act(async () => {
      sheetButton('Copy contract address')!.click();
    });
    await act(async () => {
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledWith(TOKEN);
    expect(document.querySelector('[role="status"][aria-live="polite"]')?.textContent).toBe(
      'Copied'
    );
    expect(sheetButton('Copy contract address')?.innerHTML).toContain('/wallet/ui_icons/check.svg');
    expect(document.querySelector('[data-ui="toast"]')).toBeNull();
    await act(async () => vi.advanceTimersByTime(1199));
    expect(document.querySelector('[role="status"][aria-live="polite"]')?.textContent).toBe(
      'Copied'
    );
    await act(async () => vi.advanceTimersByTime(1));
    expect(document.querySelector('[role="status"][aria-live="polite"]')?.textContent).toBe('');
    expect(sheetButton('Copy contract address')?.innerHTML).toContain('/wallet/ui_icons/copy.svg');
  });

  it('the PAX row offers the account address copy and no hide action', async () => {
    vi.useFakeTimers();
    await render(
      <TokenList
        address={ACCOUNT}
        nativeBalance="1.5"
        nativeValueUsd={3}
        paxPrice={2}
        holdings={HOLDINGS}
      />
    );
    await act(async () => {
      press(container.querySelector('li[data-token-id="pax"]')!);
      vi.advanceTimersByTime(500);
    });
    expect(sheetButton('Copy address')).toBeDefined();
    expect(sheetButton('Hide token')).toBeUndefined();
  });

  it('hide token from the row actions hides that address', async () => {
    vi.useFakeTimers();
    const onHideToken = vi.fn();
    await render(
      <TokenList
        nativeBalance="1"
        nativeValueUsd={1}
        paxPrice={1}
        holdings={HOLDINGS}
        onHideToken={onHideToken}
      />
    );
    await act(async () => {
      container
        .querySelector(`li[data-token-id="${TOKEN}"]`)!
        .dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    });
    await act(async () => {
      sheetButton('Hide token')!.click();
    });
    expect(onHideToken).toHaveBeenCalledWith(TOKEN);
  });

  it('a short tap opens token detail', async () => {
    const onTokenDetail = vi.fn();
    await render(
      <TokenList
        nativeBalance="1"
        nativeValueUsd={1}
        paxPrice={1}
        holdings={HOLDINGS}
        onTokenDetail={onTokenDetail}
      />
    );
    await act(async () => {
      container.querySelector<HTMLButtonElement>(`li[data-token-id="${TOKEN}"] button`)!.click();
    });
    expect(onTokenDetail).toHaveBeenCalledWith(TOKEN, 'ROWT');
  });

  it('the eye toggle masks the total and keeps the mask across a remount', async () => {
    const hero = (
      <HeroBalance
        totalUsd={1234.5}
        loading={false}
        paxPrice={2}
        dailyPnlUsd="3"
        dailyPnlPercent="1.5"
      />
    );
    await render(hero);
    expect(shownTotal(container)).toBe('$1,234.50');
    await act(async () => toggleBalanceMask());
    expect(shownTotal(container)).toBe('••••••');
    expect(container.textContent).toContain('PAX ••••');
    await act(async () => root?.unmount());
    root = null;
    await render(hero);
    expect(shownTotal(container)).toBe('••••••');
    await render(
      <TokenList nativeBalance="1" nativeValueUsd={1} paxPrice={1} holdings={HOLDINGS} masked />
    );
    expect(container.querySelector(`li[data-token-id="${TOKEN}"]`)?.textContent).not.toContain(
      '$50.00'
    );
    await act(async () => toggleBalanceMask());
  });
});

describe('compact step of the fitted total', () => {
  it('groups digits and keeps three integer digits before the suffix', () => {
    expect(compactFigure('$999,990,000,000,000.00')).toBe('$999.99T');
    expect(compactFigure('$12,345,678.90')).toBe('$12.35M');
    expect(compactFigure('$999,995.00')).toBe('$1M');
  });

  it('takes the exponent form beyond 999.99T', () => {
    expect(compactFigure('$12,345,679,000,000,000,000.00')).toBe('$1.23e19');
    expect(compactFigure('$1,000,000,000,000,000.00')).toBe('$1e15');
  });

  it('keeps a value below a thousand as it is', () => {
    expect(compactFigure('$999.99')).toBe('$999.99');
    expect(compactFigure('••••••')).toBe('••••••');
  });
});

describe('home action marks', () => {
  const actions = ['receive', 'send', 'swap', 'bridge'].map((id) => ({
    id,
    label: id,
    icon: null,
    onPress: () => {},
  }));

  it('the marked band carries one stable mark per action', async () => {
    await render(<ActionBand actions={actions} label="Actions" mark="home-action" />);
    const marks = [...container.querySelectorAll('button[data-role]')].map((b) =>
      b.getAttribute('data-role')
    );
    expect(marks).toEqual([
      'home-action-receive',
      'home-action-send',
      'home-action-swap',
      'home-action-bridge',
    ]);
  });

  it('an unmarked band carries no action marks', async () => {
    await render(<ActionBand actions={actions} label="Actions" />);
    expect(container.querySelectorAll('button[data-role]')).toHaveLength(0);
  });
});

describe('home row data', () => {
  it('empty account: desktop table shows only the native row with price', async () => {
    const rows = buildTokenRows({
      nativeBalance: '0',
      nativeValueUsd: 0,
      paxPrice: 2,
      holdings: [],
    });
    await render(<TokenTable rows={rows} masked={false} filterActive={false} onOpen={() => {}} />);
    expect(container.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(container.querySelector('tbody')?.textContent).toContain('PAX');
    expect(container.querySelector('tbody')?.textContent).toContain('$2.00');
    expect(container.querySelector('tbody')?.textContent).toContain('$0.00');
    expect(container.querySelector('tbody')?.textContent).toContain('0');
    expect(container.textContent).not.toContain('No tokens yet');
    expect(container.querySelector('button[aria-label="Sort by 24h"]')).toBeNull();
  });

  it('sort by change orders rows, nulls last', async () => {
    const rows = buildTokenRows({
      nativeBalance: '1',
      nativeValueUsd: 2,
      paxPrice: 2,
      nativeChangePercent: 25,
      holdings: [
        { ...HOLDINGS[0], price_usd: '3', price_usd_24h: '2' },
        { ...HOLDINGS[0], contract_address: ACCOUNT, price_usd: '1', price_usd_24h: '2' },
        { ...HOLDINGS[0], contract_address: 'unpriced', price_usd: null },
      ],
    });
    expect(sortTokenRows(rows, 'change', true).map((row) => row.changePercent)).toEqual([
      50,
      25,
      -50,
      null,
    ]);
    expect(sortTokenRows(rows, 'change', false).map((row) => row.changePercent)).toEqual([
      -50,
      25,
      50,
      null,
    ]);
    await render(<TokenTable rows={rows} masked={false} filterActive={false} onOpen={() => {}} />);
    await act(async () =>
      container.querySelector<HTMLButtonElement>('button[aria-label="Sort by 24h"]')!.click()
    );
    expect(
      [...container.querySelectorAll('tbody tr')].map((row) => row.getAttribute('data-token-id'))
    ).toEqual([TOKEN, 'pax', ACCOUNT, 'unpriced']);
    expect(container.querySelector('th[aria-sort="descending"]')?.textContent).toContain('24h');
  });

  it('decimals unknown: no raw number and value is unavailable', async () => {
    const holdings = [
      { ...HOLDINGS[0], decimals: 0, decimals_known: false, balance_raw: '1000000000000000000' },
    ];
    const rows = buildTokenRows({ nativeBalance: '0', nativeValueUsd: 0, paxPrice: 2, holdings });
    expect(rows[1]).toMatchObject({
      amount: 'Amount unavailable',
      amountNumber: null,
      value: null,
      valueUsd: null,
    });
    await render(
      <TokenList nativeBalance="0" nativeValueUsd={0} paxPrice={2} holdings={holdings} />
    );
    const token = container.querySelector(`li[data-token-id="${TOKEN}"]`)!;
    expect(token.textContent).toContain('Amount unavailable');
    expect(token.textContent).not.toContain('1000000000000000000');
    expect(token.querySelector('[data-role="row-value"]')?.textContent).toBe('—');
  });

  it('row logo: bundled icon for a known address, disc after image errors and across remount', async () => {
    const known = TOKENS.USDC.address!;
    await render(<PortfolioTokenLogo token={{ address: known }} symbol="USDC" />);
    expect(container.querySelector('img')?.getAttribute('src')).toBe('/wallet/tokens/USDC.png');
    const unknown = '0x0000000000000000000000000000000000000999';
    await render(<PortfolioTokenLogo key="unknown" token={{ address: unknown }} symbol="ROWT" />);
    expect(container.querySelector('img')?.getAttribute('src')).toBe(
      `/wallet/api/token-icon/${unknown}/`
    );
    await act(async () => container.querySelector('img')!.dispatchEvent(new Event('error')));
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('[data-ui="token-monogram"]')?.textContent).toBe('R');
    await render(<PortfolioTokenLogo key="remount" token={{ address: unknown }} symbol="ROWT" />);
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain('R');
  });

  it('PAX price error: total —, no $0.00; unpriced holding exclusion note', async () => {
    await render(
      <HeroBalance
        totalUsd={null}
        loading={false}
        paxPrice={null}
        priceUnavailable
        dailyPnlUsd={null}
        dailyPnlPercent={null}
        unpricedTokens={1}
      />
    );
    expect(shownTotal(container)).toBe('—');
    expect(container.textContent).not.toContain('$0.00');
    expect(container.textContent).toContain('Price unavailable');
    expect(container.textContent).toContain('Try again');
    expect(container.textContent).toContain('Excludes 1 tokens without a price');
  });

  it('daily change shows positive, negative, and unsigned neutral zero', async () => {
    await render(
      <HeroBalance
        totalUsd={100}
        loading={false}
        paxPrice={2}
        dailyPnlUsd="12.34"
        dailyPnlPercent="1.2"
      />
    );
    expect(container.querySelector('p.text-pax-success')?.textContent).toContain('+$12.34 (+1.2%)');
    await render(
      <HeroBalance
        totalUsd={100}
        loading={false}
        paxPrice={2}
        dailyPnlUsd="-12.34"
        dailyPnlPercent="-1.2"
      />
    );
    expect(container.querySelector('p.text-pax-danger')?.textContent).toContain('−$12.34 (−1.2%)');
    await render(
      <HeroBalance
        totalUsd={100}
        loading={false}
        paxPrice={2}
        dailyPnlUsd="0"
        dailyPnlPercent="0"
      />
    );
    const change = container.querySelector('p[aria-label^="Today"]')!;
    expect(change.textContent).toBe('$0.00Today');
    expect(change.className).toContain('text-pax-secondary');
  });
});
