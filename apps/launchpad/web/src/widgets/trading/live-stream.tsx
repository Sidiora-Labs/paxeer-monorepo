'use client';
import { useEffect, useRef, useState } from 'react';
import { useAccountSession } from '@/widgets/profile/use-account-session';
import { LivestreamApiError, getPrivatePlayback, getPoolStreams, type InitialPoolStreams, type StreamPublic } from '@/core/clients/livestream-api';
import { StreamPlayer } from '@/widgets/live/stream-player';
import { LiveBadge } from '@/widgets/live/live-badge';
import { ViewerCountChip } from '@/widgets/live/viewer-count-chip';

type DirectoryState = 'loading' | 'unavailable' | 'empty' | 'ready';
const poolPollMs = 60_000;

/** Coin-page livestream: resolves the pool's current stream and hands it to the shared StreamPlayer. */
export default function LiveStream({ poolAddress, initial }: { poolAddress: string; initial?: InitialPoolStreams }) {
  const identity = useAccountSession();
  const accessToken = identity.session?.accessToken;
  const sessionWallet = identity.session?.session.wallet;
  const initialRows = initial?.poolAddress === poolAddress ? initial.streams : undefined;
  const initialStream = initialRows?.find(row => row.isLive) ?? initialRows?.[0] ?? null;
  const initialShown = initialStream && (initialStream.isLive || ['suspended', 'ending', 'ended'].includes(initialStream.status ?? ''));
  const initialState: DirectoryState = initialRows === undefined ? 'loading' : initialRows === null ? 'unavailable' : initialShown ? 'ready' : 'empty';
  const [state, setState] = useState<DirectoryState>(initialState);
  const [stream, setStream] = useState<StreamPublic | null>(initialStream);
  const revision = useRef<{ id: string; revision: bigint } | null>(initialStream ? { id: initialStream.id, revision: BigInt(initialStream.revision ?? '0') } : null);
  const initialOwner = useRef(initialRows === undefined ? null : `${poolAddress}::`);

  useEffect(() => {
    let disposed = false;
    let pending = false;
    const owner = `${poolAddress}:${accessToken ?? ''}:${sessionWallet ?? ''}`;
    if (initialOwner.current !== owner) {
      const publicInitial = !accessToken && !sessionWallet && initialRows !== undefined;
      revision.current = publicInitial && initialStream ? { id: initialStream.id, revision: BigInt(initialStream.revision ?? '0') } : null;
      setStream(publicInitial ? initialStream : null);
      setState(publicInitial ? initialState : 'loading');
    }
    initialOwner.current = owner;
    const refresh = async () => {
      if (pending || document.hidden) return;
      pending = true;
      try {
        const rows = await getPoolStreams(poolAddress, false);
        if (disposed) return;
        let current = rows.find(row => row.isLive) ?? rows[0];
        if (current?.status === 'suspended' && accessToken && sessionWallet?.toLowerCase() === current.creatorWallet.toLowerCase()) {
          try { current = await getPrivatePlayback(current.id, accessToken); }
          catch (failure) { if (!(failure instanceof LivestreamApiError) || failure.status !== 403) throw failure; }
        }
        if (disposed) return;
        if (!current) { setStream(null); setState('empty'); return; }
        const incoming = BigInt(current.revision ?? '0');
        if (revision.current?.id === current.id && incoming < revision.current.revision) return;
        revision.current = { id: current.id, revision: incoming };
        setStream(current);
        const shown = current.isLive || current.status === 'suspended' || current.status === 'ending' || current.status === 'ended';
        setState(shown ? 'ready' : 'empty');
      } catch {
        if (!disposed) { setStream(null); setState('unavailable'); }
      } finally {
        pending = false;
      }
    };
    if (initialRows == null || accessToken || sessionWallet) void refresh();
    const timer = setInterval(() => void refresh(), poolPollMs);
    return () => { disposed = true; clearInterval(timer); };
  }, [poolAddress, accessToken, sessionWallet, initialRows, initialState, initialStream]);

  if (state === 'empty') return null;
  return (
    <section data-stream-id={stream?.id} data-stream-revision={stream?.revision} aria-label="Livestream" className="flex flex-col gap-3 rounded-lg bg-surface-1 p-3">
      {state !== 'ready' || !stream ? (
        <p role="status" className="text-sm text-text-muted">{state === 'unavailable' ? "Livestream can't load right now" : 'Loading livestream...'}</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {stream.isLive ? <LiveBadge /> : null}
            <h3 className="min-w-0 flex-1 truncate text-sm font-bold text-text">{stream.title}</h3>
            {stream.isLive ? <ViewerCountChip count={stream.viewerCount} quality={stream.viewerQuality} /> : null}
          </div>
          <StreamPlayer stream={stream} accessToken={accessToken} poster={stream.thumbnailUrl} statusLine />
        </>
      )}
    </section>
  );
}
