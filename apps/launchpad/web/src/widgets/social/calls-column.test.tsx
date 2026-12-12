// @vitest-environment jsdom
/**
 * The calls column on the coin page: its three feed words fit the column's desktop width without
 * scrolling, and nothing in it sticks out past the card, so the card never turns into a sideways
 * scroller with a bar along its bottom edge. Widths come from the column token, the tab row's own
 * classes and the advance widths of the shipped semibold face.
 */
import React from 'react';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { HotCalloutsPanel } from './hot-callouts-panel';

const here = dirname(fileURLToPath(import.meta.url));
const tokens = readFileSync(join(here, '../../app/tokens.css'), 'utf8');
const POOL = `0x${'a'.repeat(40)}`;

function render(): HTMLElement {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(<QueryClientProvider client={client}><HotCalloutsPanel poolAddress={POOL} initialFeed="coin" /></QueryClientProvider>);
  return host;
}

/** A length token of tokens.css in CSS px (rem at 16 px). */
function tokenPx(name: string): number {
  const match = tokens.match(new RegExp(`${name}:\\s*([0-9.]+)(rem|px);`));
  if (!match) throw new Error(`no ${name} in tokens.css`);
  return Number(match[1]) * (match[2] === 'rem' ? 16 : 1);
}

const classes = (element: Element) => (element.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);

/** A spacing utility of the element (`gap`, `ps`, `pe`, `px`, `p`) in px; 0 when it has none. */
function spacing(element: Element, ...prefixes: string[]): number {
  for (const prefix of prefixes) {
    const found = classes(element).find(name => new RegExp(`^${prefix}-[0-9.]+$`).test(name));
    if (found) return Number(found.slice(prefix.length + 1)) * tokenPx('--sl-space');
  }
  return 0;
}

/** Advance width of a line of text in the shipped Manrope semibold face, in px. */
function textWidth(text: string, px: number): number {
  const font = readFileSync(join(here, '../../../public/fonts/manrope-semibold.otf'));
  const u16 = (offset: number) => font.readUInt16BE(offset);
  const u32 = (offset: number) => font.readUInt32BE(offset);
  const table: Record<string, number> = {};
  for (let index = 0; index < u16(4); index++) table[font.toString('latin1', 12 + index * 16, 16 + index * 16)] = u32(20 + index * 16);
  const unitsPerEm = u16(table.head + 18);
  const metrics = u16(table.hhea + 34);
  let map = 0;
  for (let index = 0; index < u16(table.cmap + 2); index++) {
    if (u16(table.cmap + 4 + index * 8) === 3 && u16(table.cmap + 6 + index * 8) === 1) map = table.cmap + u32(table.cmap + 8 + index * 8);
  }
  const segments = u16(map + 6) / 2;
  const ends = map + 14, starts = ends + segments * 2 + 2, deltas = starts + segments * 2, offsets = deltas + segments * 2;
  const glyph = (code: number) => {
    for (let index = 0; index < segments; index++) {
      if (code > u16(ends + index * 2)) continue;
      const start = u16(starts + index * 2);
      if (code < start) return 0;
      const delta = u16(deltas + index * 2), offset = u16(offsets + index * 2);
      if (offset === 0) return (code + delta) & 0xffff;
      const id = u16(offsets + index * 2 + offset + (code - start) * 2);
      return id ? (id + delta) & 0xffff : 0;
    }
    return 0;
  };
  const advance = (id: number) => u16(table.hmtx + 4 * Math.min(id, metrics - 1));
  return [...text].reduce((sum, char) => sum + advance(glyph(char.codePointAt(0)!)), 0) * px / unitsPerEm;
}

test('callsTabsFitTheColumn', () => {
  const host = render();
  const list = host.querySelector('[role="tablist"]')!;
  expect(list).not.toBeNull();
  const tabs = Array.from(list.querySelectorAll('[role="tab"]'));
  expect(tabs.map(tab => tab.textContent)).toEqual(['Hot callouts', 'Latest callouts', 'This coin']);

  // The words: semibold at the row's type size, no padding of their own, the gap between them.
  const size = classes(tabs[0]).find(name => /^text-(sm|base|md|lg)$/.test(name));
  expect(size, 'the tab words carry a type size').toBeDefined();
  const fontPx = tokenPx(`--sl-text-${size!.slice(5)}`);
  expect(fontPx).toBeGreaterThanOrEqual(14);
  for (const tab of tabs) expect(tab.querySelector('.font-semibold') ?? (classes(tab).includes('font-semibold') ? tab : null)).not.toBeNull();
  const words = tabs.map(tab => textWidth(tab.textContent ?? '', fontPx) + 2 * spacing(tab, 'px'));
  const gap = spacing(list, 'gap');
  expect(gap).toBeLessThanOrEqual(20);
  const row = spacing(list, 'ps', 'px', 'p') + spacing(list, 'pe', 'px', 'p') + words.reduce((sum, width) => sum + width, 0) + gap * (tabs.length - 1);

  // The column at its desktop width (xl), inside the card's two hairline edges.
  const column = Math.min(tokenPx('--sl-callout-column-width'), 75 * tokenPx('--sl-shell-layout-space')) - 2 * tokenPx('--sl-edge-width');
  expect(row, `three words need ${row.toFixed(1)} px of a ${column} px column`).toBeLessThanOrEqual(column);

  // A narrower column scrolls the row with the fade at its edges and no scrollbar.
  expect(classes(list)).toEqual(expect.arrayContaining(['overflow-x-auto', 'scrollbar-none', 'overflow-y-hidden']));
  expect(classes(list).some(name => name.startsWith('data-[fade-end]:mask-r-from-'))).toBe(true);
  expect(classes(list).some(name => name.startsWith('data-[fade-start]:mask-l-from-'))).toBe(true);
});

test('callsCardIsNoSidewaysScroller', () => {
  const host = render();
  const section = host.querySelector('section')!;
  expect(section).not.toBeNull();
  // The card scrolls vertically, so its overflow-x computes to auto too: anything sticking out past its
  // right edge makes it scroll sideways with a bar along its bottom. Nothing in the column pulls itself
  // past its box at the inline end with a negative margin.
  const pullsOut = /^-(m|mx|me|mr)-(?!0$)[0-9.]+$|^-(m|mx|me|mr)-px$/;
  const offenders = Array.from(section.querySelectorAll('*'))
    .filter(element => classes(element).some(name => pullsOut.test(name)))
    .map(element => `${element.tagName.toLowerCase()}[role=${element.getAttribute('role')}] ${element.getAttribute('class')}`);
  expect(offenders).toEqual([]);
  // The column's own scroller of callouts scrolls up and down only.
  const panel = section.querySelector('[role="tabpanel"]')!;
  expect(classes(panel)).toEqual(expect.arrayContaining(['overflow-y-auto', 'overflow-x-hidden']));
});
