// @vitest-environment jsdom
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { formatPercent } from '@/utils/format';
import { CoinCard } from './global-search-strip';

function cardText(change24h: number | null): string {
  const view = document.createElement('div');
  view.innerHTML = renderToStaticMarkup(
    <CoinCard id="card" active={false} onSelect={() => undefined} coin={{ poolAddress: '0x00000000000000000000000000000000000000b7', name: 'Moon Cat', symbol: 'MCAT', marketCap: '12500000000000000000000', change24h }} />,
  );
  view.querySelectorAll('.sr-only').forEach(node => node.remove());
  return view.textContent ?? '';
}

test('paletteCardsUseTheListPrecision', () => {
  // The tables show a change with one decimal ("+4.6%"); the palette's cards read the same.
  expect(cardText(4.567)).toContain(`${formatPercent(4.567, 1)}24h`);
  expect(cardText(4.567)).toContain('+4.6%');
  expect(cardText(4.567)).not.toContain('+4.57%');
  expect(cardText(0)).toContain('+0.0%');
  expect(cardText(0)).not.toContain('+0.00%');
  expect(cardText(-12.345)).toContain('-12.3%');
});
