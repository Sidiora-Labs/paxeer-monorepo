import { createElement, type ReactElement } from 'react';
import { describe, expect, it } from 'vitest';
import { JSDOM } from 'jsdom';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { LiveDirectoryEntry } from './use-live-directory';

// Rendering to static markup makes no request; the origin is a closed loopback port all the same.
process.env.NEXT_PUBLIC_LIVESTREAM_API_URL = 'http://127.0.0.1:9';
const hero = await import('./hero-carousel');

const pool = (n: number) => `0x${String(n).repeat(40)}`;
const token = (n: number) => `0x${'abcdef'[n - 1].repeat(40)}`;
const wallet = (n: number) => `0x${String(n).repeat(39)}f`;

function entry(n: number, overrides: Partial<LiveDirectoryEntry> = {}): LiveDirectoryEntry {
  return {
    stream: { id: `1111111${n}-1111-4111-8111-11111111111${n}`, poolAddress: pool(n), creatorWallet: wallet(n), title: `Broadcast ${n}`, playbackUrl: null, status: 'live', isLive: true, viewerCount: 16 },
    poolAddress: pool(n), creatorWallet: wallet(n), tokenAddress: token(n), name: `Coin ${n}`, symbol: `C${n}`, imageUrl: `https://cdn.example.net/coin${n}.png`,
    thumbnailUrl: `https://thumbs.example.net/${n}.png`, viewerCount: 16, viewerQuality: 'verified', mcapRaw: '297000000000', mcapQuality: 'verified', metadata: null,
    ...overrides,
  } as unknown as LiveDirectoryEntry;
}

const six = [1, 2, 3, 4, 5, 6].map(n => entry(n));

function dom(node: ReactElement): DocumentFragment {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return JSDOM.fragment(renderToStaticMarkup(createElement(QueryClientProvider, { client }, node)));
}

const carousel = (entries: LiveDirectoryEntry[]) => dom(createElement(hero.HeroCarousel, { entries, creatorLabel: (w: string) => w.slice(2, 10) }));
const classes = (element: Element | null) => [...(element?.classList ?? [])];
const before = (a: Element, b: Element) => (a.compareDocumentPosition(b) & 4) !== 0;

