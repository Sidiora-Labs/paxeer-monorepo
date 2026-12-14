import React, { act } from 'react';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import type { Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';

// Node environment with a real jsdom window installed (same approach as home-deck-panels.test.tsx).
interface BrowserDom { window: Window & typeof globalThis }
type JsdomModule = { JSDOM: new (html: string, options: { url: string; pretendToBeVisual: boolean }) => BrowserDom };
const { JSDOM } = createRequire(import.meta.url)('jsdom') as JsdomModule;
const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { url: 'http://localhost:3000', pretendToBeVisual: true });
const browserGlobals = globalThis as unknown as Record<string, unknown>;
for (const key of Object.getOwnPropertyNames(dom.window)) {
  if (key in globalThis || key.startsWith('_')) continue;
  const value = (dom.window as unknown as Record<string, unknown>)[key];
  browserGlobals[key] = typeof value === 'function' && !/^[A-Z]/.test(key) ? value.bind(dom.window) : value;
}
browserGlobals.window = dom.window;
browserGlobals.document = dom.window.document;
browserGlobals.IS_REACT_ACT_ENVIRONMENT = true;

const { createRoot } = await import('react-dom/client');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
const { TrendingRow } = await import('./trending-row');
const { LeaderboardRow } = await import('./leaderboard-widget');
const { WordTabs, FeedWords } = await import('./word-tabs');
type RowData = Parameters<typeof TrendingRow>[0]['row'];

function render(node: React.ReactNode): Document {
  const html = renderToStaticMarkup(<QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>);
  return new window.DOMParser().parseFromString(html, 'text/html');
}

function classes(element: Element | null | undefined): string[] {
  return (element?.getAttribute('class') ?? '').split(/\s+/).filter(Boolean);
}

let mounted: { root: Root; container: HTMLElement } | null = null;
afterEach(() => {
  if (!mounted) return;
  const { root, container } = mounted;
  act(() => root.unmount());
  container.remove();
  mounted = null;
});

function mount(node: React.ReactNode): HTMLElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => root.render(node));
  mounted = { root, container };
  return container;
}

const pool = '0x' + 'a'.repeat(40);
const token = '0x' + 'b'.repeat(40);
const coin: RowData = {
  poolAddress: pool, tokenAddress: token, href: `/coin/${pool}`, rank: 1, name: 'Midnight Harbour', symbol: 'LANTERN', image: null,
  price: '0.0004567', priceReason: null, mcapRaw: '29700000000', mcapReason: null, change: 12.5, changeReason: null,
  socials: [{ kind: 'website', url: 'https://example.org' }], stage: 'curve', createdAt: Date.now() - 86_400_000,
};

/**
 * The phone rule in tokens.css gives every link and button without `data-keeps-size` a 44 px minimum
 * block and inline size. Inside a row's two-line text block, any such control pushes the second line
 * down and the copy control away from the name.
 */
function expectRowIsTheTouchTarget(row: Element, name: string) {
  expect(classes(row)).toContain('relative');
  // One link for the whole row, laid over it, named by the row's title.
  const links = Array.from(row.querySelectorAll('a[href]')).filter(link => !link.closest('[data-row-socials]'));
  expect(links).toHaveLength(1);
  const link = links[0];
  // It lies over the avatar and the text (z-index raised) and under the row's own controls (z-10).
  expect(classes(link)).toEqual(expect.arrayContaining(['absolute', 'inset-0', 'z-[var(--sl-z-raised)]']));
  expect(link.textContent).toBe(name);
  // The name is plain text with its own line height: no link, no button, not inside one.
  const title = Array.from(row.querySelectorAll('span')).find(span => span.textContent === name && !classes(span).includes('sr-only'))!;
  expect(title).toBeDefined();
  expect(title.closest('a, button')).toBeNull();
  expect(classes(title)).toEqual(expect.arrayContaining(['[overflow-wrap:anywhere]', 'text-base', 'font-semibold']));
  // The text block: two lines 2 px apart below the board's width (the board keeps its rows as they are);
  // every control inside it keeps its drawn size.
  const block = title.closest('[data-row-text]')!;
  expect(block).not.toBeNull();
  expect(classes(block)).toEqual(expect.arrayContaining(['flex-col', 'max-lg:gap-0.5']));
  for (const control of Array.from(block.querySelectorAll('a[href], button, [role="button"], [tabindex="0"]'))) {
    expect(control.hasAttribute('data-keeps-size')).toBe(true);
    expect(classes(control)).toContain('sl-hit-area');
  }
  return { link, title, block };
}

