export const portfolioBudgetMs = 2_000;
export const minimumReadMs = 800;

export interface Settlement {
  visible(): boolean;
  fail(): void;
  subscribe(listener: () => void): () => void;
  detach(): void;
}

export type ReadResponse = Promise<Response | undefined> & {
  startedAt?: number;
  settlement?: Settlement;
  decoded?: unknown;
};

// Serialized into the document. Both consumers subscribe to this same read,
// including when headers arrived before the first React subscriber mounted.
export function observePortfolio(response: ReadResponse, startedAt: number, budget: number, minimum: number): Settlement {
  if (response.settlement) return response.settlement;
  let state: 'unanswered' | 'answered' | 'failed' = 'unanswered';
  const deadline = Math.max(budget, startedAt + minimum);
  const listeners = new Set<() => void>();
  const notify = () => { for (const listener of listeners) listener(); };
  const timer = setTimeout(notify, Math.max(0, Math.ceil(deadline - performance.now())));
  function settle(next: 'answered' | 'failed') {
    clearTimeout(timer);
    state = next;
    notify();
  }
  void response.then(value => settle(value?.ok ? 'answered' : 'failed'), () => settle('failed'));
  return response.settlement = {
    visible: (): boolean => state === 'failed' || (state === 'unanswered' && performance.now() >= deadline),
    fail: () => settle('failed'),
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    detach: () => {},
  };
}

function watchInitialPortfolio(observe: typeof observePortfolio, budget: number, minimum: number, owner: boolean) {
  function watch(response: ReadResponse, startedAt: number, signal?: AbortSignal) {
    const read = observe(response, startedAt, budget, minimum);
    const root = document.documentElement;
    const update = () => {
      if (read.visible()) root.dataset.portfolioWaiting = '';
      else delete root.dataset.portfolioWaiting;
    };
    const stop = read.subscribe(update);
    read.detach = () => {
      stop();
      delete root.dataset.portfolioWaiting;
      signal?.removeEventListener('abort', read.detach);
      window.removeEventListener('pagehide', read.detach);
    };
    signal?.addEventListener('abort', read.detach, { once: true });
    window.addEventListener('pagehide', read.detach, { once: true });
    update();
    // Parse during document loading. Keep the original response for the
    // normal transport if validation or recovery prevents a cache handoff.
    void response.then(async value => {
      if (!value?.ok || value.bodyUsed || !owner) return;
      try { response.decoded = await value.clone().json(); }
      catch { read.fail(); }
    });
  }
  if (!owner) {
    const read = window.incipioPublicPortfolio;
    if (read) {
      watch(read.response, read.startedAt, read.controller.signal);
      return;
    }
  }
  const flight = window.incipioRecovery;
  if (!flight) return;
  void flight.result.then(session => {
    if (!session) return;
    for (const [url, response] of flight.reads) {
      if (new URL(url).pathname === '/v3/me/portfolio' && response.startedAt !== undefined) {
        watch(response, response.startedAt, flight.signal);
      }
    }
  });
}

export function portfolioWatchScript(owner: boolean) {
  return `(${watchInitialPortfolio.toString()})(${observePortfolio.toString()},${portfolioBudgetMs},${minimumReadMs},${owner});`;
}

const attempts = new WeakMap<AbortSignal, (read: Settlement) => void>();

export function bindAttempt(signal: AbortSignal, bind: (read: Settlement) => void) {
  attempts.set(signal, bind);
}

export async function portfolioResponse<T>(
  signal: AbortSignal | null | undefined,
  response: ReadResponse,
  decode: (response: Response) => Promise<T>,
  start = performance.now(),
): Promise<T> {
  const bind = signal && attempts.get(signal);
  const read = bind ? observePortfolio(response, response.startedAt ?? start, portfolioBudgetMs, minimumReadMs) : undefined;
  if (read && bind) bind(read);
  try {
    const value = await response;
    if (!value) throw new TypeError('Failed to fetch portfolio');
    return await decode(value);
  } catch (error) {
    if (!signal?.aborted) read?.fail();
    throw error;
  }
}
