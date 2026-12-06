import { describe, expect, it } from 'vitest';
import {
  parseRouteUrl,
  serializeRoute,
  type ShellRouteName,
  type PushedRoute,
} from '@/domains/shell';
import {
  applyRoute,
  closeOverlay,
  closeSheet,
  currentStack,
  fromHistoryState,
  fromRoute,
  initialLocation,
  locationKey,
  navigate,
  OPEN_CONFIG,
  openOverlay,
  openSheet,
  pagePaths,
  pop,
  popToRoot,
  push,
  pushSheetPage,
  replace,
  retapAction,
  routeFromExternal,
  SHEET_LIMIT,
  SHEET_PAGE_LIMIT,
  switchTab,
  tabBarCovered,
  toHistoryState,
  topRoute,
  topSheet,
  toUrl,
  type NavigatorConfig,
  type ShellLocation,
} from './navigator';

const TOKEN = '0x1111111111111111111111111111111111111111';
const RECIPIENT = '0x2222222222222222222222222222222222222222';
const HASH = `0x${'a'.repeat(64)}`;

/** A registry like the views will register: send steps, settings pages, pns pages. */
const PAGES: Partial<Record<ShellRouteName, string[]>> = {
  send: ['to', 'to/amount', 'to/amount/review', 'result'],
  settings: ['account', 'contacts', 'security', 'security/pin', 'security/pin/change'],
  pns: ['register', 'name'],
  'swap-review': ['progress', 'result'],
};
const CONFIG: NavigatorConfig = {
  hasRoute: (name) => name !== 'manage-tokens',
  hasPage: (name, path) =>
    (PAGES[name] ?? []).includes(path) || (name === 'pns' && /^name\/[a-z0-9-]+$/.test(path)),
};

function sheetNames(loc: ShellLocation): string[][] {
  return loc.sheets.map((sheet) =>
    sheet.map((f) =>
      'page' in f.route && f.route.page ? `${f.route.name}:${f.route.page}` : f.route.name
    )
  );
}

function stackNames(loc: ShellLocation): string[] {
  return currentStack(loc).map((f) =>
    'page' in f.route && f.route.page ? `${f.route.name}:${f.route.page}` : f.route.name
  );
}

describe('shell navigator: tab stacks', () => {
  it('starts with one root frame per tab and keeps each tab stack across tab switches', () => {
    let loc = initialLocation();
    expect(loc.tab).toBe('portfolio');
    expect(Object.keys(loc.stacks)).toEqual(['portfolio', 'swap', 'transactions', 'discover']);
    loc = push(loc, { name: 'token-detail', token: TOKEN, symbol: 'TST' });
    expect(stackNames(loc)).toEqual(['portfolio', 'token-detail']);
    loc = switchTab(loc, 'discover');
    loc = push(loc, { screen: 'pns' });
    expect(stackNames(loc)).toEqual(['discover', 'pns']);
    loc = switchTab(loc, 'portfolio');
    expect(stackNames(loc)).toEqual(['portfolio', 'token-detail']);
    expect(topRoute(loc)).toEqual({ name: 'token-detail', token: TOKEN, symbol: 'TST' });
    loc = switchTab(loc, 'discover');
    expect(topRoute(loc)).toEqual({ name: 'pns' });
  });

  it('pops pushed pages one at a time and does nothing on a tab root', () => {
    let loc = push(initialLocation(), { name: 'token-detail', token: 'pax' });
    loc = push(loc, { name: 'token-detail', token: TOKEN });
    expect(currentStack(loc)).toHaveLength(3);
    loc = pop(loc);
    expect(topRoute(loc)).toEqual({ name: 'token-detail', token: 'pax' });
    loc = pop(loc);
    expect(topRoute(loc)).toEqual({ name: 'portfolio' });
    expect(pop(loc)).toBe(loc);
  });

  it('pops the current tab to its root and keeps root frame ids stable', () => {
    let loc = push(initialLocation(), { name: 'token-detail', token: 'pax' });
    loc = push(loc, { name: 'token-detail', token: TOKEN });
    const rootId = currentStack(loc)[0].id;
    loc = popToRoot(loc);
    expect(stackNames(loc)).toEqual(['portfolio']);
    expect(currentStack(loc)[0].id).toBe(rootId);
    expect(popToRoot(loc)).toBe(loc);
  });

  it('refuses a tab switch while a page sheet covers the tab bar', () => {
    const loc = openSheet(initialLocation(), { name: 'receive' });
    expect(tabBarCovered(loc)).toBe(true);
    expect(switchTab(loc, 'swap')).toBe(loc);
  });

  it('only pushes pushed routes and closes open sheets on push', () => {
    const base = initialLocation();
    expect(push(base, { name: 'send' } as never)).toBe(base);
    let loc = openSheet(base, { name: 'receive' });
    loc = push(loc, { name: 'token-detail', token: 'pax' });
    expect(loc.sheets).toHaveLength(0);
    expect(stackNames(loc)).toEqual(['portfolio', 'token-detail']);
  });
});

