/**
 * Navigation model of the wallet shell: one stack per tab, up to two page
 * sheets (each a stack of frames), and one overlay id. Navigation steps return
 * new locations; `ShellProvider` maps the results onto the history API. At browser
 * startup the protocol URL is rewritten before the provider reads its cold link.
 */
import { useContext, useEffect, useSyncExternalStore } from 'react';
import {
  DESKTOP_FORM,
  isShellRouteName,
  isTabRoute,
  normalizeRoute,
  PAGE_RE,
  parentTab,
  parseRouteUrl,
  ROUTE_KIND,
  serializeRoute,
  TAB_ROUTES,
  type DesktopForm,
  type ShellRoute,
  type ShellRouteName,
  type SheetRoute,
  type PushedRoute,
  type TabRoute,
} from '@/domains/shell';
import { parseProtocolUrl } from '@/domains/shell/protocol';
import { useWallet } from '@/wallet/WalletProvider';
import { useSetupHold } from '@/widgets/walletSetup/hold';
import { ShellCoreContext } from './context';
import { registerShellHost } from './registerShellRoute';

let pendingProtocolRoute: ShellRoute | null = null;
const protocolListeners = new Set<() => void>();

function setPendingProtocolRoute(route: ShellRoute | null): void {
  pendingProtocolRoute = route;
  protocolListeners.forEach((listener) => listener());
}

function subscribeProtocolRoute(listener: () => void): () => void {
  protocolListeners.add(listener);
  return () => {
    protocolListeners.delete(listener);
  };
}

function ProtocolNavigationHost(): null {
  const route = useSyncExternalStore(
    subscribeProtocolRoute,
    () => pendingProtocolRoute,
    () => null
  );
  const { status, activeAccount } = useWallet();
  const setupHold = useSetupHold();
  const shell = useContext(ShellCoreContext);

  useEffect(() => {
    if (!route || status !== 'ready' || !activeAccount || setupHold || !shell || shell.holds.length)
      return;
    let cancelled = false;
    // Setup can replace the URL during this commit; deliver the retained link after it settles.
    queueMicrotask(() => {
      if (cancelled || pendingProtocolRoute !== route) return;
      setPendingProtocolRoute(null);
      shell.replace(route);
    });
    return () => {
      cancelled = true;
    };
  }, [route, status, activeAccount, setupHold, shell]);

  return null;
}

export function rewriteProtocolLocation(browser: Pick<Window, 'location' | 'history'>): boolean {
  const parsed = parseProtocolUrl(browser.location.href);
  if (parsed === null) return false;
  const route: ShellRoute = parsed.ok ? parsed.value : { name: 'portfolio' };
  browser.history.replaceState(null, '', serializeRoute(route));
  setPendingProtocolRoute(parsed.ok ? route : null);
  if (parsed.ok) registerShellHost('protocol-navigation', ProtocolNavigationHost);
  return true;
}

if (typeof window !== 'undefined') rewriteProtocolLocation(window);

export interface ShellFrame {
  /** Stable id: `root:<tab>` for tab roots, `f<n>` otherwise. Keys mounting, scroll and headers. */
  readonly id: string;
  readonly route: ShellRoute;
}

/** One page sheet: its frames, bottom first. */
export type SheetFrame = ShellFrame;

export interface ShellLocation {
  readonly tab: TabRoute;
  readonly stacks: Readonly<Record<TabRoute, readonly ShellFrame[]>>;
  readonly sheets: readonly (readonly SheetFrame[])[];
  readonly overlay: string | null;
  /** Id counter, so the reducer stays pure. */
  readonly seq: number;
}

export interface NavigatorConfig {
  /** Whether a view is registered for the route. Unregistered routes fall back to their parent. */
  hasRoute(name: ShellRouteName): boolean;
  /** Whether `path` is a registered page of the route. */
  hasPage(name: ShellRouteName, path: string): boolean;
  /** Desktop form of a route (its page included); defaults to `DESKTOP_FORM`. */
  desktopForm?(route: ShellRoute): DesktopForm;
}

/** The interface a step is taken in (a type of `theme/interface`, repeated to keep this model pure). */
export type NavigatorInterface = 'phone' | 'desktop';

/** Accepts every route and every well-formed page (used before registration and in tests). */
export const OPEN_CONFIG: NavigatorConfig = {
  hasRoute: () => true,
  hasPage: (_name, path) => PAGE_RE.test(path),
};

