import { createElement, type ReactElement } from 'react';
import { describe, expect, it } from 'vitest';
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { LiveDirectoryEntry } from './use-live-directory';

process.env.NEXT_PUBLIC_LIVESTREAM_API_URL = 'http://127.0.0.1:9';
const card = await import('./stream-card');
const row = await import('./ranked-row');

const pool = (n: number) => `0x${String(n).repeat(40)}`;
const wallet = (n: number) => `0x${String(n).repeat(39)}f`;

function entry(n: number, overrides: Partial<LiveDirectoryEntry> = {}): LiveDirectoryEntry {
  return {
    stream: { id: `1111111${n}-1111-4111-8111-11111111111${n}`, poolAddress: pool(n), creatorWallet: wallet(n), title: `Broadcast ${n}`, playbackUrl: null, status: 'live', isLive: true, viewerCount: 40 - n },
    poolAddress: pool(n), creatorWallet: wallet(n), tokenAddress: null, name: `Coin ${n}`, symbol: `C${n}`, imageUrl: `https://cdn.example.net/coin${n}.png`,
    thumbnailUrl: `https://thumbs.example.net/${n}.png`, viewerCount: 40 - n, viewerQuality: 'verified', mcapRaw: '9230000000', mcapQuality: 'verified', metadata: null,
    ...overrides,
  } as unknown as LiveDirectoryEntry;
}

function dom(node: ReactElement): DocumentFragment {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return JSDOM.fragment(renderToStaticMarkup(createElement(QueryClientProvider, { client }, node)));
}

const classes = (element: Element | null) => [...(element?.classList ?? [])];
const tile = (value: LiveDirectoryEntry) => dom(createElement(card.StreamCard, { entry: value, creatorLabel: 'alice', layout: 'tile' }));

describe('live stream cards in a section row', () => {
  it('streamTileCardIsAPictureWithOverlays', () => {
    const root = tile(entry(1));
    const link = root.querySelector('a')!;
    expect(link.getAttribute('aria-label')).toBe('Broadcast 1, Coin 1, live, 39 viewers');
    const picture = link.querySelector('[data-stream-picture]')!;
    expect(picture).not.toBeNull();
    for (const name of ['aspect-video', 'rounded-sm', 'overflow-hidden']) expect(classes(picture)).toContain(name);
    const tag = picture.querySelector('[data-live-tag]')!;
    for (const name of ['absolute', 'left-2', 'top-2', 'bg-accent', 'text-on-accent']) expect(classes(tag)).toContain(name);
    const mcap = picture.querySelector('[data-live-mcap]')!;
    expect(mcap.textContent).toContain('$9.23K');
    for (const name of ['absolute', 'right-2', 'top-2', 'bg-media-overlay']) expect(classes(mcap)).toContain(name);
    const viewers = picture.querySelector('[data-live-viewers]')!;
    expect(viewers.textContent).toBe('39 viewers');
    for (const name of ['absolute', 'bottom-2', 'left-2', 'text-sm', 'font-semibold', 'text-on-media']) expect(classes(viewers)).toContain(name);
    // A soft dark wash under the count keeps it legible over any picture.
    const wash = picture.querySelector('[data-stream-wash]')!;
    for (const name of ['bg-linear-to-t', 'from-media-overlay', 'to-transparent']) expect(classes(wash)).toContain(name);
    // Nothing under the picture, and no chart drawn over it.
    expect(link.querySelectorAll('p')).toHaveLength(0);
    expect(link.textContent).not.toContain('Coin 1');
    expect(link.textContent).not.toContain('alice');
    expect(link.querySelector('svg')).toBeNull();
    expect([...link.children]).toEqual([picture]);
  });

  it('streamTileCardLeavesOutUnservedFigures', () => {
    const link = tile(entry(2, { mcapRaw: null, mcapQuality: 'unavailable', viewerCount: null, viewerQuality: 'unavailable' } as Partial<LiveDirectoryEntry>)).querySelector('a')!;
    expect(link.querySelector('[data-live-mcap]')).toBeNull();
    expect(link.querySelector('[data-live-viewers]')).toBeNull();
    expect(link.querySelector('[data-stream-wash]')).toBeNull();
    expect(link.textContent).not.toContain('\u2014');
    expect(link.querySelector('[data-live-tag]')).not.toBeNull();
  });

  it('rankedRowHasAHeadingRowAndFourPictureCards', () => {
    const entries = [1, 2, 3, 4, 5, 6].map(n => entry(n));
    const root = dom(createElement(row.RankedRow, { sort: 'viewers', entries, creatorLabel: (w: string) => w.slice(2, 10) }));
    const heading = root.querySelector('h2')!;
    expect(heading.textContent).toBe('Most viewers');
    for (const name of ['text-lg', 'font-semibold']) expect(classes(heading)).toContain(name);
    expect(classes(heading)).not.toContain('font-bold');
    const showAll = [...root.querySelectorAll('a')].find(link => link.getAttribute('href') === '/live/all?sort=viewers')!;
    expect(showAll.textContent).toContain('Show all');
    expect(showAll.querySelector('svg')).not.toBeNull();
    const list = root.querySelector('ol')!;
    for (const name of ['flex', 'gap-4', 'overflow-x-auto', 'snap-x', 'md:grid', 'md:grid-cols-4', 'md:overflow-visible']) expect(classes(list)).toContain(name);
    const items = [...list.children];
    expect(items).toHaveLength(4);
    for (const item of items) {
      expect(classes(item)).not.toContain('hidden');
      for (const name of ['w-5/12', 'shrink-0', 'snap-start', 'md:w-auto']) expect(classes(item)).toContain(name);
      expect(item.querySelector('[data-stream-picture]')).not.toBeNull();
      expect(item.querySelectorAll('p')).toHaveLength(0);
    }
  });
});