describe('shell navigator: pages of a pushed route', () => {
  it('pushes a page of the route on top as one frame; Back returns to the route root', () => {
    let loc = switchTab(initialLocation(), 'discover');
    loc = push(loc, { name: 'pns' }, CONFIG);
    const root = currentStack(loc)[1].id;
    loc = push(loc, { name: 'pns', page: 'name/alice' }, CONFIG);
    expect(stackNames(loc)).toEqual(['discover', 'pns', 'pns:name/alice']);
    expect(currentStack(loc)[1].id).toBe(root);
    expect(toUrl(loc)).toBe('/wallet/?screen=pns&page=name%2Falice');
    loc = pop(loc);
    expect(stackNames(loc)).toEqual(['discover', 'pns']);
    expect(currentStack(loc)[1].id).toBe(root);
  });

  it('pushes a page from a page of the same route and keeps the parameters of its root', () => {
    let loc = push(initialLocation(), { name: 'token-detail', token: TOKEN }, OPEN_CONFIG);
    loc = push(loc, { name: 'token-detail', token: TOKEN, page: 'about' }, OPEN_CONFIG);
    loc = push(loc, { name: 'token-detail', token: TOKEN, page: 'about/holders' }, OPEN_CONFIG);
    expect(stackNames(loc)).toEqual([
      'portfolio',
      'token-detail',
      'token-detail:about',
      'token-detail:about/holders',
    ]);
    expect(topRoute(loc)).toEqual({ name: 'token-detail', token: TOKEN, page: 'about/holders' });
  });

  it('replaces the top frame beyond the page limit, as sheets do', () => {
    let loc = switchTab(initialLocation(), 'discover');
    loc = push(loc, { name: 'pns' }, CONFIG);
    loc = push(loc, { name: 'pns', page: 'register' }, CONFIG);
    loc = push(loc, { name: 'pns', page: 'name' }, CONFIG);
    loc = push(loc, { name: 'pns', page: 'name/alice' }, CONFIG);
    expect(stackNames(loc)).toHaveLength(2 + SHEET_PAGE_LIMIT);
    loc = push(loc, { name: 'pns', page: 'name/bob' }, CONFIG);
    expect(stackNames(loc)).toEqual([
      'discover',
      'pns',
      'pns:register',
      'pns:name',
      'pns:name/bob',
    ]);
  });

  it('refuses a page that is not registered and pushes a new root for another token', () => {
    let loc = switchTab(initialLocation(), 'discover');
    loc = push(loc, { name: 'pns' }, CONFIG);
    expect(push(loc, { name: 'pns', page: 'unknown' }, CONFIG)).toBe(loc);
    let token = push(initialLocation(), { name: 'token-detail', token: TOKEN }, OPEN_CONFIG);
    token = push(token, { name: 'token-detail', token: RECIPIENT, page: 'about' }, OPEN_CONFIG);
    expect(stackNames(token)).toEqual([
      'portfolio',
      'token-detail',
      'token-detail',
      'token-detail:about',
    ]);
  });

  it('builds the root and the page frames of a cold link within the page limit', () => {
    const { location } = fromRoute({ name: 'pns', page: 'name/alice' }, CONFIG);
    expect(stackNames(location)).toEqual(['discover', 'pns', 'pns:name', 'pns:name/alice']);
  });
});