/** Page frames a sheet or a pushed route may hold beyond its root (the accounts host frame does not count). */
export const SHEET_PAGE_LIMIT = 3;
/** Page sheets open at once. */
export const SHEET_LIMIT = 2;

const ROOT_PREFIX = 'root:';

export function rootFrameId(tab: TabRoute): string {
  return `${ROOT_PREFIX}${tab}`;
}

export function initialLocation(tab: TabRoute = 'portfolio'): ShellLocation {
  const stacks = {} as Record<TabRoute, readonly ShellFrame[]>;
  for (const each of TAB_ROUTES) stacks[each] = [{ id: rootFrameId(each), route: { name: each } }];
  return { tab, stacks, sheets: [], overlay: null, seq: 0 };
}

// ── route input (accepts the `screen` spelling of the interface text) ─────────

type ScreenSpelling<R> = R extends { readonly name: infer N }
  ? Omit<R, 'name'> & { readonly screen: N }
  : never;

/** A route given either as `{name: …}` or as `{screen: …}`. */
export type RouteInput<R extends ShellRoute = ShellRoute> = R | ScreenSpelling<R>;

export function toRoute<R extends ShellRoute>(input: RouteInput<R>): R {
  if ('screen' in input) {
    const { screen, ...rest } = input as { screen: R['name'] } & Record<string, unknown>;
    return { name: screen, ...rest } as unknown as R;
  }
  return input as R;
}

// ── helpers ──────────────────────────────────────────────────────────────────

function pageOf(route: ShellRoute): string | undefined {
  return 'page' in route ? route.page : undefined;
}

function withoutPage(route: ShellRoute): ShellRoute {
  if (!('page' in route) || route.page === undefined) return route;
  const { page: _page, ...rest } = route as ShellRoute & { page?: string };
  return rest as ShellRoute;
}

function withPage(route: ShellRoute, page: string | undefined): ShellRoute {
  const base = withoutPage(route);
  return page ? ({ ...base, page } as ShellRoute) : base;
}

/** Validates a route by writing and re-reading its URL; null when it does not survive. */
export function sanitizeRoute(route: ShellRoute): ShellRoute | null {
  if (!isShellRouteName((route as { name?: unknown }).name)) return null;
  const parsed = parseRouteUrl(serializeRoute(route));
  if (!parsed.ok) return null;
  const page = pageOf(route);
  if (page !== undefined && pageOf(parsed.value) !== page) return null;
  return parsed.value;
}

function nextId(loc: ShellLocation): [string, number] {
  const seq = loc.seq + 1;
  return [`f${seq}`, seq];
}

/**
 * Page frames of one page path: every registered prefix, the full path last.
 * At most `limit` frames; deeper prefixes collapse into the last frame.
 * Returns null when the full path is not registered (the page is dropped).
 */
export function pagePaths(
  name: ShellRouteName,
  path: string,
  cfg: NavigatorConfig,
  limit = Number.POSITIVE_INFINITY
): string[] | null {
  if (!PAGE_RE.test(path) || !cfg.hasPage(name, path)) return null;
  const segments = path.split('/');
  const prefixes: string[] = [];
  for (let i = 1; i < segments.length; i += 1) {
    const prefix = segments.slice(0, i).join('/');
    if (cfg.hasPage(name, prefix)) prefixes.push(prefix);
  }
  const keep = Math.max(0, limit - 1);
  return [...prefixes.slice(0, keep), path];
}

/** The frames of one route: its root and its page frames (an unregistered page is dropped). */
function routeFrames(
  loc: ShellLocation,
  route: ShellRoute,
  cfg: NavigatorConfig,
  limit: number
): { frames: ShellFrame[]; seq: number; droppedPage: boolean } {
  let seq = loc.seq;
  const make = (r: ShellRoute): ShellFrame => {
    seq += 1;
    return { id: `f${seq}`, route: r };
  };
  const page = pageOf(route);
  const root = withoutPage(route);
  const frames = [make(root)];
  let droppedPage = false;
  if (page !== undefined) {
    const paths = pagePaths(route.name, page, cfg, limit);
    if (paths) for (const p of paths) frames.push(make(withPage(root, p)));
    else droppedPage = true;
  }
  return { frames, seq, droppedPage };
}

