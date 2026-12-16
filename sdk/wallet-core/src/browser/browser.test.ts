import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BrowserAddressRefusedError, BrowserClientError, BrowserSessionLimitError,
  createBrowserClient, createFrameDecoder, encodeBrowserInput, readBrowserFrame,
  type BrowserInput, type BrowserNavigationRefused, type BrowserRefusalReason,
  type BrowserSession, type BrowserSocket, type BrowserState,
} from './index.js';

const now = Date.UTC(2026, 11, 5);
const origin = 'https://browser.example';
const page = 'https://app.example/start';
const request = { url: page, viewport: { width: 390, height: 844, dpr: 3 }, touch: true };
const jpeg = Uint8Array.from(Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////' +
  '2wBDAf//////////////////////////////////////////////////////////////////////////////////////' +
  'wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/' +
  '8QAFQEBAQAAAAAAAAAAAAAAAAAAAAX/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCdABmX/9k=', 'base64'));
const webp = Uint8Array.from(Buffer.from('UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA', 'base64'));

function frame(seq: number, image = jpeg): ArrayBuffer {
  const bytes = new Uint8Array(5 + image.length);
  bytes[0] = 1;
  new DataView(bytes.buffer).setUint32(1, seq, false);
  bytes.set(image, 5);
  return bytes.buffer;
}

function bitmap() {
  return { width: 390, height: 844, close: vi.fn() } as unknown as ImageBitmap;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

class SocketDouble implements BrowserSocket {
  binaryType: BinaryType = 'blob';
  readyState = 0;
  onopen: BrowserSocket['onopen'] = null;
  onmessage: BrowserSocket['onmessage'] = null;
  onerror: BrowserSocket['onerror'] = null;
  onclose: BrowserSocket['onclose'] = null;
  readonly pending = new Set<number>();
  readonly acks: number[] = [];
  readonly inputs: BrowserInput[] = [];

  open() {
    this.readyState = 1;
    this.onopen?.call(this as unknown as WebSocket, new Event('open'));
  }

  send(data: Parameters<WebSocket['send']>[0]) {
    if (this.readyState !== 1 || typeof data !== 'string') throw new Error('Invalid stream send.');
    const message = JSON.parse(data);
    if (message.type === 'ack') {
      if (!this.pending.delete(message.seq)) throw new Error('Unexpected frame acknowledgement.');
      this.acks.push(message.seq);
    } else this.inputs.push(message);
  }

  receive(data: unknown) {
    this.onmessage?.call(this as unknown as WebSocket, new MessageEvent('message', { data }));
  }

  sendFrame(seq: number, image = jpeg) {
    if (this.pending.size >= 2) return false;
    this.pending.add(seq);
    this.receive(frame(seq, image));
    return true;
  }

  close() { this.readyState = 3; }

  disconnect() {
    this.readyState = 3;
    this.onclose?.call(this as unknown as WebSocket, new Event('close') as CloseEvent);
  }
}

class ControllerDouble {
  readonly requests: { method: string; path: string; auth: string | null; body: unknown }[] = [];
  readonly sessions = new Map<string, { session: BrowserSession; used: boolean; socket?: SocketDouble }>();
  readonly socketUrls: URL[] = [];
  private nextId = 0;

  fetch: typeof fetch = vi.fn(async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const auth = new Headers(init?.headers).get('authorization');
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    this.requests.push({ method, path: url.pathname, auth, body });
    expect(init?.credentials).toBe('omit');
    expect(init?.redirect).toBe('error');
    if (url.origin !== origin || auth !== 'Bearer account-token') return Response.json({ code: 'unauthorized' }, { status: 401 });
    if (url.pathname === '/v1/browser/sessions') {
      if (method === 'POST') {
        const id = `session-${++this.nextId}`;
        const session = { session_id: id, ticket: `ticket+/${id}=`,
          stream_url: `wss://browser.example/v1/browser/sessions/${id}/stream`,
          expires_at: new Date(now + 3_600_000).toISOString() };
        this.sessions.set(id, { session, used: false });
        return Response.json(session);
      }
      if (method === 'GET') return Response.json({ sessions: [...this.sessions.values()].map(({ session }) => ({
        session_id: session.session_id, url: page, origin: 'https://app.example',
        created_at: new Date(now).toISOString(), expires_at: session.expires_at,
      })) });
    }
    const id = decodeURIComponent(url.pathname.split('/').at(-1)!);
    if (method === 'DELETE' && this.sessions.has(id)) {
      this.sessions.get(id)?.socket?.receive(JSON.stringify({ type: 'closed', reason: 'deleted' }));
      this.sessions.delete(id);
      return new Response(null, { status: 204 });
    }
    return Response.json({ code: 'session_not_found' }, { status: 404 });
  });

  webSocket = (address: string): BrowserSocket => {
    const url = new URL(address);
    this.socketUrls.push(url);
    const id = decodeURIComponent(url.pathname.split('/').at(-2)!);
    const entry = this.sessions.get(id);
    if (!entry || entry.used || url.searchParams.get('ticket') !== entry.session.ticket) throw new Error('Invalid ticket.');
    entry.used = true;
    entry.socket = new SocketDouble();
    return entry.socket;
  };

  socket(session: BrowserSession): SocketDouble { return this.sessions.get(session.session_id)!.socket!; }
}