describe('shell navigator: page sheets', () => {
  it('keeps the pushed page under a sheet and returns to it when the sheet closes', () => {
    let loc = push(initialLocation(), { name: 'token-detail', token: 'pax' });
    loc = openSheet(loc, { name: 'send', token: 'pax' });
    expect(topRoute(loc)).toEqual({ name: 'send', token: 'pax' });
    expect(stackNames(loc)).toEqual(['portfolio', 'token-detail']);
    loc = pop(loc);
    expect(loc.sheets).toHaveLength(0);
    expect(topRoute(loc)).toEqual({ name: 'token-detail', token: 'pax' });
  });

  it(`opens at most ${SHEET_LIMIT} sheets; a third replaces the top one`, () => {
    let loc = openSheet(initialLocation(), { name: 'send' });
    loc = openSheet(loc, { name: 'receive' });
    expect(sheetNames(loc)).toEqual([['send'], ['receive']]);
    loc = openSheet(loc, { name: 'tx-detail', hash: HASH });
    expect(sheetNames(loc)).toEqual([['send'], ['tx-detail']]);
    loc = closeSheet(loc);
    expect(sheetNames(loc)).toEqual([['send']]);
    loc = openSheet(loc, { name: 'receive' });
    expect(closeSheet(loc, { all: true }).sheets).toEqual([]);
  });

  it('opens Settings inside the accounts host sheet', () => {
    let loc = openSheet(initialLocation(), { screen: 'settings' });
    expect(sheetNames(loc)).toEqual([['accounts', 'settings']]);
    expect(toUrl(loc)).toBe('/wallet/?screen=settings');
    loc = pop(loc);
    expect(sheetNames(loc)).toEqual([['accounts']]);
    loc = pop(loc);
    expect(loc.sheets).toEqual([]);
    // From the accounts sheet, the gear pushes Settings into the same sheet.
    loc = openSheet(initialLocation(), { name: 'accounts' });
    loc = pushSheetPage(loc, { name: 'settings' });
    expect(sheetNames(loc)).toEqual([['accounts', 'settings']]);
    loc = pushSheetPage(loc, 'contacts', CONFIG);
    expect(sheetNames(loc)).toEqual([['accounts', 'settings', 'settings:contacts']]);
    expect(toUrl(loc)).toBe('/wallet/?screen=settings&page=contacts');
  });

  it('opens standalone Settings over the current tab and pops back without Accounts', () => {
    const base = switchTab(initialLocation(), 'swap');
    let loc = openSheet(base, { name: 'settings' }, { standalone: true }, CONFIG);
    expect(sheetNames(loc)).toEqual([['settings']]);
    expect(loc.tab).toBe('swap');
    expect(toUrl(loc)).toBe('/wallet/?screen=settings');
    expect(closeSheet(loc)).toEqual({ ...base, seq: loc.seq });
    loc = pushSheetPage(loc, 'contacts', CONFIG);
    expect(sheetNames(loc)).toEqual([['settings', 'settings:contacts']]);
    expect(toUrl(loc)).toBe('/wallet/?screen=settings&page=contacts');
    loc = pop(loc);
    expect(sheetNames(loc)).toEqual([['settings']]);
    loc = pop(loc);
    expect(loc.sheets).toEqual([]);
    expect(topRoute(loc)).toEqual({ name: 'swap' });
    expect(tabBarCovered(loc)).toBe(false);
  });

  it('round-trips standalone Settings and its page frames through history state', () => {
    const base = push(initialLocation('discover'), { name: 'pns' }, CONFIG);
    const root = openSheet(base, { name: 'settings' }, { standalone: true }, CONFIG);
    const contacts = openSheet(
      base,
      { name: 'settings' },
      { standalone: true, page: 'contacts' },
      CONFIG
    );
    expect(sheetNames(contacts)).toEqual([['settings', 'settings:contacts']]);
    for (const [depth, location] of [root, contacts].entries()) {
      const state = JSON.parse(
        JSON.stringify(toHistoryState(location, 'settings-session', depth + 2))
      );
      const restored = fromHistoryState(state, 'settings-session', CONFIG);
      expect(restored).toEqual({ location, depth: depth + 2 });
      expect(closeSheet(restored!.location)).toEqual({ ...base, seq: location.seq });
    }
  });

  it(`holds the root page and at most ${SHEET_PAGE_LIMIT} pushed page frames beyond it`, () => {
    expect(SHEET_PAGE_LIMIT).toBe(3);
    let loc = openSheet(initialLocation(), { name: 'send' }, {}, CONFIG);
    loc = pushSheetPage(loc, 'to', CONFIG);
    loc = pushSheetPage(loc, 'to/amount', CONFIG);
    loc = pushSheetPage(loc, 'to/amount/review', CONFIG);
    expect(sheetNames(loc)).toEqual([
      ['send', 'send:to', 'send:to/amount', 'send:to/amount/review'],
    ]);
    // The result step is written with replaceState: it takes the place of the review frame.
    const result = replace(loc, { name: 'send', page: 'result' }, CONFIG);
    expect(sheetNames(result)).toEqual([['send', 'send:to', 'send:to/amount', 'send:result']]);
    expect(toUrl(result)).toBe('/wallet/?screen=send&page=result');
    // A fourth pushed page frame replaces the top one instead of growing the sheet.
    const fourth = pushSheetPage(loc, 'result', CONFIG);
    expect(topSheet(fourth)).toHaveLength(1 + SHEET_PAGE_LIMIT);
    expect(sheetNames(fourth)).toEqual([['send', 'send:to', 'send:to/amount', 'send:result']]);
  });

  it('does not count the accounts host frame toward the page limit', () => {
    let loc = openSheet(initialLocation(), { name: 'settings' }, {}, CONFIG);
    loc = pushSheetPage(loc, 'security', CONFIG);
    loc = pushSheetPage(loc, 'security/pin', CONFIG);
    loc = pushSheetPage(loc, 'security/pin/change', CONFIG);
    expect(sheetNames(loc)).toEqual([
      [
        'accounts',
        'settings',
        'settings:security',
        'settings:security/pin',
        'settings:security/pin/change',
      ],
    ]);
    const beyond = pushSheetPage(loc, 'account', CONFIG);
    expect(sheetNames(beyond)).toEqual([
      ['accounts', 'settings', 'settings:security', 'settings:security/pin', 'settings:account'],
    ]);
  });

  it('refuses a page that is not registered for the sheet route', () => {
    const loc = openSheet(initialLocation(), { name: 'send' }, {}, CONFIG);
    expect(pushSheetPage(loc, 'unknown', CONFIG)).toBe(loc);
    expect(pushSheetPage(loc, 'Bad Page', CONFIG)).toBe(loc);
    expect(pushSheetPage(initialLocation(), 'to', CONFIG)).toEqual(initialLocation());
  });

  it('writes the result page of swap review with replaceState semantics', () => {
    let loc = switchTab(initialLocation(), 'swap');
    loc = openSheet(loc, { name: 'swap-review' }, {}, CONFIG);
    loc = pushSheetPage(loc, 'progress', CONFIG);
    loc = replace(loc, { name: 'swap-review', page: 'result' }, CONFIG);
    expect(sheetNames(loc)).toEqual([['swap-review', 'swap-review:result']]);
    expect(toUrl(loc)).toBe('/wallet/?screen=swap-review&page=result');
  });
});

