'use client';

/**
 * Holds the shell's navigation location and maps every navigator step onto the
 * history API: pushes are `pushState`, tab switches and recoveries `replaceState`,
 * and backward steps go back through the in-session entries when they match.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  isTabRoute,
  parseShellUrl,
  type PushedRoute,
  type SheetRoute,
  type ShellRoute,
  type TabRoute,
} from '@/domains/shell';
import { openLayerCount } from '@/components/ui/overlay/layers';
import { explorerUrl, openExternalUrl } from '@/lib/security/navigation';
import { networkForChainId, type Network } from '@/lib/networks';
import { preferencesRepository } from '@/platform/storage/repositories';
import { pageReturnStorage } from '@/widgets/portfolio/new-wallet-storage';
import { keyboardViewportInset, hasEditableFocus } from '@/domains/shell/keyboard';
import { readPlatform, useInterface, type Interface } from '@/theme/interface';
import * as nav from './navigator';
import type { NavigatorConfig, RouteInput, ShellLocation } from './navigator';
import {
  ShellChromeContext,
  ShellCoreContext,
  type HeaderConfig,
  type ShellChromeState,
  type ShellCore,
  type ShellLocationView,
  type ToastInput,
} from './context';
import { registryConfig } from './registerShellRoute';
import { kitToast } from './kit';

/** Overlay id of the shell's own dirty-sheet prompt. */
export const DISCARD_OVERLAY = 'discard';
const KEYBOARD_REASON = 'keyboard';

function newSession(): string {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  );
}

export { routeFromExternal } from './navigator';

function selectedExplorerNetwork(): Network {
  const preferences = preferencesRepository.read();
  return networkForChainId(preferences.activeChainId, preferences.networks);
}

export function shellExplorerUrl(
  path: string,
  network: Network = selectedExplorerNetwork()
): string | null {
  return explorerUrl(path, network);
}

/** The location a URL addresses on a cold load, and whether the URL must be rewritten. */
export function coldLocation(
  href: string,
  config: NavigatorConfig
): { location: ShellLocation; rewrite: boolean } {
  const parsed = parseShellUrl(href);
  if (!parsed.ok) return { location: nav.initialLocation(), rewrite: true };
  const { location, droppedPage } = nav.fromRoute(parsed.value.route, config);
  return { location, rewrite: parsed.value.replace || droppedPage };
}

export interface ShellProviderProps {
  children: ReactNode;
  /** Which routes and pages exist; defaults to the route registry. */
  config?: NavigatorConfig;
  /** Route guard: a recovery route when the top route is not allowed, else null. */
  guard?: (route: ShellRoute) => ShellRoute | null;
  /** The interface; defaults to the one written on the root element (phone until it is read). */
  interface?: Interface;
  /** Navigation to a page outside the shell (the router's push); defaults to a document load. */
  routerPush?: (path: string) => void;
}

/** Whether `path` names a page of the app outside the shell: origin-relative, no scheme, no `//`. */
export function isAppPagePath(path: string): boolean {
  return /^\/(?![/\\])[^\s]*$/.test(path);
}

function documentLoad(path: string) {
  window.location.assign(path);
}

/** Adds one hold of `reason` to a count map (pure; cases). */
export function addHold(counts: ReadonlyMap<string, number>, reason: string): Map<string, number> {
  const next = new Map(counts);
  next.set(reason, (next.get(reason) ?? 0) + 1);
  return next;
}

/** Removes one hold of `reason`; the reason goes when its count reaches 0 (pure; cases). */
export function releaseHold(
  counts: ReadonlyMap<string, number>,
  reason: string
): Map<string, number> {
  const next = new Map(counts);
  const count = next.get(reason) ?? 0;
  if (count <= 1) next.delete(reason);
  else next.set(reason, count - 1);
  return next;
}

type PendingAction = (() => void) | null;

