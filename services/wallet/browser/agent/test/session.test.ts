import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { access, mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { resolve, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import QRCode from 'qrcode';
import { WebSocket, WebSocketServer } from 'ws';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLocalApi } from '../src/local-api.js';
import { createBrowserAgent } from '../src/index.js';
import type { SessionOptions } from '../src/session.js';

const origin = 'https://dapp.test';
const executablePath = [process.env.CHROMIUM_EXECUTABLE_PATH, chromium.executablePath(),
  '/opt/ms-playwright/chromium-1243/chrome-linux64/chrome', '/opt/ms-playwright/chromium-1234/chrome-linux64/chrome']
  .find((path): path is string => Boolean(path && existsSync(path)));
const html = `<!doctype html><title>Previous page</title><body style="height:3000px;padding-top:70px">
  <input id="text" style="position:absolute;left:10px;top:10px;width:200px;height:40px">
  <a id="http" href="http://blocked.test/">HTTP</a>
  <a id="private" href="https://private.test/">Private</a>
  <a id="redirect" href="https://dapp.test/redirect">Redirect</a>
  <a id="missing" href="https://missing.test/">Missing</a>
  <input id="file" type="file">
  <script>window.marker = 'previous document'; window.touches = 0;
  document.addEventListener('touchstart', () => window.touches++);</script></body>`;
const apis: ReturnType<typeof createLocalApi>[] = [];

function screenshotFault(remaining: number, message = 'Protocol error (Page.captureScreenshot): Unable to capture screenshot') {
  const fault = { remaining, failures: 0, captures: 0, wait: Promise.resolve() };
  const launch = chromium.launchPersistentContext.bind(chromium);
  vi.spyOn(chromium, 'launchPersistentContext').mockImplementationOnce(async (...args) => {
    const context = await launch(...args);
    const createSession = context.newCDPSession.bind(context);
    vi.spyOn(context, 'newCDPSession').mockImplementation(async (page) => {
      const cdp = await createSession(page);
      const send = cdp.send.bind(cdp);
      vi.spyOn(cdp, 'send').mockImplementation((method, params) => {
        if (method === 'Page.captureScreenshot' && fault.remaining > 0) {
          fault.remaining--;
          fault.failures++;
          return fault.wait.then(() => { throw new Error(`cdpSession.send: ${message}`); });
        }
        return send(method, params).then((result) => {
          if (method === 'Page.captureScreenshot') fault.captures++;
          return result;
        });
      });
      return cdp;
    });
    return context;
  });
  return fault;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

async function beforeStart(options: SessionOptions = {}) {
  const agentToken = randomBytes(32).toString('hex');
  const headers = { authorization: `Bearer ${agentToken}` };
  const api = createLocalApi({
    agentToken,
    executablePath,
    lookup: async () => [{ address: '93.184.216.34', family: 4 }],
    intercept: async () => ({ status: 200, headers: { 'content-type': 'text/html' }, body: Buffer.from(html) }),
    ...options,
  });
  apis.push(api);
  await new Promise<void>((resolve) => api.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(api.server.address() as AddressInfo).port}`;
  return { api, base, headers, start: () => fetch(`${base}/start`, {
    method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ url: `${origin}/`, viewport: { width: 900, height: 700, dpr: 1 }, touch: true }),
  }) };
}

async function eventually(check: () => boolean | Promise<boolean>, timeout = 10_000) {
  const end = Date.now() + timeout;
  while (!(await check())) {
    if (Date.now() > end) throw new Error('Expected browser event did not arrive.');
    await delay(20);
  }
}

async function setup(options: SessionOptions = {}, url = `${origin}/`) {
  const visited: string[] = [];
  const agentToken = randomBytes(32).toString('hex');
  const headers = { authorization: `Bearer ${agentToken}` };
  const api = createLocalApi({
    agentToken,
    executablePath,
    lookup: async (name) => name === 'missing.test' ? [] : [{ address: name === 'private.test' ? '10.0.0.1' : '93.184.216.34', family: 4 }],
    intercept: async (request) => {
      visited.push(request.url);
      const path = new URL(request.url).pathname;
      if (path === '/redirect') return { status: 302, headers: { location: 'https://private.test/secret' }, body: Buffer.alloc(0) };
      if (path === '/redirect-public') return { status: 302, headers: { location: 'https://other.test/landing' }, body: Buffer.alloc(0) };
      if (path === '/pairing') return { status: 200, headers: { 'content-type': 'text/html' }, body: await readFile(new URL('./fixtures/wc-page.html', import.meta.url)) };
      if (path === '/download') return { status: 200, headers: { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename=test.bin' }, body: Buffer.from('download') };
      return { status: 200, headers: { 'content-type': 'text/html' }, body: Buffer.from(html) };
    },
    ...options,
  });
  apis.push(api);
  await new Promise<void>((resolve) => api.server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(api.server.address() as AddressInfo).port}`;
  const response = await fetch(`${base}/start`, {
    method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ url, viewport: { width: 900, height: 700, dpr: 1 }, touch: true }),
  });
  const started = await response.json();
  expect(response.status, JSON.stringify(started)).toBe(201);
  expect(started.state).toMatchObject({ type: 'state', url, origin: new URL(url).origin });
  expect(Date.parse(started.expires_at)).toBeGreaterThan(Date.now());
  const socket = new WebSocket(base.replace('http:', 'ws:') + '/stream', { headers });
  const messages: Record<string, unknown>[] = [];
  const frames: Buffer[] = [];
  socket.on('message', (data, binary) => {
    if (binary) frames.push(Buffer.from(data as Buffer));
    else messages.push(JSON.parse(data.toString()));
  });
  await once(socket, 'open');
  await eventually(() => messages.some((message) => message.type === 'state'));
  const page = api.session!.context!.pages()[0]!;
  return { api, base, headers, socket, messages, frames, page, visited,
    send: (value: unknown) => socket.send(JSON.stringify(value)) };
}