describe('shell navigator: cold links and reloads', () => {
  it('builds a pushed route over its parent tab root, with its page frames', () => {
    const { location, droppedPage } = fromRoute({ name: 'pns', page: 'name/alice' }, CONFIG);
    expect(droppedPage).toBe(false);
    expect(location.tab).toBe('discover');
    expect(stackNames(location)).toEqual(['discover', 'pns', 'pns:name', 'pns:name/alice']);
    expect(pop(location).stacks.discover.map((f) => f.route)).toEqual([
      { name: 'discover' },
      { name: 'pns' },
      { name: 'pns', page: 'name' },
    ]);
  });

  it('opens a sheet route over its parent tab with its page frames already pushed', () => {
    const send = fromRoute({ name: 'send', to: RECIPIENT, page: 'to/amount/review' }, CONFIG);
    expect(send.location.tab).toBe('portfolio');
    expect(sheetNames(send.location)).toEqual([
      ['send', 'send:to', 'send:to/amount', 'send:to/amount/review'],
    ]);
    expect(topRoute(send.location)).toEqual({
      name: 'send',
      to: RECIPIENT,
      page: 'to/amount/review',
    });
    const tx = fromRoute({ name: 'tx-detail', hash: HASH }, CONFIG);
    expect(tx.location.tab).toBe('transactions');
    expect(sheetNames(tx.location)).toEqual([['tx-detail']]);
    const review = fromRoute({ name: 'swap-review' }, CONFIG);
    expect(review.location.tab).toBe('swap');
  });

  it('builds accounts, Settings and its page frames for a settings link', () => {
    const { location } = fromRoute({ name: 'settings', page: 'security/pin' }, CONFIG);
    expect(location.tab).toBe('portfolio');
    expect(sheetNames(location)).toEqual([
      ['accounts', 'settings', 'settings:security', 'settings:security/pin'],
    ]);
    const legacy = fromRoute({ name: 'contacts' }, CONFIG);
    expect(sheetNames(legacy.location)).toEqual([['accounts', 'settings', 'settings:contacts']]);
  });

  it('drops a page that is not registered and shows the route root', () => {
    const { location, droppedPage } = fromRoute({ name: 'settings', page: 'unknown' }, CONFIG);
    expect(droppedPage).toBe(true);
    expect(sheetNames(location)).toEqual([['accounts', 'settings']]);
    expect(toUrl(location)).toBe('/wallet/?screen=settings');
  });

  it('falls back to the parent tab for a route no view registered', () => {
    const { location, droppedPage } = fromRoute({ name: 'manage-tokens' }, CONFIG);
    expect(droppedPage).toBe(true);
    expect(location).toEqual(initialLocation('portfolio'));
  });

  it('opens one frame per registered prefix and collapses deeper segments into the last frame', () => {
    expect(pagePaths('settings', 'security/pin/change', CONFIG)).toEqual([
      'security',
      'security/pin',
      'security/pin/change',
    ]);
    expect(pagePaths('settings', 'security/pin/change', CONFIG, 2)).toEqual([
      'security',
      'security/pin/change',
    ]);
    expect(pagePaths('settings', 'security/pin/change', CONFIG, 1)).toEqual([
      'security/pin/change',
    ]);
    expect(pagePaths('settings', 'nope', CONFIG)).toBeNull();
    expect(pagePaths('settings', 'Security', OPEN_CONFIG)).toBeNull();
  });

  it('starts a tab link on that tab root', () => {
    expect(fromRoute({ name: 'transactions' }).location).toEqual(initialLocation('transactions'));
  });
});

