import { createFrameDecoder, type BrowserFrameData, type BrowserFrameOptions } from './frames.js';
import { browserPageUrl, browserViewport, encodeBrowserInput, encodeFrameAck, type BrowserInput, type BrowserViewport } from './input.js';

export interface BrowserSessionRequest {
  url: string;
  viewport: BrowserViewport;
  touch: boolean;
}

export interface BrowserSession {
  readonly session_id: string;
  readonly ticket: string;
  readonly stream_url: string;
  readonly expires_at: string;
}

export interface BrowserSessionSummary {
  readonly session_id: string;
  readonly url: string;
  readonly origin: string;
  readonly created_at: string;
  readonly expires_at: string;
}

export interface BrowserState {
  readonly type: 'state';
  readonly url: string;
  readonly origin: string;
  readonly title: string;
  readonly secure: boolean;
  readonly loading: boolean;
  readonly can_back: boolean;
  readonly can_forward: boolean;
  readonly tabs: readonly { readonly id: string; readonly origin: string; readonly title: string }[];
  readonly active_tab: string;
}

export type BrowserSocket = Pick<WebSocket,
  'binaryType' | 'readyState' | 'send' | 'close' | 'onopen' | 'onmessage' | 'onerror' | 'onclose'>;

export type BrowserRefusalReason = 'not_https' | 'private_address' | 'unresolvable';

export interface BrowserNavigationRefused {
  readonly type: 'refused';
  readonly url: string;
  readonly reason: BrowserRefusalReason;
}

export interface BrowserClientOptions {
  baseUrl: string;
  token: string | (() => string | Promise<string>);
  fetch?: typeof fetch;
  WebSocket?: new (url: string) => BrowserSocket;
  webSocket?: (url: string) => BrowserSocket;
  createImageBitmap?: BrowserFrameOptions['createImageBitmap'];
  canvas?: BrowserFrameOptions['canvas'];
  clock?: () => number;
}

export interface BrowserStreamOptions extends Omit<BrowserFrameOptions, 'acknowledge' | 'createImageBitmap'> {
  createImageBitmap?: BrowserFrameOptions['createImageBitmap'];
  onOpen?: () => void;
  onState?: (state: BrowserState) => void;
  onPairing?: (event: { readonly type: 'pairing'; readonly origin: string }) => void;
  onRefused?: (event: BrowserNavigationRefused) => void;
  onClosed?: (reason: string) => void;
  onError?: (error: Error) => void;
}

export interface BrowserStream {
  readonly session_id: string;
  readonly status: 'connecting' | 'open' | 'closed';
  readonly state: BrowserState | null;
  readonly closedReason: string | null;
  send(input: BrowserInput): void;
  /** Disconnects the stream. Use client.close to destroy the session as well. */
  close(): void;
}

export class BrowserClientError extends Error {
  constructor(public readonly code: string, public readonly status = 0) {
    super(code);
    this.name = 'BrowserClientError';
  }
}

export class BrowserAddressRefusedError extends BrowserClientError {
  override readonly code = 'address_refused';
  override readonly status = 422;

  constructor(public readonly reason: BrowserRefusalReason) {
    super('address_refused', 422);
    this.name = 'BrowserAddressRefusedError';
  }
}

export class BrowserSessionLimitError extends BrowserClientError {
  override readonly code = 'session_limit';
  override readonly status = 429;

  constructor() {
    super('session_limit', 429);
    this.name = 'BrowserSessionLimitError';
  }
}

function refusalReason(value: unknown): BrowserRefusalReason {
  if (value !== 'not_https' && value !== 'private_address' && value !== 'unresolvable') {
    throw new BrowserClientError('invalid_browser_response');
  }
  return value;
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new BrowserClientError('invalid_browser_response');
  return value as Record<string, unknown>;
}

function string(value: unknown, allowEmpty = false): string {
  if (typeof value !== 'string' || (!allowEmpty && !value)) throw new BrowserClientError('invalid_browser_response');
  return value;
}

function timestamp(value: unknown): string {
  const result = string(value);
  if (!Number.isFinite(Date.parse(result))) throw new BrowserClientError('invalid_browser_response');
  return result;
}

function boolean(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new BrowserClientError('invalid_browser_response');
  return value;
}