/** Frames counted toward the sheet page limit: from the last route root to the top. */
function pageFramesFromRoot(sheet: readonly SheetFrame[]): number {
  let count = 0;
  for (let i = sheet.length - 1; i >= 0; i -= 1) {
    if (pageOf(sheet[i].route) === undefined) return count;
    count += 1;
  }
  return count;
}

// ── queries ──────────────────────────────────────────────────────────────────

export function currentStack(loc: ShellLocation): readonly ShellFrame[] {
  return loc.stacks[loc.tab];
}

export function topSheet(loc: ShellLocation): readonly SheetFrame[] | null {
  return loc.sheets.length ? loc.sheets[loc.sheets.length - 1] : null;
}

export function topFrame(loc: ShellLocation): ShellFrame {
  const sheet = topSheet(loc);
  if (sheet && sheet.length) return sheet[sheet.length - 1];
  const stack = currentStack(loc);
  return stack[stack.length - 1];
}

export function topRoute(loc: ShellLocation): ShellRoute {
  return topFrame(loc).route;
}

/** URL of a location: the top frame's route only. */
export function toUrl(loc: ShellLocation): string {
  return serializeRoute(topRoute(loc));
}

export function historyLocations(loc: ShellLocation): ShellLocation[] {
  const path = [loc];
  let current = loc;
  for (;;) {
    const next = pop(current);
    if (next === current) return path.reverse();
    path.push(next);
    current = next;
  }
}

/** Structural identity of a location (ignores the id counter). */
export function locationKey(loc: ShellLocation): string {
  const frames = (list: readonly ShellFrame[]) =>
    list.map((f) => `${f.id}|${serializeRoute(f.route)}`);
  const stacks = TAB_ROUTES.map((tab) => frames(loc.stacks[tab]));
  return JSON.stringify({ t: loc.tab, s: stacks, h: loc.sheets.map(frames), o: loc.overlay });
}

// ── reducer ──────────────────────────────────────────────────────────────────

function formOf(route: ShellRoute, cfg: NavigatorConfig): DesktopForm {
  if (cfg.desktopForm) return cfg.desktopForm(route);
  const page = pageOf(route);
  if (page !== undefined && route.name === 'settings') return 'pane';
  return DESKTOP_FORM[route.name].form;
}

/**
 * Whether an open sheet is presented as a page or a settings pane on the desktop
 * interface (Settings, Send): the header's page links stay visible over it.
 */
export function sheetIsDesktopPage(
  sheet: readonly SheetFrame[],
  cfg: NavigatorConfig = OPEN_CONFIG
): boolean {
  return sheet.some((frame) => {
    const form = formOf(frame.route, cfg);
    return form === 'page' || form === 'pane';
  });
}

/**
 * Tab switch. On the phone a no-op while a page sheet is open (the tab bar is covered).
 * On the desktop the page links stay visible: while a sheet presented as a page or pane
 * is open (Settings, Send), every sheet closes and the tab is shown; with only dialogs or
 * popovers open the switch is still ignored (they are closed first).
 */
export function switchTab(
  loc: ShellLocation,
  tab: TabRoute,
  iface: NavigatorInterface = 'phone',
  cfg: NavigatorConfig = OPEN_CONFIG
): ShellLocation {
  if (loc.sheets.length) {
    if (iface !== 'desktop' || !loc.sheets.some((sheet) => sheetIsDesktopPage(sheet, cfg))) {
      return loc;
    }
    return { ...loc, tab, sheets: [], overlay: null };
  }
  if (loc.tab === tab) return iface === 'desktop' ? popToRoot(loc) : loc;
  return { ...loc, tab, overlay: null };
}

/** Same route root (name and parameters, the page ignored). */
function sameRoot(a: ShellRoute, b: ShellRoute): boolean {
  return serializeRoute(withoutPage(a)) === serializeRoute(withoutPage(b));
}

/**
 * Pushes a page (with its page frames) onto the current tab stack; open sheets close.
 * With `page`, when the top frame of the stack already shows that route (its root or one of
 * its pages), only the page is pushed, as one frame above it; beyond the page limit the top
 * frame is replaced instead. Otherwise the route root and its page frames are pushed.
 */