function homeRowNameIsNoSeparateTouchTarget() {
  const doc = render(<ol><TrendingRow row={coin} starred={false} onToggleStar={() => {}} /></ol>);
  const row = doc.querySelector('li')!;
  const { link, title, block } = expectRowIsTheTouchTarget(row, coin.name);
  expect(link.getAttribute('href')).toBe(coin.href);
  // The copy control follows the name 6 px after it and keeps a 44 px hit area that adds nothing to the line.
  const nameLine = title.parentElement!;
  expect(classes(nameLine)).toEqual(expect.arrayContaining(['flex', 'items-center', 'gap-1.5']));
  const copy = nameLine.querySelector('button[aria-label^="Copy address"]')!;
  expect(copy).not.toBeNull();
  expect(copy.previousElementSibling).toBe(title);
  // It sits above the row's link.
  expect(classes(copy)).toContain('z-10');
  expect(block.querySelector('time')).not.toBeNull();
  // The star keeps its own 44 px target at the row's end (no opt-out) and sits above the row's link.
  const star = row.lastElementChild!;
  expect(star.getAttribute('aria-label')).toBe(`Add ${coin.name} to watchlist`);
  expect(star.hasAttribute('data-keeps-size')).toBe(false);
  expect(classes(star)).toContain('z-10');

  // Ranked people rows have the same anatomy and the same fix.
  const wallet = '0x' + 'c'.repeat(40);
  const people = render(<ol><LeaderboardRow rank={4} wallet={wallet} name="Harbour Pilot" avatarUrl={null} metric={{ text: '+$12.4K', tone: 'success' }} partial={false} /></ol>);
  const person = expectRowIsTheTouchTarget(people.querySelector('li')!, 'Harbour Pilot');
  expect(person.link.getAttribute('href')).toBe(`/profile/${wallet}`);
  // Without a display name the short address is the title.
  const anonymous = render(<ol><LeaderboardRow rank={5} wallet={wallet} name={null} avatarUrl={null} metric={{ text: '$1K', tone: 'neutral' }} partial={false} /></ol>);
  expectRowIsTheTouchTarget(anonymous.querySelector('li')!, '0xcccc...cccc');
}

function setBox(element: HTMLElement, box: { scrollWidth: number; clientWidth: number; scrollLeft: number }) {
  for (const [key, value] of Object.entries(box)) Object.defineProperty(element, key, { configurable: true, writable: true, value });
}

async function homeTabRowHidesItsScrollbar() {
  // The shared utility hides the scrollbar in every engine.
  const globals = readFileSync(new URL('../../app/globals.css', import.meta.url), 'utf8');
  expect(globals).toMatch(/\.scrollbar-none::-webkit-scrollbar\s*\{\s*display: none;/);
  expect(globals).toMatch(/\.scrollbar-none\s*\{[^}]*scrollbar-width: none;/);

  const options = [{ value: 'a', label: 'Traders' }, { value: 'b', label: 'Creators' }, { value: 'c', label: 'Volume' }] as const;
  const container = mount(<WordTabs label="Leaderboard" options={[...options]} value="a" onChange={() => {}} />);
  const scroller = container.querySelector<HTMLElement>('[role="radiogroup"]')!;
  // It scrolls sideways (touch and keyboard focus keep working), never down, and draws no scrollbar.
  expect(classes(scroller)).toEqual(expect.arrayContaining(['overflow-x-auto', 'overflow-y-hidden', 'scrollbar-none']));
  expect(classes(scroller)).not.toContain('touch-none');
  expect(scroller.hasAttribute('data-tab-scroller')).toBe(true);

  // A soft fade marks an edge only while words sit past it.
  const measure = async (box: { scrollWidth: number; clientWidth: number; scrollLeft: number }) => {
    setBox(scroller, box);
    await act(async () => { scroller.dispatchEvent(new window.Event('scroll')); });
  };
  await measure({ scrollWidth: 200, clientWidth: 200, scrollLeft: 0 });
  expect(scroller.hasAttribute('data-fade-start')).toBe(false);
  expect(scroller.hasAttribute('data-fade-end')).toBe(false);
  await measure({ scrollWidth: 300, clientWidth: 200, scrollLeft: 0 });
  expect(scroller.hasAttribute('data-fade-start')).toBe(false);
  expect(scroller.hasAttribute('data-fade-end')).toBe(true);
  await measure({ scrollWidth: 300, clientWidth: 200, scrollLeft: 50 });
  expect(scroller.hasAttribute('data-fade-start')).toBe(true);
  expect(scroller.hasAttribute('data-fade-end')).toBe(true);
  await measure({ scrollWidth: 300, clientWidth: 200, scrollLeft: 100 });
  expect(scroller.hasAttribute('data-fade-start')).toBe(true);
  expect(scroller.hasAttribute('data-fade-end')).toBe(false);

  // The fade is a mask on the scroller, so it works on any surface behind the row.
  const home = readFileSync(new URL('../../page-modules/home/home.css', import.meta.url), 'utf8');
  expect(home).toMatch(/\[data-tab-scroller\]\[data-fade-end\]\s*\{[^}]*mask-image: linear-gradient\(to right/);
  expect(home).toMatch(/\[data-tab-scroller\]\[data-fade-start\]\s*\{[^}]*mask-image: linear-gradient\(to left/);
  expect(home).toMatch(/\[data-tab-scroller\]\[data-fade-start\]\[data-fade-end\]\s*\{[^}]*mask-image:/);

  // The phone feed's words follow the same rule.
  act(() => { mounted!.root.render(<FeedWords label="Home feed" tabs={[{ id: 'coins', label: 'Coins' }, { id: 'top', label: 'Top' }]} active="coins" onChange={() => {}} idPrefix="feed" />); });
  const feed = container.querySelector<HTMLElement>('[role="tablist"]')!;
  expect(classes(feed)).toEqual(expect.arrayContaining(['overflow-x-auto', 'overflow-y-hidden', 'scrollbar-none']));
  expect(feed.hasAttribute('data-tab-scroller')).toBe(true);
}

describe('home follow-ups', () => {
  it(homeRowNameIsNoSeparateTouchTarget.name, homeRowNameIsNoSeparateTouchTarget);
  it(homeTabRowHidesItsScrollbar.name, homeTabRowHidesItsScrollbar);
});
