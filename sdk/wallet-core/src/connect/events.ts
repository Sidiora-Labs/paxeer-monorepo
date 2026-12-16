import { ConnectError, type ConnectFetch } from './siwe.js';

export interface ConnectStreamEvent {
  id: string;
  event: string;
  data: unknown;
}

export interface ConnectSubscription {
  readonly lastEventId: string | undefined;
  readonly done: Promise<void>;
  close(): void;
}

async function readEvents(
  body: ReadableStream<Uint8Array>,
  signal: AbortSignal,
  receive: (event: ConnectStreamEvent) => Promise<void>,
  retry: (milliseconds: number) => void,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let line = '';
  let skipLF = false;
  let id = '';
  let event = '';
  let data: string[] = [];
  let size = 0;
  const cancel = () => { void reader.cancel().catch(() => { }); };
  signal.addEventListener('abort', cancel, { once: true });
  if (signal.aborted) cancel();
  const consumeLine = async () => {
    if (!line) {
      if (data.length && !signal.aborted) {
        if (!/^\d{1,18}$/.test(id)) throw new ConnectError('The event cursor is invalid.', -32603);
        let payload: unknown;
        try { payload = JSON.parse(data.join('\n')) as unknown; }
        catch { throw new ConnectError('The connection event is invalid.', -32603); }
        await receive({ id, event, data: payload });
      }
      id = '';
      event = '';
      data = [];
      size = 0;
      return;
    }
    if (!line.startsWith(':')) {
      const colon = line.indexOf(':');
      const field = colon < 0 ? line : line.slice(0, colon);
      const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '');
      if (field === 'id') id = value;
      if (field === 'event') event = value;
      if (field === 'data') data.push(value);
      if (field === 'retry' && /^\d+$/.test(value)) retry(Math.min(30_000, Math.max(10, Number(value))));
    }
    line = '';
  };
  try {
    while (!signal.aborted) {
      const chunk = await reader.read();
      if (chunk.done) return;
      for (const character of decoder.decode(chunk.value, { stream: true })) {
        if (signal.aborted) return;
        if (skipLF && character === '\n') { skipLF = false; continue; }
        skipLF = false;
        if (++size > 1_048_576) throw new ConnectError('The connection event is too large.', -32603);
        if (character === '\r' || character === '\n') {
          skipLF = character === '\r';
          await consumeLine();
        } else {
          line += character;
        }
      }
    }
  } finally {
    signal.removeEventListener('abort', cancel);
    await reader.cancel().catch(() => { });
    reader.releaseLock();
  }
}

function delay(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    if (signal.aborted) { resolve(); return; }
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, milliseconds);
    signal.addEventListener('abort', finish, { once: true });
  });
}

export function followConnectEvents(options: {
  url: string;
  fetch: ConnectFetch;
  token: () => string | Promise<string>;
  onEvent: (event: ConnectStreamEvent) => void | Promise<void>;
  onError?: (error: unknown) => void;
  signal?: AbortSignal;
  lastEventId?: string;
  reconnectDelayMs?: number;
}): ConnectSubscription {
  if (options.lastEventId !== undefined && !/^\d{1,18}$/.test(options.lastEventId)) {
    throw new ConnectError('The event cursor is invalid.', -32602);
  }
  if (options.reconnectDelayMs !== undefined && (!Number.isFinite(options.reconnectDelayMs) || options.reconnectDelayMs < 0)) {
    throw new ConnectError('The reconnect delay is invalid.', -32602);
  }
  const controller = new AbortController();
  const close = () => controller.abort();
  options.signal?.addEventListener('abort', close, { once: true });
  if (options.signal?.aborted) close();
  let cursor = options.lastEventId;
  let reconnectDelay = options.reconnectDelayMs ?? 1000;
  const seen = new Set<string>();
  const done = (async () => {
    try {
      while (!controller.signal.aborted) {
        try {
          const token = await options.token();
          if (controller.signal.aborted) return;
          const response = await options.fetch(options.url, {
            headers: {
              Accept: 'text/event-stream', Authorization: `Bearer ${token}`,
              ...(cursor === undefined ? {} : { 'Last-Event-ID': cursor }),
            },
            signal: controller.signal, credentials: 'omit', cache: 'no-store', redirect: 'error',
          });
          if (!response.ok) {
            await response.body?.cancel();
            throw new ConnectError('The connection event stream is unavailable.', response.status, response.status);
          }
          if (!response.body || !response.headers.get('content-type')?.toLowerCase().startsWith('text/event-stream')) {
            await response.body?.cancel();
            throw new ConnectError('The connection event stream is invalid.', -32603);
          }
          await readEvents(response.body, controller.signal, async message => {
            // Pending items can be replayed below the cursor; acknowledge only after delivery.
            if (!seen.has(message.id)) {
              await options.onEvent(message);
              seen.add(message.id);
            }
            if (cursor === undefined || BigInt(message.id) > BigInt(cursor)) cursor = message.id;
          }, milliseconds => { reconnectDelay = milliseconds; });
        } catch (error) {
          if (controller.signal.aborted) return;
          options.onError?.(error);
          if (error instanceof ConnectError &&
            (error.code < 0 || (error.code >= 400 && error.code < 500 && error.code !== 429))) {
            throw error;
          }
        }
        await delay(reconnectDelay, controller.signal);
      }
    } finally {
      options.signal?.removeEventListener('abort', close);
    }
  })();
  // Consumers may use onError without awaiting the subscription's lifetime.
  void done.catch(() => { });
  return { close, done, get lastEventId() { return cursor; } };
}