export function push(
  loc: ShellLocation,
  input: RouteInput<PushedRoute>,
  cfg: NavigatorConfig = OPEN_CONFIG
): ShellLocation {
  const route = sanitizeRoute(toRoute(input));
  if (!route) return loc;
  if (ROUTE_KIND[route.name] !== 'pushed' || !cfg.hasRoute(route.name)) return loc;
  const stack = currentStack(loc);
  const page = pageOf(route);
  const top = stack[stack.length - 1];
  if (page !== undefined && stack.length > 1 && sameRoot(top.route, route)) {
    if (!PAGE_RE.test(page) || !cfg.hasPage(route.name, page)) return loc;
    const [id, seq] = nextId(loc);
    const frame: ShellFrame = { id, route: withPage(withoutPage(top.route), page) };
    const full = pageFramesFromRoot(stack) >= SHEET_PAGE_LIMIT;
    const frames = full ? [...stack.slice(0, -1), frame] : [...stack, frame];
    return { ...loc, seq, sheets: [], overlay: null, stacks: { ...loc.stacks, [loc.tab]: frames } };
  }
  const { frames, seq } = routeFrames(loc, route, cfg, SHEET_PAGE_LIMIT);
  return {
    ...loc,
    seq,
    sheets: [],
    overlay: null,
    stacks: { ...loc.stacks, [loc.tab]: [...stack, ...frames] },
  };
}

/** Top overlay → top sheet frame → top sheet → top pushed frame. No-op on a bare tab root. */
export function pop(loc: ShellLocation): ShellLocation {
  if (loc.overlay !== null) return { ...loc, overlay: null };
  const sheet = topSheet(loc);
  if (sheet) {
    const rest = loc.sheets.slice(0, -1);
    // The accounts host frame closes with the frame it hosts when that frame was opened directly.
    return sheet.length > 1
      ? { ...loc, sheets: [...rest, sheet.slice(0, -1)] }
      : { ...loc, sheets: rest };
  }
  const stack = currentStack(loc);
  if (stack.length <= 1) return loc;
  return { ...loc, stacks: { ...loc.stacks, [loc.tab]: stack.slice(0, -1) } };
}

/** Current tab back to its root; sheets and overlay stay untouched only when none is open. */
export function popToRoot(loc: ShellLocation): ShellLocation {
  const stack = currentStack(loc);
  if (stack.length <= 1 || loc.sheets.length) return loc;
  return { ...loc, overlay: null, stacks: { ...loc.stacks, [loc.tab]: [stack[0]] } };
}

function sheetFramesFor(
  loc: ShellLocation,
  route: ShellRoute,
  cfg: NavigatorConfig,
  standalone = false
): { frames: SheetFrame[]; seq: number } {
  let base = loc;
  const frames: SheetFrame[] = [];
  if (route.name === 'settings' && !standalone && cfg.hasRoute('accounts')) {
    const [id, seq] = nextId(base);
    frames.push({ id, route: { name: 'accounts' } });
    base = { ...base, seq };
  }
  const own = routeFrames(base, route, cfg, SHEET_PAGE_LIMIT);
  return { frames: [...frames, ...own.frames], seq: own.seq };
}

/** Opens a page sheet (with its page frames). A third sheet replaces the top one. */
export function openSheet(
  loc: ShellLocation,
  input: RouteInput<SheetRoute>,
  opts: { page?: string; standalone?: boolean } = {},
  cfg: NavigatorConfig = OPEN_CONFIG
): ShellLocation {
  let route: ShellRoute = toRoute(input);
  if (opts.page !== undefined) route = withPage(route, opts.page);
  route = normalizeRoute(route).route;
  const safe = sanitizeRoute(route);
  if (!safe) return loc;
  route = safe;
  if (ROUTE_KIND[route.name] !== 'sheet' || !cfg.hasRoute(route.name)) return loc;
  const sheet = topSheet(loc);
  if (sheet && pageOf(route) === undefined) {
    const rootIndex = sheet.findLastIndex((frame) => pageOf(frame.route) === undefined);
    if (rootIndex >= 0 && sameRoot(sheet[rootIndex].route, route)) {
      if (rootIndex === sheet.length - 1 && loc.overlay === null) return loc;
      return {
        ...loc,
        overlay: null,
        sheets: [...loc.sheets.slice(0, -1), sheet.slice(0, rootIndex + 1)],
      };
    }
  }
  const { frames, seq } = sheetFramesFor(loc, route, cfg, opts.standalone);
  const kept = loc.sheets.length >= SHEET_LIMIT ? loc.sheets.slice(0, SHEET_LIMIT - 1) : loc.sheets;
  return { ...loc, seq, overlay: null, sheets: [...kept, frames] };
}