describe('shell navigator: history state', () => {
  it('round-trips the whole location through a history entry of the same session', () => {
    let loc = push(initialLocation(), { name: 'token-detail', token: TOKEN });
    loc = switchTab(loc, 'discover');
    loc = push(loc, { name: 'pns', page: 'register' }, CONFIG);
    loc = openSheet(loc, { name: 'settings' }, { page: 'contacts' }, CONFIG);
    loc = openOverlay(loc, 'token-actions');
    const state = JSON.parse(JSON.stringify(toHistoryState(loc, 'session-a', 4)));
    expect(state.paxportRoute).toBe('settings');
    expect(state.paxportDepth).toBe(4);
    const restored = fromHistoryState(state, 'session-a');
    expect(restored?.depth).toBe(4);
    expect(restored && locationKey(restored.location)).toBe(locationKey(loc));
  });

  it('ignores entries of another session and entries that were tampered with', () => {
    const loc = openSheet(initialLocation(), { name: 'send', to: RECIPIENT });
    const state = JSON.parse(JSON.stringify(toHistoryState(loc, 'session-a', 1)));
    expect(fromHistoryState(state, 'session-b')).toBeNull();
    expect(fromHistoryState(null, 'session-a')).toBeNull();
    expect(fromHistoryState({ ...state, paxportDepth: -1 }, 'session-a')).toBeNull();
    const hostile = JSON.parse(JSON.stringify(state));
    hostile.paxportLocation.sheets[0][0].route.to = 'javascript:alert(1)';
    expect(fromHistoryState(hostile, 'session-a')).toBeNull();
    const wrongKind = JSON.parse(JSON.stringify(state));
    wrongKind.paxportLocation.stacks.portfolio.push({ id: 'f9', route: { name: 'send' } });
    expect(fromHistoryState(wrongKind, 'session-a')).toBeNull();
    const tooMany = JSON.parse(JSON.stringify(state));
    tooMany.paxportLocation.sheets = [
      ...tooMany.paxportLocation.sheets,
      ...tooMany.paxportLocation.sheets,
      ...tooMany.paxportLocation.sheets,
    ];
    expect(fromHistoryState(tooMany, 'session-a')).toBeNull();
  });

  it('writes only the top frame into the URL', () => {
    let loc = push(initialLocation(), { name: 'token-detail', token: TOKEN, symbol: 'TST' });
    expect(toUrl(loc)).toBe(`/wallet/?screen=token-detail&token=${TOKEN}&symbol=TST`);
    loc = openSheet(loc, {
      name: 'send',
      token: 'pax',
      to: RECIPIENT,
      amount: '1.5',
      chain: '125',
    });
    expect(toUrl(loc)).toBe(`/wallet/?screen=send&token=pax&to=${RECIPIENT}&amount=1.5&chain=125`);
    expect(toUrl(initialLocation('swap'))).toBe('/wallet/?screen=swap');
    expect(toUrl(initialLocation())).toBe('/wallet/');
  });
});

