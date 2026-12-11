// @vitest-environment jsdom
/**
 * Anatomy of the call card, its embedded position card, the compose row and the feed's head row:
 * rendered from fixtures through the real components and read as DOM.
 */
import React from 'react';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { FeedCard } from '@/core/market/use-feed';
import { queryKeys } from '@/core/query-keys';
import type { PoolSnapshot } from '@/core/market/use-pool-snapshot';
import { feedCardView, type PoolStats } from './callout-model';
import { CalloutCard, CalloutCardSkeleton } from './callout-card';
import { EmbeddedCoinCard } from './embedded-coin-card';
import { CalloutComposeRow } from './callout-composer';
import { HotCalloutsPanel } from './hot-callouts-panel';
import { CalloutsRail } from './callouts-rail';

const author = '0xabcdef0123456789abcdef0123456789abcdef01';
const viewer = '0x2222222222222222222222222222222222222222';
const pool = '0x1111111111111111111111111111111111111111';

const feedCard: FeedCard = {
  Body: 'Early on this one, chart at https://example.org/some/really/long/path/that/keeps/going/and/going/for/the/whole/line and more text.',
  PositionDisclosure: 'Holding 1,200 tokens',
  PositionDisclosureKind: 'declared',
  PositionVerified: true,
  State: 'visible',
  Source: { Authorized: true, Corrected: false, CreatorPublicID: author, EventID: 'callout:c1:1', ID: 'c1', Kind: 'callout', Pools: [pool], Public: true, PublishedAt: '2026-10-12T11:30:00Z', SourceRevision: 1, Tombstone: false, VisibilityRevision: 1 },
};

const stats = {
  circulatingMarketCapUsdlRaw: '29700000000', supplyValuationQuality: 'verified', totalSupplyValuationUsdlRaw: '143000000000', priceChangeBps24h: '120', poolAddress: pool,
} as unknown as PoolStats;

const snapshot = {
  pool: { poolAddress: pool, tokenAddress: '0x3333333333333333333333333333333333333333' },
  token: { name: 'Ember Coin', symbol: 'EMBR' },
  metadata: null,
} as unknown as PoolSnapshot;

function seed(client: QueryClient) {
  client.setQueryData(queryKeys.poolSnapshot(pool), snapshot);
  client.setQueryData(queryKeys.walletIdentity(author), null);
}

function mount(node: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  seed(client);
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
  return host;
}

const classes = (node: Element | null | undefined) => (node?.getAttribute('class') ?? '').split(/\s+/);

