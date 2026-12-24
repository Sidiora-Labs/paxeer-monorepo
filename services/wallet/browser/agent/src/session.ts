import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createServer, type Server, type AddressInfo } from 'node:net';
import type { RequestOptions } from 'node:https';
import { chromium, type BrowserContext, type CDPSession, type Page, type WebSocketRoute } from 'playwright-core';
import { WebSocket, type ClientOptions } from 'ws';
import { Policy, PolicyError, pageRestrictions, type Intercept } from './policy.js';
import { Resolver, ResolutionError, type Lookup } from './resolver.js';
import { Pairings } from './pairing.js';
import { readQr } from './qr.js';
import { Screencast } from './screencast.js';
import { choice, dispatchInput, integer, record, text, viewport, type Viewport } from './input.js';

export interface StartInput { url: string; viewport: Viewport; touch: boolean; session_id?: string }
export interface SessionOptions {
  executablePath?: string;
  profileRoot?: string;
  lookup?: Lookup;
  intercept?: Intercept;
  idleMs?: number;
  hardMs?: number;
  connectWebSocket?: (url: string, protocols: string[], options: ClientOptions & Pick<RequestOptions, 'lookup'>) => WebSocket;
}
export interface Refused { type: 'refused'; url: string; reason: 'not_https' | 'private_address' | 'unresolvable' }
interface Tab { id: string; page: Page; cdp: CDPSession; origin: string; refusals: number; frameId: string; loading: boolean; title: string }
interface PausedRequest {
  requestId: string;
  resourceType: string;
  frameId: string;
  request: { url: string; method: string; headers: Record<string, string>; postData?: string };
}

const CRASH_CLEANUP_TIMEOUT_MS = 2_000;
const CLEANUP_TIMEOUT = Symbol('cleanup timeout');

function settleWithin<T>(operation: Promise<T> | undefined, timeoutMs: number): Promise<T | typeof CLEANUP_TIMEOUT | undefined> {
  if (!operation) return Promise.resolve(undefined);
  return new Promise<T | typeof CLEANUP_TIMEOUT>((resolve, reject) => {
    const timer = setTimeout(() => resolve(CLEANUP_TIMEOUT), timeoutMs);
    operation.then((value) => { clearTimeout(timer); resolve(value); }, (error) => { clearTimeout(timer); reject(error); });
  });
}

export class SessionClosedError extends Error {
  constructor() { super('Session is closed.'); this.name = 'SessionClosedError'; }
}

export function refusal(error: unknown, url: string): Refused | undefined {
  if (error instanceof PolicyError || error instanceof ResolutionError) return { type: 'refused', url, reason: error.reason };
  return undefined;
}

export class BrowserSession extends EventEmitter {
  readonly policy: Policy;
  readonly pairings: Pairings;
  readonly screencast: Screencast;
  profilePath = '';
  context?: BrowserContext;
  private readonly tabs = new Map<string, Tab>();
  private readonly attaching = new Map<Page, Promise<Tab | undefined>>();
  private active?: Tab;
  private nextTab = 0;
  private idle?: NodeJS.Timeout;
  private hard?: NodeJS.Timeout;
  private closing?: Promise<void>;
  private starting?: Promise<void>;
  private cancelStartup!: () => void;
  private readonly stopped = new Promise<void>((resolve) => { this.cancelStartup = resolve; });
  private ended = false;
  private scanning = false;
  private captureFailures = 0;
  private lastScan = 0;
  private scanTimer?: NodeJS.Timeout;
  private networkBlocker?: Server;
  private readonly webSockets = new Set<WebSocket>();
  private settings?: StartInput;
  readonly createdAt = new Date();
  expiresAt = new Date();

  constructor(private readonly options: SessionOptions = {}) {
    super();
    this.policy = new Policy(new Resolver(options.lookup));
    this.pairings = new Pairings((pairing) => {
      this.emit('pairing', pairing);
      this.emit('message', { type: 'pairing', origin: pairing.origin });
    });
    this.screencast = new Screencast(() => this.scheduleScan(), () => { void this.close('fatal_error'); });
  }

  start(input: StartInput): Promise<void> {
    if (this.starting || this.settings || this.ended) return Promise.reject(new Error('Session already started.'));
    this.starting = this.initialize(input);
    return this.starting.catch(async (error: unknown) => {
      await this.close('fatal_error');
      throw error;
    });
  }

  get isClosed() { return this.ended; }

