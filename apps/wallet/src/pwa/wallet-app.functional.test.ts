// @vitest-environment jsdom
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { act, createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { mount, type Mounted } from '@/account/test/render';
import { PWAProvider, usePWA } from '@/providers/PWAProvider';
import {
  InstallSheet,
  NotificationToggle,
  resetPromptQueue,
  UpdateToast,
} from '@/components/pwa/PWAComponents';
import { DesktopFooter } from '@/components/nav/DesktopFooter';
import { useToast } from '@/components/ui/use-toast';
import { surfaceTokens } from '@/theme/tokens';
import OfflinePage from '@/app/offline/page';
import { retryConnection } from '@/app/offline/RetryConnection';
import {
  currencyRatesRepository,
  preferencesRepository,
  pwaDismissalsRepository,
} from '@/platform/storage/repositories';
import { pushDeletionRepository } from '@/lib/push-deletions';
import { buildPwa, type PwaBuildResult } from './build';
import { compiledOfflineAssets } from '../../scripts/offline-precache.mjs';
import { retiredWorkerDestination } from '../../scripts/retired-workers.mjs';
import { OFFLINE_URL, offlineAssetUrls, PRECACHE_URLS } from './caching';
import {
  registerServiceWorker,
  type ContainerLike,
  type RegistrationLike,
  type WorkerLike,
} from './register';

vi.hoisted(() => {
  globalThis.Uint8Array = Object.getPrototypeOf(new TextEncoder().encode('')).constructor;
});

const appDir = path.resolve(__dirname, '../..');
const origin = 'https://wallet.example.test';
const absolute = (value: string) => new URL(value, origin).href;
let directory: string;
let built: PwaBuildResult;
let workerSource: string;
let assets: string[];
let offlineHtml: string;
const resources = new Map<string, Response>();

class CacheStorageDouble {
  readonly stores = new Map<string, Map<string, Response>>();
  async open(name: string) {
    if (!this.stores.has(name)) this.stores.set(name, new Map());
    const entries = this.stores.get(name)!;
    const key = (request: string | Request) =>
      absolute(typeof request === 'string' ? request : request.url);
    return {
      async match(request: string | Request) {
        return entries.get(key(request))?.clone();
      },
      async put(request: string | Request, response: Response) {
        entries.set(key(request), response.clone());
      },
      async delete(request: string | Request) {
        return entries.delete(key(request));
      },
      async keys() {
        return [...entries.keys()].map((url) => new Request(url));
      },
      async addAll(requests: Request[]) {
        const responses = await Promise.all(
          requests.map(async (request) => {
            const response = await fetch(request);
            if (!response.ok) throw new Error(`Asset is unavailable: ${request.url}`);
            return response;
          })
        );
        requests.forEach((request, index) => entries.set(key(request), responses[index].clone()));
      },
    };
  }
  async keys() {
    return [...this.stores.keys()];
  }
  async delete(name: string) {
    return this.stores.delete(name);
  }
}

type WorkerEvent = Record<string, unknown> & { waitUntil(promise: Promise<unknown>): void };
class WorkerRuntime {
  private readonly listeners = new Map<string, (event: WorkerEvent) => void>();
  readonly notifications: unknown[] = [];
  claims = 0;
  skipped = 0;
  removed = 0;
  constructor(
    readonly storage: CacheStorageDouble,
    source = workerSource,
    script = '/wallet/sw.js'
  ) {
    const scope = {
      location: new URL(script, origin),
      addEventListener: (type: string, callback: (event: WorkerEvent) => void) =>
        this.listeners.set(type, callback),
      skipWaiting: async () => {
        this.skipped++;
      },
      registration: {
        unregister: async () => {
          this.removed++;
          return true;
        },
        showNotification: async (title: string, options: NotificationOptions) => {
          this.notifications.push({ title, options });
        },
      },
      clients: {
        claim: async () => {
          this.claims++;
        },
        matchAll: async () => [],
      },
    };
    class WorkerRequest extends Request {
      constructor(input: string | Request, init?: RequestInit) {
        super(typeof input === 'string' ? absolute(input) : input, init);
      }
    }
    vm.runInNewContext(source, {
      self: scope,
      caches: storage,
      URL,
      Request: WorkerRequest,
      Response,
      fetch: (...args: Parameters<typeof fetch>) => fetch(...args),
    });
  }
  async dispatch(type: string, values: Record<string, unknown> = {}) {
    const listener = this.listeners.get(type);
    if (!listener) throw new Error(`Worker has no ${type} listener`);
    const promises: Promise<unknown>[] = [];
    let response: Promise<Response> | undefined;
    listener({
      ...values,
      waitUntil: (promise) => {
        promises.push(promise);
      },
      respondWith: (value: Promise<Response>) => {
        response = value;
      },
    });
    await Promise.all(promises);
    return response;
  }
}

class WorkerDouble extends EventTarget implements WorkerLike {
  state = 'activated';
  scriptURL = absolute('/wallet/sw.js');
  readonly messages: unknown[] = [];
  readonly pending: Promise<unknown>[] = [];
  constructor(readonly runtime: WorkerRuntime) {
    super();
  }
  postMessage(message: unknown) {
    this.messages.push(message);
    this.pending.push(
      this.runtime.dispatch('message', { data: message, source: { url: absolute('/wallet/') } })
    );
  }
  async flush() {
    await Promise.all(this.pending.splice(0));
  }
}
class RegistrationDouble extends EventTarget implements RegistrationLike {
  scope = absolute('/wallet/');
  installing: WorkerDouble | null = null;
  waiting: WorkerDouble | null = null;
  removed = 0;
  readonly pushManager = { getSubscription: async (): Promise<PushSubscription | null> => null };
  constructor(readonly active: WorkerDouble) {
    super();
  }
  async unregister() {
    this.removed++;
    return true;
  }
  async update() {}
}
class ContainerDouble extends EventTarget implements ContainerLike {
  readonly calls: { url: string; options: unknown }[] = [];
  readonly ready: Promise<RegistrationDouble>;
  controller: WorkerDouble;
  registrations: RegistrationDouble[];
  constructor(readonly registration: RegistrationDouble) {
    super();
    this.controller = registration.active;
    this.registrations = [registration];
    this.ready = Promise.resolve(registration);
  }
  async getRegistrations() {
    return this.registrations;
  }
  async getRegistration() {
    return this.registration;
  }
  async register(url: string, options: unknown) {
    this.calls.push({ url, options });
    return this.registration;
  }
}
class NotificationDouble {
  static permission: NotificationPermission = 'default';
  static answer: NotificationPermission = 'granted';
  static async requestPermission() {
    return (this.permission = this.answer);
  }
}

let container: ContainerDouble;
let storage: CacheStorageDouble;
let view: Mounted | null;

beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'wallet-assets-'));
  const staticDir = path.join(directory, 'compiled/static');
  await mkdir(staticDir, { recursive: true });
  for (const [file, content] of [
    ['offline.js', 'document.documentElement.dataset.offline = "ready";'],
    ['offline.css', '[data-view="offline"] { display: block; }'],
    ['font.woff2', 'font bytes'],
  ]) {
    await writeFile(path.join(staticDir, file), content);
  }
  const apiDir = path.join(staticDir, 'chunks/app/api/[...path]');
  await mkdir(apiDir, { recursive: true });
  await writeFile(path.join(apiDir, 'route.js'), '');
  assets = await compiledOfflineAssets(path.dirname(staticDir));
  offlineHtml =
    renderToStaticMarkup(createElement(OfflinePage)) +
    assets
      .map((asset) =>
        asset.endsWith('.css')
          ? `<link rel="stylesheet" href="${asset}">`
          : asset.endsWith('.js')
            ? `<script src="${asset}"></script>`
            : ''
      )
      .join('');
  built = await buildPwa({
    appDir,
    outDir: path.join(directory, 'worker'),
    env: {},
    precacheAssets: assets,
  });
  workerSource = await readFile(built.workerPath, 'utf8');
  for (const url of PRECACHE_URLS) {
    const body =
      url === OFFLINE_URL
        ? offlineHtml
        : url === '/wallet/'
          ? '<!doctype html><title>Wallet</title>'
          : await readFile(path.join(appDir, 'public', url.slice('/wallet/'.length)));
    resources.set(
      absolute(url),
      new Response(typeof body === 'string' ? body : Uint8Array.from(body))
    );
  }
  for (const asset of assets)
    resources.set(
      absolute(asset),
      new Response(
        Uint8Array.from(
          await readFile(path.join(directory, 'compiled', asset.replace('/wallet/_next/', '')))
        )
      )
    );
});
afterAll(async () => {
  if (directory) await rm(directory, { recursive: true, force: true });
});
beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  resetPromptQueue();
  document.documentElement.dataset.interface = 'desktop';
  document.documentElement.dataset.platform = 'ios';
  document.documentElement.dataset.input = 'keyboard';
  history.replaceState(
    { paxportLocation: { tab: 'wallet', stacks: { wallet: [] }, sheets: [] } },
    ''
  );
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubGlobal('matchMedia', (media: string) =>
    Object.assign(new EventTarget(), { media, matches: false })
  );
  vi.stubGlobal('PushManager', class {});
  vi.stubGlobal('Notification', NotificationDouble);
  NotificationDouble.permission = 'default';
  NotificationDouble.answer = 'granted';
  vi.stubGlobal('fetch', async (input: string | URL | Request) => {
    const url =
      typeof input === 'string' ? absolute(input) : input instanceof URL ? input.href : input.url;
    const resource = resources.get(url);
    if (!resource) throw new Error(`Unexpected network request: ${url}`);
    return resource.clone();
  });
  currencyRatesRepository.write({ base: 'USD', rates: { USD: 1 }, fetchedAt: Date.now() });
  storage = new CacheStorageDouble();
  container = new ContainerDouble(
    new RegistrationDouble(new WorkerDouble(new WorkerRuntime(storage)))
  );
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 Chrome/140.0 Safari/537.36');
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: container });
});
afterEach(async () => {
  await view?.unmount();
  view = null;
  resetPromptQueue();
  localStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
function Controls() {
  const pwa = usePWA();
  const { toasts } = useToast();
  return createElement(
    Fragment,
    null,
    createElement('output', {
      'data-permission': pwa.notificationPermission,
      'data-subscribed': String(pwa.isSubscribed),
    }),
    createElement(
      'button',
      { 'data-subscribe': '', onClick: () => void pwa.subscribePush() },
      'Enable notifications'
    ),
    createElement(NotificationToggle),
    createElement(InstallSheet),
    createElement(UpdateToast),
    createElement(DesktopFooter),
    createElement(
      'div',
      { 'data-toasts': '' },
      toasts.map((toast) => createElement('p', { key: toast.id }, toast.title))
    )
  );
}
async function mountProvider() {
  view = await mount(createElement(PWAProvider, null, createElement(Controls)));
  return view;
}
async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function ios_install_hint_opens_without_install_event_and_remembers_dismissal() {
  document.documentElement.dataset.interface = 'phone';
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'
  );
  await mountProvider();
  await advance(3000);
  const sheet = document.querySelector('[data-pwa-prompt="install"]');
  expect(sheet).not.toBeNull();
  expect(sheet!.textContent).toContain('Share');
  expect(sheet!.textContent).toContain('Add to Home Screen');
  const dismiss = [...sheet!.querySelectorAll('button')].find(
    (button) => button.textContent === 'Not now'
  );
  expect(dismiss).toBeDefined();
  await act(async () => {
    dismiss!.click();
  });
  await advance(1000);
  expect(document.querySelector('[data-pwa-prompt="install"]')).toBeNull();
  expect(pwaDismissalsRepository.read().installAt).not.toBeNull();
  await view!.unmount();
  view = null;
  await mountProvider();
  await advance(3200);
  expect(document.querySelector('[data-pwa-prompt="install"]')).toBeNull();
}

async function desktop_update_stays_in_footer_and_restart_activates_waiting_worker() {
  const waiting = new WorkerDouble(new WorkerRuntime(storage));
  waiting.state = 'installed';
  container.registration.waiting = waiting;
  await mountProvider();
  const restart = document.querySelector<HTMLButtonElement>(
    '[data-desktop-footer="full"] [data-pwa-update] button'
  );
  expect(restart?.textContent).toBe('Restart');
  expect(restart?.className).toContain('dense:h-control-sm');
  expect(Number.parseFloat(surfaceTokens['--size-control-sm']) * 16).toBe(32);
  restart!.focus();
  expect(document.activeElement).toBe(restart);
  await advance(2200);
  expect(document.querySelector('[data-pwa-update] button')).toBe(restart);
  expect(document.querySelector('[data-pwa-update]')?.textContent).toContain('Update ready');
  expect(document.querySelector('[data-toasts]')?.textContent).not.toContain('Update ready');
  await act(async () => {
    restart!.click();
    await waiting.flush();
  });
  expect(waiting.messages).toEqual([{ type: 'SKIP_WAITING' }]);
  expect(waiting.runtime.skipped).toBe(1);
  await waiting.runtime.dispatch('install');
  await waiting.runtime.dispatch('activate');
  expect(await storage.keys()).toContain(built.cacheNames.shell);
  expect(waiting.runtime.claims).toBe(1);
  await view!.unmount();
  view = null;
  container.registration.waiting = null;
  await mountProvider();
  expect(document.querySelector('[data-pwa-update]')).toBeNull();
}

async function offline_assets_are_precached_and_retry_preserves_the_requested_deep_link() {
  expect(assets).not.toContain('/wallet/_next/static/chunks/app/api/[...path]/route.js');
  expect(assets).toHaveLength(3);
  expect(offlineAssetUrls(offlineHtml, origin).length).toBeGreaterThan(1);
  for (const asset of offlineAssetUrls(offlineHtml, origin))
    expect(built.precache).toContain(asset);
  const runtime = new WorkerRuntime(storage);
  await runtime.dispatch('install');
  const cache = await storage.open(built.cacheNames.shell);
  const cached = (await cache.keys()).map((request) => new URL(request.url).pathname);
  for (const asset of built.precache) expect(cached).toContain(asset);
  await runtime.dispatch('activate');
  expect(runtime.claims).toBe(1);
  for (const width of [390, 1280]) {
    document.documentElement.dataset.interface = width < 768 ? 'phone' : 'desktop';
    const requested = absolute('/wallet/surfaces/bridge/?asset=PAX');
    const response = await runtime.dispatch('fetch', {
      request: { url: requested, method: 'GET', mode: 'navigate' },
    });
    expect(await response!.text()).toBe(offlineHtml);
    view = await mount(createElement(OfflinePage));
    const page = view.query('[data-view="offline"]');
    expect(page).not.toBeNull();
    expect(page!.className).toContain('desktop:flex');
    expect(view.container.textContent).toContain('Try again');
    const location = { pathname: new URL(requested).pathname, assign: vi.fn(), reload: vi.fn() };
    retryConnection(location);
    expect(location.reload).toHaveBeenCalledOnce();
    expect(location.assign).not.toHaveBeenCalled();
    location.pathname = OFFLINE_URL;
    retryConnection(location);
    expect(location.assign).toHaveBeenCalledWith('/wallet/');
    await view.unmount();
    view = null;
  }
}

async function push_denial_null_and_thrown_setup_keep_the_switch_off_and_show_their_message() {
  for (const scenario of ['denied', 'null', 'thrown']) {
    NotificationDouble.permission = 'default';
    NotificationDouble.answer = scenario === 'denied' ? 'denied' : 'granted';
    await mountProvider();
    if (scenario === 'thrown')
      localStorage.setItem(pushDeletionRepository.registration.key, 'invalid');
    await view!.click('[data-subscribe]');
    expect(view!.query('[data-subscribed]')?.getAttribute('data-subscribed')).toBe('false');
    if (scenario === 'denied') {
      expect(view!.container.textContent).toContain(
        'Notifications are blocked in your browser settings'
      );
      expect(view!.query('[data-permission]')?.getAttribute('data-permission')).toBe('denied');
    } else {
      expect(view!.text('[data-toasts]')).toContain('Could not turn on notifications');
      expect(view!.container.textContent).toContain('Enable notifications');
    }
    await view!.unmount();
    view = null;
    localStorage.clear();
  }
}

async function real_worker_registration_removes_foreign_scopes_and_keeps_the_wallet_worker() {
  const foreign = new RegistrationDouble(new WorkerDouble(new WorkerRuntime(storage)));
  foreign.scope = absolute('/');
  foreign.active.scriptURL = absolute('/previous-wallet.js');
  container.registrations.unshift(foreign);
  const handle = await registerServiceWorker(container, {
    onUpdateReady: () => {},
    reload: () => {},
  });
  try {
    expect(foreign.removed).toBe(1);
    expect(container.registration.removed).toBe(0);
    expect(container.calls).toEqual([
      { url: '/wallet/sw.js', options: { scope: '/wallet/', updateViaCache: 'none' } },
    ]);
    expect(container.registration.scope).toBe(absolute('/wallet/'));
    expect(container.registration.active.scriptURL).toBe(absolute('/wallet/sw.js'));
  } finally {
    handle?.dispose();
  }
}

async function retired_worker_unregisters_itself_and_clears_only_its_caches() {
  expect(retiredWorkerDestination({ NODE_ENV: 'production' })).toBe(
    'http://127.0.0.1:3000/wallet/retire-worker.js'
  );
  expect(retiredWorkerDestination({ NODE_ENV: 'production', PORT: '3100' })).toBe(
    'http://127.0.0.1:3100/wallet/retire-worker.js'
  );
  expect(
    retiredWorkerDestination({
      NODE_ENV: 'production',
      NEXT_PUBLIC_AUTH_REDIRECT_URL: `${origin}/wallet/auth/callback/`,
    })
  ).toBe(`${origin}/wallet/retire-worker.js`);
  expect(() =>
    retiredWorkerDestination({
      NODE_ENV: 'production',
      NEXT_PUBLIC_AUTH_REDIRECT_URL: 'javascript:alert(1)',
    })
  ).toThrow('The wallet redirect address is invalid');
  for (const name of ['progressier-assets', 'paxeer-wallet-shell-current', 'another-app']) {
    const cache = await storage.open(name);
    await cache.put('/cache-entry', new Response('Cached application asset'));
  }
  const runtime = new WorkerRuntime(
    storage,
    await readFile(path.join(appDir, 'public/retire-worker.js'), 'utf8'),
    '/progressier.js'
  );
  await runtime.dispatch('install');
  expect(runtime.skipped).toBe(1);
  await runtime.dispatch('activate');
  expect(runtime.removed).toBe(1);
  expect((await storage.keys()).sort()).toEqual(['another-app', 'paxeer-wallet-shell-current']);
}

async function provider_synchronizes_changed_categories_to_durable_worker_preferences() {
  await mountProvider();
  await container.controller.flush();
  await act(async () => {
    preferencesRepository.update((current) => ({
      ...current,
      notifications: { ...current.notifications, tx_received: false, news: false },
    }));
    document.dispatchEvent(new Event('change', { bubbles: true }));
    await container.controller.flush();
  });
  const cache = await storage.open('paxeer-notification-preferences-v1');
  expect(await (await cache.match('/wallet/__notification-preferences'))!.json()).toMatchObject({
    tx_received: false,
    news: false,
    security: true,
  });
  await view!.unmount();
  view = null;
  const restarted = new WorkerDouble(new WorkerRuntime(storage));
  container = new ContainerDouble(new RegistrationDouble(restarted));
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: container });
  await mountProvider();
  await restarted.flush();
  expect(await (await cache.match('/wallet/__notification-preferences'))!.json()).toMatchObject({
    tx_received: false,
    news: false,
    security: true,
  });
  await restarted.runtime.dispatch('push', {
    data: { json: () => ({ category: 'news', title: 'Wallet news' }) },
  });
  expect(restarted.runtime.notifications).toEqual([]);
  await restarted.runtime.dispatch('push', {
    data: { json: () => ({ category: 'security', title: 'Wallet security' }) },
  });
  expect(restarted.runtime.notifications).toHaveLength(1);
}

for (const check of [
  ios_install_hint_opens_without_install_event_and_remembers_dismissal,
  desktop_update_stays_in_footer_and_restart_activates_waiting_worker,
  offline_assets_are_precached_and_retry_preserves_the_requested_deep_link,
  push_denial_null_and_thrown_setup_keep_the_switch_off_and_show_their_message,
  real_worker_registration_removes_foreign_scopes_and_keeps_the_wallet_worker,
  retired_worker_unregisters_itself_and_clears_only_its_caches,
  provider_synchronizes_changed_categories_to_durable_worker_preferences,
])
  test(check.name, check);