function setup() {
  const controller = new ControllerDouble();
  const client = createBrowserClient({ baseUrl: origin, token: () => 'account-token',
    fetch: controller.fetch, webSocket: controller.webSocket, clock: () => now });
  return { controller, client };
}

const state: BrowserState = {
  type: 'state', url: 'https://destination.example/path', origin: 'https://destination.example',
  title: 'Destination', secure: true, loading: false, can_back: true, can_forward: false,
  tabs: [{ id: 'tab-1', origin: 'https://destination.example', title: 'Destination' }], active_tab: 'tab-1',
};

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('browser controller client', () => {
  it('uses browser facilities at call time with only the base URL and token configured', async () => {
    for (const name of ['WebSocket', 'fetch', 'document', 'createImageBitmap']) vi.stubGlobal(name, undefined);
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const client = createBrowserClient({ baseUrl: origin, token: 'account-token' });
    const controller = new ControllerDouble();
    const image = bitmap();
    const createImageBitmap = vi.fn(async () => image);
    const drawImage = vi.fn();
    const canvas = { width: 0, height: 0, getContext: () => ({ drawImage }) };
    const createElement = vi.fn(() => canvas);
    vi.stubGlobal('fetch', controller.fetch);
    vi.stubGlobal('WebSocket', class {
      constructor(url: string) { return controller.webSocket(url); }
    });
    vi.stubGlobal('document', { createElement });
    vi.stubGlobal('createImageBitmap', createImageBitmap);
    const session = await client.create(request);
    const stream = client.stream(session);
    const socket = controller.socket(session);
    socket.open();
    socket.sendFrame(1);
    await vi.waitFor(() => expect(socket.acks).toEqual([1]));
    expect(createElement).toHaveBeenCalledExactlyOnceWith('canvas');
    expect(createImageBitmap).toHaveBeenCalledOnce();
    expect(drawImage).toHaveBeenCalledExactlyOnceWith(image, 0, 0);
    expect(image.close).toHaveBeenCalledOnce();
    expect(canvas).toMatchObject({ width: 390, height: 844 });
    await client.close(session.session_id);
    expect(stream.status).toBe('closed');
  });

  it('accepts client-level facilities without browser globals or required stream options', async () => {
    for (const name of ['WebSocket', 'document', 'createImageBitmap']) vi.stubGlobal(name, undefined);
    const controller = new ControllerDouble();
    const image = bitmap();
    const createImageBitmap = vi.fn(async () => image);
    const drawImage = vi.fn();
    const canvas = { width: 0, height: 0, getContext: () => ({ drawImage }) };
    const Socket = vi.fn(function (url: string) { return controller.webSocket(url); });
    const client = createBrowserClient({ baseUrl: origin, token: 'account-token',
      fetch: controller.fetch, clock: () => now, WebSocket: Socket, createImageBitmap, canvas });
    const session = await client.create(request);
    const stream = client.stream(session);
    const socket = controller.socket(session);
    socket.open();
    socket.sendFrame(1);
    await vi.waitFor(() => expect(socket.acks).toEqual([1]));
    expect(Socket).toHaveBeenCalledExactlyOnceWith(controller.socketUrls[0]!.href);
    expect(createImageBitmap).toHaveBeenCalledOnce();
    expect(drawImage).toHaveBeenCalledExactlyOnceWith(image, 0, 0);
    expect(image.close).toHaveBeenCalledOnce();
    stream.close();
  });

  it('lets stream facilities override client defaults', async () => {
    const controller = new ControllerDouble();
    const defaultDecoder = vi.fn(async () => bitmap());
    const defaultDraw = vi.fn();
    const client = createBrowserClient({ baseUrl: origin, token: 'account-token',
      fetch: controller.fetch, webSocket: controller.webSocket, clock: () => now,
      createImageBitmap: defaultDecoder, canvas: { width: 0, height: 0, getContext: () => ({ drawImage: defaultDraw }) } });
    const session = await client.create(request);
    const image = bitmap();
    const drawImage = vi.fn();
    const stream = client.stream(session, { createImageBitmap: async () => image,
      canvas: { width: 0, height: 0, getContext: () => ({ drawImage }) } });
    const socket = controller.socket(session);
    socket.open();
    socket.sendFrame(1);
    await vi.waitFor(() => expect(socket.acks).toEqual([1]));
    expect(drawImage).toHaveBeenCalledExactlyOnceWith(image, 0, 0);
    expect(defaultDecoder).not.toHaveBeenCalled();
    expect(defaultDraw).not.toHaveBeenCalled();
    stream.close();
  });

  it('creates, lists and destroys sessions using the account token only on HTTP', async () => {
    const { client, controller } = setup();
    const session = await client.create(request);
    expect(controller.requests[0]).toEqual({ method: 'POST', path: '/v1/browser/sessions', auth: 'Bearer account-token', body: request });
    expect(await client.list()).toEqual({ sessions: [{ session_id: session.session_id, url: page, origin: 'https://app.example',
      created_at: new Date(now).toISOString(), expires_at: session.expires_at }] });
    const stream = client.stream(session, { createImageBitmap: async () => bitmap() });
    expect(controller.socketUrls[0]?.searchParams.get('ticket')).toBe(session.ticket);
    expect([...controller.socketUrls[0]!.searchParams.keys()]).toEqual(['ticket']);
    expect(controller.socketUrls[0]?.href).not.toContain('account-token');
    expect(controller.socket(session).binaryType).toBe('arraybuffer');
    expect(() => stream.send({ type: 'text', text: 'early' })).toThrow('browser_stream_not_open');
    controller.socket(session).open();
    expect(stream.status).toBe('open');
    await client.close(session.session_id);
    expect(stream.status).toBe('closed');
    expect(await client.list()).toEqual({ sessions: [] });
    expect(controller.requests.find((item) => item.method === 'DELETE')?.path).toBe(`/v1/browser/sessions/${session.session_id}`);
    expect(() => client.stream(session, { createImageBitmap: async () => bitmap() })).toThrow('browser_session_closed');
  });

  it('lists a blank tab with the empty origin reported by the controller', async () => {
    const { client, controller } = setup();
    const session = await client.create(request);
    const summary = { session_id: session.session_id, url: 'about:blank', origin: '',
      created_at: new Date(now).toISOString(), expires_at: session.expires_at };
    vi.mocked(controller.fetch).mockResolvedValueOnce(Response.json({ sessions: [summary] }));
    await expect(client.list()).resolves.toEqual({ sessions: [summary] });
  });

  it.each([undefined, null, 0, false, {}, []])('rejects a non-string session origin: %j', async (invalidOrigin) => {
    const { client, controller } = setup();
    const session = await client.create(request);
    vi.mocked(controller.fetch).mockResolvedValueOnce(Response.json({ sessions: [{
      session_id: session.session_id, url: 'about:blank', origin: invalidOrigin,
      created_at: new Date(now).toISOString(), expires_at: session.expires_at,
    }] }));
    await expect(client.list()).rejects.toMatchObject({ code: 'invalid_browser_response' });
  });

  it('consumes tickets once and refuses reuse after a transport disconnect', async () => {
    const { client, controller } = setup();
    const session = await client.create(request);
    const options = { createImageBitmap: async () => bitmap() };
    const stream = client.stream(session, options);
    expect(() => client.stream(session, options)).toThrow('browser_ticket_used');
    controller.socket(session).open();
    controller.socket(session).disconnect();
    expect(stream.closedReason).toBe('disconnected');
    expect(() => client.stream(session, options)).toThrow('browser_session_closed');
    expect(controller.socketUrls).toHaveLength(1);
  });

  it('refuses tickets after sixty seconds and before opening an expired session', async () => {
    const controller = new ControllerDouble();
    let time = now;
    const client = createBrowserClient({ baseUrl: origin, token: 'account-token', fetch: controller.fetch,
      webSocket: controller.webSocket, clock: () => time });
    const session = await client.create(request);
    time += 60_000;
    expect(() => client.stream(session, { createImageBitmap: async () => bitmap() })).toThrow('browser_ticket_expired');
    time = now;
    expect(() => client.stream({ ...session, expires_at: new Date(now).toISOString() }, { createImageBitmap: async () => bitmap() }))
      .toThrow('browser_ticket_expired');
    expect(controller.socketUrls).toHaveLength(0);
  });

  it.each([0, 59_999, 60_000])('starts the ticket lifetime after provisioning, with a %s ms wait before streaming', async (delay) => {
    const controller = new ControllerDouble();
    let time = now;
    const client = createBrowserClient({ baseUrl: origin, token: 'account-token',
      fetch: async (input, init) => {
        time += 90_000;
        return controller.fetch(input, init);
      },
      webSocket: controller.webSocket, clock: () => time });
    const session = await client.create(request);
    time += delay;

    if (delay === 60_000) {
      expect(() => client.stream(session)).toThrow('browser_ticket_expired');
      expect(controller.socketUrls).toHaveLength(0);
      return;
    }
    const stream = client.stream(session);
    controller.socket(session).open();
    expect(stream.status).toBe('open');
    expect(controller.socketUrls).toHaveLength(1);
    expect(controller.socketUrls[0]?.searchParams.get('ticket')).toBe(session.ticket);
    expect(() => client.stream(session)).toThrow('browser_ticket_used');
    stream.close();
  });

  it('still refuses an expired session while its newly received ticket is valid', async () => {
    const controller = new ControllerDouble();
    let time = now;
    const client = createBrowserClient({ baseUrl: origin, token: 'account-token',
      fetch: async (input, init) => {
        time += 90_000;
        const response = await controller.fetch(input, init);
        return Response.json({ ...await response.json(), expires_at: new Date(time + 30_000).toISOString() });
      },
      webSocket: controller.webSocket, clock: () => time });
    const session = await client.create(request);
    time += 30_000;
    expect(() => client.stream(session)).toThrow('browser_ticket_expired');
    expect(controller.socketUrls).toHaveLength(0);
  });

  it('rejects a stream URL outside the controller or session path without spending the ticket', async () => {
    const { client, controller } = setup();
    const session = await client.create(request);
    const options = { createImageBitmap: async () => bitmap() };
    for (const stream_url of ['wss://other.example/stream', 'ws://browser.example/stream', 'wss://browser.example/v1/browser/sessions/other/stream']) {
      expect(() => client.stream({ ...session, stream_url }, options)).toThrow('invalid_browser_stream_url');
    }
    expect(controller.socketUrls).toHaveLength(0);
    client.stream(session, options).close();
    expect(controller.socketUrls).toHaveLength(1);
  });

  it('exposes origin, navigation and tabs only as reported by the agent', async () => {
    const { client, controller } = setup();
    const session = await client.create(request);
    const onState = vi.fn();
    const onPairing = vi.fn();
    const onClosed = vi.fn();
    const stream = client.stream(session, { createImageBitmap: async () => bitmap(), onState, onPairing, onClosed });
    const socket = controller.socket(session);
    socket.open();
    expect(stream.state).toBeNull();
    socket.receive(JSON.stringify(state));
    expect(stream.state).toEqual(state);
    expect(onState).toHaveBeenCalledWith(state);
    expect(Object.isFrozen(stream.state?.tabs[0])).toBe(true);
    stream.send({ type: 'nav', action: 'go', url: 'https://next.example' });
    expect(stream.state?.origin).toBe(state.origin);
    socket.receive(JSON.stringify({ type: 'pairing', origin: state.origin }));
    expect(onPairing).toHaveBeenCalledWith({ type: 'pairing', origin: state.origin });
    socket.receive(JSON.stringify({ type: 'closed', reason: 'idle_timeout' }));
    expect(stream.closedReason).toBe('idle_timeout');
    expect(onClosed).toHaveBeenCalledExactlyOnceWith('idle_timeout');
    stream.close();
    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(() => stream.send({ type: 'nav', action: 'reload' })).toThrow('browser_stream_not_open');
    expect(() => client.stream(session, { createImageBitmap: async () => bitmap() })).toThrow('browser_session_closed');
  });

  it.each([false, true])('accepts a missing session when stream teardown already destroyed it (closed first: %s)', async (closedFirst) => {
    const { client, controller } = setup();
    const session = await client.create(request);
    const onClosed = vi.fn();
    const stream = client.stream(session, { onClosed });
    const socket = controller.socket(session);
    socket.open();
    vi.spyOn(socket, 'close').mockImplementation(() => {
      socket.readyState = 3;
      controller.sessions.delete(session.session_id);
    });
    if (closedFirst) stream.close();

    await expect(client.close(session.session_id)).resolves.toBeUndefined();
    expect(controller.sessions.size).toBe(0);
    expect(controller.requests.at(-1)).toMatchObject({ method: 'DELETE', path: `/v1/browser/sessions/${session.session_id}` });
    expect(stream.status).toBe('closed');
    expect(socket.close).toHaveBeenCalledOnce();
    expect(onClosed).toHaveBeenCalledExactlyOnceWith('client_closed');
    expect(() => client.stream(session)).toThrow('browser_session_closed');
    expect(() => stream.send({ type: 'nav', action: 'reload' })).toThrow('browser_stream_not_open');
    await expect(client.close(session.session_id)).resolves.toBeUndefined();
    expect(onClosed).toHaveBeenCalledOnce();
  });

  it('still reports missing routes for creating and listing sessions', async () => {
    const { client, controller } = setup();
    vi.mocked(controller.fetch).mockResolvedValueOnce(Response.json({ code: 'not_found' }, { status: 404 }));
    await expect(client.create(request)).rejects.toMatchObject({ code: 'not_found', status: 404 });
    vi.mocked(controller.fetch).mockResolvedValueOnce(Response.json({ code: 'not_found' }, { status: 404 }));
    await expect(client.list()).rejects.toMatchObject({ code: 'not_found', status: 404 });
  });

  it.each([401, 403, 503])('closes locally before a failed delete (%s) and permits retrying destruction', async (status) => {
    const { client, controller } = setup();
    const session = await client.create(request);
    const stream = client.stream(session, { createImageBitmap: async () => bitmap() });
    vi.mocked(controller.fetch).mockResolvedValueOnce(Response.json({ code: 'unavailable' }, { status }));
    await expect(client.close(session.session_id)).rejects.toMatchObject({ code: 'unavailable', status });
    expect(stream.status).toBe('closed');
    expect(() => client.stream(session, { createImageBitmap: async () => bitmap() })).toThrow('browser_session_closed');
    await client.close(session.session_id);
    expect(controller.sessions.size).toBe(0);
  });

  it('propagates a delete transport failure and permits retrying destruction', async () => {
    const { client, controller } = setup();
    const session = await client.create(request);
    const stream = client.stream(session);
    const error = new TypeError('Connection failed.');
    vi.mocked(controller.fetch).mockRejectedValueOnce(error);
    await expect(client.close(session.session_id)).rejects.toBe(error);
    expect(stream.status).toBe('closed');
    expect(() => client.stream(session)).toThrow('browser_session_closed');
    await expect(client.close(session.session_id)).resolves.toBeUndefined();
    expect(controller.sessions.size).toBe(0);
  });

  it('reports malformed messages and transport errors without reconnecting', async () => {
    for (const failure of ['json', 'state', 'transport']) {
      const { client, controller } = setup();
      const session = await client.create(request);
      const onError = vi.fn();
      const stream = client.stream(session, { createImageBitmap: async () => bitmap(), onError });
      const socket = controller.socket(session);
      socket.open();
      if (failure === 'json') socket.receive('{');
      else if (failure === 'state') socket.receive(JSON.stringify({ ...state, secure: 'yes' }));
      else socket.onerror?.call(socket as unknown as WebSocket, new Event('error'));
      expect(stream.status).toBe('closed');
      expect(onError).toHaveBeenCalledOnce();
      expect(() => client.stream(session, { createImageBitmap: async () => bitmap() })).toThrow('browser_session_closed');
    }
  });

  it('propagates HTTP refusals and validates successful response shapes', async () => {
    const { client, controller } = setup();
    vi.mocked(controller.fetch).mockResolvedValueOnce(Response.json({ code: 'session_cap' }, { status: 429 }));
    await expect(client.create(request)).rejects.toMatchObject({ code: 'session_cap', status: 429 });
    vi.mocked(controller.fetch).mockResolvedValueOnce(Response.json({ sessions: null }));
    await expect(client.list()).rejects.toThrow('invalid_browser_response');
    vi.mocked(controller.fetch).mockResolvedValueOnce(new Response('invalid', { status: 200 }));
    await expect(client.list()).rejects.toThrow('invalid_browser_response');
    const emptyToken = createBrowserClient({ baseUrl: origin, token: '', fetch: controller.fetch });
    await expect(emptyToken.list()).rejects.toBeInstanceOf(BrowserClientError);
    expect(controller.fetch).toHaveBeenCalledTimes(3);
  });

  it.each<BrowserRefusalReason>(['not_https', 'private_address', 'unresolvable'])(
    'reports a typed address refusal with its %s reason', async (reason) => {
      const { client, controller } = setup();
      vi.mocked(controller.fetch).mockResolvedValueOnce(Response.json({ error: 'address_refused', reason }, { status: 422 }));
      const result = client.create(request);
      await expect(result).rejects.toBeInstanceOf(BrowserAddressRefusedError);
      await expect(result).rejects.toMatchObject({ code: 'address_refused', status: 422, reason });
      expect(controller.sessions.size).toBe(0);
      expect(controller.socketUrls).toHaveLength(0);
      const session = await client.create(request);
      expect(session.session_id).toBe('session-1');
    },
  );

  it('reports the session limit as a typed refusal', async () => {
    const { client, controller } = setup();
    vi.mocked(controller.fetch).mockResolvedValueOnce(Response.json({ error: 'session_limit' }, { status: 429 }));
    const result = client.create(request);
    await expect(result).rejects.toBeInstanceOf(BrowserSessionLimitError);
    await expect(result).rejects.toMatchObject({ code: 'session_limit', status: 429 });
    expect(controller.sessions.size).toBe(0);
    expect(controller.socketUrls).toHaveLength(0);
  });

  it.each<BrowserRefusalReason>(['not_https', 'private_address', 'unresolvable'])(
    'reports a %s navigation refusal while keeping the page and stream usable', async (reason) => {
      const { client, controller } = setup();
      const session = await client.create(request);
      const refusals: BrowserNavigationRefused[] = [];
      const onError = vi.fn();
      const onClosed = vi.fn();
      const stream = client.stream(session, { createImageBitmap: async () => bitmap(),
        onRefused: (event) => refusals.push(event), onError, onClosed });
      const socket = controller.socket(session);
      socket.open();
      socket.receive(JSON.stringify(state));
      const previousState = stream.state;
      const event: BrowserNavigationRefused = { type: 'refused', url: 'https://refused.example', reason };
      stream.send({ type: 'nav', action: 'go', url: event.url });
      socket.receive(JSON.stringify(event));
      expect(refusals).toEqual([event]);
      expect(Object.isFrozen(refusals[0])).toBe(true);
      expect(stream.state).toBe(previousState);
      expect(stream.status).toBe('open');
      expect(stream.closedReason).toBeNull();
      expect(onError).not.toHaveBeenCalled();
      expect(onClosed).not.toHaveBeenCalled();
      stream.send({ type: 'nav', action: 'reload' });
      expect(socket.inputs.at(-1)).toEqual({ type: 'nav', action: 'reload' });
      socket.sendFrame(1);
      await vi.waitFor(() => expect(socket.acks).toEqual([1]));
      socket.receive(JSON.stringify({ ...state, title: 'Reloaded page' }));
      expect(stream.state?.title).toBe('Reloaded page');
      stream.close();
    },
  );

  it('keeps the stream open when no navigation refusal callback is registered', async () => {
    const { client, controller } = setup();
    const session = await client.create(request);
    const stream = client.stream(session);
    const socket = controller.socket(session);
    socket.open();
    socket.receive(JSON.stringify({ type: 'refused', url: 'http://refused.example', reason: 'not_https' }));
    expect(stream.status).toBe('open');
    stream.close();
  });

  it('rejects unknown address refusal reasons instead of exposing an invalid typed reason', async () => {
    const { client, controller } = setup();
    vi.mocked(controller.fetch).mockResolvedValueOnce(Response.json({ error: 'address_refused', reason: 'unknown' }, { status: 422 }));
    await expect(client.create(request)).rejects.toThrow('invalid_browser_response');
    const session = await client.create(request);
    const onRefused = vi.fn();
    const onError = vi.fn();
    const stream = client.stream(session, { onRefused, onError });
    const socket = controller.socket(session);
    socket.open();
    socket.receive(JSON.stringify({ type: 'refused', url: page, reason: 'unknown' }));
    expect(onRefused).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'invalid_browser_response' }));
    expect(stream.status).toBe('closed');
  });

  it('imports without DOM, socket, fetch or image decoder globals', async () => {
    vi.resetModules();
    for (const name of ['window', 'document', 'navigator', 'WebSocket', 'fetch', 'createImageBitmap']) vi.stubGlobal(name, undefined);
    const module = await import('./index.js');
    expect(typeof module.createBrowserClient).toBe('function');
    expect(typeof module.createFrameDecoder).toBe('function');
    expect(module.encodeBrowserInput({ type: 'text', text: 'hello' })).toBe('{"type":"text","text":"hello"}');
  });
});