/**
 * Pushes a frame inside the top sheet: a page path of the sheet's current route,
 * or another sheet route hosted in the same sheet (Settings inside Accounts).
 * Beyond the page limit the top frame is replaced instead.
 */
export function pushSheetPage(
  loc: ShellLocation,
  target: string | RouteInput<SheetRoute>,
  cfg: NavigatorConfig = OPEN_CONFIG
): ShellLocation {
  const sheet = topSheet(loc);
  if (!sheet) {
    return typeof target === 'string' ? loc : openSheet(loc, target, {}, cfg);
  }
  const rest = loc.sheets.slice(0, -1);
  if (typeof target === 'string') {
    let rootIndex = sheet.length - 1;
    while (rootIndex > 0 && pageOf(sheet[rootIndex].route) !== undefined) rootIndex -= 1;
    const root = sheet[rootIndex].route;
    if (!PAGE_RE.test(target) || !cfg.hasPage(root.name, target)) return loc;
    const [id, seq] = nextId(loc);
    const frame: SheetFrame = { id, route: withPage(root, target) };
    const full = pageFramesFromRoot(sheet) >= SHEET_PAGE_LIMIT;
    const frames = full ? [...sheet.slice(0, -1), frame] : [...sheet, frame];
    return { ...loc, seq, overlay: null, sheets: [...rest, frames] };
  }
  const route = sanitizeRoute(normalizeRoute(toRoute(target)).route);
  if (!route) return loc;
  if (ROUTE_KIND[route.name] !== 'sheet' || !cfg.hasRoute(route.name)) return loc;
  const own = routeFrames(loc, route, cfg, SHEET_PAGE_LIMIT);
  return { ...loc, seq: own.seq, overlay: null, sheets: [...rest, [...sheet, ...own.frames]] };
}

/** Closes the top sheet, or every sheet. */
export function closeSheet(loc: ShellLocation, opts: { all?: boolean } = {}): ShellLocation {
  if (!loc.sheets.length) return loc;
  return { ...loc, overlay: null, sheets: opts.all ? [] : loc.sheets.slice(0, -1) };
}

export function openOverlay(loc: ShellLocation, id: string): ShellLocation {
  return { ...loc, overlay: id };
}

export function closeOverlay(loc: ShellLocation): ShellLocation {
  return loc.overlay === null ? loc : { ...loc, overlay: null };
}

/**
 * Replaces the top frame without a history entry (guard recovery, step change).
 * A tab route shows that tab's root with every sheet closed.
 */
export function replace(
  loc: ShellLocation,
  input: RouteInput,
  cfg: NavigatorConfig = OPEN_CONFIG
): ShellLocation {
  const sanitized = sanitizeRoute(normalizeRoute(toRoute(input)).route);
  const route: ShellRoute = sanitized ?? { name: 'portfolio' };
  if (isTabRoute(route.name)) {
    const tab = route.name;
    return {
      ...loc,
      tab,
      sheets: [],
      overlay: null,
      stacks: { ...loc.stacks, [tab]: [{ ...loc.stacks[tab][0], route }] },
    };
  }
  if (!cfg.hasRoute(route.name)) return replace(loc, { name: parentTab(route.name) }, cfg);
  const [id, seq] = nextId(loc);
  if (ROUTE_KIND[route.name] === 'pushed') {
    const stack = currentStack(loc);
    const frames =
      stack.length > 1 ? [...stack.slice(0, -1), { id, route }] : [...stack, { id, route }];
    return { ...loc, seq, sheets: [], overlay: null, stacks: { ...loc.stacks, [loc.tab]: frames } };
  }
  const sheet = topSheet(loc);
  if (!sheet) return openSheet(loc, route as SheetRoute, {}, cfg);
  const frames = [...sheet.slice(0, -1), { id, route }];
  return { ...loc, seq, overlay: null, sheets: [...loc.sheets.slice(0, -1), frames] };
}

/**
 * The location of a cold link or reload: the parent tab root, the route root and
 * its page frames; a sheet route opens over its parent tab. `droppedPage` reports
 * a page or route that is not registered (the URL must then be replaced).
 */