describe('shell navigator: overlays, replace and external navigation', () => {
  it('keeps overlays out of the URL; back closes the top overlay first', () => {
    let loc = openSheet(initialLocation(), { name: 'receive' });
    const url = toUrl(loc);
    loc = openOverlay(loc, 'share');
    expect(toUrl(loc)).toBe(url);
    expect(loc.overlay).toBe('share');
    loc = pop(loc);
    expect(loc.overlay).toBeNull();
    expect(loc.sheets).toHaveLength(1);
    expect(closeOverlay(loc)).toBe(loc);
  });

  it('replaces the top frame without growing any stack', () => {
    let loc = push(initialLocation(), { name: 'token-detail', token: 'pax' });
    loc = replace(loc, { name: 'token-detail', token: TOKEN });
    expect(stackNames(loc)).toEqual(['portfolio', 'token-detail']);
    expect(topRoute(loc)).toEqual({ name: 'token-detail', token: TOKEN });
    // Guard recovery to a tab shows that tab's root with every sheet closed.
    loc = openSheet(loc, { name: 'send' });
    loc = replace(loc, { name: 'transactions' });
    expect(loc.tab).toBe('transactions');
    expect(loc.sheets).toEqual([]);
    expect(stackNames(loc)).toEqual(['transactions']);
  });

  it('sanitises an invalid replacement to the Wallet tab', () => {
    const loc = openSheet(initialLocation('swap'), { name: 'receive' });
    const next = replace(loc, { name: 'send', to: '0x1234' });
    expect(next.tab).toBe('portfolio');
    expect(next.sheets).toEqual([]);
    expect(toUrl(next)).toBe('/wallet/');
  });

  it('applies external routes: tab switch, push on the parent tab, or a sheet', () => {
    let loc = openSheet(initialLocation(), { name: 'receive' });
    loc = applyRoute(loc, { name: 'pns' });
    expect(loc.sheets).toEqual([]);
    expect(loc.tab).toBe('discover');
    expect(stackNames(loc)).toEqual(['discover', 'pns']);
    loc = applyRoute(loc, { name: 'tx-detail', hash: HASH });
    expect(sheetNames(loc)).toEqual([['tx-detail']]);
    loc = applyRoute(loc, { name: 'swap' });
    expect(loc.sheets).toEqual([]);
    expect(loc.tab).toBe('swap');
    loc = applyRoute(loc, { name: 'contacts' });
    expect(sheetNames(loc)).toEqual([['accounts', 'settings', 'settings:contacts']]);
  });

  it('navigates from inside a view: sheets stack, Settings pushes inside the accounts sheet', () => {
    let loc = openSheet(initialLocation(), { name: 'send' });
    loc = navigate(loc, { name: 'receive' });
    expect(sheetNames(loc)).toEqual([['send'], ['receive']]);
    loc = navigate(closeSheet(loc, { all: true }), { name: 'accounts' });
    loc = navigate(loc, { name: 'settings' });
    expect(sheetNames(loc)).toEqual([['accounts', 'settings']]);
    loc = navigate(loc, { name: 'contacts' }, CONFIG);
    expect(sheetNames(loc)).toEqual([['accounts', 'settings', 'settings:contacts']]);
    loc = navigate(loc, { name: 'discover' });
    expect(loc.sheets).toEqual([]);
    expect(loc.tab).toBe('discover');
  });

  it('re-tap of the active tab returns to its root before scrolling', () => {
    expect(retapAction({ depth: 3, armed: false, scrollTop: 200 })).toBe('pop-to-root');
    expect(retapAction({ depth: 3, armed: true, scrollTop: 0 })).toBe('pop-to-root');
    expect(retapAction({ depth: 1, armed: true, scrollTop: 50 })).toBe('scroll');
    expect(retapAction({ depth: 1, armed: false, scrollTop: 0 })).toBe('none');
  });
});

