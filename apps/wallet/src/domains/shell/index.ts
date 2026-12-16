import { issue, type BoundaryParser, type ParseResult } from '../shared';

/** Tab roots in tab-bar order. */
export const TAB_ROUTES = ['portfolio', 'swap', 'transactions', 'discover'] as const;
export type TabRoute = (typeof TAB_ROUTES)[number];

export const SHELL_ROUTE_NAMES = [
  'portfolio',
  'send',
  'receive',
  'transactions',
  'swap',
  'discover',
  'pns',
  'settings',
  'contacts',
  'token-detail',
  'tx-detail',
  'accounts',
  'swap-review',
  'manage-tokens',
  'discover-tokens',
  'browser',
  'agent-wallets',
] as const;

export type ShellRouteName = (typeof SHELL_ROUTE_NAMES)[number];
export type ShellRouteKind = 'tab' | 'pushed' | 'sheet';

/**
 * How each route is hosted by the shell. `contacts` is a legacy address: it is
 * normalised to the `contacts` page of the Settings sheet before it is shown.
 */
export const ROUTE_KIND: Readonly<Record<ShellRouteName, ShellRouteKind>> = {
  portfolio: 'tab',
  swap: 'tab',
  transactions: 'tab',
  discover: 'tab',
  'token-detail': 'pushed',
  pns: 'pushed',
  'discover-tokens': 'pushed',
  browser: 'pushed',
  'agent-wallets': 'pushed',
  accounts: 'sheet',
  settings: 'sheet',
  contacts: 'sheet',
  send: 'sheet',
  receive: 'sheet',
  'tx-detail': 'sheet',
  'swap-review': 'sheet',
  'manage-tokens': 'sheet',
};

/** Cold-link parent of each route (back rule with no in-session history). */
export const ROUTE_PARENT: Readonly<Record<ShellRouteName, TabRoute | ShellRouteName>> = {
  portfolio: 'portfolio',
  swap: 'swap',
  transactions: 'transactions',
  discover: 'discover',
  'token-detail': 'portfolio',
  pns: 'discover',
  'discover-tokens': 'discover',
  browser: 'discover',
  'agent-wallets': 'settings',
  accounts: 'portfolio',
  settings: 'accounts',
  contacts: 'settings',
  send: 'portfolio',
  receive: 'portfolio',
  'tx-detail': 'transactions',
  'swap-review': 'swap',
  'manage-tokens': 'portfolio',
};

/** Page layout of a route on the desktop interface: a centred card column, the full content width, or a text measure. */
export type DesktopLayout = 'form' | 'wide' | 'prose';
/** How the desktop interface presents a route (the phone presents it by `ROUTE_KIND`). */
export type DesktopForm = 'page' | 'dialog' | 'alertdialog' | 'popover' | 'pane';

/**
 * Desktop presentation of each route by default; a registration's `desktop` hint overrides it.
 * The URL of a route is the same on both interfaces; only its presentation differs.
 * Pages of a route inherit its form unless the registration names one for the page
 * (Settings pages are panes, the review step of Send an alertdialog, and so on).
 */
export const DESKTOP_FORM: Readonly<
  Record<ShellRouteName, { layout: DesktopLayout; form: DesktopForm }>
> = {
  portfolio: { layout: 'wide', form: 'page' },
  swap: { layout: 'wide', form: 'page' },
  transactions: { layout: 'wide', form: 'page' },
  discover: { layout: 'wide', form: 'page' },
  'token-detail': { layout: 'wide', form: 'page' },
  'discover-tokens': { layout: 'wide', form: 'page' },
  browser: { layout: 'wide', form: 'page' },
  'agent-wallets': { layout: 'wide', form: 'page' },
  pns: { layout: 'form', form: 'page' },
  accounts: { layout: 'form', form: 'popover' },
  settings: { layout: 'wide', form: 'page' },
  contacts: { layout: 'wide', form: 'pane' },
  send: { layout: 'form', form: 'page' },
  receive: { layout: 'form', form: 'dialog' },
  'tx-detail': { layout: 'form', form: 'dialog' },
  'swap-review': { layout: 'form', form: 'alertdialog' },
  'manage-tokens': { layout: 'form', form: 'popover' },
};

/** A `page` path: one to three lower-case slug segments. */
export const PAGE_RE = /^[a-z0-9-]+(\/[a-z0-9-]+){0,2}$/;

type PageParam = { readonly page?: string };

export type TabRouteValue =
  | { readonly name: Exclude<TabRoute, 'swap'> }
  | { readonly name: 'swap'; readonly token?: string };

