// @vitest-environment jsdom
import React, { act } from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { ActivityEvent } from './activity-transport';
import { ActivityRow } from './activity-row';

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

let mounted: { root: Root; container: HTMLDivElement } | null = null;
afterEach(() => {
  if (!mounted) return;
  act(() => mounted!.root.unmount());
  mounted.container.remove();
  mounted = null;
});

const token = '0x00000000000000000000000000000000000000c8';
const pool = '0x00000000000000000000000000000000000000b7';
const event: ActivityEvent = {
  id: 'e1', kind: 'send', source: 'transfer', tokenAddress: token, tokenName: 'Kindle Coin', tokenSymbol: 'KNDL', tokenIcon: null,
  decimals: 18, amountRaw: -242_380n * 10n ** 18n, value: { unit: 'usd', value: 1234 }, txHash: `0x${'ab'.repeat(32)}`,
  occurredAt: Date.parse('2026-12-01T00:00:00Z'), poolAddress: pool,
};
const identity = { name: 'Kindle Coin', symbol: 'KNDL', logo: null, decimals: 18, poolAddress: pool };

function classes(element: Element | null | undefined): string[] {
  return (element?.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
}

function token_(name: string): string {
  const css = readFileSync(join(process.cwd(), 'src/app/tokens.css'), 'utf8');
  return new RegExp(`${name}:\\s*([^;]+);`).exec(css)?.[1].trim() ?? '';
}

/** The sizes the position rows beside the activity rows use (positions-open-closed.tsx). */
function positionRowSizes() {
  const source = readFileSync(join(process.cwd(), 'src/widgets/profile/positions-open-closed.tsx'), 'utf8');
  expect(source).toContain('[overflow-wrap:anywhere] text-base font-semibold text-text');
  expect(source).toContain('items-baseline gap-x-2 text-sm text-text-muted');
  expect(source).toContain('tabular-nums font-semibold text-num-md');
  expect(source).toContain('min-h-list-row');
  expect(token_('--sl-text-base')).toBe('14px');
  expect(token_('--sl-text-sm')).toBe('13px');
  expect(token_('--sl-text-num-md')).toBe('14px');
  expect(token_('--sl-list-row')).toBe('3.5rem');
  expect(token_('--sl-table-row-comfortable')).toBe(token_('--sl-list-row'));
}

function activityRowsMatchPositionRows() {
  positionRowSizes();
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  mounted = { root, container };
  act(() => root.render(<table><tbody><ActivityRow event={event} identity={identity} now={Date.parse('2026-12-02T00:00:00Z')} /></tbody></table>));

  // 56 px rows, separated by space: no rule on the row or its cells.
  const row = container.querySelector('tr')!;
  expect(classes(row)).toContain('h-table-row-comfortable');
  for (const element of [row, ...row.querySelectorAll('*')]) {
    expect(classes(element).filter(name => /^(border(-[a-z]+)?|divide-.*|sl-hairline)$/.test(name) && name !== 'border-0')).toEqual([]);
  }

  const phone = row.querySelector('[data-activity-phone]')!;
  const wide = Array.from(row.querySelectorAll('td')).filter(cell => cell !== phone && classes(cell).includes('@[40rem]:sm:table-cell'));
  expect(wide).toHaveLength(4);
  const [coinCell, actionCell, amountCell, timeCell] = wide;

  for (const scope of [coinCell, phone]) {
    // Title: 14 px semibold over a 13 px muted line.
    const title = Array.from(scope.querySelectorAll('span')).find(span => span.textContent === 'Kindle Coin' && span.children.length === 0)!;
    expect(classes(title)).toEqual(expect.arrayContaining(['text-base', 'font-semibold', 'text-text']));
    const subtitle = Array.from(scope.querySelectorAll('span')).find(span => span.textContent === 'KNDL' && span.children.length === 0 && !span.hasAttribute('data-activity-unit'))!;
    expect(classes(subtitle)).toEqual(expect.arrayContaining(['text-sm', 'text-text-muted']));
    expect(classes(subtitle)).not.toContain('text-text-faint');
  }

  // Figure: 14 px semibold, right-aligned, over a 13 px muted line.
  expect(classes(amountCell)).toContain('text-right');
  const figures = [amountCell.firstElementChild, phone.querySelector('[data-activity-amount]')!.parentElement];
  for (const figure of figures) {
    expect(classes(figure)).toEqual(expect.arrayContaining(['text-num-md', 'font-semibold', 'tabular-nums', 'text-danger']));
    expect(classes(figure)).not.toContain('font-bold');
    const value = figure!.nextElementSibling;
    expect(value?.textContent).toBe('$1.23K');
    expect(classes(value)).toEqual(expect.arrayContaining(['text-sm', 'text-text-muted']));
    expect(classes(value)).not.toContain('text-text-faint');
  }
  expect(classes(phone.querySelector('[data-activity-amount]')!.parentElement!.parentElement)).toContain('text-right');

  // Everything the row had stays: coin links, action mark, time, explorer link.
  expect(coinCell.querySelector(`a[href*="${pool}"]`)).not.toBeNull();
  expect(phone.querySelector(`a[href*="${pool}"]`)).not.toBeNull();
  expect(actionCell.textContent).toBe('Send');
  expect(phone.textContent).toContain('Send');
  expect(timeCell.querySelector('time')?.textContent).toBe('1d ago');
  expect(amountCell.textContent).toContain('-242.38K KNDL');
  expect(row.querySelector('a[target="_blank"][aria-label^="View transaction"]')).not.toBeNull();
}

describe('activity row', () => {
  it(activityRowsMatchPositionRows.name, activityRowsMatchPositionRows);
});

it('matches only the wallet token leg at the emitting pool and keeps the sell fee in input units', async () => {
  const { encodeAbiParameters, encodeEventTopics, padHex, parseAbi } = await import('viem');
  const { matchingSwap } = await import('./activity-receipt');
  const { CORE_DEPLOYMENT } = await import('@/core/network/deployment');
  const abi = parseAbi(['event Swap(bytes32 indexed poolId,address indexed sender,bool isBuy,uint256 amountIn,uint256 amountOut,uint256 fee,uint256 price,uint256 timestamp,uint256 blockNumber)']);
  const topics = encodeEventTopics({ abi, eventName: 'Swap', args: { poolId: padHex(pool), sender: token } });
  const data = encodeAbiParameters(abi[0].inputs.slice(2), [false, 100n, 80n, 2n, 1n, 123n, 1n]);
  const logs = [{ address: CORE_DEPLOYMENT.eventEmitter, topics, data }] as unknown as import('viem').Log[];
  expect(matchingSwap(logs, token, pool, -100n)).toEqual({ isBuy: false, tokens: 100n, usdl: 80n, fee: 2n, timestamp: 123n });
  expect(matchingSwap(logs, token, pool, 100n)).toBeNull();
  expect(matchingSwap(logs, token, token, -100n)).toBeNull();
  expect(matchingSwap([], token, pool, -100n)).toBeNull();
});
