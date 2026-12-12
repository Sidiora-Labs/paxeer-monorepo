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

/** What follows the ticker in its row: the age, or its placeholder. */
function afterTicker(doc: Document) {
  const ticker = [...doc.querySelectorAll('span')].find(span => span.textContent === '$PAXE');
  expect(ticker).toBeTruthy();
  return [...ticker!.parentElement!.children].filter(element => element !== ticker);
}

const emptyFigures = { mcapRaw: null, percentChange: null, createdAt: null } as const;
const realFigures = { mcapRaw: '143000000000', percentChange: 12.345, createdAt: 1_700_000_000 } as const;

test('coinCardOmitsEmptyFiguresWhenAsked', () => {
  // Both variants draw the age after the ticker and the change at the end of the market cap row.
  for (const variant of ['grid', 'screener'] as const) {
    const empty = cardDoc({ variant, ...emptyFigures, emptyFigures: 'omit' });
    expect(afterTicker(empty)).toEqual([]);
    expect(empty.querySelector('[aria-label="No change yet"]')).toBeNull();
    expect(empty.body.innerHTML).toContain('$PAXE');
    // The market cap value keeps its own dash.
    expect([...empty.querySelectorAll('span[data-numeric]')].map(value => value.textContent)).toEqual(['—']);

    const real = cardDoc({ variant, ...realFigures, emptyFigures: 'omit' });
    const age = afterTicker(real);
    expect(age).toHaveLength(1);
    expect(age[0].tagName).toBe('TIME');
    expect(age[0].textContent).not.toBe('—');
    expect(real.querySelector('[aria-label="No change yet"]')).toBeNull();
    expect(real.body.textContent).toContain('+12.3%');
    // A figure that exists is drawn as without the option.
    expect(real.body.innerHTML).toBe(cardDoc({ variant, ...realFigures }).body.innerHTML);
  }
});

test('coinCardKeepsPlaceholdersByDefault', () => {
  for (const variant of ['grid', 'screener'] as const) {
    for (const doc of [cardDoc({ variant, ...emptyFigures }), cardDoc({ variant, ...emptyFigures, emptyFigures: 'placeholder' })]) {
      const age = afterTicker(doc);
      expect(age).toHaveLength(1);
      expect(age[0].tagName).toBe('SPAN');
      expect(age[0].textContent).toBe('—');
      expect(doc.querySelectorAll('[aria-label="No change yet"]')).toHaveLength(1);
    }
    expect(cardDoc({ variant, ...emptyFigures, emptyFigures: 'placeholder' }).body.innerHTML)
      .toBe(cardDoc({ variant, ...emptyFigures }).body.innerHTML);
  }
});
