import type { AccountSession } from '@/widgets/profile/account-transport';

type Credentials = Pick<AccountSession, 'session' | 'accessToken'>;
type Routes = { portfolio: string; history: string; links: string; rewards: string };
export type InitialReads = Map<string, Promise<Response | undefined>>;

interface RecoveryFlight {
  result: Promise<Credentials | undefined>;
  reads: InitialReads;
  cancel: () => void;
}

declare global {
  interface Window {
    incipioRecovery?: RecoveryFlight;
  }
}

// Also serialized into the document head. Keep this function self-contained.
// The only DOM state is a display flag. The bearer and reads live in memory
// until the provider takes the single flight or the document goes away.
export function beginRecovery(hint?: string, routes?: Routes, connectorId?: string): RecoveryFlight {
  const root = document.documentElement;
  const reads: InitialReads = new Map();
  const controller = new AbortController();
  const cancel = (): void => {
    if (controller.signal.aborted) return;
    controller.abort();
    if (window.incipioRecovery?.cancel === cancel) delete window.incipioRecovery;
    reads.clear();
    delete root.dataset.walletMatched;
    delete root.dataset.sessionVerified;
    delete root.dataset.sessionRefused;
    window.removeEventListener('pagehide', cancel);
  };
  const cookie = () => document.cookie.match(/(?:^|;\s*)__Host-kindle_csrf=([a-f0-9]{64})(?:;|$)/i)?.[1];
  const refresh = async (): Promise<Credentials | undefined> => {
    const csrf = cookie();
    if (!csrf || controller.signal.aborted || location.pathname === '/auth/callback') return;
    // A dispatched rotation must finish receiving Set-Cookie even on pagehide.
    const response = await fetch(new URL('/v2/auth/sessions:refresh', location.origin).href, {
      method: 'POST', body: '{}', keepalive: true, cache: 'no-store', credentials: 'same-origin', redirect: 'error',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
    });
    if (controller.signal.aborted) return;
    if (!response.ok) {
      if ((response.status === 401 || response.status === 403) && cookie() === csrf)
        document.cookie = '__Host-kindle_csrf=; Path=/; Secure; Max-Age=0; SameSite=Lax';
      return;
    }
    const { data }: { data?: Credentials } = await response.json();
    const session = data?.session;
    if (controller.signal.aborted || !cookie() || !data) return;
    if (!session || !session.sessionId || session.revokedAt ||
        !/^0x[0-9a-f]{40}$/i.test(session.wallet) || !data.accessToken || typeof data.accessToken !== 'string' ||
        !(Date.parse(session.accessExpiresAt) > Date.now() + 60000) || !(Date.parse(session.refreshExpiresAt) > Date.now()) ||
        (hint && session.wallet.toLowerCase() !== hint.toLowerCase())) {
      document.cookie = '__Host-kindle_csrf=; Path=/; Secure; Max-Age=0; SameSite=Lax';
      return;
    }
    return data;
  };
  // Check the injected display hint in parallel with rotation, before the
  // first paint. Only wagmi can confirm a connection or supply a signer.
  if (hint && connectorId === 'injected') {
    const check = async () => {
      const provider = (window as Window & { ethereum?: { request(args: { method: string }): Promise<unknown> } }).ethereum;
      const accounts = await provider?.request({ method: 'eth_accounts' });
      if (!controller.signal.aborted && Array.isArray(accounts) &&
          typeof accounts[0] === 'string' && accounts[0].toLowerCase() === hint.toLowerCase()) {
        root.dataset.walletMatched = '';
      }
    };
    void check().catch(() => {}); // Unavailable providers fall back to wagmi discovery.
  }
  window.addEventListener('pagehide', cancel);
  const rotate = async () => navigator.locks ? await navigator.locks.request('incipio-session-refresh', refresh) : refresh();
  const result = rotate()
    .catch(() => undefined).then(data => {
      if (controller.signal.aborted) return;
      if (!data) {
        root.dataset.sessionRefused = '';
        return;
      }
      if (hint) root.dataset.sessionVerified = '';
      if (routes) {
        const read = (url: string) => reads.set(url, fetch(url, {
          headers: { Authorization: 'Bearer ' + data.accessToken }, credentials: 'omit',
          cache: 'no-store', redirect: 'error', signal: controller.signal,
        }).catch(() => undefined));
        const path = location.pathname.toLowerCase();
        if (path === '/profile' || path === '/terminal/portfolio' || path === '/profile/' + data.session.wallet.toLowerCase()) {
          read(routes.portfolio);
          if (path !== '/terminal/portfolio') read(routes.links);
          // Same UTC buckets as the profile's default 1D window.
          const to = (Math.floor(Date.now() / 3600000) + 1) * 3600000;
          read(routes.history + '?' + new URLSearchParams({
            from: new Date(to - 86400000).toISOString(), to: new Date(to).toISOString(), interval: '1h', limit: '1000',
          }));
        } else if (path === '/rewards' || path === '/terminal/rewards') read(routes.rewards);
      }
      return data;
    });
  return { result, reads, cancel };
}

export function recoveryScript(hint: string | undefined, routes: Routes, connectorId?: string) {
  const args = JSON.stringify([hint, routes, connectorId]).replace(/</g, '\\u003c');
  return `if(location.pathname!=="/auth/callback"&&!window.incipioRecovery)window.incipioRecovery=(${beginRecovery.toString()})(...${args});`;
}