describe('browser frames', () => {
  it('decodes and presents in wire order, acknowledging only after presentation within the two-frame window', async () => {
    const { client, controller } = setup();
    const session = await client.create(request);
    const decoding = deferred<ImageBitmap>();
    const presentation = deferred<void>();
    const first = bitmap();
    const second = bitmap();
    const third = bitmap();
    const createImageBitmap = vi.fn().mockReturnValueOnce(decoding.promise).mockResolvedValueOnce(second).mockResolvedValueOnce(third);
    const presented: number[] = [];
    const drawImage = vi.fn();
    const canvas = { width: 0, height: 0, getContext: () => ({ drawImage }) };
    const stream = client.stream(session, { createImageBitmap, canvas, onFrame: async ({ seq }) => {
      presented.push(seq);
      if (seq === 7) await presentation.promise;
    } });
    const socket = controller.socket(session);
    socket.open();
    expect(socket.sendFrame(7)).toBe(true);
    expect(socket.sendFrame(8, webp)).toBe(true);
    expect(socket.sendFrame(9)).toBe(false);
    await vi.waitFor(() => expect(createImageBitmap).toHaveBeenCalledTimes(1));
    expect(socket.acks).toEqual([]);
    decoding.resolve(first);
    await vi.waitFor(() => expect(presented).toEqual([7]));
    expect(socket.acks).toEqual([]);
    expect(createImageBitmap).toHaveBeenCalledTimes(1);
    presentation.resolve();
    await vi.waitFor(() => expect(socket.acks).toEqual([7, 8]));
    expect(presented).toEqual([7, 8]);
    expect(drawImage.mock.calls).toEqual([[first, 0, 0], [second, 0, 0]]);
    expect(canvas).toMatchObject({ width: 390, height: 844 });
    expect(first.close).toHaveBeenCalledOnce();
    expect(second.close).toHaveBeenCalledOnce();
    expect(createImageBitmap.mock.calls.map(([image]) => image.type)).toEqual(['image/jpeg', 'image/webp']);
    expect(socket.sendFrame(9)).toBe(true);
    await vi.waitFor(() => expect(socket.acks).toEqual([7, 8, 9]));
    stream.close();
  });

  it('discards an in-flight bitmap and queued frames when the agent closes', async () => {
    const { client, controller } = setup();
    const session = await client.create(request);
    const decoding = deferred<ImageBitmap>();
    const image = bitmap();
    const createImageBitmap = vi.fn(() => decoding.promise);
    const onFrame = vi.fn();
    const stream = client.stream(session, { createImageBitmap, onFrame });
    const socket = controller.socket(session);
    socket.open();
    socket.sendFrame(1);
    socket.sendFrame(2);
    await vi.waitFor(() => expect(createImageBitmap).toHaveBeenCalledOnce());
    socket.receive(JSON.stringify({ type: 'closed', reason: 'expired' }));
    decoding.resolve(image);
    await vi.waitFor(() => expect(image.close).toHaveBeenCalledOnce());
    expect(stream.status).toBe('closed');
    expect(onFrame).not.toHaveBeenCalled();
    expect(socket.acks).toEqual([]);
    expect(createImageBitmap).toHaveBeenCalledOnce();
  });

  it('rejects duplicate and reversed sequence numbers without drawing or acknowledging them', async () => {
    for (const next of [9, 8]) {
      const ack = vi.fn();
      const decode = vi.fn(async () => bitmap());
      const decoder = createFrameDecoder({ createImageBitmap: decode, acknowledge: ack });
      await decoder.push(frame(9));
      await expect(decoder.push(frame(next))).rejects.toThrow('out of order');
      expect(ack.mock.calls).toEqual([[9]]);
      expect(decode).toHaveBeenCalledOnce();
      await expect(decoder.push(frame(10))).rejects.toThrow('closed');
    }
  });

  it('rejects excess frames and releases an already decoding bitmap', async () => {
    const decoding = deferred<ImageBitmap>();
    const image = bitmap();
    const decode = vi.fn(() => decoding.promise);
    const acknowledge = vi.fn();
    const decoder = createFrameDecoder({ createImageBitmap: decode, acknowledge });
    const first = decoder.push(frame(1));
    await vi.waitFor(() => expect(decode).toHaveBeenCalledOnce());
    const second = decoder.push(frame(2));
    expect(decoder.pending).toBe(2);
    await expect(decoder.push(frame(3))).rejects.toThrow('window exceeded');
    decoding.resolve(image);
    await Promise.all([first, second]);
    expect(image.close).toHaveBeenCalledOnce();
    expect(acknowledge).not.toHaveBeenCalled();
    expect(decoder.pending).toBe(0);
  });

  it('closes on decode failure and never acknowledges the failed image', async () => {
    const { client, controller } = setup();
    const session = await client.create(request);
    const onError = vi.fn();
    const stream = client.stream(session, { createImageBitmap: async () => { throw new Error('Invalid image.'); }, onError });
    const socket = controller.socket(session);
    socket.open();
    socket.sendFrame(1);
    await vi.waitFor(() => expect(stream.status).toBe('closed'));
    expect(socket.acks).toEqual([]);
    expect(onError).toHaveBeenCalledOnce();
  });

  it('releases a bitmap on render failure without acknowledging it', async () => {
    const image = bitmap();
    const acknowledge = vi.fn();
    const decoder = createFrameDecoder({ createImageBitmap: async () => image, acknowledge,
      onFrame: () => { throw new Error('Presentation failed.'); } });
    await expect(decoder.push(frame(1))).rejects.toThrow('Presentation failed.');
    expect(image.close).toHaveBeenCalledOnce();
    expect(acknowledge).not.toHaveBeenCalled();
  });

  it('reads big-endian sequences, Blob data and offset views, rejecting malformed frames', async () => {
    const bytes = frame(0x01020304, webp);
    const padded = new Uint8Array(bytes.byteLength + 10);
    padded.set(new Uint8Array(bytes), 7);
    for (const data of [bytes, new Blob([bytes]), padded.subarray(7, 7 + bytes.byteLength)]) {
      const parsed = await readBrowserFrame(data);
      expect(parsed.seq).toBe(0x01020304);
      expect(parsed.image.type).toBe('image/webp');
      expect(new Uint8Array(await parsed.image.arrayBuffer())).toEqual(webp);
    }
    await expect(readBrowserFrame(new ArrayBuffer(4))).rejects.toThrow('header');
    await expect(readBrowserFrame(new Uint8Array(10))).rejects.toThrow('header');
    await expect(readBrowserFrame(frame(1, new Uint8Array([0, 1, 2])))).rejects.toThrow('Unsupported');
  });
});