function readState(value: Record<string, unknown>): BrowserState {
  if (!Array.isArray(value.tabs)) throw new BrowserClientError('invalid_browser_response');
  return Object.freeze({
    type: 'state', url: string(value.url, true), origin: string(value.origin, true), title: string(value.title, true),
    secure: boolean(value.secure), loading: boolean(value.loading),
    can_back: boolean(value.can_back), can_forward: boolean(value.can_forward),
    active_tab: string(value.active_tab, true),
    tabs: Object.freeze(value.tabs.map((item: unknown) => {
      const tab = record(item);
      return Object.freeze({ id: string(tab.id), origin: string(tab.origin, true), title: string(tab.title, true) });
    })),
  });
}

export function createBrowserClient(options: BrowserClientOptions) {
  const base = new URL(options.baseUrl);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
  if ((base.protocol !== 'https:' && !(base.protocol === 'http:' && loopback)) ||
    base.username || base.password || base.search || base.hash) throw new TypeError('Invalid browser controller URL.');
  const baseUrl = base.href.replace(/\/+$/, '');
  const clock = options.clock ?? Date.now;
  const usedTickets = new Set<string>();
  const closedSessions = new Set<string>();
  const ticketDeadlines = new Map<string, number>();
  const streams = new Map<string, BrowserStream>();

  async function request(method: string, path: string, body?: unknown): Promise<unknown> {
    const token = typeof options.token === 'function' ? await options.token() : options.token;
    if (typeof token !== 'string' || !token.trim()) throw new BrowserClientError('browser_token_required');
    const response = await (options.fetch ?? globalThis.fetch)(`${baseUrl}/v1/browser/sessions${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      credentials: 'omit', redirect: 'error', cache: 'no-store',
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok) {
      let code = `HTTP_${response.status}`;
      let payload: Record<string, unknown> | undefined;
      try {
        payload = record(await response.json());
        if (typeof payload.code === 'string') code = payload.code;
        else if (typeof payload.error === 'string') code = payload.error;
      } catch { /* An empty refusal still retains its HTTP status. */ }
      if (method === 'POST' && path === '') {
        if (response.status === 422 && payload?.error === 'address_refused') {
          throw new BrowserAddressRefusedError(refusalReason(payload.reason));
        }
        if (response.status === 429 && payload?.error === 'session_limit') throw new BrowserSessionLimitError();
      }
      throw new BrowserClientError(code, response.status);
    }
    if (response.status === 204) return undefined;
    try { return await response.json(); }
    catch { throw new BrowserClientError('invalid_browser_response', response.status); }
  }

  function stream(session: BrowserSession, handlers: BrowserStreamOptions = {}): BrowserStream {
    const id = string(session.session_id);
    const ticket = string(session.ticket);
    if (closedSessions.has(id)) throw new BrowserClientError('browser_session_closed');
    if (streams.has(id) || usedTickets.has(ticket)) throw new BrowserClientError('browser_ticket_used');
    if (Date.parse(timestamp(session.expires_at)) <= clock() || (ticketDeadlines.get(ticket) ?? Infinity) <= clock()) {
      throw new BrowserClientError('browser_ticket_expired');
    }
    const url = new URL(session.stream_url, `${baseUrl}/`);
    const expected = new URL(`${baseUrl}/v1/browser/sessions/${encodeURIComponent(id)}/stream`);
    expected.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
    if (url.origin !== expected.origin || url.pathname !== expected.pathname || url.username || url.password || url.hash) {
      throw new BrowserClientError('invalid_browser_stream_url');
    }
    url.search = '';
    url.searchParams.set('ticket', ticket);
    const canvas = handlers.canvas ?? options.canvas ?? globalThis.document?.createElement('canvas');
    usedTickets.add(ticket);
    ticketDeadlines.delete(ticket);
    let socket: BrowserSocket;
    try {
      socket = options.WebSocket ? new options.WebSocket(url.href)
        : options.webSocket ? options.webSocket(url.href) : new globalThis.WebSocket(url.href);
    }
    catch {
      closedSessions.add(id);
      throw new BrowserClientError('browser_stream_failed');
    }
    let status: BrowserStream['status'] = 'connecting';
    let state: BrowserState | null = null;
    let closedReason: string | null = null;
    const decoder = createFrameDecoder({
      createImageBitmap: handlers.createImageBitmap ?? options.createImageBitmap ?? ((image) => globalThis.createImageBitmap(image)),
      canvas,
      onFrame: handlers.onFrame,
      acknowledge(seq) {
        if (status === 'open' && socket.readyState === 1) socket.send(encodeFrameAck(seq));
      },
    });

    function finish(reason: string): void {
      if (status === 'closed') return;
      status = 'closed';
      closedReason = reason;
      closedSessions.add(id);
      streams.delete(id);
      decoder.close();
      socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
      try { socket.close(); }
      finally { handlers.onClosed?.(reason); }
    }

    function fail(error: unknown): void {
      if (status === 'closed') return;
      try { finish('stream_error'); }
      finally { handlers.onError?.(error instanceof Error ? error : new BrowserClientError('browser_stream_failed')); }
    }

    const connection: BrowserStream = {
      session_id: id,
      get status() { return status; },
      get state() { return state; },
      get closedReason() { return closedReason; },
      send(input) {
        if (status !== 'open' || socket.readyState !== 1) throw new BrowserClientError('browser_stream_not_open');
        socket.send(encodeBrowserInput(input));
      },
      close() { finish('client_closed'); },
    };
    streams.set(id, connection);
    socket.binaryType = 'arraybuffer';
    socket.onopen = () => {
      if (status !== 'connecting') return;
      status = 'open';
      try { handlers.onOpen?.(); } catch (error) { fail(error); }
    };
    socket.onmessage = (event) => {
      if (status !== 'open') return;
      try {
        if (typeof event.data !== 'string') {
          void decoder.push(event.data as BrowserFrameData).catch(fail);
          return;
        }
        const message = record(JSON.parse(event.data));
        switch (message.type) {
          case 'state':
            state = readState(message);
            handlers.onState?.(state);
            break;
          case 'pairing':
            handlers.onPairing?.(Object.freeze({ type: 'pairing', origin: string(message.origin) }));
            break;
          case 'refused': {
            const event: BrowserNavigationRefused = Object.freeze({
              type: 'refused', url: string(message.url), reason: refusalReason(message.reason),
            });
            handlers.onRefused?.(event);
            break;
          }
          case 'closed':
            finish(string(message.reason));
            break;
          default:
            throw new BrowserClientError('invalid_browser_message');
        }
      } catch (error) { fail(error); }
    };
    socket.onerror = () => { fail(new BrowserClientError('browser_stream_failed')); };
    socket.onclose = () => { finish('disconnected'); };
    return connection;
  }

  return {
    async create(input: BrowserSessionRequest): Promise<BrowserSession> {
      if (typeof input.touch !== 'boolean') throw new TypeError('Invalid touch preference.');
      const payload = record(await request('POST', '', {
        url: browserPageUrl(input.url), viewport: browserViewport(input.viewport), touch: input.touch,
      }));
      // Provisioning precedes ticket issuance, so it must not consume the ticket lifetime.
      const receivedAt = clock();
      const session = Object.freeze({ session_id: string(payload.session_id), ticket: string(payload.ticket),
        stream_url: string(payload.stream_url), expires_at: timestamp(payload.expires_at) });
      ticketDeadlines.set(session.ticket, receivedAt + 60_000);
      return session;
    },
    async list(): Promise<{ sessions: BrowserSessionSummary[] }> {
      const payload = record(await request('GET', ''));
      if (!Array.isArray(payload.sessions)) throw new BrowserClientError('invalid_browser_response');
      return { sessions: payload.sessions.map((item: unknown) => {
        const session = record(item);
        return { session_id: string(session.session_id), url: string(session.url), origin: string(session.origin, true),
          created_at: timestamp(session.created_at), expires_at: timestamp(session.expires_at) };
      }) };
    },
    async close(sessionId: string): Promise<void> {
      const id = string(sessionId);
      closedSessions.add(id);
      streams.get(id)?.close();
      try {
        await request('DELETE', `/${encodeURIComponent(id)}`);
      } catch (error) {
        // Stream teardown may destroy the session before DELETE reaches the controller.
        if (!(error instanceof BrowserClientError) || error.status !== 404) throw error;
      }
    },
    stream,
  };
}

export type BrowserClient = ReturnType<typeof createBrowserClient>;
