import type { SessionChannel, SessionHolding, WalletSession } from './session.js';

export const SESSION_CHANNEL_NAME = 'paxeer-wallet-v2-session';

export interface SessionBrowserWindow extends EventTarget {
  BroadcastChannel: new (name: string) => SessionChannel;
}

export interface SessionBrowserDocument extends EventTarget {
  readonly hidden: boolean;
}

export interface KeptBrowserSession {
  activity(): Promise<void>;
  restore(): Promise<void>;
  release(): void;
  attachChannel(channel: SessionChannel | undefined): void;
}

export function bindSessionBrowser<Holding extends SessionHolding, Timer>(
  session: WalletSession<Holding, Timer>,
  window: SessionBrowserWindow,
  document: SessionBrowserDocument,
  now: () => number
): () => void;
export function bindSessionBrowser(
  session: KeptBrowserSession,
  window: SessionBrowserWindow,
  document: SessionBrowserDocument,
  now: () => number
): () => void;
export function bindSessionBrowser<Holding extends SessionHolding, Timer>(
  session: KeptBrowserSession | WalletSession<Holding, Timer>,
  window: SessionBrowserWindow,
  document: SessionBrowserDocument,
  now: () => number
): () => void {
  if (!('restore' in session))
    return bindTransientSessionBrowser(session, window, document, now);

  const channel = new window.BroadcastChannel(SESSION_CHANNEL_NAME);
  session.attachChannel(channel);
  let lastInput = -Infinity;
  const activity = () => {
    if (document.hidden || now() - lastInput < 1_000) return;
    lastInput = now();
    void session.activity().catch(() => {});
  };
  const restore = () => {
    void session.restore().catch(() => {});
  };
  const visibility = () => {
    if (!document.hidden) restore();
  };
  const release = () => session.release();
  const inputs = ['pointerdown', 'keydown', 'touchstart'] as const;
  for (const input of inputs) window.addEventListener(input, activity, { passive: true });
  document.addEventListener('visibilitychange', visibility);
  window.addEventListener('pagehide', release);
  window.addEventListener('pageshow', restore);
  let bound = true;
  return () => {
    if (!bound) return;
    bound = false;
    for (const input of inputs) window.removeEventListener(input, activity);
    document.removeEventListener('visibilitychange', visibility);
    window.removeEventListener('pagehide', release);
    window.removeEventListener('pageshow', restore);
    session.attachChannel(undefined);
    channel.close();
    release();
  };
}

// Transient sessions retain their original lifecycle for existing callers.
function bindTransientSessionBrowser<Holding extends SessionHolding, Timer>(
  session: WalletSession<Holding, Timer>,
  window: SessionBrowserWindow,
  document: SessionBrowserDocument,
  now: () => number
): () => void {
  const channel = new window.BroadcastChannel(SESSION_CHANNEL_NAME);
  let detach: () => void;
  try {
    detach = session.attachChannel(channel);
  } catch (error) {
    channel.close();
    throw error;
  }
  let lastInput = -Infinity;
  const activity = () => {
    const time = now();
    if (time - lastInput < 1_000) return;
    lastInput = time;
    session.activity();
  };
  const visibility = () => session.setHidden(document.hidden);
  const pagehide = () => session.lock('pagehide');
  const inputs = ['pointerdown', 'keydown', 'touchstart'] as const;
  for (const input of inputs) window.addEventListener(input, activity, { passive: true });
  document.addEventListener('visibilitychange', visibility);
  window.addEventListener('pagehide', pagehide);
  visibility();

  let bound = true;
  return () => {
    if (!bound) return;
    bound = false;
    for (const input of inputs) window.removeEventListener(input, activity);
    document.removeEventListener('visibilitychange', visibility);
    window.removeEventListener('pagehide', pagehide);
    detach();
    channel.close();
  };
}
