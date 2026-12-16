// @vitest-environment jsdom

import React from 'react';

import { render, routerState } from 'ui/shared/layout/testWrapper';
import { afterEach, expect, it, vi } from 'vitest';

import RoutedTabs from './RoutedTabs';

vi.mock('next/router', async() => (await import('ui/shared/layout/testWrapper')).nextRouterModule());

afterEach(() => {
  vi.restoreAllMocks();
});

it('reveals the deep-linked entity tab and scrolls only the strip when the route changes', () => {
  const tabs = [
    { id: 'txs', title: 'Transactions', component: null },
    { id: 'contract', title: 'Contract', subTabs: [ 'contract_abi' ], component: null },
  ];
  routerState.query = { tab: 'contract_abi' };
  const scroll = vi.spyOn(window, 'scrollTo');
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function(this: HTMLElement) {
    const tab = this.dataset.tab;
    if (!tab) {
      return new DOMRect(16, 500, 358, 30);
    }
    const left = (tab === 'txs' ? 16 : 340) - (this.parentElement?.scrollLeft ?? 0);
    return new DOMRect(left, 500, 100, 30);
  });

  const { container, rerender } = render(<RoutedTabs tabs={ tabs } displayMode="entity"/>);
  const list = container.querySelector('[role="tablist"]');
  expect(list?.scrollLeft).toBe(66);

  routerState.query = { tab: 'txs' };
  // The mock router has no context subscription, so supply a new array to the memoized component.
  rerender(<RoutedTabs tabs={ [ ...tabs ] } displayMode="entity"/>);
  expect(list?.scrollLeft).toBe(0);
  expect(scroll).not.toHaveBeenCalled();
});