describe('call card anatomy', () => {
  it('lays the call out as a 40 px avatar beside a first line of name, dot, age, quiet follow and more', () => {
    const host = mount(<CalloutCard callout={feedCardView(feedCard)} stats={{ state: 'ready', stats }} />);
    const article = host.querySelector('article')!;
    expect(classes(article)).toEqual(expect.arrayContaining(['p-4', 'max-sm:p-3', 'flex', 'gap-3']));
    // Avatar column at the left, content column beside it.
    const [avatarColumn, content] = Array.from(article.children);
    expect(avatarColumn.querySelector('.size-avatar-lg.rounded-pill, .size-avatar-lg [class*="rounded-pill"]')).not.toBeNull();
    expect(classes(content)).toContain('min-w-0');
    const firstLine = content.querySelector('[data-callout-line="first"]')!;
    expect(firstLine).not.toBeNull();
    const name = firstLine.querySelector('a[href^="/profile/"]')!;
    expect(classes(name)).toEqual(expect.arrayContaining(['text-base', 'font-semibold', 'truncate']));
    expect(firstLine.textContent).toContain('·');
    const age = firstLine.querySelector('time')!;
    expect(classes(age)).toEqual(expect.arrayContaining(['text-base', 'text-text-muted']));
    const follow = firstLine.querySelector('button[aria-label^="Follow "]')!;
    expect(follow.textContent?.trim()).toBe('Follow');
    expect(follow.querySelector('svg')).not.toBeNull();
    expect(classes(follow)).not.toContain('rounded-pill');
    // The more menu closes the first line at the far right.
    const last = firstLine.lastElementChild!;
    expect(last.querySelector('[aria-label^="More actions for callout by"]') ?? (last.matches('[aria-label^="More actions for callout by"]') ? last : null)).not.toBeNull();
  });

  it('sets the text at 14 px on a 20 px line with links in the accent cut at one line', () => {
    const host = mount(<CalloutCard callout={feedCardView(feedCard)} stats={{ state: 'ready', stats }} />);
    const body = host.querySelector('[data-callout-body]')!;
    expect(classes(body)).toEqual(expect.arrayContaining(['text-base', 'leading-5', 'text-text']));
    const link = body.querySelector('a[href^="https://example.org/"]')!;
    expect(link).not.toBeNull();
    expect(classes(link)).toEqual(expect.arrayContaining(['text-accent', 'truncate', 'max-w-full']));
    expect(link.getAttribute('rel')).toContain('noopener');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(body.textContent).toContain('and more text.');
  });

  it('closes with an action row: trade, then the market cap in the gain colour with "MC", then share', () => {
    const host = mount(<CalloutCard callout={feedCardView(feedCard)} stats={{ state: 'ready', stats }} />);
    const footer = host.querySelector('article footer')!;
    const mc = footer.querySelector('[data-callout-mc]')!;
    expect(mc.textContent).toContain('$143K');
    expect(mc.textContent).toContain('MC');
    expect(classes(mc.querySelector('[data-numeric]'))).toContain('text-percent-up');
    expect(footer.lastElementChild?.getAttribute('aria-label')).toBe('Copy link');
    expect(footer.querySelector(`a[href="/coin/${pool}#trade"]`)).not.toBeNull();
    // Counters the data does not serve are not drawn.
    expect(footer.textContent).not.toMatch(/\b0\b|Like|Repost|Reply|Views/);
    const down = mount(<CalloutCard callout={feedCardView(feedCard)} stats={{ state: 'ready', stats: { ...stats, priceChangeBps24h: '-340' } }} />);
    expect(classes(down.querySelector('[data-callout-mc] [data-numeric]'))).toContain('text-percent-down');
  });

  it('draws the loading placeholder in the same anatomy', () => {
    const host = mount(<CalloutCardSkeleton />);
    const root = host.firstElementChild!;
    expect(classes(root)).toEqual(expect.arrayContaining(['flex', 'gap-3', 'p-4', 'max-sm:p-3']));
    expect(root.querySelector('.size-avatar-lg')).not.toBeNull();
    expect(classes(root.querySelector('[data-skeleton-embed]'))).toEqual(expect.arrayContaining(['h-16', 'max-w-90']));
  });
});

describe('embedded position card anatomy', () => {
  it('is a 64 px, at most 360 px wide, 12 px radius link to the coin with a badged coin avatar, name over ticker and the position column', () => {
    const host = mount(<EmbeddedCoinCard poolAddress={pool} stats={{ state: 'ready', stats }} positionDisclosure="Holding 1,200 tokens" positionVerified />);
    const link = host.querySelector(`a[href="/coin/${pool}"]`)!;
    expect(link).not.toBeNull();
    expect(classes(link)).toEqual(expect.arrayContaining(['h-16', 'max-w-90', 'max-sm:max-w-none', 'rounded-sm', 'bg-surface-2']));
    const avatar = link.querySelector('.size-avatar-lg')!;
    expect(avatar).not.toBeNull();
    expect(avatar.querySelector('[data-avatar-badge]')).not.toBeNull();
    const name = link.querySelector('[data-coin-name]')!;
    const ticker = link.querySelector('[data-coin-ticker]')!;
    expect(name.textContent).toBe('Ember Coin');
    expect(ticker.textContent).toBe('EMBR');
    expect(classes(name)).toEqual(expect.arrayContaining(['text-base', 'font-semibold', 'truncate']));
    expect(classes(ticker)).toEqual(expect.arrayContaining(['text-sm', 'text-text-muted', 'truncate']));
    const position = link.querySelector('[data-embed-column="position"]')!;
    expect(classes(position)).toEqual(expect.arrayContaining(['items-end', 'text-right']));
    expect(position.firstElementChild?.textContent).toContain('Position');
    expect(classes(position.firstElementChild)).toEqual(expect.arrayContaining(['text-sm', 'text-text-muted']));
    expect(classes(position.lastElementChild)).toEqual(expect.arrayContaining(['font-semibold', 'tabular-nums']));
    // The market cap moved to the action row.
    expect(link.textContent).not.toContain('Market cap');
  });
});