afterEach(async () => {
  try { await Promise.all(apis.splice(0).map((api) => api.close())); }
  finally { vi.restoreAllMocks(); }
});

describe('real session stream', () => {
  it('reports loading while a navigation response is pending and clears it after load', async () => {
    const entered = deferred<void>();
    const response = deferred<void>();
    const { send, messages, base, headers, page } = await setup({
      intercept: async (request) => {
        if (new URL(request.url).pathname === '/slow') {
          entered.resolve();
          await response.promise;
        }
        return { status: 200, headers: { 'content-type': 'text/html' }, body: Buffer.from(html) };
      },
    });
    try {
      messages.length = 0;
      send({ type: 'nav', action: 'go', url: `${origin}/slow` });
      await entered.promise;
      await eventually(() => messages.some((message) => message.type === 'state' && message.loading === true));
      expect(await (await fetch(`${base}/state`, { headers })).json()).toMatchObject({ loading: true });
      expect(page.url()).toBe(`${origin}/`);
      response.resolve();
      await eventually(() => messages.some((message) => message.type === 'state' && message.url === `${origin}/slow` && message.loading === false));
      expect(await (await fetch(`${base}/state`, { headers })).json()).toMatchObject({ url: `${origin}/slow`, loading: false });
    } finally { response.resolve(); }
  });

  it.each([
    ['http://blocked.test/', 'not_https'],
    ['https://private.test/', 'private_address'],
    ['https://missing.test/', 'unresolvable'],
  ])('refuses command navigation to %s without closing the stream or replacing the page', async (url, reason) => {
    const { socket, messages, page, send } = await setup();
    send({ type: 'nav', action: 'go', url });
    await eventually(() => messages.some((message) => message.type === 'refused'));
    send({ type: 'viewport', width: 800, height: 600, dpr: 1 });
    await eventually(() => page.viewportSize()?.width === 800);
    expect(messages.filter((message) => message.type === 'refused')).toEqual([{ type: 'refused', url, reason }]);
    expect(socket.readyState).toBe(WebSocket.OPEN);
    expect(page.url()).toBe(`${origin}/`);
    expect(await page.title()).toBe('Previous page');
    expect(await page.evaluate(() => (window as unknown as { marker: string }).marker)).toBe('previous document');
    await page.locator('#text').focus();
    send({ type: 'text', text: 'still connected' });
    await eventually(async () => await page.locator('#text').inputValue() === 'still connected');
    expect(messages.some((message) => message.type === 'closed')).toBe(false);
  });

  it.each([
    ['http', 'http://blocked.test/', 'not_https'],
    ['private', 'https://private.test/', 'private_address'],
    ['missing', 'https://missing.test/', 'unresolvable'],
    ['redirect', 'https://private.test/secret', 'private_address'],
  ])('refuses page navigation from %s once and preserves the previous document', async (id, url, reason) => {
    const { socket, messages, page, send, visited } = await setup();
    await page.locator(`#${id}`).click({ noWaitAfter: true });
    await eventually(() => messages.some((message) => message.type === 'refused'));
    send({ type: 'viewport', width: 800, height: 600, dpr: 1 });
    await eventually(() => page.viewportSize()?.width === 800);
    expect(messages.filter((message) => message.type === 'refused')).toEqual([{ type: 'refused', url, reason }]);
    expect(socket.readyState).toBe(WebSocket.OPEN);
    expect(page.url()).toBe(`${origin}/`);
    expect(await page.title()).toBe('Previous page');
    expect(await page.evaluate(() => (window as unknown as { marker: string }).marker)).toBe('previous document');
    expect(visited.some((value) => value.startsWith('https://private.test'))).toBe(false);
    expect(messages.some((message) => message.type === 'closed')).toBe(false);
  });

  it('refuses a command redirect once and keeps the previous page', async () => {
    const { socket, messages, page, send } = await setup();
    send({ type: 'nav', action: 'go', url: `${origin}/redirect` });
    await eventually(() => messages.some((message) => message.type === 'refused'));
    send({ type: 'text', text: '' });
    await delay(100);
    expect(messages.filter((message) => message.type === 'refused')).toEqual([
      { type: 'refused', url: 'https://private.test/secret', reason: 'private_address' },
    ]);
    expect(socket.readyState).toBe(WebSocket.OPEN);
    expect(page.url()).toBe(`${origin}/`);
    expect(await page.evaluate(() => (window as unknown as { marker: string }).marker)).toBe('previous document');
  });

  it('follows checked public redirects with the actual top-level origin', async () => {
    const { send, messages, page, visited } = await setup();
    send({ type: 'nav', action: 'go', url: `${origin}/redirect-public` });
    await eventually(() => messages.some((message) => message.type === 'state' && message.origin === 'https://other.test'));
    expect(page.url()).toBe('https://other.test/landing');
    expect(visited).toContain('https://other.test/landing');
  });

  it.each([1, 2])('recovers from %i capture failures during a public redirect and reports the destination pairing', async (failures) => {
    const value = `wc:${randomBytes(32).toString('hex')}@2?relay-protocol=irn&symKey=${randomBytes(32).toString('hex')}`;
    const qr = await QRCode.toDataURL(value, { width: 500, margin: 4 });
    const entered = deferred<void>();
    const response = deferred<void>();
    const capture = deferred<void>();
    const fault = screenshotFault(0, 'Protocol error (Page.captureScreenshot): Not attached to an active page');
    const { api, send, messages, page, socket, base, headers } = await setup({
      intercept: async (request) => {
        if (request.url === `${origin}/redirect-public`) {
          return { status: 302, headers: { location: 'https://other.test/landing' }, body: Buffer.alloc(0) };
        }
        if (request.url === 'https://other.test/landing') {
          entered.resolve();
          await response.promise;
          return { status: 200, headers: { 'content-type': 'text/html' },
            body: Buffer.from(`<!doctype html><title>Destination pairing</title><body><img src="${qr}"></body>`) };
        }
        return { status: 200, headers: { 'content-type': 'text/html' }, body: Buffer.from(html) };
      },
    });
    try {
      await eventually(() => fault.captures > 0);
      fault.wait = capture.promise;
      fault.remaining = failures;
      await page.evaluate(() => { document.body.style.background = 'red'; });
      await eventually(() => fault.failures === 1);
      send({ type: 'nav', action: 'go', url: `${origin}/redirect-public` });
      await entered.promise;
      capture.resolve();
      expect((await fetch(`${base}/state`, { headers })).status).toBe(200);
      expect(api.session!.isClosed).toBe(false);
      response.resolve();
      await eventually(() => messages.some((message) => message.type === 'state' && message.origin === 'https://other.test'));
      await eventually(() => api.session!.pairings.list().length === 1);
      expect(fault.failures).toBe(failures);
      expect(page.url()).toBe('https://other.test/landing');
      expect(socket.readyState).toBe(WebSocket.OPEN);
      expect(messages.some((message) => message.type === 'closed' || message.type === 'refused')).toBe(false);
      expect(await (await fetch(`${base}/pairings`, { headers })).json()).toEqual({ pairings: [{ uri: value, origin: 'https://other.test' }] });
      expect(await (await fetch(`${base}/pairings`, { headers })).json()).toEqual({ pairings: [] });
    } finally { capture.resolve(); response.resolve(); }
  });

  it.each(['about:blank', 'http://blocked.test/'])('refuses script navigation to %s on the real stream', async (url) => {
    const { page, messages, socket } = await setup();
    await page.evaluate((target) => { location.href = target; }, url);
    await eventually(() => messages.some((message) => message.type === 'refused'));
    expect(messages.filter((message) => message.type === 'refused')).toEqual([{ type: 'refused', url, reason: 'not_https' }]);
    expect(page.url()).toBe(`${origin}/`);
    expect(await page.evaluate(() => (window as unknown as { marker: string }).marker)).toBe('previous document');
    expect(socket.readyState).toBe(WebSocket.OPEN);
  });

  it.each(['sequence', 'seq'])('keeps two frames unacknowledged and resumes after an ack using %s', async (field) => {
    const { send, frames, page } = await setup();
    await eventually(() => frames.length >= 1);
    for (let index = 0; index < 5; index++) {
      await page.evaluate((value) => { document.body.style.background = value % 2 ? 'red' : 'blue'; }, index);
      await delay(70);
    }
    expect(frames).toHaveLength(2);
    for (const frame of frames) {
      expect(frame[0]).toBe(1);
      expect(frame[5] === 0xff || frame.subarray(5, 9).toString() === 'RIFF').toBe(true);
    }
    send({ type: 'ack', [field]: 500 });
    await delay(100);
    expect(frames).toHaveLength(2);
    send({ type: 'ack', [field]: frames[0]!.readUInt32BE(1) });
    await eventually(() => frames.length === 3);
    expect(frames[2]!.readUInt32BE(1)).toBeGreaterThan(frames[1]!.readUInt32BE(1));
  });

  it('delivers pointer, key, text, wheel, touch and viewport input', async () => {
    const { send, page } = await setup();
    send({ type: 'pointer', action: 'down', x: 30, y: 30 });
    send({ type: 'pointer', action: 'up', x: 30, y: 30 });
    send({ type: 'text', text: 'hello' });
    send({ type: 'key', action: 'down', key: 'Backspace', code: 'Backspace' });
    send({ type: 'key', action: 'up', key: 'Backspace', code: 'Backspace' });
    await eventually(async () => await page.locator('#text').inputValue() === 'hell');
    send({ type: 'wheel', x: 500, y: 500, deltaX: 0, deltaY: 300 });
    await eventually(async () => await page.evaluate(() => window.scrollY) > 0);
    send({ type: 'touch', action: 'start', points: [{ id: 1, x: 400, y: 400 }] });
    send({ type: 'touch', action: 'end', points: [] });
    await eventually(async () => await page.evaluate(() => (window as unknown as { touches: number }).touches) === 1);
    send({ type: 'viewport', width: 700, height: 500, dpr: 2 });
    await eventually(async () => await page.evaluate(() => devicePixelRatio) === 2);
    expect(await page.evaluate(() => innerWidth)).toBe(700);
  });

  it('limits sessions to three tabs and supports activation and close', async () => {
    const { api, send, messages } = await setup();
    for (let count = 2; count <= 3; count++) {
      send({ type: 'tab', action: 'new', url: `${origin}/tab${count}` });
      await eventually(() => api.session!.context!.pages().length === count);
      await eventually(() => messages.some((message) => message.active_tab === String(count) && message.url === `${origin}/tab${count}`));
    }
    await api.session!.context!.pages()[0]!.evaluate(() => { window.open('https://dapp.test/excess'); });
    await delay(200);
    expect(api.session!.context!.pages()).toHaveLength(3);
    send({ type: 'tab', action: 'activate', id: '1' });
    await eventually(() => messages.at(-1)?.active_tab === '1');
    send({ type: 'tab', action: 'close', id: '3' });
    await eventually(() => api.session!.context!.pages().length === 2);
  });

  it('reports navigation and clipboard pairings once with the verified top-level origin', async () => {
    const { api, page, messages, base, headers } = await setup();
    const value = `wc:${randomBytes(32).toString('hex')}@2?relay-protocol=irn&symKey=${randomBytes(32).toString('hex')}`;
    await page.evaluate((uri) => { location.href = uri; }, value);
    await eventually(() => api.session!.pairings.list().length === 1);
    await page.evaluate((uri) => navigator.clipboard.writeText(uri), value);
    await delay(100);
    expect(messages.filter((message) => message.type === 'pairing')).toEqual([{ type: 'pairing', origin }]);
    expect(await (await fetch(`${base}/pairings`, { headers })).json()).toEqual({ pairings: [{ uri: value, origin }] });
    expect(await (await fetch(`${base}/pairings`, { headers })).json()).toEqual({ pairings: [] });
    await page.evaluate((uri) => navigator.clipboard.writeText(uri), value);
    expect(await (await fetch(`${base}/pairings`, { headers })).json()).toEqual({ pairings: [] });
    expect(page.url()).toBe(`${origin}/`);
    expect(JSON.stringify(messages)).not.toContain(value);
    const copied = `wc:${randomBytes(32).toString('hex')}@2?relay-protocol=irn&symKey=${randomBytes(32).toString('hex')}`;
    await page.evaluate((uri) => navigator.clipboard.writeText(uri), copied);
    await eventually(() => messages.filter((message) => message.type === 'pairing').length === 2);
    expect(api.session!.pairings.list()).toEqual([{ uri: copied, origin }]);
    expect(await (await fetch(`${base}/pairings`, { headers })).json()).toEqual({ pairings: [{ uri: copied, origin }] });
  });

  it.each(['page', 'command'])('reports redirected pairings from %s navigation without exposing the URI on the stream', async (navigation) => {
    const uri = `wc:${randomBytes(32).toString('hex')}@2?relay-protocol=irn&symKey=${randomBytes(32).toString('hex')}`;
    let redirects = 0;
    const { api, page, send, messages, socket, base, headers } = await setup({
      intercept: async (request) => {
        if (new URL(request.url).pathname === '/pair') {
          redirects++;
          return { status: 302, headers: { location: uri }, body: Buffer.alloc(0) };
        }
        return { status: 200, headers: { 'content-type': 'text/html' }, body: Buffer.from(html) };
      },
    });
    const navigate = async () => {
      const target = 'https://redirect.test/pair';
      if (navigation === 'page') await page.evaluate((url) => { location.href = url; }, target);
      else send({ type: 'nav', action: 'go', url: target });
    };
    await navigate();
    await eventually(() => messages.some((message) => message.type === 'pairing'));
    expect(await (await fetch(`${base}/pairings`, { headers })).json()).toEqual({ pairings: [{ uri, origin }] });
    await navigate();
    await eventually(() => redirects === 2);
    send({ type: 'viewport', width: 800, height: 600, dpr: 1 });
    await eventually(() => page.viewportSize()?.width === 800);
    expect(await (await fetch(`${base}/pairings`, { headers })).json()).toEqual({ pairings: [] });
    expect(messages.filter((message) => message.type === 'pairing')).toEqual([{ type: 'pairing', origin }]);
    expect(messages.filter((message) => message.type === 'refused' || message.type === 'closed')).toEqual([]);
    expect(JSON.stringify(messages)).not.toContain(uri);
    expect(page.url()).toBe(`${origin}/`);
    expect(await page.evaluate(() => (window as unknown as { marker: string }).marker)).toBe('previous document');
    expect(await api.session!.state()).toMatchObject({ origin, loading: false });
    expect(socket.readyState).toBe(WebSocket.OPEN);
  });

  it('proxies allowed WebSocket messages through the checked connection', async () => {
    const relay = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await once(relay, 'listening');
    relay.on('connection', (socket) => socket.on('message', (data) => socket.send(data.toString())));
    const resolved: string[] = [];
    try {
      const { page } = await setup({
        connectWebSocket: (url, protocols, options) => {
          resolved.push(url);
          expect(options.family).toBe(4);
          expect(options.followRedirects).toBe(false);
          return new WebSocket(`ws://127.0.0.1:${(relay.address() as AddressInfo).port}`, protocols);
        },
      });
      expect(await page.evaluate(() => new Promise<string>((resolve, reject) => {
        const socket = new window.WebSocket('wss://relay.test/');
        socket.onopen = () => socket.send('pairing transport');
        socket.onmessage = (event) => { resolve(event.data); socket.close(); };
        socket.onerror = () => reject(new Error('WebSocket failed.'));
      }))).toBe('pairing transport');
      expect(resolved).toEqual(['wss://relay.test/']);
    } finally {
      for (const socket of relay.clients) socket.terminate();
      await new Promise<void>((resolve) => relay.close(() => resolve()));
    }
  });

  it('refuses private WebSocket endpoints before creating an upstream connection', async () => {
    let connected = false;
    const { page, messages, socket } = await setup({ connectWebSocket: () => { connected = true; throw new Error('Unexpected connection.'); } });
    await page.evaluate(() => { new window.WebSocket('wss://private.test/'); });
    await eventually(() => messages.some((message) => message.type === 'refused'));
    expect(messages.filter((message) => message.type === 'refused')).toEqual([{ type: 'refused', url: 'wss://private.test/', reason: 'private_address' }]);
    expect(connected).toBe(false);
    expect(socket.readyState).toBe(WebSocket.OPEN);
  });

  it('detects a generated QR in the actual rendered page', async () => {
    const { api, page, messages } = await setup({}, `${origin}/pairing`);
    const value = `wc:${randomBytes(32).toString('hex')}@2?relay-protocol=irn&symKey=${randomBytes(32).toString('hex')}`;
    const qr = await QRCode.toDataURL(value, { width: 500, margin: 4 });
    await delay(350);
    await page.evaluate(({ uri, image }) => {
      (window as unknown as { showPairing: (uri: string, image: string) => void }).showPairing(uri, image);
    }, { uri: value, image: qr });
    await eventually(() => api.session!.pairings.list().length === 1);
    expect(api.session!.pairings.list()).toEqual([{ uri: value, origin }]);
    await eventually(() => messages.some((message) => message.type === 'pairing'));
    expect(messages.filter((message) => message.type === 'pairing')).toEqual([{ type: 'pairing', origin }]);
  });

  it.each([1, 2])('recovers from %i initial screenshot failures and delivers the rendered QR once', async (failures) => {
    const value = `wc:${randomBytes(32).toString('hex')}@2?relay-protocol=irn&symKey=${randomBytes(32).toString('hex')}`;
    const qr = await QRCode.toDataURL(value, { width: 500, margin: 4 });
    const fault = screenshotFault(failures);
    const { api, base, headers, socket, frames, page } = await setup({
      intercept: async () => ({ status: 200, headers: { 'content-type': 'text/html' },
        body: Buffer.from(`<!doctype html><title>Pairing</title><body><img src="${qr}"></body>`) }),
    });
    await eventually(() => api.session!.pairings.list().length === 1);
    expect(fault.failures).toBe(failures);
    expect(api.session!.isClosed).toBe(false);
    expect(socket.readyState).toBe(WebSocket.OPEN);
    expect(page.url()).toBe(`${origin}/`);
    expect(frames.length).toBeGreaterThan(0);
    expect(await (await fetch(`${base}/pairings`, { headers })).json()).toEqual({ pairings: [{ uri: value, origin }] });
    expect(await (await fetch(`${base}/pairings`, { headers })).json()).toEqual({ pairings: [] });
  });

  it.each([
    ['Protocol error (Page.captureScreenshot): Unable to capture screenshot', 3],
    ['Protocol error (Page.captureScreenshot): Not attached to an active page', 3],
    ['Protocol error (Page.captureScreenshot): Session with given id not found.', 1],
  ] as const)('closes and deletes the profile after screenshot error %s', async (message, failures) => {
    const fault = screenshotFault(0, message);
    const { api, page, messages } = await setup();
    const profile = api.session!.profilePath;
    fault.remaining = Infinity;
    await page.evaluate(() => { document.body.style.background = 'red'; });
    await eventually(() => messages.some((event) => event.type === 'closed' && event.reason === 'fatal_error'));
    await eventually(async () => { try { await access(profile); return false; } catch { return true; } });
    expect(fault.failures).toBe(failures);
    expect(api.session!.isClosed).toBe(true);
    expect(api.session!.context!.pages()).toEqual([]);
  });

  it('denies clipboard reads, notifications and file selection without injecting a provider', async () => {
    const { page } = await setup();
    expect(await page.evaluate(async () => {
      const permissions = await Promise.all(['clipboard-read', 'notifications'].map(async (name) =>
        (await navigator.permissions.query({ name: name as PermissionName })).state));
      let clipboard = '';
      try { await navigator.clipboard.readText(); } catch (error) { clipboard = (error as Error).name; }
      return { permissions, clipboard, notificationDisabled: typeof Notification === 'undefined', provider: 'ethereum' in window };
    })).toEqual({ permissions: ['denied', 'denied'], clipboard: 'NotAllowedError', notificationDisabled: true, provider: false });
    await page.locator('#file').click();
    expect(await page.locator('#file').evaluate((element) => (element as HTMLInputElement).files!.length)).toBe(0);
  });

  it('starts with an empty profile and destroys it on stop', async () => {
    const { api, page, base, headers, socket } = await setup();
    expect(await page.evaluate(() => localStorage.length)).toBe(0);
    expect(await api.session!.context!.cookies()).toEqual([]);
    await page.evaluate(() => localStorage.setItem('test', 'temporary'));
    const profile = api.session!.profilePath;
    await expect(access(profile)).resolves.toBeUndefined();
    const closed = once(socket, 'close');
    expect((await fetch(`${base}/stop`, { method: 'POST', headers })).status).toBe(204);
    await closed;
    await expect(access(profile)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('starts Chromium with a long temporary directory and still destroys its empty profile', async () => {
    const root = resolve('.cache');
    await mkdir(root, { recursive: true });
    const temporary = await mkdtemp(join(root, 'temporary-'));
    const longPath = join(temporary, 'nested-'.repeat(20));
    await mkdir(longPath);
    // Use full Chromium so its singleton socket participates in this regression.
    const fullChromium = [chromium.executablePath(),
      '/opt/ms-playwright/chromium-1243/chrome-linux64/chrome', '/opt/ms-playwright/chromium-1234/chrome-linux64/chrome']
      .find((path) => existsSync(path));
    vi.stubEnv('TMPDIR', longPath);
    try {
      const { api, page, base, headers } = await setup({ executablePath: fullChromium });
      const profile = api.session!.profilePath;
      expect(await page.evaluate(() => localStorage.length)).toBe(0);
      expect(await api.session!.context!.cookies()).toEqual([]);
      expect((await fetch(`${base}/stop`, { method: 'POST', headers })).status).toBe(204);
      await expect(access(profile)).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      await Promise.all(apis.splice(0).map((api) => api.close()));
      vi.unstubAllEnvs();
      await rm(temporary, { recursive: true, force: true });
    }
  });

  it.each(['idle', 'hard'])('closes and deletes the profile after the %s limit', async (limit) => {
    const { api, messages } = await setup(limit === 'idle' ? { idleMs: 1200 } : { hardMs: 1200 });
    const profile = api.session!.profilePath;
    await eventually(() => messages.some((message) => message.type === 'closed' && message.reason === `${limit}_timeout`));
    await eventually(async () => { try { await access(profile); return false; } catch { return true; } });
  });

  it('closes the session and destroys the profile after a fatal page crash', async () => {
    const { api, page, messages } = await setup();
    const cdp = await api.session!.context!.newCDPSession(page);
    void cdp.send('Page.crash').catch(() => {});
    await eventually(() => messages.some((message) => message.type === 'closed' && message.reason === 'fatal_error'));
    await eventually(async () => { try { await access(api.session!.profilePath); return false; } catch { return true; } });
  });

  it('bounds fatal cleanup when screencast detachment never settles', async () => {
    const { api } = await setup();
    const session = api.session!;
    const profile = session.profilePath;
    vi.spyOn(session.screencast, 'detach').mockImplementation(() => new Promise<void>(() => {}));
    const started = Date.now();
    await session.close('fatal_error');
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(session.isClosed).toBe(true);
    await expect(access(profile)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(session.context!.pages()).toEqual([]);
  });

  it('requires the machine bearer on every HTTP route, including loopback and health checks', async () => {
    const { api, base, headers, start } = await beforeStart();
    const wrong = { authorization: `Bearer ${randomBytes(32).toString('hex')}` };
    for (const refused of [{}, wrong, { authorization: 'Bearer test' }, { origin }, { cookie: 'test=value' }]) {
      for (const [method, path] of [
        ['GET', '/healthz'], ['GET', '/readyz'], ['GET', '/state'], ['GET', '/pairings'],
        ['POST', '/start'], ['POST', '/stop'], ['GET', '/unknown'],
      ]) {
        const response = await fetch(`${base}${path}`, { method, headers: refused });
        expect(response.status).toBe(401);
        expect(await response.json()).toEqual({ error: 'unauthorized' });
      }
    }
    expect(api.session).toBeUndefined();
    expect((await fetch(`${base}/healthz`, { headers })).status).toBe(200);
    expect(await (await fetch(`${base}/readyz`, { headers })).json()).toEqual({ available: true });
    expect((await start()).status).toBe(201);
    expect((await fetch(`${base}/state`, { headers })).status).toBe(200);
    expect((await fetch(`${base}/start`, { method: 'POST', headers, body: '{}' })).status).toBe(409);
  });

  it('requires the machine bearer for a WebSocket upgrade even on loopback', async () => {
    const { base, headers, start } = await beforeStart();
    expect((await start()).status).toBe(201);
    const url = base.replace('http:', 'ws:') + '/stream';
    for (const refused of [{}, { authorization: `Bearer ${randomBytes(32).toString('hex')}` }]) {
      const client = new WebSocket(url, { headers: refused });
      const response = await new Promise<number | undefined>((resolve, reject) => {
        client.once('open', () => { client.close(); reject(new Error('Unauthorized stream opened.')); });
        client.on('error', reject);
        client.once('unexpected-response', (_request, response) => {
          response.resume();
          resolve(response.statusCode);
          client.terminate();
        });
      });
      expect(response).toBe(401);
    }
    const client = new WebSocket(url, { headers });
    const state = new Promise<Record<string, unknown>>((resolve, reject) => {
      client.on('message', (data, binary) => {
        if (!binary) resolve(JSON.parse(data.toString()));
      });
      client.once('error', reject);
    });
    await once(client, 'open');
    expect(await state).toMatchObject({ type: 'state', origin });
    const closed = once(client, 'close');
    client.close();
    await closed;
  });

  it('refuses missing or malformed machine token configuration', () => {
    for (const agentToken of [undefined, '', 'not-hex', 'ab'.repeat(31), 'ab'.repeat(33), 'zz'.repeat(32)]) {
      expect(() => createLocalApi({ agentToken: agentToken as string })).toThrow('AGENT_TOKEN must be a 32-byte hex value.');
    }
  });
});

describe('startup cancellation and shutdown', () => {
  it('stops during DNS resolution and never creates a late profile', async () => {
    const entered = deferred<void>();
    const lookup = deferred<readonly { address: string; family: number }[]>();
    const { api, base, headers, start } = await beforeStart({ lookup: async () => { entered.resolve(); return lookup.promise; } });
    const started = start();
    await entered.promise;
    const session = api.session!;
    expect(session.profilePath).toBe('');
    try {
      expect((await fetch(`${base}/stop`, { method: 'POST', headers })).status).toBe(204);
      expect((await started).status).toBe(409);
      expect(session.isClosed).toBe(true);
      lookup.resolve([{ address: '93.184.216.34', family: 4 }]);
      await delay(50);
      expect(session.context).toBeUndefined();
      expect(session.profilePath).toBe('');
    } finally { lookup.resolve([{ address: '93.184.216.34', family: 4 }]); }
  });

  it.each(['close', 'shutdown'] as const)('%s during launch waits for destruction of the profile and browser', async (method) => {
    const { api, start } = await beforeStart();
    const started = start();
    await eventually(() => Boolean(api.session?.profilePath));
    const session = api.session!;
    const profile = session.profilePath;
    await api[method]();
    expect((await started).status).toBe(409);
    expect(session.isClosed).toBe(true);
    expect(session.context?.pages() ?? []).toEqual([]);
    await expect(access(profile)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(api.server.listening).toBe(false);
  });

  it('stops while the first page response is pending and destroys its profile', async () => {
    const entered = deferred<void>();
    const response = deferred<void>();
    const { api, base, headers, start } = await beforeStart({
      intercept: async () => {
        entered.resolve();
        await response.promise;
        return { status: 200, headers: { 'content-type': 'text/html' }, body: Buffer.from(html) };
      },
    });
    const started = start();
    await entered.promise;
    const session = api.session!;
    const profile = session.profilePath;
    expect(session.context!.pages()).toHaveLength(1);
    try {
      expect((await fetch(`${base}/stop`, { method: 'POST', headers })).status).toBe(204);
      expect((await started).status).toBe(409);
      expect(session.context!.pages()).toEqual([]);
      await expect(access(profile)).rejects.toMatchObject({ code: 'ENOENT' });
    } finally { response.resolve(); }
  });

  it('retains the shutdown method on the exported HTTP server', async () => {
    const server = createBrowserAgent({ executablePath, agentToken: randomBytes(32).toString('hex') });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    await server.shutdown();
    expect(server.listening).toBe(false);
    await server.shutdown();
  });
});
