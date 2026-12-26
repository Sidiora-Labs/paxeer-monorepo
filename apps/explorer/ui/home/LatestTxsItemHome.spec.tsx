// @vitest-environment jsdom

import React from 'react';

import { ADDRESS_REGISTRY } from 'lib/address/registry';
import { watchlistName } from 'mocks/address/tag';
import * as txMock from 'mocks/txs/tx';
import { render } from 'ui/shared/layout/testWrapper';
import { expect, it, vi } from 'vitest';

import LatestTxsItem from './LatestTxsItem';

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());

it('lets both home address labels shrink while keeping the full names and fee', () => {
  const tx = {
    ...txMock.base,
    status: null,
    from: { ...txMock.base.from, hash: '0x0000000000000000000000000000000000001020', watchlist_names: [ watchlistName ] },
    to: { ...txMock.base.from, hash: '0x0000000000000000000000000000000000001015', is_contract: true },
  };
  const { container } = render(<LatestTxsItem home tx={ tx }/>);
  const parties = container.querySelector('[data-label="tx-parties"]')!;
  const names = parties.querySelectorAll('[data-entity-content]');
  const rules = Array.from(document.styleSheets).flatMap((sheet) => Array.from(sheet.cssRules))
    .filter((rule): rule is CSSStyleRule => rule instanceof CSSStyleRule &&
      Array.from(parties.classList).some((name) => rule.selectorText.startsWith(`.${ name } `)));

  expect(Array.from(names, (name) => name.textContent)).toEqual([ 'Paxeer Xtrades Price Feed', 'Paxeer Xtrades Exchange' ]);
  names.forEach((name) => {
    const entity = name.closest('[data-entity]')!;
    const containerRule = rules.find((rule) => entity.matches(rule.selectorText));
    const contentRule = rules.find((rule) => name.matches(rule.selectorText));
    expect(containerRule?.style.getPropertyValue('min-width')).toMatch(/^0(px)?$/);
    expect(contentRule?.style.getPropertyValue('overflow')).toBe('hidden');
    expect(contentRule?.style.getPropertyValue('text-overflow')).toBe('ellipsis');
  });
  expect(container.querySelector('[data-label="tx-value"]')?.textContent).toContain('Fee');
  expect(container.textContent).toContain('Pending');
  expect(container.textContent).toContain(watchlistName.display_name);
});

it.each([
  ADDRESS_REGISTRY.find(entry => entry.name === 'Paxeer Xtrades Exchange')!,
  ADDRESS_REGISTRY.reduce((longest, entry) => entry.name.length > longest.name.length ? entry : longest),
])('reserves a whole fee column beside the truncated $name badge', ({ address, name }) => {
  const party = { ...txMock.base.from, hash: address, is_contract: false, name: null };
  const tx = { ...txMock.base, from: party, to: party, fee: { ...txMock.base.fee, value: '123450000000000000' } };
  const { container } = render(<LatestTxsItem home tx={ tx }/>);
  const row = container.querySelector('[data-latest-tx]')!;
  const labels = row.querySelectorAll('[data-label="tx-parties"] [data-entity-content]');
  expect(labels).toHaveLength(2);
  for (const label of labels) {
    expect(label.getAttribute('title')).toBe(name);
    expect(label.textContent).toBe(name);
    expect(getComputedStyle(label).textOverflow).toBe('ellipsis');
    expect(getComputedStyle(label).overflow).toBe('hidden');
  }
  expect(getComputedStyle(row).gridTemplateColumns).toMatch(/minmax\(0, 1fr\) max-content$/);
  expect(row.querySelector('[data-label="tx-value"]')?.textContent).toContain('Fee 0.12345');
});