  private requireOpen() { if (this.ended) throw new SessionClosedError(); }

  private whileOpen<T>(operation: Promise<T>): Promise<T> {
    this.requireOpen();
    return Promise.race([operation, this.stopped.then(() => { throw new SessionClosedError(); })]);
  }

  private async initialize(input: StartInput): Promise<void> {
    viewport(input.viewport as unknown as Record<string, unknown>);
    if (typeof input.touch !== 'boolean') throw new TypeError('Invalid touch setting.');
    await this.whileOpen(this.policy.check(input.url));
    this.requireOpen();
    this.settings = input;
    const root = resolve(this.options.profileRoot ?? join(process.cwd(), '.cache', 'browser-profiles'));
      await mkdir(root, { recursive: true, mode: 0o700 });
      this.requireOpen();
      this.profilePath = await mkdtemp(join(root, 'session-'));
      this.requireOpen();
      // Any request that escapes interception must fail before reaching a destination.
      this.networkBlocker = createServer((socket) => socket.destroy());
      await new Promise<void>((ready, reject) => {
        this.networkBlocker!.once('error', reject);
        this.networkBlocker!.listen(0, '127.0.0.1', ready);
      });
      this.requireOpen();
      this.context = await chromium.launchPersistentContext(this.profilePath, {
        headless: true, executablePath: this.options.executablePath,
        // Chromium's singleton socket must fit Linux's Unix-domain socket path limit.
        env: process.platform === 'linux' ? { ...process.env, TMPDIR: '/tmp' } : undefined,
        viewport: { width: input.viewport.width, height: input.viewport.height },
        deviceScaleFactor: input.viewport.dpr, hasTouch: input.touch, acceptDownloads: false,
        permissions: [], serviceWorkers: 'block',
        proxy: { server: `http://127.0.0.1:${(this.networkBlocker.address() as AddressInfo).port}`, bypass: '<-loopback>' },
        args: ['--disable-extensions', '--disable-notifications', '--disable-background-networking',
          '--disable-component-update', '--disable-sync', '--disable-quic',
          '--host-resolver-rules=MAP * ~NOTFOUND', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'],
      });
      this.requireOpen();
      this.context.on('close', () => { if (!this.ended) void this.close('fatal_error'); });
      await this.context.clearPermissions();
      await this.context.routeWebSocket('**/*', (socket) => socket.close());
      await this.context.exposeBinding('__browserPairing', ({ page }, value: unknown, navigation: unknown) => {
        const tab = [...this.tabs.values()].find((entry) => entry.page === page);
        if (!tab || typeof value !== 'string') return;
        if (value.startsWith('wc:')) this.pairings.report(value, tab.origin);
        else if (navigation === true && !value.startsWith('https:')) this.emit('message', { type: 'refused', url: value, reason: 'not_https' });
      });
      await this.context.addInitScript({ content: pageRestrictions });
      this.requireOpen();
      this.context.on('page', (page) => { void this.attach(page).catch(() => this.close('fatal_error')); });
      const page = this.context.pages()[0] ?? await this.context.newPage();
      const tab = await this.attach(page);
      if (!tab) throw new Error('No browser tab.');
      await this.activate(tab);
      this.requireOpen();
      const hardMs = Math.min(this.options.hardMs ?? 60 * 60_000, 60 * 60_000);
      this.expiresAt = new Date(Date.now() + hardMs);
      this.hard = setTimeout(() => { void this.close('hard_timeout'); }, hardMs);
      this.touch();
      await this.navigate(tab, input.url);
      this.requireOpen();
  }

  private attach(page: Page): Promise<Tab | undefined> {
    const existing = this.attaching.get(page);
    if (existing) return existing;
    const task = this.attachPage(page);
    this.attaching.set(page, task);
    return task;
  }

  private async attachPage(page: Page): Promise<Tab | undefined> {
    if (this.tabs.size >= 3 || this.ended) { await page.close(); return; }
    const id = String(++this.nextTab);
    const cdp = await this.context!.newCDPSession(page);
    if (this.tabs.size >= 3 || this.ended) { await page.close(); return; }
    const tree = await cdp.send('Page.getFrameTree');
    const tab: Tab = { id, page, cdp, origin: '', refusals: 0, frameId: tree.frameTree.frame.id, loading: false, title: '' };
    this.tabs.set(id, tab);
    await page.routeWebSocket('**/*', (socket) => this.connectSocket(tab, socket));
    page.on('crash', () => { void this.close('fatal_error'); });
    page.on('download', (download) => { void download.cancel().catch(() => {}); });
    page.on('dialog', (dialog) => { void dialog.dismiss().catch(() => {}); });
    page.on('close', () => {
      this.tabs.delete(id);
      if (this.ended) return;
      if (this.tabs.size === 0) void this.close('tabs_closed');
      else if (this.active === tab) void this.activate(this.tabs.values().next().value!).catch(() => this.close('fatal_error'));
      else void this.publishState();
    });
    page.on('framenavigated', (frame) => {
      if (frame !== page.mainFrame()) return;
      tab.origin = frame.url().startsWith('https:') ? new URL(frame.url()).origin : '';
      void this.publishState();
    });
    page.on('domcontentloaded', () => { void this.publishState(); });
    page.on('load', () => { tab.loading = false; void this.publishState(); });
    cdp.on('Page.frameNavigated', ({ frame }) => {
      if (!frame.parentId) tab.frameId = frame.id;
    });
    cdp.on('Page.frameStartedLoading', ({ frameId }) => {
      if (frameId === tab.frameId) { tab.loading = true; void this.publishState(); }
    });
    cdp.on('Page.frameStoppedLoading', ({ frameId }) => {
      if (frameId === tab.frameId) { tab.loading = false; void this.publishState(); }
    });
    cdp.on('Fetch.requestPaused', (event: PausedRequest) => {
      void this.request(tab, event).catch(() => { if (!this.ended) void this.close('fatal_error'); });
    });
    cdp.on('Page.frameRequestedNavigation', (event: { url: string }) => {
      if (event.url.startsWith('wc:')) this.pairings.report(event.url, tab.origin);
    });
    await cdp.send('Page.enable');
    await cdp.send('Page.setInterceptFileChooserDialog', { enabled: true });
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'deny' });
    for (const name of ['clipboard-read', 'notifications']) {
      await cdp.send('Browser.setPermission', { permission: { name }, setting: 'denied' });
    }
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
    return tab;
  }

  private async connectSocket(tab: Tab, route: WebSocketRoute) {
    let remote: WebSocket | undefined;
    let closed = false;
    let queuedBytes = 0;
    const queued: (string | Buffer)[] = [];
    route.onClose(() => { closed = true; remote?.terminate(); });
    route.onMessage((data) => {
      if (closed) return;
      if (remote?.readyState === WebSocket.OPEN) remote.send(data);
      else if ((queuedBytes += Buffer.byteLength(data)) <= 1024 * 1024) queued.push(data);
      else { closed = true; remote?.terminate(); void route.close({ code: 1009 }); }
    });
    try {
      const url = new URL(route.url());
      if (url.protocol !== 'wss:') throw new PolicyError();
      const checked = new URL(url);
      checked.protocol = 'https:';
      const { addresses } = await this.policy.check(checked.href);
      if (closed || this.ended) return;
      const address = addresses[0]!;
      const connect = this.options.connectWebSocket ?? ((value, protocols, options) => new WebSocket(value, protocols, options));
      remote = connect(url.href, route.protocols(), {
        family: address.family, origin: tab.origin, followRedirects: false, handshakeTimeout: 15_000,
        maxPayload: 1024 * 1024, perMessageDeflate: false,
        lookup: (_name, _options, callback) => callback(null, address.address, address.family),
      });
      this.webSockets.add(remote);
      const peer = remote;
      peer.on('open', () => { for (const message of queued.splice(0)) peer.send(message); queuedBytes = 0; });
      peer.on('message', (data, binary) => {
        if (!closed && !this.ended) route.send(binary ? Buffer.from(data as Buffer) : data.toString());
      });
      peer.on('error', () => { closed = true; void route.close({ code: 1011 }); });
      peer.on('close', () => {
        this.webSockets.delete(peer);
        if (!closed) { closed = true; void route.close({ code: 1000 }); }
      });
    } catch (error) {
      const refused = refusal(error, route.url());
      if (refused) this.emit('message', refused);
      closed = true;
      await route.close({ code: 1008 });
    }
  }

  private async request(tab: Tab, event: PausedRequest) {
    const url = event.request.url;
    if (url.startsWith('wc:')) {
      this.pairings.report(url, tab.origin);
      await this.abortRequest(tab, event);
      return;
    }
    try {
      const response = await this.policy.fetch(event.request, this.options.intercept);
      // Check redirects before handing them to Chromium, while the old document still exists.
      const location = Object.entries(response.headers).find(([key]) => key.toLowerCase() === 'location')?.[1];
      if (response.status >= 300 && response.status < 400 && location) {
        const target = new URL(location, url).href;
        if (target.startsWith('wc:')) {
          this.pairings.report(target, tab.origin);
          await this.abortRequest(tab, event);
          return;
        }
        try { await this.policy.check(target); }
        catch (error) {
          const refused = refusal(error, target);
          if (!refused) throw error;
          await this.abortRequest(tab, event, refused);
          return;
        }
      }
      await tab.cdp.send('Fetch.fulfillRequest', {
        requestId: event.requestId, responseCode: response.status,
        responseHeaders: Object.entries(response.headers).flatMap(([name, value]) => value.split('\n').map((part) => ({ name, value: part }))),
        body: response.body.toString('base64'),
      });
    } catch (error) {
      const refused = refusal(error, url);
      if (!refused) throw error;
      await this.abortRequest(tab, event, refused);
    }
  }

  private async abortRequest(tab: Tab, event: PausedRequest, refused?: Refused) {
    tab.refusals += 1;
    await tab.cdp.send('Fetch.failRequest', { requestId: event.requestId, errorReason: 'Aborted' });
    if (refused) this.emit('message', refused);
    if (event.frameId === tab.frameId && event.resourceType === 'Document') {
      tab.loading = false;
      await this.publishState();
    }
  }

  private async navigate(tab: Tab, url: string) {
    try { await this.whileOpen(this.policy.check(url)); }
    catch (error) {
      const refused = refusal(error, url);
      if (!refused) throw error;
      this.emit('message', refused);
      return;
    }
    const refusals = tab.refusals;
    try { await tab.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20_000 }); }
    catch (error) { if (tab.refusals === refusals) throw error; }
    if (!this.ended) tab.title = await tab.page.title();
    await this.publishState();
  }

  private async activate(tab: Tab) {
    this.active = tab;
    await tab.page.bringToFront();
    await this.screencast.attach(tab.cdp);
    await this.publishState();
  }

  private scheduleScan() {
    if (this.ended || this.scanTimer) return;
    this.scanTimer = setTimeout(() => {
      this.scanTimer = undefined;
      void this.scan().catch(() => { if (!this.ended) void this.close('fatal_error'); });
    }, Math.max(0, 300 - (Date.now() - this.lastScan)));
  }

  private async scan() {
    const tab = this.active;
    if (!tab || !tab.origin || this.scanning || this.ended) return;
    this.scanning = true;
    this.lastScan = Date.now();
    const origin = tab.origin;
    try {
      // Capture the current document so a delayed screencast cannot carry the previous origin's QR.
      let data: string;
      try {
        ({ data } = await tab.cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 95 }));
      } catch (error) {
        // Navigation can temporarily replace the capture surface or active renderer.
        const retryable = error instanceof Error && (
          error.message.endsWith('Protocol error (Page.captureScreenshot): Unable to capture screenshot')
          || error.message.endsWith('Protocol error (Page.captureScreenshot): Not attached to an active page')
        );
        if (retryable && ++this.captureFailures <= 2) {
          this.scheduleScan();
          return;
        }
        throw error;
      }
      this.captureFailures = 0;
      const image = Buffer.from(data, 'base64');
      const uri = readQr(image);
      if (uri && this.active === tab && origin === tab.origin) this.pairings.report(uri, origin);
    } finally { this.scanning = false; }
  }

  async state() {
    const tab = this.active;
    const loading = tab?.loading ?? false;
    const tabs = await Promise.all([...this.tabs.values()].map(async (entry) => {
      if (!entry.loading) entry.title = await entry.page.title().catch(() => entry.title);
      return { id: entry.id, origin: entry.origin, title: entry.title };
    }));
    const history = tab ? await tab.cdp.send('Page.getNavigationHistory').catch(() => undefined) : undefined;
    return { type: 'state' as const, url: tab?.page.url() ?? '', origin: tab?.origin ?? '',
      title: tabs.find((entry) => entry.id === tab?.id)?.title ?? '', secure: Boolean(tab?.origin), loading,
      can_back: (history?.currentIndex ?? 0) > 0, can_forward: history ? history.currentIndex < history.entries.length - 1 : false,
      tabs, active_tab: tab?.id ?? '' };
  }
  private async publishState() {
    if (this.ended) return;
    const state = await this.state();
    if (!this.ended) this.emit('message', state);
  }
  private touch() {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => { void this.close('idle_timeout'); }, Math.min(this.options.idleMs ?? 10 * 60_000, 10 * 60_000));
  }

  async inputMessage(value: unknown): Promise<void> {
    const input = record(value);
    if (this.ended || !this.active) throw new Error('Session is closed.');
    const tab = this.active;
    if (input.type === 'ack') {
      if (input.sequence !== undefined && input.seq !== undefined && input.sequence !== input.seq) throw new TypeError('Conflicting frame acknowledgement.');
      this.screencast.ack(integer(input.sequence ?? input.seq, 0, 0xffffffff));
      return;
    }
    this.touch();
    if (input.type === 'nav') {
      const action = choice(input.action, ['go', 'back', 'forward', 'reload']);
      if (action === 'go') await this.navigate(tab, text(input.url));
      else {
        const before = tab.refusals;
        try {
          if (action === 'reload') await this.navigate(tab, tab.page.url());
          else if (action === 'back') await tab.page.goBack({ waitUntil: 'domcontentloaded' });
          else await tab.page.goForward({ waitUntil: 'domcontentloaded' });
        } catch (error) { if (tab.refusals === before) throw error; }
      }
    } else if (input.type === 'tab') {
      const action = choice(input.action, ['new', 'close', 'activate']);
      if (action === 'new') {
        if (this.tabs.size >= 3) throw new TypeError('Tab limit reached.');
        const url = text(input.url ?? 'https://example.com/');
        try { await this.policy.check(url); }
        catch (error) { const refused = refusal(error, url); if (!refused) throw error; this.emit('message', refused); return; }
        const next = await this.attach(await this.context!.newPage());
        if (next) { await this.activate(next); await this.navigate(next, url); }
      } else {
        const selected = this.tabs.get(text(input.id));
        if (!selected) throw new TypeError('Unknown tab.');
        if (action === 'close') await selected.page.close();
        else await this.activate(selected);
      }
    } else if (input.type === 'viewport') {
      const size = viewport(input);
      for (const entry of this.tabs.values()) {
        await entry.page.setViewportSize({ width: size.width, height: size.height });
        await entry.cdp.send('Emulation.setDeviceMetricsOverride', { width: size.width, height: size.height, deviceScaleFactor: size.dpr, mobile: false });
      }
      this.settings!.viewport = size;
    } else await dispatchInput(tab.cdp, input);
    await this.publishState();
  }

  close(reason = 'stopped'): Promise<void> {
    if (this.closing) return this.closing;
    this.ended = true;
    this.cancelStartup();
    clearTimeout(this.idle);
    clearTimeout(this.hard);
    clearTimeout(this.scanTimer);
    this.emit('message', { type: 'closed', reason });
    this.closing = (async () => {
      this.screencast.disconnect();
      for (const socket of this.webSockets) socket.terminate();
      // A crashed renderer cannot answer stopScreencast; closing Chromium releases that command.
      const context = this.context;
      const operations = [this.screencast.detach(), context?.close(), this.starting] as const;
      const results = reason === 'fatal_error'
        ? await Promise.allSettled(operations.map((operation) => settleWithin(operation, CRASH_CLEANUP_TIMEOUT_MS)))
        : await Promise.allSettled(operations);
      const contextResult = results[1];
      if (reason === 'fatal_error' && context && (contextResult.status === 'rejected' || contextResult.value === CLEANUP_TIMEOUT)) {
        await settleWithin(context.browser()?.close(), CRASH_CLEANUP_TIMEOUT_MS);
      }
      // Startup can acquire a context after close begins; it must also be destroyed.
      if (this.context && this.context !== context) {
        const lateClose = this.context.close();
        if (reason === 'fatal_error') await settleWithin(lateClose, CRASH_CLEANUP_TIMEOUT_MS);
        else await lateClose;
      }
      await new Promise<void>((done) => this.networkBlocker ? this.networkBlocker.close(() => done()) : done());
      if (this.profilePath) await rm(this.profilePath, { recursive: true, force: true });
      this.tabs.clear();
      this.active = undefined;
      this.pairings.clear();
      this.emit('closed', reason);
      const failure = results.slice(0, 2).find((result) => result.status === 'rejected');
      if (failure?.status === 'rejected') throw failure.reason;
    })();
    return this.closing;
  }
}
