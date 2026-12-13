// @vitest-environment jsdom
import React from 'react';
import { renderToString } from 'react-dom/server';
import { expect, test } from 'vitest';
import type { V2ContractTypes } from '@kindle/sdk';
import { USDL_ADDRESS } from '@/core/network/contracts';
import * as view from './rewards-view';

type Reward = V2ContractTypes['Reward'];
const other = '0x1111111111111111111111111111111111111111';
const usdl: Reward = { rewardId: 'creator:1', programId: 'creator_fees', wallet: other, assetAddress: USDL_ADDRESS, claimableRaw: '135000', claimedRaw: '2000000', earnedRaw: '2135000', sourcePosition: null };
const empty: Reward = { ...usdl, rewardId: 'cup:1', programId: 'weekly_trading_cup', claimableRaw: '0', claimedRaw: '1000000' };
const raw: Reward = { ...usdl, rewardId: 'coin:1', assetAddress: other, claimableRaw: '42', claimedRaw: '0' };

const host = (markup: string) => { const node = document.createElement('div'); node.innerHTML = markup; return node; };
const classes = (node: Element | null | undefined) => (node?.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
const components = view as unknown as Record<string, React.ComponentType<Record<string, unknown>>>;

function rewardTotalsAreLabelOverFigure() {
  const Totals = components.RewardTotals;
  expect(Totals, 'RewardTotals is exported').toBeTypeOf('function');
  const root = host(renderToString(<Totals rewards={[usdl, empty, raw]} />));
  const pairs = Array.from(root.querySelectorAll('[data-reward-total]'));
  expect(pairs.map(pair => pair.querySelector('dt')?.textContent)).toEqual(['Claimable', 'Claimed']);
  for (const pair of pairs) {
    expect(classes(pair.querySelector('dt'))).toEqual(expect.arrayContaining(['text-xs', 'text-text-muted']));
    expect(classes(pair.querySelector('dd'))).toEqual(expect.arrayContaining(['text-lg', 'font-semibold', 'tabular-nums']));
  }
  // Totals of the USDL rewards on the page; the claimable figure is in the gain colour.
  expect(pairs[0].querySelector('dd')?.textContent).toBe('0.135 USDL');
  expect(classes(pairs[0].querySelector('dd'))).toContain('text-success');
  expect(pairs[1].querySelector('dd')?.textContent).toBe('3 USDL');
  expect(classes(pairs[1].querySelector('dd'))).not.toContain('text-success');
  expect(renderToString(<Totals rewards={[raw]} />)).toBe('');
}
test(rewardTotalsAreLabelOverFigure.name, rewardTotalsAreLabelOverFigure);

function rewardListIsOneCardWithAHeadRow() {
  const List = components.RewardList;
  expect(List, 'RewardList is exported').toBeTypeOf('function');
  const root = host(renderToString(<List><li>row</li></List>));
  const card = root.querySelector('[data-reward-list]')!;
  expect(classes(card)).toEqual(expect.arrayContaining(['rounded-md', 'border', 'border-surface-3', 'bg-surface-1']));
  const head = card.querySelector('[data-reward-head]')!;
  expect(head.getAttribute('aria-hidden')).toBe('true');
  expect(Array.from(head.children).map(cell => cell.textContent)).toEqual(['Reward', 'Claimable']);
  expect(classes(head)).toEqual(expect.arrayContaining(['text-xs', 'text-text-muted']));
  expect(classes(head)).not.toContain('uppercase');
  expect(card.querySelector('ul')?.textContent).toBe('row');
}
test(rewardListIsOneCardWithAHeadRow.name, rewardListIsOneCardWithAHeadRow);

function rewardRowStacksOnMobileWithAnAccentClaim() {
  const row = host(renderToString(<view.RewardCard reward={usdl} headingLevel={2} claimBlocked={false} onClaim={() => undefined} />));
  const article = row.querySelector('[data-reward-id]')!;
  expect(classes(article)).toEqual(expect.arrayContaining(['grid', 'sm:flex', 'min-h-list-row', 'items-center']));
  expect(classes(article)).not.toContain('sl-hairline');
  expect(classes(article.querySelector('table'))).toEqual(expect.arrayContaining(['col-span-2', 'max-sm:justify-self-end']));
  expect(classes(article.querySelector('[data-reward-avatar]'))).toContain('size-9');
  expect(classes(article.querySelector('h2'))).toEqual(expect.arrayContaining(['text-base', 'font-semibold']));
  expect(classes(article.querySelector('[data-reward-line]'))).toEqual(expect.arrayContaining(['text-sm', 'text-text-muted']));
  const claimable = article.querySelector('[data-reward-claimable]')!;
  expect(claimable.textContent).toBe('0.135 USDL');
  expect(classes(claimable)).toEqual(expect.arrayContaining(['text-base', 'font-semibold', 'text-success']));
  const claim = article.querySelector('button')!;
  expect(claim.textContent).toBe('Claim');
  expect(classes(claim)).toEqual(expect.arrayContaining(['bg-accent', 'text-on-accent', 'h-10', 'rounded-sm']));
  // Waiting (blocked): the same fill at reduced strength, never grey.
  for (const markup of [
    renderToString(<view.RewardCard reward={usdl} headingLevel={2} claimBlocked onClaim={() => undefined} />),
  ]) {
    const button = host(markup).querySelector('button')!;
    expect(button.hasAttribute('disabled')).toBe(true);
    expect(classes(button)).toEqual(expect.arrayContaining(['disabled:bg-accent', 'disabled:text-on-accent', 'disabled:opacity-60']));
    expect(classes(button)).not.toContain('disabled:bg-accent-soft-strong');
    expect(classes(button)).not.toContain('disabled:text-text-disabled');
  }
  const zero = host(renderToString(<view.RewardCard reward={empty} headingLevel={2} claimBlocked={false} onClaim={() => undefined} />));
  expect(classes(zero.querySelector('[data-reward-claimable]'))).not.toContain('text-success');
}
test(rewardRowStacksOnMobileWithAnAccentClaim.name, rewardRowStacksOnMobileWithAnAccentClaim);

function rewardsEmptyIsOneCentredMutedLine() {
  const Empty = components.RewardsEmpty;
  expect(Empty, 'RewardsEmpty is exported').toBeTypeOf('function');
  const root = host(renderToString(<Empty headingLevel={2} />));
  const line = root.querySelector('[data-rewards-empty]')!;
  expect(classes(line)).toEqual(expect.arrayContaining(['text-center', 'text-sm', 'text-text-muted']));
  expect(line.querySelector('h2')?.textContent).toBe('No rewards yet');
  expect(line.textContent).toContain('Cup prizes, creator fees and bounty payouts show up here as soon as you earn them');
  expect(root.querySelector('svg')).toBeNull();
  expect(root.querySelector('a[href="/bounties"]')?.textContent).toBe('Browse bounties');
}
test(rewardsEmptyIsOneCentredMutedLine.name, rewardsEmptyIsOneCentredMutedLine);

test('creator rows use the canonical pool for navigation and token metadata for presentation', () => {
  const pool = '0x' + '2'.repeat(40);
  const market = {pool, token: other};
  const metadata = {name: 'Lunar Pine', symbol: 'PINE', images: {logo: '/pine.png'}};
  const row = host(renderToString(<view.RewardCard reward={usdl} market={market} metadata={metadata}
    headingLevel={2} claimBlocked={false} onClaim={() => undefined}/>));
  const link = row.querySelector('h2 a');
  expect(link?.getAttribute('href')).toBe('/coin/' + pool);
  expect(link?.textContent).toContain('Lunar Pine');
  expect(link?.textContent).toContain('PINE');
  expect(row.querySelector('[data-reward-avatar] img')?.getAttribute('src')).toBe('/pine.png');
});

test('a creator row identifies the reward even when coin metadata is unavailable', () => {
  const row = host(renderToString(<view.RewardCard reward={usdl} market={{ pool: other, token: other }}
    headingLevel={2} claimBlocked={false} onClaim={() => undefined} />));
  expect(row.querySelector('[data-reward-line]')?.textContent).toContain('Creator fees');
  expect(row.querySelector('h2 a')?.textContent).toContain('0x1111');
});