export function fromRoute(
  input: RouteInput,
  cfg: NavigatorConfig = OPEN_CONFIG
): { location: ShellLocation; droppedPage: boolean } {
  const normalized = normalizeRoute(toRoute(input)).route;
  const route = sanitizeRoute(normalized);
  if (!route) return { location: initialLocation(parentTab(normalized.name)), droppedPage: true };
  if (isTabRoute(route.name)) {
    const base = initialLocation(route.name);
    return { location: replace(base, route, cfg), droppedPage: false };
  }
  const tab = parentTab(route.name);
  const base = initialLocation(tab);
  if (!cfg.hasRoute(route.name)) return { location: base, droppedPage: true };
  if (ROUTE_KIND[route.name] === 'pushed') {
    const { frames, seq, droppedPage } = routeFrames(base, route, cfg, SHEET_PAGE_LIMIT);
    return {
      location: {
        ...base,
        seq,
        stacks: { ...base.stacks, [tab]: [...base.stacks[tab], ...frames] },
      },
      droppedPage,
    };
  }
  const page = pageOf(route);
  const opened = openSheet(base, route as SheetRoute, {}, cfg);
  const top = topRoute(opened);
  return { location: opened, droppedPage: page !== undefined && pageOf(top) !== page };
}

// ── history state ────────────────────────────────────────────────────────────

export interface ShellHistoryState {
  readonly paxportRoute: ShellRouteName;
  readonly paxportSession: string;
  readonly paxportDepth: number;
  readonly paxportLocation: ShellLocation;
  readonly paxportEntries?: readonly (readonly [number, string])[];
}

export function toHistoryState(
  loc: ShellLocation,
  session: string,
  depth: number,
  entries?: ReadonlyMap<number, string>
): ShellHistoryState {
  return {
    paxportRoute: topRoute(loc).name,
    paxportSession: session,
    paxportDepth: depth,
    paxportLocation: loc,
    ...(entries ? { paxportEntries: [...entries] } : {}),
  };
}

function readFrames(value: unknown): ShellFrame[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const frames: ShellFrame[] = [];
  for (const item of value) {
    if (typeof item !== 'object' || item === null) return null;
    const { id, route } = item as { id?: unknown; route?: unknown };
    if (
      typeof id !== 'string' ||
      !/^(root:(portfolio|swap|transactions|discover)|f[1-9]\d*)$/.test(id) ||
      id.length > 40 ||
      typeof route !== 'object' ||
      route === null
    ) {
      return null;
    }
    const safe = sanitizeRoute(route as ShellRoute);
    if (!safe) return null;
    frames.push({ id, route: safe });
  }
  return frames;
}

/**
 * Reads a history entry's state back into a location. Every route is re-validated;
 * a malformed entry yields null. A session filter is optional for reload recovery.
 */
export function fromHistoryState(
  value: unknown,
  session?: string,
  cfg: NavigatorConfig = OPEN_CONFIG
): { location: ShellLocation; depth: number } | null {
  if (typeof value !== 'object' || value === null) return null;
  const state = value as Partial<ShellHistoryState>;
  if (
    typeof state.paxportSession !== 'string' ||
    !state.paxportSession ||
    state.paxportSession.length > 128
  )
    return null;
  if (session !== undefined && state.paxportSession !== session) return null;
  const depth = state.paxportDepth;
  if (typeof depth !== 'number' || !Number.isSafeInteger(depth) || depth < 0) return null;
  const raw = state.paxportLocation as Partial<ShellLocation> | undefined;
  if (!raw || typeof raw !== 'object' || !isTabRoute(raw.tab)) return null;
  const stacks = {} as Record<TabRoute, readonly ShellFrame[]>;
  for (const tab of TAB_ROUTES) {
    const frames = readFrames((raw.stacks as Record<string, unknown> | undefined)?.[tab]);
    if (!frames || frames[0].route.name !== tab || frames[0].id !== rootFrameId(tab)) return null;
    if (frames.slice(1).some((f) => ROUTE_KIND[f.route.name] !== 'pushed')) return null;
    stacks[tab] = frames;
  }
  if (!Array.isArray(raw.sheets) || raw.sheets.length > SHEET_LIMIT) return null;
  const sheets: SheetFrame[][] = [];
  for (const sheet of raw.sheets) {
    const frames = readFrames(sheet);
    if (!frames || frames.some((f) => ROUTE_KIND[f.route.name] !== 'sheet')) return null;
    sheets.push(frames);
  }
  const overlay = raw.overlay;
  if (overlay !== null && (typeof overlay !== 'string' || overlay.length > 64)) return null;
  const seq = raw.seq;
  if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 0) return null;
  const all = [...Object.values(stacks).flat(), ...sheets.flat()];
  if (new Set(all.map((frame) => frame.id)).size !== all.length) return null;
  if (
    all.some(
      (frame) =>
        !cfg.hasRoute(frame.route.name) ||
        (pageOf(frame.route) !== undefined && !cfg.hasPage(frame.route.name, pageOf(frame.route)!))
    )
  )
    return null;
  if (all.some((frame) => frame.id.startsWith('f') && Number(frame.id.slice(1)) > seq)) return null;
  if (
    state.paxportRoute !==
    topRoute({ tab: raw.tab, stacks, sheets, overlay: overlay ?? null, seq }).name
  )
    return null;
  return { location: { tab: raw.tab, stacks, sheets, overlay: overlay ?? null, seq }, depth };
}

