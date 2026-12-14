import { toast } from 'sonner';
import { mergeWatchlist, normalizeAddress, uint256Revision } from './account-disclosure';
import { actionFailureMessage } from '@/core/market/unsupported';
import { AccountApiError, subscribeAccount, accountSession, assertAccountScope, deleteWatch, putWatch, requireAccountScope, watchlistPage, type AccountSession } from './account-transport';
export interface WatchOperation { mutationId: string; wallet: string; poolAddress: string; add: boolean; baseRevision: string; expiresAt: number }
export interface WatchState { scope: AccountSession | null; list: string[]; revision: string; pending: readonly WatchOperation[]; local: string[]; error: string | null; writeError: string | null; loading: boolean }
const key = 'sidiora_watchlist';
const initial: WatchState = { scope: null, list: [], revision: '0', pending: [], local: [], error: null, writeError: null, loading: false };
let state = initial;
const listeners = new Set<() => void>();
let volatileLocal: string[] | null = null;
let localReadError: string | null = null;
// Project unsettled presses over the last confirmed list. Each pool drains in
// order, independently of other pools and of any outstanding list read.
let confirmed: string[] = [];
let writeVersion = 0;
function project(list: string[], operation: WatchOperation) {
  const rest = list.filter(pool => pool !== operation.poolAddress);
  return operation.add ? [operation.poolAddress, ...rest] : rest;
}
function publish(pending: readonly WatchOperation[], error: string | null) {
  update({ pending, list: pending.reduce(project, confirmed), writeError: error });
}
function update(next: Partial<WatchState>) { state = { ...state, ...next }; for (const listener of listeners) listener(); }
export const watchState = () => state;
export function subscribeWatch(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
export function localWatchlist(): string[] {
  if (typeof window === 'undefined') return [];
  if (volatileLocal) return [...volatileLocal];
  localReadError = null;
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    if (!Array.isArray(value) || value.length > 500 || value.some(item => typeof item !== 'string')) throw new Error('Invalid local watchlist');
    return mergeWatchlist([], value, true);
  } catch { localReadError = "Couldn't load your saved watchlist on this device"; return []; }
}
export function selectWatchScope() {
  const scope = accountSession();
  if (state.scope !== scope) { confirmed = []; const local=localWatchlist(); update({ ...initial, scope, list: scope ? [] : local, local, error: localReadError }); }
}
let refreshPending: Promise<void> | undefined;
let refreshScope: AccountSession | null = null;
export async function refreshWatchlist(): Promise<void> {
  selectWatchScope(); const scope = state.scope;
  if (!scope) { const local=localWatchlist();update({ list: local, local, error:localReadError }); return; }
  if (refreshPending && refreshScope === scope) return refreshPending;
  const promise = (async () => {
    const version = writeVersion;
    update({ loading: true, error: null });
    try {
      let cursor: string | undefined, revision: string | null = null;
      const rows: string[] = [], cursors = new Set<string>();
      do {
        assertAccountScope(scope); const page = await watchlistPage(cursor);
        assertAccountScope(scope);
        if (revision !== null && revision !== page.revision) throw new Error('Your watchlist changed. Refresh to see the latest');
        uint256Revision(page.revision ?? '0');
        revision = page.revision;
        rows.push(...page.data.items.map(item => normalizeAddress(item.poolAddress)));
        if (rows.length > 500) throw new Error('Server watchlist exceeds published capacity500');
        cursor = page.nextCursor ?? undefined;
        if (cursor && cursors.has(cursor)) throw new Error("Couldn't load your full watchlist");
        if (cursor) cursors.add(cursor);
      } while (cursor);
      if (state.scope !== scope) return;
      if (version !== writeVersion) {
        // A commit overtook this snapshot. Fetch again to retain unrelated rows.
        refreshPending = undefined;
        return refreshWatchlist();
      }
      confirmed = [...new Set(rows)];
      update({ list: state.pending.reduce(project, confirmed), revision: revision ?? '0', loading: false });
    } catch (error) { if (state.scope === scope) update({ loading: false, error: error instanceof AccountApiError ? actionFailureMessage('Your saved watchlist', error) : (console.error('[watchlist] load failed', error), "Can't load your watchlist right now") }); }
  })();
  refreshPending = promise; refreshScope = scope;
  try { await promise; } finally { if (refreshPending === promise) refreshPending = undefined; }
}
export async function mutateWatch(poolAddress: string, add: boolean) {
  selectWatchScope(); const pool = normalizeAddress(poolAddress), scope = state.scope;
  if (!scope) {
    const local = localWatchlist();
    if (add && local.length >= 500 && !local.includes(pool)) update({ error: 'Your watchlist is full (500 coins)' });
    const next = add ? mergeWatchlist(local, [pool], true) : local.filter(item => item !== pool);
    volatileLocal = next;
    try { localStorage.setItem(key, JSON.stringify(next)); volatileLocal = null; update({ list: next, local: next, error: null }); }
    catch { update({ list: next, local: next, error: "Couldn't save on this device. Your changes last until you leave the page" }); }
    return;
  }
  requireAccountScope(scope.session.wallet);
  if (state.list.includes(pool) === add) return;
  if (add && state.list.length >= 500) { toast.error('Your watchlist is full (500 coins)'); return; }
  const operation: WatchOperation = { mutationId: crypto.randomUUID(), wallet: scope.session.wallet, poolAddress: pool, add, baseRevision: state.revision, expiresAt: Date.now() + 300_000 };
  const previous = state.pending.find(item => item.poolAddress === pool);
  publish([...state.pending, operation], null);
  if (previous) return;
  await drainWatch(pool, scope);
}
async function drainWatch(pool: string, scope: AccountSession) {
  while (state.scope === scope) {
    const operation = state.pending.find(item => item.poolAddress === pool);
    if (!operation) return;
    try {
      assertAccountScope(scope);
      if (!navigator.onLine || operation.expiresAt <= Date.now()) throw new Error('Watchlist unavailable');
      if (operation.add) await putWatch(pool, operation.mutationId);
      else await deleteWatch(pool, operation.mutationId);
      assertAccountScope(scope);
      writeVersion++;
      confirmed = project(confirmed, operation);
      publish(state.pending.filter(item => item !== operation), null);
      if (typeof BroadcastChannel !== 'undefined') {
        try {
          const channel = new BroadcastChannel('kindle-account-watchlist');
          channel.postMessage({ wallet: operation.wallet });
          channel.close();
        } catch {}
      }
    } catch (error) {
      if (state.scope !== scope) return;
      const message = error instanceof AccountApiError ? actionFailureMessage('Saving to your watchlist', error) : "Couldn't update your watchlist, try again";
      publish(state.pending.filter(item => item !== operation), message);
      toast.error(message);
    }
  }
}
export async function mergeLocalWatchlist(approved: boolean) {
  const scope = requireAccountScope(); if (!approved) { update({ local: [] }); return; }
  await refreshWatchlist(); assertAccountScope(scope);
  if (state.error) return;
  const merged = mergeWatchlist(state.list, state.local, true);
  for (const pool of merged.filter(item => !state.list.includes(item))) { await mutateWatch(pool, true); assertAccountScope(scope); if (state.error || state.writeError) return; }
  try { localStorage.removeItem(key); } catch { update({ error: 'Watchlist saved, but this device still has an old copy' }); }
  volatileLocal = null;
  update({ local: [] });
}

subscribeAccount(selectWatchScope);
