import { describe, expect, it } from 'vitest';
import {
  normalizeRoute,
  PAGE_RE,
  parentTab,
  parseRouteQuery,
  parseRouteUrl,
  parseShellUrl,
  ROUTE_KIND,
  ROUTE_PARENT,
  routeGuard,
  ROUTE_POLICIES,
  serializeRoute,
  SHELL_ROUTE_NAMES,
  type ShellRoute,
} from '.';

export const ROUTES: ShellRoute[] = [
  { name: 'portfolio' },
  { name: 'send' },
  { name: 'send', token: '0x1111111111111111111111111111111111111111' },
  { name: 'send', to: '0x2222222222222222222222222222222222222222' },
  { name: 'send', token: 'pax', to: '0x2222222222222222222222222222222222222222' },
  {
    name: 'send',
    token: '0x1111111111111111111111111111111111111111',
    to: '0x2222222222222222222222222222222222222222',
  },
  { name: 'receive' },
  { name: 'transactions' },
  { name: 'swap' },
  { name: 'swap', token: 'pax' },
  { name: 'swap', token: '0x1111111111111111111111111111111111111111' },
  { name: 'discover' },
  { name: 'pns' },
  { name: 'settings' },
  { name: 'contacts' },
  {
    name: 'token-detail',
    token: '0x1111111111111111111111111111111111111111',
    symbol: 'TEST',
  },
  {
    name: 'tx-detail',
    hash: `0x${'1'.repeat(64)}`,
  },
  { name: 'accounts' },
  { name: 'swap-review' },
  { name: 'manage-tokens' },
  { name: 'discover-tokens' },
  { name: 'browser' },
  { name: 'agent-wallets' },
];

/** Routes carrying the parameters added with the shell: `page`, `amount`, `chain`. */
export const PAGED_ROUTES: ShellRoute[] = [
  { name: 'settings', page: 'contacts' },
  { name: 'settings', page: 'security/pin' },
  { name: 'accounts', page: 'manage' },
  { name: 'pns', page: 'register' },
  { name: 'pns', page: 'name/alice-1' },
  { name: 'swap-review', page: 'result' },
  { name: 'receive', page: 'qr' },
  { name: 'discover-tokens', page: 'trending' },
  {
    name: 'send',
    token: 'pax',
    to: '0x2222222222222222222222222222222222222222',
    amount: '12.5',
    chain: '125',
    page: 'to/amount/review',
  },
  { name: 'send', amount: '3' },
  {
    name: 'token-detail',
    token: 'pax',
    page: 'about',
  },
  { name: 'tx-detail', hash: `0x${'2'.repeat(64)}`, page: 'details' },
];