// ── external navigation ──────────────────────────────────────────────────────

export function routeFromExternal(input: unknown, origin: string): ShellRoute | null {
  if (typeof input !== 'string' || input.length > 2_048) return null;
  if (isShellRouteName(input)) return defaultRoute(input);
  try {
    const incoming = new URL(input, origin);
    if (!['https:', 'http:'].includes(incoming.protocol) || incoming.origin !== origin) return null;
    const parsed = parseRouteUrl(incoming);
    return parsed.ok ? parsed.value : null;
  } catch {
    return null;
  }
}

/** A bare route name as an external target. */
export function defaultRoute(name: ShellRouteName): ShellRoute {
  switch (name) {
    case 'token-detail':
    case 'tx-detail':
      return { name: 'portfolio' };
    default:
      return { name } as ShellRoute;
  }
}

/** Where an external navigation lands: tab switch, push on the parent tab, or a sheet. */
export function applyRoute(
  loc: ShellLocation,
  input: RouteInput,
  cfg: NavigatorConfig = OPEN_CONFIG
): ShellLocation {
  const route = sanitizeRoute(normalizeRoute(toRoute(input)).route);
  if (!route) return loc;
  if (!cfg.hasRoute(route.name)) return applyRoute(loc, { name: parentTab(route.name) }, cfg);
  const closed = closeSheet(closeOverlay(loc), { all: true });
  if (isTabRoute(route.name)) return navigate(closed, route, cfg);
  if (ROUTE_KIND[route.name] === 'pushed') {
    return push(switchTab(closed, parentTab(route.name)), route as PushedRoute, cfg);
  }
  return openSheet(closed, route as SheetRoute, {}, cfg);
}

/** Navigation from inside the shell (widget `onNavigate`): sheets stack instead of closing. */
export function navigate(
  loc: ShellLocation,
  input: RouteInput,
  cfg: NavigatorConfig = OPEN_CONFIG,
  iface: NavigatorInterface = 'phone'
): ShellLocation {
  const route = sanitizeRoute(normalizeRoute(toRoute(input)).route);
  if (!route) return loc;
  if (!cfg.hasRoute(route.name)) return loc;
  if (isTabRoute(route.name)) {
    const next = switchTab(closeSheet(loc, { all: true }), route.name, iface, cfg);
    return route.name === 'swap' && route.token ? replace(next, route, cfg) : next;
  }
  if (ROUTE_KIND[route.name] === 'pushed') return push(loc, route as PushedRoute, cfg);
  const sheet = topSheet(loc);
  if (sheet) {
    // Same route already hosting this sheet: push the page; a hosted route (settings in accounts): push it.
    const host = sheet.find((f) => f.route.name === route.name);
    const page = pageOf(route);
    if (host && page !== undefined) return pushSheetPage(loc, page, cfg);
    if (route.name === 'settings' && sheet[0].route.name === 'accounts' && !host) {
      return pushSheetPage(loc, route as SheetRoute, cfg);
    }
  }
  return openSheet(loc, route as SheetRoute, {}, cfg);
}

/** Whether the tab bar is shown for this location (sheets cover it). */
export function tabBarCovered(loc: ShellLocation): boolean {
  return loc.sheets.length > 0;
}

/** Re-tap of the active tab returns pushed pages to the root before scrolling. */
export function retapAction(input: {
  depth: number;
  armed: boolean;
  scrollTop: number;
}): 'scroll' | 'pop' | 'pop-to-root' | 'none' {
  if (input.depth > 1) return 'pop-to-root';
  return input.scrollTop > 0 ? 'scroll' : 'none';
}
