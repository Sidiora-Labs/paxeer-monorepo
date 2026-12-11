import { createElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { queryKeys } from '@/core/query-keys';
import type { LiveDirectoryData, LiveDirectoryEntry } from '@/widgets/live/use-live-directory';

let sortParam: string | null = null;
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(sortParam === null ? '' : `sort=${sortParam}`),
  useRouter: () => ({ replace: () => undefined, push: () => undefined, prefetch: () => undefined }),
  usePathname: () => '/live/all',
}));

// No request is made while rendering to static markup; the origin is a closed loopback port all the same.
process.env.NEXT_PUBLIC_LIVESTREAM_API_URL = 'http://127.0.0.1:9';
const live = await import('./index');
const liveAll = await import('./all');

const now = new Date().toISOString();
const pool = (n: number) => `0x${String(n).repeat(40)}`;
const wallet = (n: number) => `0x${String(n).repeat(39)}f`;

function entry(n: number, viewerCount: number): LiveDirectoryEntry {
  return {
    stream: { id: `1111111${n}-1111-4111-8111-11111111111${n}`, poolAddress: pool(n), creatorWallet: wallet(n), title: `Broadcast ${n}`, playbackUrl: null, status: 'live', isLive: true, viewerCount },
    poolAddress: pool(n), creatorWallet: wallet(n), tokenAddress: null, name: `Coin ${n}`, symbol: `C${n}`, imageUrl: null, thumbnailUrl: null,
    viewerCount, viewerQuality: 'verified', mcapRaw: null, mcapQuality: 'unavailable', metadata: null,
  } as unknown as LiveDirectoryEntry;
}

function directoryData(entries: LiveDirectoryEntry[]): LiveDirectoryData {
  return { entries, fetchedAt: now, pages: 1, truncated: false, nextCursor: null, sources: { stats: { state: 'ready' }, identity: { state: 'ready' }, metadata: { state: 'ready' } } } as unknown as LiveDirectoryData;
}

function render(node: ReactElement, data?: LiveDirectoryData): string {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  if (data) client.setQueryData(queryKeys.liveDirectory(), data);
  return renderToStaticMarkup(createElement(QueryClientProvider, { client }, node));
}

const emptyLive = () => render(createElement(live.default), directoryData([]));
const emptyLiveAll = (sort: string | null = null) => { sortParam = sort; return render(createElement(liveAll.default), directoryData([])); };

interface Element { tag: string; className: string; attrs: string; text: string; ancestors: Element[] }

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);

/** A small walk over static markup: each element with its ancestors and the text directly inside it. */
function elements(markup: string): Element[] {
  const out: Element[] = [];
  const stack: Element[] = [];
  const token = /<(\/?)([a-zA-Z0-9-]+)([^>]*?)(\/?)>|([^<]+)/g;
  for (let match = token.exec(markup); match; match = token.exec(markup)) {
    const [, closing, tag, attrs, selfClosing, text] = match;
    if (text !== undefined) { for (const open of stack) open.text += text; continue; }
    if (closing) { while (stack.length > 0 && stack.pop()!.tag !== tag) { /* unwind */ } continue; }
    const className = (/\sclass="([^"]*)"/.exec(attrs)?.[1] ?? '').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
    const element: Element = { tag, className, attrs, text: '', ancestors: [...stack] };
    out.push(element);
    if (!selfClosing && !VOID.has(tag)) stack.push(element);
  }
  return out;
}

const classes = (element: Element) => element.className.split(/\s+/).filter(Boolean);
const background = (element: Element) => classes(element).find(name => /^bg-surface-\d$/.test(name));
const createAction = (markup: string) => elements(markup).find(element => element.tag === 'a' && /href="\/create"/.test(element.attrs) && element.text.trim() === 'Create coin');