export function ShellProvider({
  children,
  config = registryConfig,
  guard,
  interface: interfaceProp,
  routerPush = documentLoad,
}: ShellProviderProps) {
  const rootInterface = useInterface();
  const shellInterface: Interface = interfaceProp ?? rootInterface ?? 'phone';
  const interfaceRef = useRef(shellInterface);
  interfaceRef.current = shellInterface;
  const sessionRef = useRef('');
  if (!sessionRef.current) sessionRef.current = newSession();
  const configRef = useRef(config);
  configRef.current = config;

  const [location, setLocation] = useState<ShellLocation>(() => nav.initialLocation());
  const [depth, setDepth] = useState(0);
  const locRef = useRef(location);
  const depthRef = useRef(0);
  /** Location key of each in-session history entry by depth. */
  const entries = useRef(new Map<number, string>());
  const [ready, setReady] = useState(false);

  const [headers, setHeaders] = useState<Record<string, HeaderConfig>>({});
  const [scrolled, setScrolled] = useState<Record<string, boolean>>({});
  const [pinned, setPinned] = useState<Record<string, number>>({});
  const [hiddenReasons, setHiddenReasons] = useState<ReadonlySet<string>>(new Set());
  const [dirty, setDirtyState] = useState<ReadonlySet<string>>(new Set());
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  const pendingRef = useRef<PendingAction>(null);
  const frames = useRef(new Map<string, HTMLDivElement>());
  const [holdCounts, setHoldCounts] = useState<ReadonlyMap<string, number>>(() => new Map());
  const holdCountsRef = useRef<ReadonlyMap<string, number>>(new Map());
  const holdCountRef = useRef(0);
  const hold = useCallback((reason: string) => {
    const update = (next: ReadonlyMap<string, number>) => {
      holdCountsRef.current = next;
      holdCountRef.current = next.size;
      setHoldCounts(next);
    };
    update(addHold(holdCountsRef.current, reason));
    let released = false;
    return () => {
      if (released) return;
      released = true;
      update(releaseHold(holdCountsRef.current, reason));
    };
  }, []);
  const holds = useMemo(() => [...holdCounts.keys()], [holdCounts]);
  const backRequest = useRef(0);

  const show = useCallback((next: ShellLocation, nextDepth: number) => {
    locRef.current = next;
    depthRef.current = nextDepth;
    entries.current.set(nextDepth, nav.locationKey(next));
    setLocation(next);
    setDepth(nextDepth);
  }, []);

  const commit = useCallback(
    (next: ShellLocation, mode: 'push' | 'replace', replay = false) => {
      if (!replay && next === locRef.current && mode === 'push') return;
      const nextDepth = mode === 'push' ? depthRef.current + 1 : depthRef.current;
      if (mode === 'push') {
        for (const key of [...entries.current.keys()]) {
          if (key >= nextDepth) entries.current.delete(key);
        }
      }
      backRequest.current += 1;
      entries.current.set(nextDepth, nav.locationKey(next));
      const state = nav.toHistoryState(next, sessionRef.current, nextDepth, entries.current);
      const url = nav.toUrl(next);
      if (mode === 'push') window.history.pushState(state, '', url);
      else window.history.replaceState(state, '', url);
      show(next, nextDepth);
    },
    [show]
  );

  /** Moves back to `target`: through history when an in-session entry holds it, else in place. */
  const goBackTo = useCallback(
    (target: ShellLocation) => {
      if (target === locRef.current) return;
      const key = nav.locationKey(target);
      for (let k = 1; k <= depthRef.current; k += 1) {
        if (entries.current.get(depthRef.current - k) === key) {
          const request = ++backRequest.current;
          queueMicrotask(() => {
            if (request === backRequest.current && holdCountRef.current === 0)
              window.history.go(-k);
          });
          return;
        }
      }
      commit(target, 'replace');
    },
    [commit]
  );

  /** The id of a sheet that closes when moving from `from` to `to` while dirty. */
  const dirtySheetClosing = useCallback((from: ShellLocation, to: ShellLocation) => {
    const open = new Set(to.sheets.map((s) => s[0]?.id));
    return from.sheets
      .map((s) => s[0]?.id)
      .find((id) => id && !open.has(id) && dirtyRef.current.has(id));
  }, []);

  const askDiscard = useCallback(
    (action: () => void) => {
      pendingRef.current = action;
      commit(nav.openOverlay(locRef.current, DISCARD_OVERLAY), 'push');
    },
    [commit]
  );

  /** Runs a step that may close a dirty sheet: asks first. */
  const guarded = useCallback(
    (target: ShellLocation, run: () => void) => {
      if (holdCountRef.current > 0) return;
      const closing = dirtySheetClosing(locRef.current, target);
      if (closing) askDiscard(run);
      else run();
    },
    [askDiscard, dirtySheetClosing]
  );

  const clearDirty = useCallback((ids: Iterable<string | undefined>) => {
    setDirtyState((prev) => {
      const next = new Set(prev);
      for (const id of ids) if (id) next.delete(id);
      dirtyRef.current = next;
      return next;
    });
  }, []);

  // ── mount: cold link / reload ──────────────────────────────────────────────
  useLayoutEffect(() => {
    if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';
    const saved = nav.fromHistoryState(window.history.state, undefined, configRef.current);
    entries.current.clear();
    if (
      saved &&
      nav.toUrl(saved.location) === `${window.location.pathname}${window.location.search}`
    ) {
      sessionRef.current = window.history.state.paxportSession;
      const trail: unknown = window.history.state.paxportEntries;
      if (Array.isArray(trail)) {
        for (const item of trail) {
          if (
            Array.isArray(item) &&
            item.length === 2 &&
            Number.isSafeInteger(item[0]) &&
            item[0] >= 0 &&
            item[0] <= saved.depth &&
            typeof item[1] === 'string'
          ) {
            entries.current.set(item[0], item[1]);
          }
        }
      }
      show(saved.location, saved.depth);
    } else {
      const { location: cold } = coldLocation(window.location.href, configRef.current);
      const path = nav.historyLocations(cold);
      path.forEach((next, index) => {
        entries.current.set(index, nav.locationKey(next));
        const state = nav.toHistoryState(next, sessionRef.current, index, entries.current);
        if (index === 0) window.history.replaceState(state, '', nav.toUrl(next));
        else window.history.pushState(state, '', nav.toUrl(next));
      });
      show(cold, path.length - 1);
    }
    setReady(true);
  }, [show]);

  // ── popstate ───────────────────────────────────────────────────────────────
  useEffect(() => {
    const onPopState = (event: PopStateEvent) => {
      const previous = locRef.current;
      if (holdCountRef.current > 0) {
        const restored = nav.fromHistoryState(event.state, sessionRef.current, configRef.current);
        const previousDepth = depthRef.current;
        depthRef.current = restored?.depth ?? Math.max(0, previousDepth - 1);
        commit(previous, 'push', true);
        return;
      }
      const restored = nav.fromHistoryState(event.state, sessionRef.current, configRef.current);
      let next: ShellLocation;
      let nextDepth: number;
      if (restored) {
        next = restored.location;
        nextDepth = restored.depth;
      } else {
        next = coldLocation(window.location.href, configRef.current).location;
        nextDepth = 0;
        entries.current.clear();
        window.history.replaceState(
          nav.toHistoryState(next, sessionRef.current, 0),
          '',
          nav.toUrl(next)
        );
      }
      const closing = restored ? dirtySheetClosing(previous, next) : undefined;
      if (closing && previous.overlay === null) {
        // Back left a dirty sheet: put it back and ask.
        show(next, nextDepth);
        commit(previous, 'push');
        askDiscard(() => {
          clearDirty([closing]);
          goBackTo(nav.closeSheet(nav.closeOverlay(locRef.current)));
        });
        return;
      }
      if (previous.overlay === DISCARD_OVERLAY && next.overlay !== DISCARD_OVERLAY) {
        pendingRef.current = null;
      }
      show(next, nextDepth);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [askDiscard, clearDirty, commit, dirtySheetClosing, goBackTo, show]);

  // ── API ────────────────────────────────────────────────────────────────────
  const scrollRoot = useCallback((tab: TabRoute) => {
    const root = frames.current.get(nav.rootFrameId(tab));
    if (root) root.scrollTop = 0;
  }, []);

  const commitTab = useCallback(
    (target: ShellLocation) => {
      const loc = locRef.current;
      const mode =
        interfaceRef.current === 'desktop' ||
        (readPlatform() === 'android' && loc.tab === 'portfolio' && target.tab !== 'portfolio')
          ? 'push'
          : 'replace';
      commit(target, mode);
      if (loc.tab === target.tab && target.stacks[target.tab].length === 1) scrollRoot(target.tab);
    },
    [commit, scrollRoot]
  );

  const switchTab = useCallback(
    (tab: TabRoute) => {
      if (holdCountRef.current > 0) return;
      const target = nav.switchTab(locRef.current, tab, interfaceRef.current, configRef.current);
      if (target === locRef.current) return;
      guarded(target, () => {
        clearDirty(locRef.current.sheets.map((sheet) => sheet[0]?.id));
        commitTab(nav.switchTab(locRef.current, tab, interfaceRef.current, configRef.current));
      });
    },
    [clearDirty, commitTab, guarded]
  );

  const push = useCallback(
    (route: RouteInput<PushedRoute>) => {
      const target = nav.push(locRef.current, route, configRef.current);
      guarded(target, () => {
        const loc = locRef.current;
        commit(nav.push(loc, route, configRef.current), loc.sheets.length ? 'replace' : 'push');
      });
    },
    [commit, guarded]
  );

  const pop = useCallback(() => {
    if (holdCountRef.current > 0) return;
    const loc = locRef.current;
    if (loc.overlay === DISCARD_OVERLAY) {
      goBackTo(nav.closeOverlay(loc));
      return;
    }
    const target = nav.pop(loc);
    if (target === loc) return;
    guarded(target, () => goBackTo(nav.pop(locRef.current)));
  }, [goBackTo, guarded]);

  const replace = useCallback(
    (route: RouteInput) => {
      commit(nav.replace(locRef.current, route, configRef.current), 'replace');
    },
    [commit]
  );

  const popToRoot = useCallback(() => {
    if (holdCountRef.current > 0) return;
    goBackTo(nav.popToRoot(locRef.current));
  }, [goBackTo]);

  const openSheet = useCallback(
    (route: RouteInput<SheetRoute>, opts?: { page?: string; standalone?: boolean }) => {
      const target = nav.openSheet(locRef.current, route, opts, configRef.current);
      guarded(target, () =>
        commit(nav.openSheet(locRef.current, route, opts, configRef.current), 'push')
      );
    },
    [commit, guarded]
  );

  const pushSheetPage = useCallback(
    (page: string | RouteInput<SheetRoute>) => {
      commit(nav.pushSheetPage(locRef.current, page, configRef.current), 'push');
    },
    [commit]
  );

  const closeSheet = useCallback(
    (opts?: { all?: boolean }) => {
      if (holdCountRef.current > 0) return;
      const target = nav.closeSheet(locRef.current, opts);
      if (target === locRef.current) return;
      const closing = locRef.current.sheets
        .slice(opts?.all ? 0 : -1)
        .map((s) => s[0]?.id)
        .filter((id): id is string => Boolean(id && dirtyRef.current.has(id)));
      const run = () => {
        clearDirty(closing);
        goBackTo(nav.closeSheet(nav.closeOverlay(locRef.current), opts));
      };
      if (closing.length) askDiscard(run);
      else run();
    },
    [askDiscard, clearDirty, goBackTo]
  );
  const popRef = useRef(pop);
  popRef.current = pop;

  const resolveDiscard = useCallback(
    (discard: boolean) => {
      const action = pendingRef.current;
      pendingRef.current = null;
      if (discard && action) {
        action();
        return;
      }
      if (locRef.current.overlay === DISCARD_OVERLAY) goBackTo(nav.closeOverlay(locRef.current));
    },
    [goBackTo]
  );

  const openOverlay = useCallback(
    (id: string) => {
      commit(nav.openOverlay(locRef.current, id), 'push');
      return () => {
        if (locRef.current.overlay === id) goBackTo(nav.closeOverlay(locRef.current));
      };
    },
    [commit, goBackTo]
  );

  const navigate = useCallback(
    (route: RouteInput) => {
      const input = nav.toRoute(route);
      const current = nav.topRoute(locRef.current);
      const requested =
        input.name === 'swap' && !input.token && current.name === 'token-detail'
          ? { ...input, token: current.token }
          : input;
      const target = nav.navigate(
        locRef.current,
        requested,
        configRef.current,
        interfaceRef.current
      );
      if (target === locRef.current) return;
      guarded(target, () => {
        const loc = locRef.current;
        const next = nav.navigate(loc, requested, configRef.current, interfaceRef.current);
        if (isTabRoute(requested.name)) {
          clearDirty(loc.sheets.map((sheet) => sheet[0]?.id));
          commitTab(next);
        } else {
          commit(next, loc.sheets.length > 0 && next.sheets.length === 0 ? 'replace' : 'push');
        }
      });
    },
    [clearDirty, commit, commitTab, guarded]
  );

  const applyExternal = useCallback(
    (route: ShellRoute) => {
      const target = nav.applyRoute(locRef.current, route, configRef.current);
      guarded(target, () => {
        const sheetsOpen = locRef.current.sheets.map((s) => s[0]?.id);
        clearDirty(sheetsOpen);
        commit(nav.applyRoute(locRef.current, route, configRef.current), 'push');
      });
    },
    [clearDirty, commit, guarded]
  );

  // ── external navigation ────────────────────────────────────────────────────
  useEffect(() => {
    const onWorkerMessage = (event: MessageEvent) => {
      if (event.data?.type !== 'PAXPORT_NAVIGATE') return;
      const next = nav.routeFromExternal(event.data.route, window.location.origin);
      if (next) applyExternal(next);
    };
    navigator.serviceWorker?.addEventListener('message', onWorkerMessage);
    return () => {
      navigator.serviceWorker?.removeEventListener('message', onWorkerMessage);
    };
  }, [applyExternal]);

  // ── route guard recovery (replaceState, never a pushed entry) ──────────────
  const top = nav.topRoute(location);
  useEffect(() => {
    if (!ready || !guard) return;
    const recovery = guard(top);
    if (recovery) commit(nav.replace(locRef.current, recovery, configRef.current), 'replace');
  }, [commit, guard, ready, top]);

  const routerPushRef = useRef(routerPush);
  routerPushRef.current = routerPush;

  const openPage = useCallback(
    (path: string) => {
      if (!isAppPagePath(path) || holdCountRef.current > 0) return;
      const loc = locRef.current;
      const go = () => {
        clearDirty(locRef.current.sheets.map((s) => s[0]?.id));
        try {
          pageReturnStorage.setItem(
            'paxport:v1:page-return',
            JSON.stringify({
              path: new URL(path, window.location.origin).pathname,
              shellUrl: window.location.pathname + window.location.search,
            })
          );
        } catch {
          // A storage restriction must not prevent opening a page.
        }
        routerPushRef.current(path);
      };
      const dirtyOpen = loc.sheets.some((s) => {
        const id = s[0]?.id;
        return id !== undefined && dirtyRef.current.has(id);
      });
      if (dirtyOpen) askDiscard(go);
      else go();
    },
    [askDiscard, clearDirty]
  );

  // ── desktop Escape (sheets) ────────────────────────────────────────────────
  // The phone answers Escape in its layout. On the desktop the overlays, dialogs, popovers, the
  // palette and the window layer answer their own (they take the event first); what is left goes
  // back one frame, through the discard prompt when the sheet closes.
  // Nothing while a flow holds the shell, and never a tab page.
  useEffect(() => {
    if (shellInterface !== 'desktop') return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const loc = locRef.current;
      if (loc.overlay !== null || loc.sheets.length === 0 || holdCountRef.current > 0) return;
      if (openLayerCount() > 0) return;
      if (document.querySelector('[aria-modal="true"], [data-window-layer]')) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('[role="dialog"], [role="alertdialog"], [role="listbox"], [role="menu"]'))
        return;
      event.preventDefault();
      popRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shellInterface]);

  useLayoutEffect(() => {
    if (!ready || holds.length === 0) return;
    const selector =
      '[data-shell-back], [data-shell-close], [data-page-back], [data-ui="close"], [data-tab], [data-page-link]';
    const previous = new Map<HTMLElement, { aria: string | null; opacity: string }>();
    const controls = () => {
      document.querySelectorAll<HTMLElement>(selector).forEach((element) => {
        if (!element.closest('[data-shell-root], [data-shell-sheet]') || previous.has(element))
          return;
        previous.set(element, {
          aria: element.getAttribute('aria-disabled'),
          opacity: element.style.opacity,
        });
        element.setAttribute('aria-disabled', 'true');
        element.style.opacity = '0.4';
      });
    };
    const prevent = (event: Event) => {
      const control = event.target instanceof Element ? event.target.closest(selector) : null;
      if (control && previous.has(control as HTMLElement)) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    };
    controls();
    const observer = new MutationObserver(controls);
    observer.observe(document.body, { childList: true, subtree: true });
    document.addEventListener('click', prevent, true);
    return () => {
      observer.disconnect();
      document.removeEventListener('click', prevent, true);
      previous.forEach(({ aria, opacity }, element) => {
        if (aria === null) element.removeAttribute('aria-disabled');
        else element.setAttribute('aria-disabled', aria);
        element.style.opacity = opacity;
      });
    };
  }, [holds, location, ready]);

  // ── keyboard (built-in tab bar reason) ─────────────────────────────────────
  const setTabBarHidden = useCallback((reason: string, hidden: boolean) => {
    setHiddenReasons((prev) => {
      if (prev.has(reason) === hidden) return prev;
      const next = new Set(prev);
      if (hidden) next.add(reason);
      else next.delete(reason);
      return next;
    });
  }, []);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const check = () =>
      setTabBarHidden(
        KEYBOARD_REASON,
        keyboardViewportInset(
          window.innerHeight,
          viewport,
          hasEditableFocus(document.activeElement)
        ) > 120
      );
    check();
    viewport.addEventListener('resize', check);
    viewport.addEventListener('scroll', check);
    document.addEventListener('focusin', check);
    document.addEventListener('focusout', check);
    return () => {
      viewport.removeEventListener('resize', check);
      viewport.removeEventListener('scroll', check);
      document.removeEventListener('focusin', check);
      document.removeEventListener('focusout', check);
    };
  }, [setTabBarHidden]);

  // ── frame-bound state ──────────────────────────────────────────────────────
  const setHeaderFor = useCallback((frameId: string, config: HeaderConfig | null) => {
    setHeaders((prev) => {
      if (config === null) {
        if (!(frameId in prev)) return prev;
        const { [frameId]: _removed, ...rest } = prev;
        return rest;
      }
      return prev[frameId] === config ? prev : { ...prev, [frameId]: config };
    });
  }, []);

  const setScrolledFor = useCallback((frameId: string, value: boolean) => {
    setScrolled((prev) =>
      Boolean(prev[frameId]) === value ? prev : { ...prev, [frameId]: value }
    );
  }, []);

  const setPinnedFor = useCallback((frameId: string, heightPt: number) => {
    setPinned((prev) => {
      if ((prev[frameId] ?? 0) === heightPt) return prev;
      if (heightPt <= 0) {
        const { [frameId]: _removed, ...rest } = prev;
        return rest;
      }
      return { ...prev, [frameId]: heightPt };
    });
  }, []);

  const setDirtyFor = useCallback((sheetId: string, value: boolean) => {
    setDirtyState((prev) => {
      if (prev.has(sheetId) === value) return prev;
      const next = new Set(prev);
      if (value) next.add(sheetId);
      else next.delete(sheetId);
      dirtyRef.current = next;
      return next;
    });
  }, []);

  const registerFrame = useCallback((frameId: string, element: HTMLDivElement | null) => {
    if (element) frames.current.set(frameId, element);
    else frames.current.delete(frameId);
  }, []);

  const scrollAfterPop = useRef<TabRoute | null>(null);
  const retap = useCallback(
    (tab: TabRoute) => {
      const loc = locRef.current;
      if (holdCountRef.current > 0 || loc.tab !== tab || loc.sheets.length) return;
      const stack = loc.stacks[tab];
      const topEl = frames.current.get(stack[stack.length - 1].id);
      const action = nav.retapAction({
        depth: stack.length,
        armed: false,
        scrollTop: topEl?.scrollTop ?? 0,
      });
      if (action === 'scroll') scrollRoot(tab);
      else if (action === 'pop-to-root') {
        scrollAfterPop.current = tab;
        goBackTo(nav.popToRoot(loc));
      }
    },
    [goBackTo, scrollRoot]
  );
  useLayoutEffect(() => {
    const tab = scrollAfterPop.current;
    if (tab && location.tab === tab && location.stacks[tab].length === 1) {
      scrollRoot(tab);
      scrollAfterPop.current = null;
    }
  }, [location, scrollRoot]);

  const toast = useCallback(
    (input: ToastInput) =>
      kitToast({
        title: input.title,
        description: input.description,
        variant: input.variant,
        action: input.action,
        duration: input.duration,
      }),
    []
  );
  const openExplorer = useCallback((path: string) => {
    const url = shellExplorerUrl(path);
    if (url) openExternalUrl(url);
  }, []);
  const openTrade = useCallback(
    (token: string) => {
      if (!/^0x[0-9a-fA-F]{40}$/.test(token)) return;
      navigate({ name: 'swap', token });
    },
    [navigate]
  );

  // Frames removed from the location drop their header, pinned and scroll records.
  useEffect(() => {
    const live = new Set<string>();
    for (const tab of Object.keys(location.stacks) as TabRoute[]) {
      for (const frame of location.stacks[tab]) live.add(frame.id);
    }
    for (const sheet of location.sheets) for (const frame of sheet) live.add(frame.id);
    const prune = <T,>(prev: Record<string, T>) => {
      const stale = Object.keys(prev).filter((id) => !live.has(id));
      if (!stale.length) return prev;
      const next = { ...prev };
      for (const id of stale) delete next[id];
      return next;
    };
    setHeaders(prune);
    setScrolled(prune);
    setPinned(prune);
    setDirtyState((prev) => {
      const stale = [...prev].filter((id) => !live.has(id));
      if (!stale.length) return prev;
      const next = new Set([...prev].filter((id) => live.has(id)));
      dirtyRef.current = next;
      return next;
    });
  }, [location]);

  const locationView = useMemo<ShellLocationView>(
    () => ({ ...location, stack: location.stacks[location.tab].map((f) => f.route) }),
    [location]
  );

  const core = useMemo<ShellCore>(
    () => ({
      location: locationView,
      depth,
      switchTab,
      push,
      pop,
      replace,
      popToRoot,
      openSheet,
      pushSheetPage,
      closeSheet,
      setTabBarHidden,
      openOverlay,
      toast,
      openExplorer,
      openTrade,
      navigate,
      setHeaderFor,
      setDirtyFor,
      setPinnedFor,
      setScrolledFor,
      registerFrame,
      retap,
      resolveDiscard,
      interface: shellInterface,
      holds,
      hold,
      openPage,
    }),
    [
      shellInterface,
      holds,
      hold,
      openPage,
      locationView,
      depth,
      switchTab,
      push,
      pop,
      replace,
      popToRoot,
      openSheet,
      pushSheetPage,
      closeSheet,
      setTabBarHidden,
      openOverlay,
      toast,
      openExplorer,
      openTrade,
      navigate,
      setHeaderFor,
      setDirtyFor,
      setPinnedFor,
      setScrolledFor,
      registerFrame,
      retap,
      resolveDiscard,
    ]
  );

  const chrome = useMemo<ShellChromeState>(
    () => ({
      headers: holds.length
        ? Object.fromEntries(
            Object.entries(headers).map(([id, header]) => [id, { ...header, backDisabled: true }])
          )
        : headers,
      scrolled,
      pinned,
      tabBarHidden: hiddenReasons.size > 0,
      keyboardOpen: hiddenReasons.has(KEYBOARD_REASON),
      dirty,
    }),
    [dirty, headers, hiddenReasons, holds, pinned, scrolled]
  );

  return (
    <ShellCoreContext.Provider value={core}>
      <ShellChromeContext.Provider value={chrome}>
        {ready ? children : null}
      </ShellChromeContext.Provider>
    </ShellCoreContext.Provider>
  );
}
