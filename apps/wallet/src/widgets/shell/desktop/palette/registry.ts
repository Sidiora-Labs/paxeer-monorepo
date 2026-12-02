/**
 * The command palette's registry and its open state.
 *
 * - Sources register a list or a function (`registerPaletteItems`); a function is read each time
 *   the palette opens, so accounts, tokens and contacts are current. The call returns the
 *   unregister call. A second registration under the same source replaces the first.
 * - `openPalette()` works from anywhere, before or after the palette's code has loaded: it sets
 *   the open state, which the palette reads when it mounts.
 * - Importing this module (the header does, statically) installs the one shortcut listener, so
 *   Ctrl/Cmd K and "/" work before the palette's chunk has loaded.
 */

import type { ReactNode } from 'react';

import type { RouteInput } from '@/widgets/shell/navigator';
import type { ShellRouteName } from '@/domains/shell';
import type { ShellApi } from '../../context';
import { installShortcuts } from './shortcuts';
import { reportBackgroundFailure } from '@/platform/status/background-failures';
import { isRecentItemKey, paletteRecentRepository, RECENT_LIMIT } from './recent-storage';
import { paletteText } from './wording';

export { RECENT_LIMIT } from './recent-storage';

export type PaletteGroup = 'pages' | 'actions' | 'accounts' | 'tokens' | 'settings' | 'contacts';

export interface PaletteItem {
  id: string;
  group: PaletteGroup;
  title: string;
  hint?: string;
  disabled?: boolean;
  keywords?: readonly string[];
  icon?: ReactNode;
  run(shell: ShellApi): void;
}

/** Groups in display order. */
export const PALETTE_GROUPS: readonly PaletteGroup[] = [
  'pages',
  'actions',
  'accounts',
  'tokens',
  'settings',
  'contacts',
];

/** An item as the palette reads it: unique `key` (`source:id`) and its registration order. */
export interface CollectedItem extends PaletteItem {
  key: string;
  source: string;
  order: number;
}

type Source = readonly PaletteItem[] | (() => readonly PaletteItem[]);

interface Registration {
  token: number;
  seq: number;
  items: Source;
}

const sources = new Map<string, Registration>();
let nextSeq = 0;
let nextToken = 0;
const sourceListeners = new Set<() => void>();

function emitSources() {
  for (const l of [...sourceListeners]) l();
}

export function registerPaletteItems(source: string, items: Source): () => void {
  nextToken += 1;
  const token = nextToken;
  const existing = sources.get(source);
  // A replacement keeps its place in the registration order.
  const seq = existing ? existing.seq : (nextSeq += 1);
  sources.set(source, { token, seq, items });
  emitSources();
  return () => {
    if (sources.get(source)?.token !== token) return;
    sources.delete(source);
    emitSources();
  };
}

/** Called when the set of sources changes (not when a function source's answer changes). */
export function subscribePaletteSources(listener: () => void): () => void {
  sourceListeners.add(listener);
  return () => sourceListeners.delete(listener);
}

/**
 * Reads every source now. Ids are unique per source (the first of a repeated id is kept);
 * a function source that throws contributes nothing.
 */
export function collectPaletteItems(): CollectedItem[] {
  const out: CollectedItem[] = [];
  const regs = [...sources.entries()].sort((a, b) => a[1].seq - b[1].seq);
  let order = 0;
  for (const [source, reg] of regs) {
    let list: readonly PaletteItem[] = [];
    try {
      list = typeof reg.items === 'function' ? reg.items() : reg.items;
    } catch {
      list = [];
    }
    const seen = new Set<string>();
    for (const item of list ?? []) {
      if (!item || typeof item.id !== 'string' || seen.has(item.id)) continue;
      if (!PALETTE_GROUPS.includes(item.group)) continue;
      seen.add(item.id);
      out.push({ ...item, key: `${source}:${item.id}`, source, order: order++ });
    }
  }
  return out;
}

// ── open state ─────────────────────────────────────────────────────────────

export interface PaletteState {
  open: boolean;
  /** Increases on every opening: the palette resets its query for a new opening. */
  session: number;
}

let state: PaletteState = { open: false, session: 0 };
let opener: HTMLElement | null = null;
const stateListeners = new Set<() => void>();

function setState(next: PaletteState) {
  state = next;
  for (const l of [...stateListeners]) l();
}

