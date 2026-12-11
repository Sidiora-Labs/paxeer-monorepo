// @vitest-environment jsdom
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
import { formatPercent } from '@/utils/format';
import { CoinCard } from './coin-card';

function footerCells(markup: string) {
  const doc = new DOMParser().parseFromString(markup, 'text/html');
  return [...doc.querySelectorAll('dl > div')].map(cell => ({
    dt: cell.querySelector('dt')!.className.split(/\s+/),
    dd: cell.querySelector('dd')!.className.split(/\s+/),
  }));
}

const alignment = (classes: string[]) => classes.find(name => /^text-(left|right|center|start|end)$/.test(name)) ?? 'start';

test('previewFooterValuesAlignWithLabels', () => {
  const markup = renderToStaticMarkup(
    <CoinCard
      image={null}
      name="Paxe"
      symbol="PAXE"
      mcapRaw={null}
      percentChange={null}
      createdAt={null}
      href="/create"
      footerStats={[
        { label: 'Rewards to', value: 'Holders' },
        { label: 'Paired with', value: 'USDL' },
        { label: 'Rules', value: 'Standard' },
        { label: 'Holders', value: null },
      ]}
    />,
  );
  const cells = footerCells(markup);
  expect(cells).toHaveLength(4);
  for (const cell of cells) {
    expect(alignment(cell.dd)).toBe(alignment(cell.dt));
    expect(['start', 'text-left', 'text-start']).toContain(alignment(cell.dd));
  }
});

function cardDoc(props: Partial<React.ComponentProps<typeof CoinCard>> = {}) {
  return new DOMParser().parseFromString(
    renderToStaticMarkup(
      <CoinCard
        image={null}
        name="Paxe"
        symbol="PAXE"
        mcapRaw="143000000000"
        percentChange={12.345}
        createdAt={null}
        href="/coin/paxe"
        footerStats={[
          { label: 'Volume 24h', value: '$1.2K' },
          { label: 'Holders', value: null },
        ]}
        {...props}
      />,
    ),
    'text/html',
  );
}

function quiet(element: Element) {
  const names = element.className.split(/\s+/);
  expect(names).not.toContain('uppercase');
  expect(names.filter(name => /^tracking-/.test(name))).toEqual([]);
  expect(names).not.toContain('font-semibold');
  expect(names).not.toContain('text-text-faint');
  expect(names).toContain('text-text-muted');
}

test('coinCardLabelsAreSentenceCase', () => {
  const grid = cardDoc();
  const marketCap = [...grid.querySelectorAll('span')].find(span => span.textContent === 'Market cap');
  expect(marketCap).toBeTruthy();
  quiet(marketCap!);
  const gridLabels = [...grid.querySelectorAll('dt')];
  expect(gridLabels.map(label => label.textContent)).toEqual(['Volume 24h', 'Holders']);
  gridLabels.forEach(quiet);

  const screener = cardDoc({ variant: 'screener' });
  const screenerLabels = [...screener.querySelectorAll('dt')];
  expect(screenerLabels.map(label => label.textContent)).toEqual(['Volume 24h', 'Holders']);
  screenerLabels.forEach(label => {
    const names = [...label.className.split(/\s+/), ...label.closest('dl')!.className.split(/\s+/)];
    expect(names).not.toContain('uppercase');
    expect(names.filter(name => /^tracking-/.test(name))).toEqual([]);
    expect(label.className.split(/\s+/)).toContain('text-text-muted');
  });
});

test('coinCardChangeUsesTheListPrecision', () => {
  for (const variant of ['grid', 'screener'] as const) {
    for (const [value, shown] of [[12.345, '+12.3%'], [-3.21, '-3.2%'], [0.04, '+0.0%']] as const) {
      const text = cardDoc({ variant, percentChange: value }).body.textContent ?? '';
      // The explore table shows a change through formatPercent with one decimal.
      expect(text).toContain(formatPercent(value, { decimals: 1 }));
      expect(text).toContain(shown);
      expect(text).not.toContain(formatPercent(value, { decimals: 2 }));
    }
  }
});
