import type { SessionChannel, SessionHolding, WalletSession } from './session';

export const SESSION_CHANNEL_NAME = 'paxeer-wallet-v2-session';

export interface SessionBrowserWindow extends EventTarget {
  BroadcastChannel: new (name: string) => SessionChannel;
}

export interface SessionBrowserDocument extends EventTarget {
  readonly hidden: boolean;
}

export function bindSessionBrowser<Holding extends SessionHolding, Timer>(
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