describe('shell navigator: desktop tab switch', () => {
  const settingsOpen = () =>
    openSheet(initialLocation(), { name: 'settings', page: 'contacts' }, {}, CONFIG);

  it('keeps ignoring the tab switch on the phone while a sheet is open', () => {
    const loc = settingsOpen();
    expect(switchTab(loc, 'swap', 'phone', CONFIG)).toBe(loc);
    expect(switchTab(loc, 'swap')).toBe(loc);
  });

  it('closes Settings (a page with panes on the desktop) and switches', () => {
    const loc = settingsOpen();
    const next = switchTab(loc, 'swap', 'desktop', CONFIG);
    expect(next.tab).toBe('swap');
    expect(next.sheets).toEqual([]);
    expect(next.overlay).toBeNull();
    expect(toUrl(next)).toBe('/wallet/?screen=swap');
  });

  it('closes Send (a form page on the desktop) and switches, even to the same tab', () => {
    const loc = openSheet(initialLocation(), { name: 'send', page: 'to/amount' }, {}, CONFIG);
    const other = switchTab(loc, 'transactions', 'desktop', CONFIG);
    expect(other.tab).toBe('transactions');
    expect(other.sheets).toEqual([]);
    const same = switchTab(loc, 'portfolio', 'desktop', CONFIG);
    expect(same.tab).toBe('portfolio');
    expect(same.sheets).toEqual([]);
  });

  it('ignores the switch on the desktop while only dialogs or popovers are open', () => {
    const receive = openSheet(initialLocation(), { name: 'receive' }, {}, CONFIG);
    expect(switchTab(receive, 'swap', 'desktop', CONFIG)).toBe(receive);
    const tx = openSheet(
      initialLocation('transactions'),
      { name: 'tx-detail', hash: HASH },
      {},
      CONFIG
    );
    expect(switchTab(tx, 'swap', 'desktop', CONFIG)).toBe(tx);
    const accounts = openSheet(initialLocation(), { name: 'accounts' }, {}, CONFIG);
    expect(switchTab(accounts, 'swap', 'desktop', CONFIG)).toBe(accounts);
  });

  it('closes every sheet when one of them is a page (Send under a receive dialog)', () => {
    const send = openSheet(initialLocation(), { name: 'send' }, {}, CONFIG);
    const both = openSheet(send, { name: 'receive' }, {}, CONFIG);
    const next = switchTab(both, 'discover', 'desktop', CONFIG);
    expect(next.sheets).toEqual([]);
    expect(next.tab).toBe('discover');
  });

  it('follows the registration hint over the default form', () => {
    const asDialog: NavigatorConfig = { ...CONFIG, desktopForm: () => 'dialog' };
    const loc = openSheet(initialLocation(), { name: 'settings' }, {}, asDialog);
    expect(switchTab(loc, 'swap', 'desktop', asDialog)).toBe(loc);
    const asPage: NavigatorConfig = { ...CONFIG, desktopForm: () => 'page' };
    const receive = openSheet(initialLocation(), { name: 'receive' }, {}, asPage);
    expect(switchTab(receive, 'swap', 'desktop', asPage).sheets).toEqual([]);
  });

  it('keeps the tab stacks and the URL grammar unchanged', () => {
    const pushed = push(initialLocation(), { name: 'token-detail', token: 'pax' }, CONFIG);
    const loc = openSheet(pushed, { name: 'settings' }, {}, CONFIG);
    const next = switchTab(loc, 'swap', 'desktop', CONFIG);
    expect(next.stacks).toBe(loc.stacks);
    const back = switchTab(next, 'portfolio', 'desktop', CONFIG);
    expect(toUrl(back)).toBe('/wallet/?screen=token-detail&token=pax');
  });
});

function pushedRoutesAlwaysRoundTripAndInvalidContractsStayPut() {
  const base = initialLocation();
  for (const token of ['pax', TOKEN, '0xABCDEF1234567890ABCDEF1234567890ABCDEF12']) {
    for (const symbol of [undefined, 'TST', 'Wrapped PAX 2', '資産', 'A'.repeat(21), '']) {
      const next = push(base, {
        name: 'token-detail',
        token,
        ...(symbol !== undefined ? { symbol } : {}),
      });
      const route = topRoute(next);
      expect(route).toMatchObject({ name: 'token-detail', token: token.toLowerCase() });
      expect(parseRouteUrl(serializeRoute(route))).toEqual({ ok: true, value: route });
      if (symbol === 'TST') expect(route).toHaveProperty('symbol', symbol);
      else expect(route).not.toHaveProperty('symbol');
    }
  }
  for (const input of [
    { name: 'pns', page: 'name/alice' },
    { name: 'discover-tokens', page: 'trending' },
  ] satisfies PushedRoute[]) {
    const next = push(base, input);
    for (const frame of currentStack(next)) {
      expect(parseRouteUrl(serializeRoute(frame.route))).toEqual({ ok: true, value: frame.route });
    }
  }
  for (const token of ['', 'unknown', '0x1234']) {
    expect(push(base, { name: 'token-detail', token })).toBe(base);
  }
}