export type PushedRoute =
  | ({
      readonly name: 'token-detail';
      readonly token: string;
      readonly symbol?: string;
    } & PageParam)
  | ({ readonly name: 'pns' } & PageParam)
  | ({ readonly name: 'browser' } & PageParam)
  | ({ readonly name: 'agent-wallets' } & PageParam)
  | ({ readonly name: 'discover-tokens' } & PageParam);

export type SheetRoute =
  | ({ readonly name: 'accounts' } & PageParam)
  | ({ readonly name: 'settings' } & PageParam)
  | ({ readonly name: 'contacts' } & PageParam)
  | ({
      readonly name: 'send';
      readonly token?: string;
      readonly to?: string;
      readonly amount?: string;
      readonly chain?: string;
    } & PageParam)
  | ({ readonly name: 'receive' } & PageParam)
  | ({ readonly name: 'tx-detail'; readonly hash: string } & PageParam)
  | ({ readonly name: 'swap-review' } & PageParam)
  | ({ readonly name: 'manage-tokens' } & PageParam);

export type ShellRoute = TabRouteValue | PushedRoute | SheetRoute;

export type CustodyMode = 'embedded' | 'injected' | 'local';
export type RouteDataState =
  | 'loading'
  | 'empty'
  | 'stale'
  | 'partial'
  | 'offline'
  | 'permission-denied'
  | 'recoverable-error'
  | 'terminal-error'
  | 'ready';

export interface RoutePolicy {
  readonly custody: readonly CustodyMode[];
  readonly requiresUnlocked: boolean;
  readonly requiresAccount: boolean;
  readonly feature?: string;
  readonly recovery: ShellRouteName;
  readonly states: Readonly<Record<RouteDataState, 'render' | 'not-applicable'>>;
  readonly draftLifetime: 'route' | 'session-observation' | 'none';
}

const ALL_STATES: Readonly<Record<RouteDataState, 'render'>> = {
  loading: 'render',
  empty: 'render',
  stale: 'render',
  partial: 'render',
  offline: 'render',
  'permission-denied': 'render',
  'recoverable-error': 'render',
  'terminal-error': 'render',
  ready: 'render',
};

const ALL_CUSTODY: readonly CustodyMode[] = ['embedded', 'injected', 'local'];

function policy(custody: readonly CustodyMode[], options: Partial<RoutePolicy> = {}): RoutePolicy {
  return {
    custody,
    requiresUnlocked: true,
    requiresAccount: true,
    recovery: 'portfolio',
    states: ALL_STATES,
    draftLifetime: 'none',
    ...options,
  };
}

export const ROUTE_POLICIES: Readonly<Record<ShellRouteName, RoutePolicy>> = {
  portfolio: policy(ALL_CUSTODY),
  send: policy(ALL_CUSTODY, { draftLifetime: 'route' }),
  receive: policy(ALL_CUSTODY),
  transactions: policy(ALL_CUSTODY),
  swap: policy(ALL_CUSTODY, { draftLifetime: 'route' }),
  discover: policy(ALL_CUSTODY),
  pns: policy(ALL_CUSTODY, { recovery: 'discover' }),
  settings: policy(ALL_CUSTODY),
  contacts: policy(ALL_CUSTODY, { recovery: 'settings' }),
  'token-detail': policy(ALL_CUSTODY),
  'tx-detail': policy(ALL_CUSTODY, {
    recovery: 'transactions',
    draftLifetime: 'session-observation',
  }),
  accounts: policy(ALL_CUSTODY),
  'swap-review': policy(ALL_CUSTODY, { recovery: 'swap', draftLifetime: 'route' }),
  'manage-tokens': policy(ALL_CUSTODY, { recovery: 'portfolio' }),
  'discover-tokens': policy(ALL_CUSTODY, { recovery: 'discover' }),
  browser: policy(ALL_CUSTODY, { recovery: 'discover' }),
  'agent-wallets': policy(ALL_CUSTODY, { recovery: 'settings' }),
};

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const HASH = /^0x[0-9a-fA-F]{64}$/;
const SYMBOL = /^[A-Za-z0-9._+-]{1,20}$/;
const AMOUNT = /^\d+(\.\d+)?$/;
const CHAIN = /^[1-9]\d{0,15}$/;

/** Query keys the route grammar knows. Any other key is dropped. */
const KNOWN_KEYS = ['screen', 'token', 'symbol', 'hash', 'to', 'amount', 'chain', 'page'] as const;

/** The parameters each route accepts besides `screen`. */
const ROUTE_PARAMS: Readonly<Record<ShellRouteName, readonly string[]>> = {
  portfolio: [],
  swap: ['token'],
  transactions: [],
  discover: [],
  'token-detail': ['token', 'symbol', 'page'],
  pns: ['page'],
  'discover-tokens': ['page'],
  browser: ['page'],
  'agent-wallets': ['page'],
  accounts: ['page'],
  settings: ['page'],
  contacts: [],
  send: ['token', 'to', 'amount', 'chain', 'page'],
  receive: ['page'],
  'tx-detail': ['hash', 'page'],
  'swap-review': ['page'],
  'manage-tokens': [],
};