describe('live pages with an empty directory', () => {
  it('liveAllSubtitleMatchesEmptyDirectory', () => {
    for (const sort of [null, 'mcap']) {
      const markup = emptyLiveAll(sort);
      expect(markup).toContain('No live streams right now');
      expect(markup).not.toMatch(/Live now/i);
    }
    sortParam = null;
    const full = render(createElement(liveAll.default), directoryData([entry(1, 20), entry(2, 35)]));
    expect(full).toContain('Live now, sorted by viewers');
    expect(full).not.toContain('No live streams right now');
  });

  it('liveEmptyStateReplacesPlaceholders', () => {
    for (const markup of [emptyLive(), emptyLiveAll()]) {
      expect(markup.match(/No live streams right now/g)).toHaveLength(1);
      expect(markup.match(/role="status"/g)).toHaveLength(1);
      expect(markup).not.toContain('data-placeholder');
      expect(markup).not.toContain('sl-skeleton');
      expect(markup).not.toContain('data-live-row');
      expect(markup).not.toContain('data-live-hero-frame');
      expect(markup).not.toMatch(/\saria-busy=/);
      expect(markup).not.toContain('Show all');
      expect(markup).not.toContain('<ol');
      // Nothing sits invisibly behind the message to size it.
      expect(markup).not.toMatch(/\binvisible\b/);
    }
  });

  it('liveAllEmptyActionClearsBottomNavigation', () => {
    const markup = emptyLiveAll();
    const action = createAction(markup);
    expect(action).toBeDefined();
    // The panel flows directly under the page header instead of floating over a tall placeholder grid,
    // so the shell's bottom-navigation padding keeps its action above the fixed phone navigation.
    for (const ancestor of action!.ancestors) {
      expect(classes(ancestor)).not.toContain('absolute');
      expect(classes(ancestor)).not.toContain('fixed');
    }
    expect(markup).not.toMatch(/\babsolute inset-0\b/);
    const all = elements(markup);
    const panelIndex = all.findIndex(element => element.attrs.includes('data-live-empty'));
    const headerIndex = all.findIndex(element => element.tag === 'header');
    expect(panelIndex).toBeGreaterThan(headerIndex);
    expect(all.slice(headerIndex, panelIndex).some(element => element.tag === 'ol' || element.tag === 'li')).toBe(false);
  });

  it('liveEmptyActionIsAButton', () => {
    for (const markup of [emptyLive(), emptyLiveAll()]) {
      const action = createAction(markup);
      expect(action).toBeDefined();
      const own = background(action!);
      expect(own).toBeDefined();
      // The nearest painted surface behind the action differs from the action's own fill, so its bounds show.
      const behind = [...action!.ancestors].reverse().map(background).find(Boolean);
      expect(behind).toBeDefined();
      expect(behind).not.toBe(own);
    }
  });

  it('liveEmptyTakesTheHeroSpace', () => {
    const markup = emptyLive();
    const all = elements(markup);
    const panel = all.find(element => element.attrs.includes('data-live-empty'))!;
    expect(panel).toBeDefined();
    // Centred in the space the hero card takes: its width, about its height, its radius and its hairline edge.
    for (const name of ['max-w-272', 'min-h-105', 'rounded-lg', 'bg-surface-1', 'flex', 'items-center', 'justify-center']) expect(classes(panel)).toContain(name);
    const edge = all.find(element => element.attrs.includes('data-live-hero-edge') && element.ancestors.includes(panel));
    expect(edge).toBeDefined();
    expect(classes(edge!).some(name => name.startsWith('shadow-[inset'))).toBe(true);
    expect(panel.text).toContain('No live streams right now');
    expect(panel.text).toContain('Streams show up here as soon as a creator goes live from their coin page');
    const action = all.find(element => element.tag === 'a' && /href="\/create"/.test(element.attrs));
    expect(action?.ancestors).toContain(panel);
  });

  it('liveShowAllAlignsWithHeading', () => {
    const markup = render(createElement(live.default), directoryData([entry(1, 20), entry(2, 35), entry(3, 5)]));
    const all = elements(markup);
    const links = all.filter(element => element.tag === 'a' && element.text.includes('Show all'));
    expect(links).toHaveLength(2);
    for (const link of links) {
      const section = link.ancestors.find(element => element.tag === 'section' && element.attrs.includes('data-live-row'));
      expect(section).toBeDefined();
      const header = link.ancestors[link.ancestors.indexOf(section!) + 1];
      // The header row itself centres its heading and its action on one line instead of top-aligning a taller action.
      expect(classes(header)).toContain('items-center');
      expect(classes(header)).not.toContain('items-start');
      const heading = all.find(element => /^h[1-6]$/.test(element.tag) && element.ancestors.includes(header));
      expect(heading).toBeDefined();
    }
  });
});
