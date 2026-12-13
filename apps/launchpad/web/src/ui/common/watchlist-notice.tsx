'use client';
import { useState } from 'react';
import type { useWatchlist } from '@/hooks/ui/use-watchlist';
import { userFacingMessage } from '@/core/user-facing-error';
import { Button, NoticeBar } from '@/ui/primitives';

type WatchlistActions = Pick<ReturnType<typeof useWatchlist>, 'error' | 'refresh'>;

export function WatchlistNotice({ state }: { state: WatchlistActions }) {
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function run(action: () => Promise<void>) {
    setBusy(true); setFailure(null);
    try { await action(); }
    catch (error) { setFailure(userFacingMessage(error)); }
    finally { setBusy(false); }
  }
  const error = failure ?? state.error;
  if (!error) return null;
  return (
    <NoticeBar tone="danger" announce action={<Button variant="ghost" size="sm" disabled={busy} onClick={() => { void run(state.refresh); }}>Refresh watchlist</Button>}>
      {error}
    </NoticeBar>
  );
}