export function isShellRouteName(value: unknown): value is ShellRouteName {
  return typeof value === 'string' && (SHELL_ROUTE_NAMES as readonly string[]).includes(value);
}

export function isTabRoute(value: unknown): value is TabRoute {
  return typeof value === 'string' && (TAB_ROUTES as readonly string[]).includes(value);
}

export function routeKind(route: ShellRoute | ShellRouteName): ShellRouteKind {
  return ROUTE_KIND[typeof route === 'string' ? route : route.name];
}

/** The tab a route belongs to on a cold link (walks `ROUTE_PARENT`). */
export function parentTab(name: ShellRouteName): TabRoute {
  let current: ShellRouteName = name;
  for (let guard = 0; guard < SHELL_ROUTE_NAMES.length; guard += 1) {
    if (isTabRoute(current)) return current;
    current = ROUTE_PARENT[current];
  }
  return 'portfolio';
}

function invalid(message: string): ParseResult<never> {
  return issue('$route', 'invalid_format', message);
}

export interface ParsedShellUrl {
  /** The route to show (legacy `contacts` already normalised). */
  readonly route: ShellRoute;
  /** True when the URL must be rewritten with replaceState (dropped keys, legacy address, dropped page). */
  readonly replace: boolean;
}

interface RawParse {
  readonly route: ShellRoute;
  readonly dropped: boolean;
}

function parseRaw(input: string | URL): ParseResult<RawParse> {
  let url: URL;
  try {
    url = input instanceof URL ? input : new URL(input, 'https://wallet.local/wallet/');
  } catch {
    return invalid('Route URL is invalid');
  }
  if (url.pathname !== '/wallet/') return invalid('Route path is invalid');
  const keys = [...url.searchParams.keys()];
  if (new Set(keys).size !== keys.length) {
    return invalid('Route query contains duplicate fields');
  }
  const name = url.searchParams.get('screen') ?? 'portfolio';
  if (!isShellRouteName(name)) {
    return issue('$route.name', 'unsupported_value', 'Route is unsupported');
  }
  const accepted = ROUTE_PARAMS[name];
  let dropped = keys.some(
    (key) =>
      key !== 'screen' &&
      (!(KNOWN_KEYS as readonly string[]).includes(key) || !accepted.includes(key))
  );
  const get = (key: string): string | null =>
    accepted.includes(key) ? url.searchParams.get(key) : null;

  let page: string | undefined;
  const rawPage = get('page');
  if (rawPage !== null) {
    if (PAGE_RE.test(rawPage)) page = rawPage;
    else dropped = true;
  }
  const withPage = page ? { page } : {};

  switch (name) {
    case 'portfolio':
    case 'transactions':
    case 'discover':
      return { ok: true, value: { route: { name }, dropped } };
    case 'swap': {
      const token = get('token');
      if (token !== null && token !== 'pax' && !ADDRESS.test(token)) {
        return invalid('Swap token is invalid');
      }
      return {
        ok: true,
        value: { route: { name, ...(token ? { token: token.toLowerCase() } : {}) }, dropped },
      };
    }
    case 'send': {
      const token = get('token');
      const to = get('to');
      const amount = get('amount');
      const chain = get('chain');
      if (token !== null && token !== 'pax' && !ADDRESS.test(token)) {
        return invalid('Send token is invalid');
      }
      if (to !== null && !ADDRESS.test(to)) return invalid('Send destination is invalid');
      if (amount !== null && !AMOUNT.test(amount)) return invalid('Send amount is invalid');
      if (chain !== null && !CHAIN.test(chain)) return invalid('Send chain is invalid');
      return {
        ok: true,
        value: {
          route: {
            name: 'send',
            ...(token ? { token: token.toLowerCase() } : {}),
            ...(to ? { to: to.toLowerCase() } : {}),
            ...(amount ? { amount } : {}),
            ...(chain ? { chain } : {}),
            ...withPage,
          },
          dropped,
        },
      };
    }
    case 'token-detail': {
      const token = get('token');
      const symbol = get('symbol');
      if (!token || (token !== 'pax' && !ADDRESS.test(token))) {
        return invalid('Token route is invalid');
      }
      const keepSymbol = symbol !== null && SYMBOL.test(symbol);
      if (symbol !== null && !keepSymbol) dropped = true;
      return {
        ok: true,
        value: {
          route: {
            name,
            token: token.toLowerCase(),
            ...(keepSymbol ? { symbol } : {}),
            ...withPage,
          },
          dropped,
        },
      };
    }
    case 'tx-detail': {
      const hash = get('hash');
      if (!hash || !HASH.test(hash)) return invalid('Transaction route is invalid');
      return {
        ok: true,
        value: { route: { name, hash: hash.toLowerCase(), ...withPage }, dropped },
      };
    }
    case 'contacts':
    case 'manage-tokens':
      return { ok: true, value: { route: { name }, dropped } };
    default:
      return { ok: true, value: { route: { name, ...withPage } as ShellRoute, dropped } };
  }
}