describe('live hero', () => {
  it('heroIsOneCardWithPlayerAndPanel', () => {
    const root = carousel(six);
    const frame = root.querySelector('[data-live-hero-frame]')!;
    expect(frame).not.toBeNull();
    for (const name of ['max-w-272', 'rounded-lg', 'bg-surface-1', 'overflow-hidden', 'lg:grid-cols-[minmax(0,7fr)_minmax(0,3fr)]']) expect(classes(frame)).toContain(name);
    const [player, panel] = [...frame.children].filter(child => !child.hasAttribute('data-live-hero-edge'));
    expect(player.querySelector('[data-player-state]')).not.toBeNull();
    expect(panel.hasAttribute('data-live-hero-panel')).toBe(true);
    for (const name of ['p-5', 'justify-center']) expect(classes(panel)).toContain(name);
    // One hairline edge drawn above the player and the panel, not a border utility.
    const edge = frame.querySelector(':scope > [data-live-hero-edge]');
    expect(edge?.getAttribute('aria-hidden')).toBe('true');
    expect(classes(edge).some(name => name.startsWith('shadow-[inset'))).toBe(true);
  });

  it('heroPanelShowsItsPiecesInOrder', () => {
    const panel = carousel(six).querySelector('[data-live-hero-panel]')!;
    const tag = panel.querySelector('[data-live-tag]')!;
    const viewers = panel.querySelector('[data-live-viewers]')!;
    const title = panel.querySelector('h2')!;
    const avatar = panel.querySelector('[data-live-hero-coin] img')!;
    const name = panel.querySelector('[data-live-hero-coin-name]')!;
    const mcap = panel.querySelector('[data-live-mcap]')!;
    const address = panel.querySelector('[data-live-hero-address]')!;
    const sparkline = panel.querySelector('[data-live-hero-sparkline]')!;
    const order = [tag, viewers, title, avatar, name, mcap, address, sparkline];
    expect(order.every(Boolean)).toBe(true);
    for (let i = 1; i < order.length; i++) expect(before(order[i - 1], order[i])).toBe(true);
    expect(tag.textContent).toBe('LIVE');
    for (const name of ['bg-accent', 'text-on-accent', 'h-5', 'font-bold']) expect(classes(tag)).toContain(name);
    expect(viewers.textContent).toContain('16 viewers');
    expect(classes(viewers)).toContain('font-semibold');
    expect(title.textContent).toBe('Broadcast 1');
    for (const name of ['text-xl', 'font-semibold']) expect(classes(title)).toContain(name);
    expect(classes(avatar).join(' ')).toMatch(/rounded-pill/);
    expect(name.textContent).toBe('Coin 1');
    for (const value of ['text-base', 'font-semibold']) expect(classes(name)).toContain(value);
    expect(mcap.textContent).toContain('$297K');
    for (const value of ['bg-success-soft', 'text-success']) expect(classes(mcap)).toContain(value);
    expect(address.textContent).toBe('0xaaaa...aaaa');
    for (const value of ['text-sm', 'text-text-muted']) expect(classes(address)).toContain(value);
    // About 290 x 80 without axes; with no price data yet it holds that size as a placeholder.
    const line = sparkline.querySelector(':scope > :not(p)');
    expect(line?.getAttribute('style')).toContain('width:290px;height:80px');
  });

  it('heroPanelLeavesOutUnservedFigures', () => {
    const bare = entry(1, { mcapRaw: null, mcapQuality: 'unavailable', viewerCount: null, viewerQuality: 'unavailable' } as Partial<LiveDirectoryEntry>);
    const panel = carousel([bare, entry(2)]).querySelector('[data-live-hero-panel]')!;
    expect(panel.querySelector('[data-live-mcap]')).toBeNull();
    expect(panel.querySelector('[data-live-viewers]')).toBeNull();
    expect(panel.textContent).not.toContain('No viewer count yet');
    expect(panel.textContent).not.toContain('\u2014');
    expect(panel.textContent).not.toMatch(/\b0 viewers/);
    expect(panel.querySelector('[data-live-tag]')).not.toBeNull();
  });

  it('heroArrowsAndPeeksSitOutsideTheCard', () => {
    const root = carousel(six);
    const frame = root.querySelector('[data-live-hero-frame]')!;
    const arrows = [...root.querySelectorAll('button')].filter(button => /^(Previous|Next) stream$/.test(button.getAttribute('aria-label') ?? ''));
    expect(arrows).toHaveLength(2);
    for (const arrow of arrows) {
      expect(frame.contains(arrow)).toBe(false);
      for (const name of ['size-10!', 'hidden', 'md:inline-flex', 'top-1/2']) expect(classes(arrow)).toContain(name);
    }
    expect(classes(arrows[0]).some(name => name.startsWith('right-[calc(100%'))).toBe(true);
    expect(classes(arrows[1]).some(name => name.startsWith('left-[calc(100%'))).toBe(true);
    const peeks = [...root.querySelectorAll('[data-live-hero-peek]')];
    expect(peeks.map(peek => peek.getAttribute('data-live-hero-peek'))).toEqual(['previous', 'next']);
    for (const peek of peeks) {
      expect(frame.contains(peek)).toBe(false);
      expect(peek.getAttribute('aria-hidden')).toBe('true');
      for (const name of ['hidden', 'md:block', 'opacity-40']) expect(classes(peek)).toContain(name);
    }
    // One player only: the peeks are stills.
    expect(root.querySelectorAll('[data-player-state]')).toHaveLength(1);
  });

  it('heroDotsAreAPillAndNamedDots', () => {
    const root = carousel(six);
    const group = root.querySelector('[data-live-hero-dots]')!;
    expect(group.getAttribute('aria-label')).toBe('Choose a featured stream');
    const buttons = [...group.querySelectorAll('button')];
    expect(buttons).toHaveLength(6);
    expect(buttons[0].getAttribute('aria-current')).toBe('true');
    expect(buttons[2].getAttribute('aria-label')).toBe('Show stream 3 of 6: Broadcast 3');
    const marks = buttons.map(button => button.querySelector('span')!);
    for (const name of ['h-2', 'w-6', 'bg-text']) expect(classes(marks[0])).toContain(name);
    for (const mark of marks.slice(1)) for (const name of ['size-1.5', 'bg-text-muted']) expect(classes(mark)).toContain(name);
    for (const mark of marks) expect(classes(mark)).toContain('motion-reduce:transition-none');
    // Single-slide heroes keep no dots and no arrows.
    const single = carousel([entry(1)]);
    expect(single.querySelector('[data-live-hero-dots]')).toBeNull();
    expect(single.querySelectorAll('[data-live-hero-peek]')).toHaveLength(0);
  });

  it('heroArrowKeysStepTheCarousel', () => {
    expect(hero.carouselKeyStep('ArrowRight')).toBe(1);
    expect(hero.carouselKeyStep('ArrowLeft')).toBe(-1);
    expect(hero.carouselKeyStep('Home')).toBe('first');
    expect(hero.carouselKeyStep('End')).toBe('last');
    expect(hero.carouselKeyStep('Enter')).toBeNull();
  });
});