describe('compose row anatomy', () => {
  it('signed out: a 68 px row with a person icon avatar, the muted prompt and a "Sign in" button', () => {
    const host = mount(<CalloutComposeRow viewer={null} open={false} onOpen={() => {}} />);
    const row = host.querySelector('[data-compose-row]')!;
    expect(classes(row)).toEqual(expect.arrayContaining(['h-17', 'sl-hairline', 'flex', 'items-center']));
    const avatar = row.firstElementChild!;
    expect(classes(avatar)).toEqual(expect.arrayContaining(['size-9', 'rounded-pill', 'bg-surface-2']));
    expect(avatar.querySelector('svg')).not.toBeNull();
    const prompt = row.querySelector('[data-compose-prompt]')!;
    expect(classes(prompt)).toEqual(expect.arrayContaining(['flex-1', 'text-base', 'text-text-muted']));
    const action = row.lastElementChild!;
    expect(action.textContent?.trim()).toBe('Sign in');
    expect(classes(action)).toEqual(expect.arrayContaining(['min-h-control-height-md', 'bg-surface-2']));
  });

  it('signed in: the viewer avatar and the post action', () => {
    const host = mount(<CalloutComposeRow viewer={viewer} open={false} onOpen={() => {}} />);
    const row = host.querySelector('[data-compose-row]')!;
    expect(row.querySelector('.size-9')).not.toBeNull();
    const action = row.lastElementChild!;
    expect(action.textContent?.trim()).toBe('Post');
    expect(action.getAttribute('aria-expanded')).toBe('false');
  });

  it('sits under the head row of the coin panel', () => {
    const host = mount(<HotCalloutsPanel poolAddress={pool} />);
    const section = host.querySelector('section')!;
    const tablist = section.querySelector('[role="tablist"]');
    const row = section.querySelector('[data-compose-row]');
    expect(tablist).not.toBeNull();
    expect(row).not.toBeNull();
    expect(tablist!.compareDocumentPosition(row!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('feed head row anatomy', () => {
  it('shows the feeds as plain words with the chosen one underlined on a full-width hairline', () => {
    const host = mount(<HotCalloutsPanel poolAddress={pool} />);
    const tabs = Array.from(host.querySelectorAll('[role="tab"]'));
    expect(tabs.map(tab => tab.textContent?.trim())).toEqual(['Hot callouts', 'Latest callouts', 'This coin']);
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    expect(host.querySelector('[role="tab"] .font-semibold')).not.toBeNull();
    expect(host.querySelector('section header [aria-haspopup="menu"]')).toBeNull();
    expect(classes(host.querySelector('[role="tablist"]')?.parentElement)).toContain('sl-hairline');
  });

  it('draws a two-way choice as 28 px chips with an 8 px radius, the chosen one a step lighter', () => {
    const host = mount(<CalloutsRail />);
    const group = host.querySelector('[role="radiogroup"]')!;
    const chips = Array.from(group.querySelectorAll('[role="radio"]'));
    expect(chips.map(chip => chip.textContent)).toEqual(['1D', '1W']);
    for (const chip of chips) expect(classes(chip)).toEqual(expect.arrayContaining(['h-control-height-sm', 'rounded-xs']));
    expect(classes(chips[0])).toEqual(expect.arrayContaining(['bg-surface-3', 'text-text']));
    expect(classes(chips[1])).toEqual(expect.arrayContaining(['bg-surface-2', 'text-text-muted']));
    expect(classes(group)).toEqual(expect.arrayContaining(['gap-2']));
  });
});
