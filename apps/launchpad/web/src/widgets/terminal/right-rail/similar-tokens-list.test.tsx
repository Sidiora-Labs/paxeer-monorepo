// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { SimilarRow, SimilarState } from './similar-tokens';

const state = vi.hoisted(() => ({ current: null as unknown }));

vi.mock('./similar-tokens', async original => ({
  ...await original<typeof import('./similar-tokens')>(),
  useSimilarTokens: () => state.current,
}));

const { SimilarSortMenu, SimilarTokensList } = await import('./similar-tokens-list');

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });

let mounted: { root: Root; container: HTMLDivElement } | null = null;
function mount(node: React.ReactElement): HTMLDivElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(node));
  mounted = { root, container };
  return container;
}
afterEach(() => {
  if (!mounted) return;
  act(() => mounted!.root.unmount());
  mounted.container.remove();
  mounted = null;
});

const row: SimilarRow = {
  poolAddress: `0x${'b'.repeat(40)}`, tokenAddress: `0x${'c'.repeat(40)}`, symbol: 'DOLL', name: 'Doll coin', image: null,
  href: `/terminal/0x${'b'.repeat(40)}`, createdAtMs: null, liquidityRaw: '62000000000', volumeRaw: '5000000', mcapRaw: '28000000000',
};

/** No caption is written in capitals only (a word of two or more capital letters). */
const SHOUTED = /\b[A-Z]{2,}\b/;

function similarTokensCaptionsAreSentenceCase() {
  // The sort control names its column in words, in sentence case.
  for (const [sort, word] of [['liq', 'Liquidity'], ['vol', 'Volume'], ['mc', 'Market cap']] as const) {
    const container = mount(<SimilarSortMenu sort={sort} onChange={() => undefined} />);
    const trigger = container.querySelector('button')!;
    expect(trigger.textContent).toBe(word);
    expect(trigger.getAttribute('aria-label') ?? trigger.textContent).toContain(word);
    expect(trigger.textContent).not.toMatch(SHOUTED);
    act(() => mounted!.root.unmount());
    mounted!.container.remove();
    mounted = null;
  }

  // Each figure in a row carries its short caption in sentence case: the 280 px rail is too narrow for the words.
  state.current = { search: { state: 'ready', data: null }, rows: [row], stats: { state: 'ready', data: null }, enrichmentPending: false } as unknown as SimilarState;
  const container = mount(<SimilarTokensList poolAddress={`0x${'a'.repeat(40)}`} symbol="DOLL" sort="liq" />);
  const link = container.querySelector('li a')!;
  const captions = Array.from(link.querySelectorAll('[data-figure-unit]')).map(span => span.textContent);
  expect(captions).toEqual(['Liq.', 'Vol.', 'Mkt cap']);
  for (const caption of captions) expect(caption).not.toMatch(SHOUTED);
  for (const span of link.querySelectorAll('[data-figure-unit]')) {
    expect((span.getAttribute('class') ?? '').split(/\s+/).filter(name => /(^|:)(uppercase|tracking-.*)$/.test(name))).toEqual([]);
  }
}

describe('similar coins', () => {
  it(similarTokensCaptionsAreSentenceCase.name, similarTokensCaptionsAreSentenceCase);
});