describe('canonical shell navigation', () => {
  it('round-trips every user-addressable route through one URL schema', () => {
    expect(new Set(ROUTES.map((route) => route.name))).toEqual(new Set(SHELL_ROUTE_NAMES));
    for (const route of ROUTES) {
      const parsed = parseRouteUrl(serializeRoute(route));
      expect(parsed).toEqual({ ok: true, value: route });
    }
  });

  it('rejects incomplete, hostile, ambiguous, and credential-bearing routes', () => {
    for (const route of [
      '/?screen=tx-detail&hash=0x1234',
      '/?screen=token-detail&token=unknown',
      '/?screen=browser&url=http%3A%2F%2Fexample.com',
      '/?screen=browser&url=https%3A%2F%2Fuser%3Apass%40example.com',
      '/?screen=portfolio&unknown=value',
      '/?screen=portfolio&token=pax',
      '/?screen=send&screen=swap',
      '/wallet/?screen=send&screen=swap',
      '/wallet/?screen=settings&page=account&page=about',
      '/wallet/?screen=send&to=0x2222222222222222222222222222222222222222&to=0x2222222222222222222222222222222222222222',
      '/wallet/?screen=send&amount=1e5',
      '/wallet/?screen=send&amount=-1',
      '/wallet/?screen=send&amount=1.',
      '/wallet/?screen=send&amount=.5',
      '/wallet/?screen=send&chain=0',
      '/wallet/?screen=send&chain=12a',
      '/wallet/?screen=send&chain=-125',
      '/wallet/?screen=send&to=alice.pax',
      '/wallet/?screen=tx-detail&hash=0x1234&page=details',
      '/wallet/?screen=token-detail&page=about',
      '/wallet/?screen=browser&screen=browser',
      '/wallet/settings?screen=settings',
      '/privacy?screen=settings',
    ]) {
      expect(parseRouteUrl(route).ok).toBe(false);
    }
  });

  it('defines complete state behavior and custody guards for every route', () => {
    expect(Object.keys(ROUTE_POLICIES).sort()).toEqual([...SHELL_ROUTE_NAMES].sort());
    for (const policy of Object.values(ROUTE_POLICIES)) {
      expect(Object.keys(policy.states)).toHaveLength(9);
      expect(Object.values(policy.states).every((state) => state === 'render')).toBe(true);
    }
    expect(
      routeGuard(
        { name: 'send' },
        {
          custody: 'injected',
          unlocked: false,
          hasAccount: true,
        }
      )
    ).toEqual({ allowed: false, recovery: { name: 'portfolio' } });
    expect(
      routeGuard(
        { name: 'contacts' },
        {
          custody: 'embedded',
          unlocked: true,
          hasAccount: false,
        }
      )
    ).toEqual({ allowed: false, recovery: { name: 'settings' } });
    expect(
      routeGuard(
        { name: 'send' },
        {
          custody: 'injected',
          unlocked: true,
          hasAccount: true,
        }
      )
    ).toEqual({ allowed: true });
    expect(
      routeGuard(
        { name: 'send' },
        {
          custody: 'embedded',
          unlocked: true,
          hasAccount: true,
        }
      )
    ).toEqual({ allowed: true });
  });

  it('round-trips the page, amount and chain parameters of every route that takes them', () => {
    for (const route of PAGED_ROUTES) {
      const parsed = parseRouteUrl(serializeRoute(route));
      expect(parsed).toEqual({ ok: true, value: route });
      expect(parseShellUrl(serializeRoute(route))).toEqual({
        ok: true,
        value: { route, replace: false },
      });
    }
    expect(serializeRoute({ name: 'settings', page: 'security/pin' })).toBe(
      '/wallet/?screen=settings&page=security%2Fpin'
    );
    expect(serializeRoute({ name: 'swap-review', page: 'result' })).toBe(
      '/wallet/?screen=swap-review&page=result'
    );
    expect(serializeRoute({ name: 'manage-tokens' })).toBe('/wallet/?screen=manage-tokens');
    expect(serializeRoute({ name: 'discover-tokens' })).toBe('/wallet/?screen=discover-tokens');
  });

  it('validates page paths: one to three lower-case slug segments', () => {
    for (const page of ['account', 'security/pin', 'contacts/new/edit', 'name/alice-1']) {
      expect(PAGE_RE.test(page)).toBe(true);
    }
    for (const page of [
      '',
      'Account',
      'a/b/c/d',
      '/a',
      'a/',
      'a//b',
      'a b',
      'a_b',
      '..',
      'a/../b',
    ]) {
      expect(PAGE_RE.test(page)).toBe(false);
    }
  });

  it('drops unknown keys, keys a route does not take and malformed pages, and asks for a URL rewrite', () => {
    const cases: [string, ShellRoute][] = [
      ['/wallet/?screen=portfolio&unknown=value', { name: 'portfolio' }],
      ['/wallet/?screen=portfolio&token=pax', { name: 'portfolio' }],
      ['/wallet/?screen=swap&token=pax&amount=1', { name: 'swap', token: 'pax' }],
      ['/wallet/?screen=swap&page=result', { name: 'swap' }],
      ['/wallet/?screen=receive&amount=1&chain=125', { name: 'receive' }],
      [
        '/wallet/?screen=receive&to=0x2222222222222222222222222222222222222222',
        { name: 'receive' },
      ],
      ['/wallet/?screen=manage-tokens&page=edit', { name: 'manage-tokens' }],
      ['/wallet/?screen=settings&page=Security', { name: 'settings' }],
      ['/wallet/?screen=settings&page=a/b/c/d', { name: 'settings' }],
      ['/wallet/?screen=pns&page=name/Alice', { name: 'pns' }],
      ['/wallet/?screen=send&utm_source=x', { name: 'send' }],
    ];
    for (const [url, route] of cases) {
      expect(parseRouteUrl(url)).toEqual({ ok: true, value: route });
      expect(parseShellUrl(url)).toEqual({ ok: true, value: { route, replace: true } });
    }
    // The strict boundary parser still refuses anything it would have to drop.
    expect(parseRouteQuery({ name: 'portfolio', token: 'pax' }).ok).toBe(false);
    expect(parseRouteQuery({ name: 'receive', amount: '1' }).ok).toBe(false);
    expect(parseRouteQuery({ name: 'settings', page: 'Bad' }).ok).toBe(false);
    expect(parseRouteQuery({ name: 'portfolio', unknown: 'value' }).ok).toBe(false);
    for (const url of ['http://example.com', 'https://user:pass@example.com']) {
      expect(parseRouteQuery({ name: 'browser', url }).ok).toBe(false);
    }
    expect(parseRouteQuery({ name: 'settings', page: 'security/pin' })).toEqual({
      ok: true,
      value: { name: 'settings', page: 'security/pin' },
    });
  });

  it('accepts amount and chain on the send route only', () => {
    expect(parseRouteUrl('/wallet/?screen=send&amount=0.25&chain=125')).toEqual({
      ok: true,
      value: { name: 'send', amount: '0.25', chain: '125' },
    });
    for (const name of ['receive', 'swap', 'swap-review', 'tx-detail', 'portfolio'] as const) {
      const extra = name === 'tx-detail' ? `&hash=0x${'3'.repeat(64)}` : '';
      const parsed = parseShellUrl(`/wallet/?screen=${name}${extra}&amount=1&chain=125`);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) continue;
      expect('amount' in parsed.value.route).toBe(false);
      expect('chain' in parsed.value.route).toBe(false);
      expect(parsed.value.replace).toBe(true);
    }
  });

  it('replaces the legacy contacts address by the contacts page of Settings', () => {
    expect(parseRouteUrl('/wallet/?screen=contacts')).toEqual({
      ok: true,
      value: { name: 'contacts' },
    });
    expect(parseShellUrl('/wallet/?screen=contacts')).toEqual({
      ok: true,
      value: { route: { name: 'settings', page: 'contacts' }, replace: true },
    });
    expect(normalizeRoute({ name: 'contacts' })).toEqual({
      route: { name: 'settings', page: 'contacts' },
      legacy: true,
    });
    expect(normalizeRoute({ name: 'settings' })).toEqual({
      route: { name: 'settings' },
      legacy: false,
    });
  });

  it('gives every route a kind and a cold-link parent tab', () => {
    expect(Object.keys(ROUTE_KIND).sort()).toEqual([...SHELL_ROUTE_NAMES].sort());
    expect(Object.keys(ROUTE_PARENT).sort()).toEqual([...SHELL_ROUTE_NAMES].sort());
    expect(ROUTE_KIND['manage-tokens']).toBe('sheet');
    expect(ROUTE_KIND['swap-review']).toBe('sheet');
    expect(ROUTE_KIND['discover-tokens']).toBe('pushed');
    expect(ROUTE_KIND.accounts).toBe('sheet');
    expect(parentTab('settings')).toBe('portfolio');
    expect(parentTab('contacts')).toBe('portfolio');
    expect(parentTab('swap-review')).toBe('swap');
    expect(parentTab('tx-detail')).toBe('transactions');
    expect(parentTab('pns')).toBe('discover');
    expect(parentTab('discover-tokens')).toBe('discover');
    expect(parentTab('manage-tokens')).toBe('portfolio');
    expect(
      routeGuard(
        { name: 'manage-tokens' },
        {
          custody: 'embedded',
          unlocked: false,
          hasAccount: true,
        }
      )
    ).toEqual({ allowed: false, recovery: { name: 'portfolio' } });
  });
});

function swapTokenSurvivesTheAddressAndTokenSymbolsAreOptional() {
  for (const token of ['pax', '0x1234567890abcdef1234567890abcdef12345678']) {
    const route: ShellRoute = { name: 'swap', token };
    expect(parseRouteUrl(serializeRoute(route))).toEqual({ ok: true, value: route });
    expect(parseShellUrl(serializeRoute(route))).toEqual({
      ok: true,
      value: { route, replace: false },
    });
  }
  for (const symbol of ['Wrapped PAX 2', '資産', 'A'.repeat(21), '']) {
    expect(
      parseShellUrl(`/wallet/?screen=token-detail&token=pax&symbol=${encodeURIComponent(symbol)}`)
    ).toEqual({
      ok: true,
      value: { route: { name: 'token-detail', token: 'pax' }, replace: true },
    });
  }
  expect(parseRouteUrl('/wallet/?screen=swap&token=unknown').ok).toBe(false);
  expect(parseRouteUrl('/wallet/?screen=token-detail&token=').ok).toBe(false);
}
it(
  swapTokenSurvivesTheAddressAndTokenSymbolsAreOptional.name,
  swapTokenSurvivesTheAddressAndTokenSymbolsAreOptional
);