export function subscribePalette(listener: () => void): () => void {
  stateListeners.add(listener);
  return () => stateListeners.delete(listener);
}

export function getPaletteState(): PaletteState {
  return state;
}

const SERVER_STATE: PaletteState = { open: false, session: 0 };
export function getServerPaletteState(): PaletteState {
  return SERVER_STATE;
}

export function isPaletteOpen(): boolean {
  return state.open;
}

export function openPalette(): void {
  if (state.open) return;
  loadRecent();
  if (typeof document !== 'undefined') {
    const active = document.activeElement;
    opener = active instanceof HTMLElement && active !== document.body ? active : null;
  }
  setState({ open: true, session: state.session + 1 });
}

/** Closes the palette; focus goes back to the element that had it when the palette opened. */
/** Given back by the open panel: hands the page behind back (no longer inert) before focus returns. */
let releasePage: (() => void) | null = null;

export function setPaletteRelease(release: (() => void) | null): void {
  releasePage = release;
}

export function closePalette(opts?: { restoreFocus?: boolean }): void {
  if (!state.open) return;
  const back = opener;
  opener = null;
  const release = releasePage;
  releasePage = null;
  release?.();
  setState({ open: false, session: state.session });
  if (opts?.restoreFocus !== false && back && back.isConnected) {
    try {
      back.focus({ preventScroll: true });
    } catch {
      // an element that cannot take focus any more: nothing to restore
    }
  }
}

export function togglePalette(): void {
  if (state.open) closePalette();
  else openPalette();
}

// ── recent items ───────────────────────────────────────────────────────────

let recent: string[] = [];
let recentLoaded = false;

function loadRecent(): void {
  if (recentLoaded) return;
  try {
    recent = [...new Set([...recent, ...paletteRecentRepository.read()])].slice(0, RECENT_LIMIT);
    recentLoaded = true;
  } catch {
    reportBackgroundFailure({
      domain: 'storage',
      kind: 'unavailable',
      code: 'PALETTE_RECENTS_READ_FAILED',
      message: paletteText('palette.recentsReadFailed'),
      retryable: true,
    });
  }
}

/** Keys of the items run most recently, newest first. */
export function getRecentKeys(): readonly string[] {
  return recent;
}

export function recordRecent(key: string): void {
  const persistent = isRecentItemKey(key) && collectPaletteItems().some((item) => item.key === key);
  if (persistent) loadRecent();
  recent = [key, ...recent.filter((k) => k !== key)].slice(0, RECENT_LIMIT);
  if (!persistent) return;
  try {
    paletteRecentRepository.write(recent.filter(isRecentItemKey));
  } catch {
    reportBackgroundFailure({
      domain: 'storage',
      kind: 'unavailable',
      code: 'PALETTE_RECENTS_WRITE_FAILED',
      message: paletteText('palette.recentsWriteFailed'),
      retryable: true,
    });
  }
}

// ── the shell the shortcuts navigate with ─────────────────────────────────

let shellSink: ShellApi | null = null;

/** The palette hands the shell over while it is mounted (the "g" sequences use it). */
export function setPaletteShell(shell: ShellApi | null): void {
  shellSink = shell;
}

export function goToScreen(screen: ShellRouteName): boolean {
  if (!shellSink) return false;
  shellSink.navigate({ screen } as RouteInput);
  return true;
}

export function runPaletteItem(key: string): boolean {
  if (!shellSink || shellSink.interface !== 'desktop' || shellSink.holds.length > 0) return false;
  const item = collectPaletteItems().find((entry) => entry.key === key);
  if (!item || item.disabled) return false;
  item.run(shellSink);
  recordRecent(item.key);
  return true;
}

// ── the one shortcut listener ─────────────────────────────────────────────

let uninstall: (() => void) | null = null;

export function ensureShortcuts(): void {
  if (uninstall || typeof document === 'undefined') return;
  uninstall = installShortcuts(document, {
    togglePalette,
    openPalette,
    isPaletteOpen,
    go: goToScreen,
    runItem: runPaletteItem,
  });
}

ensureShortcuts();

/** Test support: back to a clean module state. */
export function resetPaletteForTests(): void {
  sources.clear();
  nextSeq = 0;
  sourceListeners.clear();
  stateListeners.clear();
  state = { open: false, session: 0 };
  opener = null;
  recent = [];
  recentLoaded = false;
  releasePage = null;
  shellSink = null;
  uninstall?.();
  uninstall = null;
}
