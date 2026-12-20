'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BrowserAddressRefusedError,
  BrowserSessionLimitError,
  browserPageUrl,
  createBrowserClient,
  type BrowserClient,
  type BrowserInput,
  type BrowserRefusalReason,
  type BrowserState,
  type BrowserStream,
  type BrowserViewport,
} from '@sidioralabs/paxeer-wallet-core/browser';
import { useApprovalOpen } from '@/wallet/approval/ApprovalHost';
import { useConnect } from '@/wallet/connect/useConnect';
import { useWallet } from '@/wallet/WalletProvider';
import { configuredBase, type PwaNetworkEnv, type PwaNetworkEnvName } from '@/pwa/config';

export const BROWSER_IDLE_MS = 10 * 60_000;

export type BrowserPhase = 'idle' | 'starting' | 'open' | 'closed';
export type BrowserProblem = BrowserRefusalReason | 'invalidAddress' | 'sessionLimit' | 'failed';

export function useBrowserSession(options: {
  visible?: boolean;
} = {}) {
  const connect = useConnect();
  const { activeAccount, status } = useWallet();
  const token = connect.token();
  const baseUrl = configuredBase('NEXT_PUBLIC_PAXEER_BROWSER_API' as PwaNetworkEnvName, {
    NEXT_PUBLIC_PAXEER_BROWSER_API: process.env.NEXT_PUBLIC_PAXEER_BROWSER_API,
  } as PwaNetworkEnv);
  const accountId = activeAccount?.id;
  const runtime = useMemo(() => baseUrl && token && accountId && status === 'ready' ? {
    // Keep this account's token for session deletion even after the active account changes.
    client: createBrowserClient({ baseUrl, token }),
    accountId,
  } : null, [baseUrl, token, accountId, status]);
  const paused = useApprovalOpen();
  const visible = options.visible !== false;
  const [canvas, setCanvas] = useState<HTMLCanvasElement | null>(null);
  const [phase, setPhase] = useState<BrowserPhase>('idle');
  const [state, setState] = useState<BrowserState | null>(null);
  const [problem, setProblem] = useState<BrowserProblem | null>(null);
  const [pairingOrigin, setPairingOrigin] = useState<string | null>(null);
  const [hasFrame, setHasFrame] = useState(false);
  const active = useRef<{ client: BrowserClient; id: string; stream?: BrowserStream } | null>(null);
  const generation = useRef(0);
  const mounted = useRef(false);
  const lastActivity = useRef(0);
  const viewport = useRef<BrowserViewport>({ width: 390, height: 640, dpr: 1 });
  const latest = useRef({ runtime, paused, visible });
  latest.current = { runtime, paused, visible };

  const destroy = useCallback(async () => {
    generation.current += 1;
    const current = active.current;
    active.current = null;
    current?.stream?.close();
    if (canvas) canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
    if (mounted.current) {
      setPhase('closed');
      setState(null);
      setHasFrame(false);
      setPairingOrigin(null);
    }
    if (current) {
      try { await current.client.close(current.id); }
      catch { if (mounted.current) setProblem('failed'); }
    }
  }, [canvas]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; void destroy(); };
  }, [destroy]);

  useEffect(() => () => { void destroy(); }, [destroy, runtime]);

  useEffect(() => {
    if (!visible) void destroy();
  }, [visible, destroy]);

  useEffect(() => {
    const check = () => {
      if (active.current && Date.now() - lastActivity.current >= BROWSER_IDLE_MS) void destroy();
    };
    const timer = window.setInterval(check, 1_000);
    const leave = () => { void destroy(); };
    window.addEventListener('pagehide', leave);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('pagehide', leave);
      document.removeEventListener('visibilitychange', check);
    };
  }, [destroy]);

  const report = (error: unknown) => setProblem(
    error instanceof BrowserAddressRefusedError ? error.reason
      : error instanceof BrowserSessionLimitError ? 'sessionLimit' : 'failed'
  );

  const start = useCallback(async (url: string) => {
    const currentRuntime = latest.current.runtime;
    if (!currentRuntime || !canvas || !latest.current.visible || latest.current.paused) return;
    try { browserPageUrl(url); } catch { setProblem('invalidAddress'); return; }
    await destroy();
    if (!mounted.current || latest.current.runtime !== currentRuntime || !latest.current.visible || latest.current.paused) return;
    const revision = ++generation.current;
    setPhase('starting');
    setProblem(null);
    lastActivity.current = Date.now();
    try {
      const session = await currentRuntime.client.create({
        url, viewport: viewport.current, touch: navigator.maxTouchPoints > 0,
      });
      if (revision !== generation.current || !mounted.current) {
        await currentRuntime.client.close(session.session_id);
        return;
      }
      const entry = { client: currentRuntime.client, id: session.session_id, stream: undefined as BrowserStream | undefined };
      active.current = entry;
      const live = () => mounted.current && revision === generation.current;
      entry.stream = currentRuntime.client.stream(session, {
        canvas,
        onOpen: () => { if (live()) setPhase('open'); },
        onState: (next) => { if (live()) setState(next); },
        onFrame: () => { if (live()) setHasFrame(true); },
        onPairing: ({ origin }) => {
          if (!live()) return;
          // The controller has paired with the broker; its verified proposal arrives via useConnect.
          setPairingOrigin(origin);
        },
        onRefused: ({ reason }) => { if (live()) setProblem(reason); },
        onClosed: () => { if (live()) void destroy(); },
        onError: () => { if (mounted.current) setProblem('failed'); },
      });
    } catch (error) {
      if (revision === generation.current && mounted.current) {
        await destroy();
        if (mounted.current) report(error);
      }
    }
  }, [canvas, destroy]);

  const send = useCallback((input: BrowserInput) => {
    if (latest.current.paused || !latest.current.visible || active.current?.stream?.status !== 'open') return;
    if (Date.now() - lastActivity.current >= BROWSER_IDLE_MS) { void destroy(); return; }
    if (input.type === 'nav' && input.action === 'go') {
      try { browserPageUrl(input.url); } catch { setProblem('invalidAddress'); return; }
    }
    try {
      active.current.stream.send(input);
      if (input.type !== 'viewport') lastActivity.current = Date.now();
      if (input.type === 'nav') setProblem(null);
    } catch (error) { report(error); }
  }, [destroy]);

  const resize = useCallback((value: BrowserViewport) => {
    viewport.current = value;
    send({ type: 'viewport', ...value });
  }, [send]);

  return { phase, state, problem, pairingOrigin, hasFrame, paused, available: Boolean(runtime),
    ready: Boolean(canvas), setCanvas, start, send, resize, close: destroy };
}