describe('browser input', () => {
  it('encodes all phone and desktop input families through the stream', async () => {
    const inputs: BrowserInput[] = [
      { type: 'pointer', action: 'down', x: 12.5, y: 30, button: 'left', buttons: 1, clickCount: 1, modifiers: 2 },
      { type: 'pointer', action: 'move', x: 20, y: 40 },
      { type: 'pointer', action: 'up', x: 20, y: 40, button: 'left' },
      { type: 'touch', action: 'start', points: [{ id: 1, x: 30, y: 40, radiusX: 2, radiusY: 3, force: 0.5 }] },
      { type: 'touch', action: 'move', points: [{ id: 1, x: 31, y: 41 }, { id: 2, x: 50, y: 60 }] },
      { type: 'touch', action: 'end', points: [] },
      { type: 'touch', action: 'cancel', points: [] },
      { type: 'wheel', x: 10, y: 20, deltaX: -4, deltaY: 100 },
      { type: 'key', action: 'down', key: 'Enter', code: 'Enter', modifiers: 0, repeat: false },
      { type: 'key', action: 'up', key: 'Enter' },
      { type: 'text', text: 'Search \"quoted\"\n\u65e5\u672c\u8a9e' },
      { type: 'nav', action: 'back' }, { type: 'nav', action: 'forward' }, { type: 'nav', action: 'reload' },
      { type: 'nav', action: 'go', url: 'https://next.example/path' },
      { type: 'tab', action: 'new' }, { type: 'tab', action: 'new', url: page },
      { type: 'tab', action: 'activate', id: 'tab-2' }, { type: 'tab', action: 'close', id: 'tab-1' },
      { type: 'viewport', width: 1440, height: 900, dpr: 2 },
    ];
    const { client, controller } = setup();
    const session = await client.create(request);
    const stream = client.stream(session, { createImageBitmap: async () => bitmap() });
    const socket = controller.socket(session);
    socket.open();
    inputs.forEach((input) => stream.send(input));
    expect(socket.inputs).toEqual(inputs);
    stream.close();
  });

  it('rejects unsafe URLs, invalid coordinates, malformed input and invalid viewports', async () => {
    const invalid = [
      { type: 'nav', action: 'go', url: 'javascript:alert(1)' },
      { type: 'nav', action: 'go', url: 'http://example.test' },
      { type: 'tab', action: 'new', url: 'https://user:password@example.test' },
      { type: 'pointer', action: 'move', x: NaN, y: 0 },
      { type: 'wheel', x: 0, y: 0, deltaX: Infinity, deltaY: 0 },
      { type: 'key', action: 'down', key: 'a', modifiers: 16 },
      { type: 'touch', action: 'start', points: [{ id: 1, x: 0, y: 0 }, { id: 1, x: 0, y: 0 }] },
      { type: 'touch', action: 'start', points: [{ id: 1, x: 0, y: 0, force: 2 }] },
      { type: 'tab', action: 'activate', id: '' },
      { type: 'viewport', width: 0, height: 10, dpr: 1 },
      { type: 'viewport', width: 10, height: 10, dpr: 0 },
      { type: 'nav', action: 'invalid' }, { type: 'unknown' }, { type: 'ack', seq: 1 },
    ];
    for (const input of invalid) expect(() => encodeBrowserInput(input as BrowserInput)).toThrow();
    const { client, controller } = setup();
    await expect(client.create({ ...request, url: 'file:///private' })).rejects.toThrow('HTTPS');
    await expect(client.create({ ...request, viewport: { width: 1.5, height: 10, dpr: 1 } })).rejects.toThrow('viewport width');
    expect(controller.fetch).not.toHaveBeenCalled();
  });

  it('serializes only protocol fields from an input object', () => {
    const input = { type: 'text' as const, text: 'hello', unrelated: 'discard' };
    expect(JSON.parse(encodeBrowserInput(input))).toEqual({ type: 'text', text: 'hello' });
  });
});
