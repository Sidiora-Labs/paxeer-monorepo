// @vitest-environment jsdom
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test } from 'vitest';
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