function desktopCurrentPageLinkReturnsToItsRoot() {
  const pushed = push(initialLocation(), { name: 'token-detail', token: TOKEN });
  expect(topRoute(switchTab(pushed, 'portfolio', 'desktop'))).toEqual({ name: 'portfolio' });
  expect(switchTab(pushed, 'portfolio', 'phone')).toBe(pushed);
}

function repeatedSheetNavigationUsesTheExistingRouteRoot() {
  for (const name of ['send', 'settings'] as const) {
    const first = navigate(initialLocation(), { name }, CONFIG);
    expect(navigate(first, { name }, CONFIG)).toBe(first);
    const deeper = pushSheetPage(first, name === 'send' ? 'to/amount' : 'contacts', CONFIG);
    const next = navigate(deeper, { name }, CONFIG);
    expect(next.sheets).toHaveLength(1);
    expect(topRoute(next)).toEqual({ name });
    expect(topSheet(next)?.map((frame) => frame.id)).toEqual(
      topSheet(first)?.map((frame) => frame.id)
    );
  }
  const selected = navigate(initialLocation(), { name: 'swap', token: TOKEN });
  expect(topRoute(selected)).toEqual({ name: 'swap', token: TOKEN });
  expect(fromRoute({ name: 'swap', token: TOKEN }).location).toEqual(selected);
}

function savedLocationsCanBeValidatedAcrossReloads() {
  let loc = push(initialLocation(), { name: 'token-detail', token: TOKEN });
  loc = openSheet(loc, { name: 'accounts' });
  loc = openSheet(loc, { name: 'settings', page: 'contacts' }, {}, CONFIG);
  const state = JSON.parse(JSON.stringify(toHistoryState(loc, 'session-a', 3)));
  expect(fromHistoryState(state)?.location).toEqual(loc);
  expect(fromHistoryState(state, 'session-b')).toBeNull();
  const duplicate = structuredClone(state);
  duplicate.paxportLocation.sheets[0][0].id = 'root:portfolio';
  expect(fromHistoryState(duplicate)).toBeNull();
  const counter = structuredClone(state);
  counter.paxportLocation.seq = -1;
  expect(fromHistoryState(counter)).toBeNull();
  const unregistered: NavigatorConfig = {
    hasRoute: (name) => name !== 'token-detail',
    hasPage: () => true,
  };
  expect(fromHistoryState(state, undefined, unregistered)).toBeNull();
}

it(
  pushedRoutesAlwaysRoundTripAndInvalidContractsStayPut.name,
  pushedRoutesAlwaysRoundTripAndInvalidContractsStayPut
);
it(desktopCurrentPageLinkReturnsToItsRoot.name, desktopCurrentPageLinkReturnsToItsRoot);
it(
  repeatedSheetNavigationUsesTheExistingRouteRoot.name,
  repeatedSheetNavigationUsesTheExistingRouteRoot
);
it(savedLocationsCanBeValidatedAcrossReloads.name, savedLocationsCanBeValidatedAcrossReloads);

function notificationTargetsUseWalletUrlsAndRouteNames() {
  const origin = 'https://wallet.local';
  const route = {
    name: 'send',
    token: 'pax',
    to: RECIPIENT,
    amount: '2',
    chain: '125000007',
  } as const;
  const parsed = routeFromExternal(serializeRoute(route), origin);
  expect(parsed).toEqual(route);
  if (!parsed) throw new Error('The notification route must parse');
  const location = applyRoute(initialLocation(), parsed, CONFIG);
  expect(topRoute(location)).toEqual(route);
  expect(parseRouteUrl(toUrl(location))).toEqual({ ok: true, value: route });
  expect(
    fromHistoryState(toHistoryState(location, 'notification', 1), 'notification', CONFIG)?.location
  ).toEqual(location);
  for (const target of [
    undefined,
    {},
    '/wallet/?screen=send&to=bad',
    '/wallet/?screen=swap&screen=send',
    'web+paxeer:?screen=swap',
    'https://elsewhere.invalid/wallet/',
    'javascript:alert(1)',
    'x'.repeat(2049),
  ]) {
    expect(routeFromExternal(target, origin)).toBeNull();
  }
  expect(routeFromExternal('swap', origin)).toEqual({ name: 'swap' });
}
it(
  notificationTargetsUseWalletUrlsAndRouteNames.name,
  notificationTargetsUseWalletUrlsAndRouteNames
);
