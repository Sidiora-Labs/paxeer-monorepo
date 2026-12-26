// @vitest-environment jsdom

import React from 'react';

import * as blockMock from 'mocks/blocks/block';
import globalCss from 'toolkit/theme/globalCss';
import { render } from 'ui/shared/layout/testWrapper';
import { beforeEach, expect, test } from 'vitest';
import { screen } from 'vitest/lib';

import RecentBlocks from './RecentBlocks';

function matchingDeclaration(element: Element, property: string, selectorEnding = ''): string {
  const declarations: Array<string> = [];
  function readRules(rules: CSSRuleList): void {
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSStyleRule) {
        const value = rule.style.getPropertyValue(property);
        if (value && rule.selectorText.endsWith(selectorEnding) && element.matches(rule.selectorText)) {
          declarations.push(value);
        }
      } else if ('cssRules' in rule) {
        readRules((rule as CSSGroupingRule).cssRules);
      }
    }
  }
  for (const sheet of Array.from(document.styleSheets)) {
    readRules(sheet.cssRules);
  }
  expect(declarations).toHaveLength(1);
  return declarations[0];
}

beforeEach(() => {
  fetchMock.resetMocks();
  fetchMock.mockResponse(JSON.stringify([ blockMock.base, blockMock.base2 ]), { headers: { 'Content-Type': 'application/json' } });
});

test('shows a dash beside a real zero for recent blocks', async() => {
  const blocks = [ { ...blockMock.base, transactions_count: null }, { ...blockMock.base2, transactions_count: 0 } ];
  fetchMock.mockResponse(JSON.stringify(blocks), { headers: { 'Content-Type': 'application/json' } });
  render(<RecentBlocks/>);
  await screen.findByText(String(blockMock.base.height));
  expect(Array.from(screen.getByRole('table').querySelectorAll('tbody td:nth-child(3)'), cell => cell.textContent)).toEqual([ '—', '0' ]);
});

test('keeps short column heads whole within the available width', async function keepsShortColumnHeadsWholeWithinTheAvailableWidth(): Promise<void> {
  render(<RecentBlocks/>);
  await screen.findByText(String(blockMock.base.height));
  const region = screen.getByRole('table').closest('[role="region"]') as HTMLElement;
  const headers = Array.from(region.querySelectorAll('th'));
  const table = region.querySelector('table')!;

  expect(headers.map(header => header.textContent)).toEqual([ 'Block', 'Age', 'Txn', 'Gas used' ]);
  for (const header of headers) {
    const style = window.getComputedStyle(header);
    expect(style.whiteSpace).toBe('nowrap');
    expect(style.wordBreak).toBe('normal');
    expect(style.overflowWrap).toBe('normal');
  }
  expect(window.getComputedStyle(table).tableLayout).toBe('auto');
  expect(window.getComputedStyle(table).minWidth).toBe('calc(var(--chakra-spacing-100) + var(--chakra-spacing-20))');
  expect(window.getComputedStyle(table).width).toBe('100%');
  expect(region.querySelectorAll('tbody tr')).toHaveLength(2);
  expect(region.querySelector('tbody tr')?.textContent).toContain(blockMock.base.transactions_count.toLocaleString());
});

test('keeps the scrollable region focusable and the first column sticky', async function keepsRegionFocusAndFirstColumnPosition(): Promise<void> {
  render(<RecentBlocks/>);
  await screen.findByText(String(blockMock.base.height));
  const region = screen.getByRole('table').closest('[role="region"]') as HTMLElement;

  region.focus();
  expect(document.activeElement).toBe(region);
  expect(region.tabIndex).toBe(0);
  expect(region.getAttribute('aria-label')).toBe('Recent blocks');
  expect(window.getComputedStyle(region).overflowX).toBe('auto');
  for (const firstCell of region.querySelectorAll('th:first-child, td:first-child')) {
    expect(window.getComputedStyle(firstCell).position).toBe('sticky');
    expect(window.getComputedStyle(firstCell).left).toBe('var(--chakra-spacing-0)');
  }
  expect(region.querySelector('a')?.getAttribute('href')).toContain(`/block/${ blockMock.base.height }`);
});

test('keeps body cells free of vertical padding', async function keepsBodyCellsFreeOfVerticalPadding(): Promise<void> {
  render(<RecentBlocks/>);
  await screen.findByText(String(blockMock.base.height));
  const table = screen.getByRole('table');

  for (const cell of table.querySelectorAll('tbody td')) {
    expect(window.getComputedStyle(cell).paddingBlock).toBe('var(--chakra-spacing-0)');
    expect(matchingDeclaration(cell, 'padding-inline')).toBe('var(--chakra-spacing-2)');
  }
  expect(matchingDeclaration(table.querySelector('tbody td:first-child')!, 'padding-left', ':first-of-type')).toBe('var(--chakra-spacing-4)');
  expect(matchingDeclaration(table.querySelector('tbody td:last-child')!, 'padding-right', ':last-of-type')).toBe('var(--chakra-spacing-4)');
  expect(matchingDeclaration(table.querySelector('thead')!, 'height')).toBe('46px');
});

test('keeps block links intrinsic above the touch widths', async function keepsBlockLinksIntrinsicAboveTheTouchWidths(): Promise<void> {
  render(<RecentBlocks/>);
  await screen.findByText(String(blockMock.base.height));
  const links = screen.getByRole('table').querySelectorAll('tbody a');

  expect(links).toHaveLength(2);
  for (const link of links) {
    const style = window.getComputedStyle(link);
    expect(style.minHeight).toBe('');
    expect(style.minWidth).toBe('0');
    expect(style.marginBlock).toBe('calc(var(--chakra-border-widths-1) / -2)');
  }
  const selector = Object.keys(globalCss!).find((key) => key.startsWith(':where(a[href], button,'))!;
  expect(globalCss![selector]).toEqual({
    '@media (max-width: 834px)': {
      minBlockSize: 'var(--chakra-sizes-touch-target) !important',
      minInlineSize: 'var(--chakra-sizes-touch-target) !important',
    },
  });
});

test('keeps the section heading above the all blocks link', function keepsTheSectionHeadingAboveTheAllBlocksLink(): void {
  render(<RecentBlocks/>);
  const heading = screen.getByRole('heading', { name: 'Recent blocks', level: 2 });
  const link = screen.getByRole('link', { name: 'View all' });
  const section = heading.parentElement!;
  const line = link.parentElement!;
  const style = window.getComputedStyle(line);

  expect(line.parentElement).toBe(section);
  expect(Array.from(section.children).slice(0, 2)).toEqual([ heading, line ]);
  expect(Array.from(line.children)).toEqual([ link ]);
  expect(style.display).toBe('flex');
  expect(style.justifyContent).toBe('flex-end');
  expect(style.marginBottom).toBe('var(--chakra-spacing-2)');
  expect(window.getComputedStyle(heading).marginBottom).toBe('var(--chakra-spacing-2)');
  expect(window.getComputedStyle(heading).textTransform).toBe('uppercase');
  expect(window.getComputedStyle(link).flexShrink).toBe('0');
  expect(window.getComputedStyle(link).whiteSpace).toBe('nowrap');
  expect(window.getComputedStyle(link).minHeight).toBe('');
  expect(link.getAttribute('href')).toBe('/blocks');
  expect(heading.closest('section')?.getAttribute('aria-labelledby')).toBe(heading.id);
});