/**
 * Parses a wallet URL into the route it addresses. Keys the route does not take
 * are dropped; duplicate keys, unknown screens and malformed values are rejected.
 * The legacy `contacts` address is returned as is; `parseShellUrl` normalises it.
 */
export function parseRouteUrl(input: string | URL): ParseResult<ShellRoute> {
  const parsed = parseRaw(input);
  return parsed.ok ? { ok: true, value: parsed.value.route } : parsed;
}

/** Legacy addresses mapped to their current route. */
export function normalizeRoute(route: ShellRoute): { route: ShellRoute; legacy: boolean } {
  if (route.name === 'contacts') {
    return { route: { name: 'settings', page: 'contacts' }, legacy: true };
  }
  return { route, legacy: false };
}

/** Parses and normalises a wallet URL for the shell, with the replaceState flag. */
export function parseShellUrl(input: string | URL): ParseResult<ParsedShellUrl> {
  const parsed = parseRaw(input);
  if (!parsed.ok) return parsed;
  const normalized = normalizeRoute(parsed.value.route);
  return {
    ok: true,
    value: { route: normalized.route, replace: parsed.value.dropped || normalized.legacy },
  };
}

export const parseRouteQuery: BoundaryParser<ShellRoute> = (input) => {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return invalid('Route query is invalid');
  }
  const source = input as Record<string, unknown>;
  const name = source.name;
  if (typeof name !== 'string') return invalid('Route query is invalid');
  const url = new URL('https://wallet.local/wallet/');
  for (const [key, value] of Object.entries(source)) {
    if (typeof value !== 'string') return invalid('Route query is invalid');
    let target = key === 'name' ? 'screen' : key;
    if (key === 'value') {
      target =
        name === 'tx-detail'
          ? 'hash'
          : name === 'token-detail' || name === 'send'
            ? 'token'
            : 'value';
    }
    if (!(KNOWN_KEYS as readonly string[]).includes(target)) {
      return invalid('Route query contains unknown fields');
    }
    url.searchParams.set(target, value);
  }
  const parsed = parseRaw(url);
  if (!parsed.ok) return parsed;
  return parsed.value.dropped
    ? invalid('Route query contains unexpected parameters')
    : { ok: true, value: parsed.value.route };
};

/** Writes the URL of one route (path + query). */
export function serializeRoute(route: ShellRoute): string {
  const url = new URL('/wallet/', 'https://wallet.local');
  if (route.name !== 'portfolio') url.searchParams.set('screen', route.name);
  switch (route.name) {
    case 'swap':
      if (route.token) url.searchParams.set('token', route.token);
      break;
    case 'send':
      if (route.token) url.searchParams.set('token', route.token);
      if (route.to) url.searchParams.set('to', route.to);
      if (route.amount) url.searchParams.set('amount', route.amount);
      if (route.chain) url.searchParams.set('chain', route.chain);
      break;
    case 'token-detail':
      url.searchParams.set('token', route.token);
      if (route.symbol) url.searchParams.set('symbol', route.symbol);
      break;
    case 'tx-detail':
      url.searchParams.set('hash', route.hash);
      break;
  }
  const page = 'page' in route ? route.page : undefined;
  if (page && ROUTE_PARAMS[route.name].includes('page')) url.searchParams.set('page', page);
  return `${url.pathname}${url.search}`;
}

export function routeGuard(
  route: ShellRoute,
  context: {
    custody: CustodyMode;
    unlocked: boolean;
    hasAccount: boolean;
    features?: ReadonlySet<string>;
  }
): { allowed: true } | { allowed: false; recovery: ShellRoute } {
  const policy = ROUTE_POLICIES[route.name];
  const denied =
    !policy.custody.includes(context.custody) ||
    (policy.requiresUnlocked && !context.unlocked) ||
    (policy.requiresAccount && !context.hasAccount) ||
    (policy.feature !== undefined && !context.features?.has(policy.feature));
  return denied
    ? { allowed: false, recovery: { name: policy.recovery } as ShellRoute }
    : { allowed: true };
}
