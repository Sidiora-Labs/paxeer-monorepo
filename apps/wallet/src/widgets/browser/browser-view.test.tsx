// @vitest-environment jsdom
import { act, useContext, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { type BrowserSocket, type BrowserState } from '@sidioralabs/paxeer-wallet-core/browser';
import { LocaleProvider } from '@/providers/LocaleProvider';
import { SUPPORTED_LOCALES } from '@/lib/locale';
import { BROWSER_MESSAGES } from '@/lib/locale/browser-messages';
import { DiscoverSearch } from '@/widgets/discover/DiscoverSearch';
import type { DiscoverTokens } from '@/widgets/discover/discoverTokens';
import { BrowserWidget } from './BrowserWidget';
import { browserAddress, registrableDomain } from './BrowserChrome';
import { BROWSER_IDLE_MS } from './useBrowserSession';
import { ApprovalHost } from '@/wallet/approval/ApprovalHost';
import { ConnectApprovalContext, ConnectRuntimeContext } from '@/wallet/connect/useConnect';
import { createConnectRuntime, type ConnectApprovalPort, type ConnectClient, type ConnectEvent, type ConnectRuntime, type ConnectWallet } from '@/wallet/connect/runtime';

vi.mock('@/wallet/WalletProvider', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/wallet/WalletProvider')>(),
  useWallet: () => wallet,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

class Socket implements BrowserSocket {
  binaryType: BinaryType = 'arraybuffer';
  readyState = 0;
  onopen: WebSocket['onopen'] = null;
  onmessage: WebSocket['onmessage'] = null;
  onerror: WebSocket['onerror'] = null;
  onclose: WebSocket['onclose'] = null;
  sent: Array<Record<string, unknown>> = [];
  send = (data: string | ArrayBufferLike | Blob | ArrayBufferView) => { this.sent.push(JSON.parse(String(data))); };
  close = vi.fn(() => { this.readyState = 3; });
  open() { this.readyState = 1; this.onopen?.call(this as unknown as WebSocket, new Event('open')); }
  message(data: unknown) {
    this.onmessage?.call(this as unknown as WebSocket, new MessageEvent('message', {
      data: data instanceof ArrayBuffer ? data : JSON.stringify(data),
    }));
  }
}

let root: Root;
let container: HTMLDivElement;
let socket: Socket;
let runtime: ConnectRuntime;
let wallet: ConnectWallet;
let broker: ConnectClient;
let receive: (event: ConnectEvent) => void;
let approval: ConnectApprovalPort;
let requests: Array<{ url: string; method: string; body: unknown; authorization: string | null }>;
let response: (() => Promise<Response>) | null;
let draw: ReturnType<typeof vi.fn>;
let bitmapClose: ReturnType<typeof vi.fn>;
let initialAddress: string | undefined;
const account = { id: 'account-one', name: 'Daily wallet', address: '0x1111111111111111111111111111111111111111' };
const otherAccount = { id: 'account-two', name: 'Second wallet', address: '0x2222222222222222222222222222222222222222' };

function ApprovalBridge() {
  const port = useContext(ConnectApprovalContext)!;
  useLayoutEffect(() => { approval = port; }, [port]);
  return null;
}

const page: BrowserState = {
  type: 'state', url: 'https://login.example.co.uk/page', origin: 'https://login.example.co.uk',
  title: 'Example', secure: true, loading: false, can_back: true, can_forward: true,
  tabs: [{ id: 'one', title: 'Example', origin: 'https://login.example.co.uk' },
    { id: 'two', title: 'Other', origin: 'https://other.example' }], active_tab: 'one',
};

beforeEach(async () => {
  localStorage.clear();
  vi.stubEnv('NEXT_PUBLIC_PAXEER_BROWSER_API', 'https://browser.example');
  response = null;
  initialAddress = undefined;
  requests = [];
  socket = new Socket();
  draw = vi.fn();
  bitmapClose = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: draw, clearRect: vi.fn() } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ x: 0, y: 0, left: 0, top: 0, width: 390, height: 640, right: 390, bottom: 640, toJSON: () => ({}) });
  const fetcher: typeof fetch = async (input, init) => {
    requests.push({ url: String(input), method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : null,
      authorization: new Headers(init?.headers).get('authorization') });
    if (init?.method === 'DELETE') return new Response(null, { status: 204 });
    if (response) return response();
    return Response.json({ session_id: 'session-one', ticket: 'single-use-ticket',
      stream_url: 'wss://browser.example/v1/browser/sessions/session-one/stream',
      expires_at: new Date(Date.now() + 60 * 60_000).toISOString() });
  };
  vi.stubGlobal('fetch', fetcher);
  vi.stubGlobal('WebSocket', class { constructor() { return socket; } });
  vi.stubGlobal('createImageBitmap', async () => ({ width: 780, height: 1280, close: bitmapClose }));
  wallet = { accounts: [account, otherAccount], activeAccount: account, status: 'ready', chainId: 125,
    signMessage: vi.fn(), signTypedData: vi.fn(), sendTransaction: vi.fn() };
  let activeAddress: string | null = null;
  const signedIn = new Set<string>();
  broker = {
    setActiveAccount: vi.fn(async (address) => { activeAddress = address; }),
    get activeAccount() { return activeAddress; },
    signIn: vi.fn(async (address = activeAddress ?? '') => {
      signedIn.add(address);
      return { token: `token-${address}`, address,
        expires_at: new Date(Date.now() + 12 * 60 * 60_000).toISOString() };
    }),
    signedInAccounts: () => [...signedIn],
    token: (address = activeAddress ?? '') => `token-${address}`,
    subscribe: vi.fn((listener, settings) => {
      receive = listener;
      let finish!: () => void;
      const done = new Promise<void>((resolve) => { finish = resolve; });
      settings?.signal?.addEventListener('abort', () => finish(), { once: true });
      return { lastEventId: undefined, done, close: () => finish() };
    }),
    pair: vi.fn(), approve: vi.fn(), reject: vi.fn(), respond: vi.fn(),
    sessions: vi.fn(async () => []), revoke: vi.fn(), revokeAll: vi.fn(),
    close: vi.fn(async () => { activeAddress = null; signedIn.clear(); }),
  };
  runtime = createConnectRuntime({ baseUrl: 'https://broker.example', createClient: () => broker,
    approval: { ask: (...args) => approval.ask(...args), execute: (request, action) => approval.execute(request, action) } });
  runtime.update(wallet);
  runtime.start();
  await Promise.resolve();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  runtime.stop();
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

async function render(visible = true) {
  await act(async () => root.render(<LocaleProvider><ApprovalHost>{() => <>
    <ApprovalBridge />
    <ConnectRuntimeContext.Provider value={runtime}>
      <BrowserWidget initialAddress={initialAddress} visible={visible} />
    </ConnectRuntimeContext.Provider>
  </>}</ApprovalHost></LocaleProvider>));
}
function button(name: string) {
  const found = [...container.querySelectorAll('button')].find((item) => item.getAttribute('aria-label') === name || item.textContent === name);
  if (!found) throw new Error(`Missing button: ${name}`);
  return found;
}
async function click(name: string) { await act(async () => button(name).click()); }
async function type(label: string, value: string) {
  const input = container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function start() {
  await render();
  await type('Website address', 'https://example.com');
  await click('Go');
  await act(async () => { socket.open(); socket.message(page); });
}
async function message(value: unknown) { await act(async () => socket.message(value)); }
async function proposal(originStatus: 'verified' | 'unverified' = 'verified') {
  await act(async () => receive({ id: 'event-one', account: account.address, type: 'proposal', data: {
    id: 'proposal-one', pairing_id: 'pairing-one', peer: { name: 'Example dApp', url: page.origin, icons: [] },
    origin: page.origin, origin_status: originStatus, risk: [], chain_id: 125, methods: ['personal_sign'],
    chains: ['eip155:125'], events: ['accountsChanged', 'chainChanged'],
    expires_at: new Date(Date.now() + 300_000).toISOString(),
  } }));
}
function approvalRow(label: string) {
  const term = [...document.querySelectorAll('dialog dt')].find((item) => item.textContent === label);
  expect(term).toBeDefined();
  return term!.nextElementSibling!.textContent;
}
async function rejectApproval() {
  const reject = document.querySelector<HTMLButtonElement>('[data-dapp-reject]')!;
  expect(reject).not.toBeNull();
  await act(async () => reject.click());
}

test('starts with the real browser client, draws and acknowledges frames, and displays only the reported origin', async () => {
  await start();
  expect(requests[0]).toMatchObject({ method: 'POST', authorization: `Bearer token-${account.address}`,
    body: { url: 'https://example.com/', viewport: { width: 390, height: 640, dpr: 1 } } });
  expect(container.querySelector('strong')?.textContent).toBe('example.co.uk');
  expect(container.querySelector('[aria-label="Page origin"]')?.textContent).toBe(page.origin);
  const bytes = new Uint8Array([1, 0, 0, 0, 7, 0xff, 0xd8, 0xff, 0]);
  await message(bytes.buffer);
  expect(draw).toHaveBeenCalledOnce();
  expect(bitmapClose).toHaveBeenCalledOnce();
  expect(socket.sent).toContainEqual({ type: 'ack', seq: 7 });
  expect(container.querySelector('canvas')?.width).toBe(780);
  await type('Website address', 'https://different.example');
  expect(container.querySelector('[aria-label="Page origin"]')?.textContent).toBe(page.origin);
  await message({ ...page, origin: 'https://xn--bcher-kva.example', url: 'https://xn--bcher-kva.example' });
  expect(container.querySelector('strong')?.textContent).toBe('xn--bcher-kva.example');
});

test('opens the handed address once after the canvas is mounted', async () => {
  initialAddress = 'https://example.com/start';
  await render();
  expect(requests.filter((request) => request.method === 'POST')).toHaveLength(1);
  expect(requests[0].body).toMatchObject({ url: initialAddress });
  await render();
  expect(requests.filter((request) => request.method === 'POST')).toHaveLength(1);
});

test('starts and navigates to hostname addresses with ports', async () => {
  await render();
  await type('Website address', 'example.com:8443/path');
  await click('Go');
  expect(requests[0].body).toMatchObject({ url: 'https://example.com:8443/path' });
  await act(async () => { socket.open(); socket.message(page); });
  await type('Website address', 'next.example:9443/other');
  await click('Go');
  expect(socket.sent.at(-1)).toEqual({ type: 'nav', action: 'go', url: 'https://next.example:9443/other' });
  expect(container.querySelector('[aria-label="Page origin"]')?.textContent).toBe(page.origin);
});

test('navigation and tab controls encode commands and enforce the three-tab limit', async () => {
  await start();
  await click('Back'); await click('Forward'); await click('Reload'); await click('New tab');
  await click('Other'); await click('Close tab: Other');
  await type('Website address', 'next.example/path'); await click('Go');
  expect(socket.sent).toEqual(expect.arrayContaining([
    { type: 'nav', action: 'back' }, { type: 'nav', action: 'forward' }, { type: 'nav', action: 'reload' },
    { type: 'tab', action: 'new' }, { type: 'tab', action: 'activate', id: 'two' }, { type: 'tab', action: 'close', id: 'two' },
    { type: 'nav', action: 'go', url: 'https://next.example/path' },
  ]));
  await message({ ...page, tabs: [...page.tabs, { id: 'three', title: 'Third', origin: 'https://third.example' }] });
  expect(button('New tab').disabled).toBe(true);
});

test('relays desktop keys, pointer and wheel input, phone touch and text, and pauses for approvals', async () => {
  await start();
  const canvas = container.querySelector('canvas')!;
  const pointer = (kind: string, pointerType: string, buttons: number) => {
    const event = new MouseEvent(kind, { bubbles: true, cancelable: true, clientX: 39, clientY: 64, button: 0, buttons });
    Object.defineProperties(event, { pointerType: { value: pointerType }, pointerId: { value: 1 }, pressure: { value: 0.5 } });
    canvas.dispatchEvent(event);
  };
  await act(async () => {
    pointer('pointerdown', 'mouse', 1); pointer('pointerup', 'mouse', 0);
    pointer('pointerdown', 'touch', 1); pointer('pointerup', 'touch', 0);
    canvas.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'a', code: 'KeyA' }));
    canvas.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'a', code: 'KeyA' }));
    canvas.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 10 }));
  });
  await type('Type on the page', 'こんにちは'); await click('Send text');
  expect(socket.sent).toEqual(expect.arrayContaining([
    expect.objectContaining({ type: 'pointer', action: 'down', x: 39, y: 64 }),
    expect.objectContaining({ type: 'touch', action: 'start', points: [{ id: 1, x: 39, y: 64, force: 0.5 }] }),
    expect.objectContaining({ type: 'touch', action: 'end', points: [] }),
    expect.objectContaining({ type: 'key', key: 'a', action: 'down' }),
    expect.objectContaining({ type: 'wheel', deltaY: 10 }), { type: 'text', text: 'こんにちは' },
  ]));
  await proposal();
  const count = socket.sent.length;
  await act(async () => {
    pointer('pointerdown', 'touch', 1);
    canvas.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }));
    canvas.dispatchEvent(new WheelEvent('wheel', { bubbles: true, deltaY: 10 }));
  });
  await click('Reload');
  expect(socket.sent).toHaveLength(count);
  expect(container.textContent).toContain(BROWSER_MESSAGES.en.paused);
  await rejectApproval(); await click('Reload');
  expect(socket.sent.at(-1)).toEqual({ type: 'nav', action: 'reload' });
});

test('a detected pairing shows the verified broker proposal in the approval host and pauses input', async () => {
  await start();
  await message({ type: 'pairing', origin: page.origin });
  expect(requests).toHaveLength(1);
  expect(broker.pair).not.toHaveBeenCalled();
  expect(container.textContent).toContain(BROWSER_MESSAGES.en.pairing);
  await proposal();
  expect(approvalRow('Origin')).toBe(page.origin);
  expect(approvalRow('Origin status')).toBe('Verified by browser');
  expect(button('Reload').disabled).toBe(true);
  expect(container.textContent).toContain(BROWSER_MESSAGES.en.paused);
  await rejectApproval();
  expect(broker.reject).toHaveBeenCalledWith('proposal-one', undefined, account.address);
  expect(button('Reload').disabled).toBe(false);
  expect(socket.close).not.toHaveBeenCalled();
});

test('a pairing notification does not upgrade the broker origin status', async () => {
  await start();
  await message({ type: 'pairing', origin: page.origin });
  await proposal('unverified');
  expect(approvalRow('Origin status')).toBe('Unverified');
});

test('an account switch destroys the previous session with its own token', async () => {
  await start();
  await act(async () => {
    wallet = { ...wallet, activeAccount: otherAccount };
    runtime.update(wallet);
  });
  expect(socket.close).toHaveBeenCalledOnce();
  expect(requests.at(-1)).toMatchObject({ method: 'DELETE', authorization: `Bearer token-${account.address}` });
  expect(container.textContent).toContain(BROWSER_MESSAGES.en.closed);
  socket = new Socket();
  await type('Website address', 'https://other.example'); await click('Go');
  expect(requests.at(-1)).toMatchObject({ method: 'POST', authorization: `Bearer token-${otherAccount.address}` });
});

test('locking the wallet closes its browser session and disables starting another', async () => {
  await start();
  await act(async () => {
    wallet = { ...wallet, status: 'locked' };
    runtime.update(wallet);
  });
  expect(socket.close).toHaveBeenCalledOnce();
  expect(requests.at(-1)?.method).toBe('DELETE');
  expect(button('Go').disabled).toBe(true);
});

test.each(['configuration', 'token'] as const)('browser is unavailable without %s', async (missing) => {
  if (missing === 'configuration') vi.stubEnv('NEXT_PUBLIC_PAXEER_BROWSER_API', '');
  else runtime.stop();
  await render();
  expect(container.textContent).toContain(BROWSER_MESSAGES.en.unavailable);
  expect(button('Go').disabled).toBe(true);
  expect(requests).toHaveLength(0);
});

test.each(['not_https', 'private_address', 'unresolvable'] as const)('shows the core client start refusal: %s', async (reason) => {
  response = async () => Response.json({ error: 'address_refused', reason }, { status: 422 });
  await render(); await type('Website address', 'https://private.example'); await click('Go');
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(BROWSER_MESSAGES.en[reason]);
  expect(socket.readyState).toBe(0);
});

test('a refused navigation keeps the reported origin and page; invalid schemes never reach the stream', async () => {
  await start();
  await message({ type: 'refused', url: 'https://private.example', reason: 'private_address' });
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(BROWSER_MESSAGES.en.private_address);
  expect(container.querySelector('[aria-label="Page origin"]')?.textContent).toBe(page.origin);
  await type('Website address', 'http://example.com'); await click('Go');
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(BROWSER_MESSAGES.en.invalidAddress);
  expect(socket.sent.some((item) => item.url === 'http://example.com')).toBe(false);
});

test.each(['button', 'leave', 'unmount', 'server'] as const)('destroys the session on %s close', async (kind) => {
  await start();
  if (kind === 'button') await click('Close browser');
  if (kind === 'leave') await render(false);
  if (kind === 'unmount') await act(async () => root.render(null));
  if (kind === 'server') await message({ type: 'closed', reason: 'idle' });
  expect(socket.close).toHaveBeenCalledOnce();
  expect(requests.filter((request) => request.method === 'DELETE')).toHaveLength(1);
  if (kind !== 'unmount') expect(container.textContent).toContain(BROWSER_MESSAGES.en.closed);
});

test('idle closure is based on user input, not incoming state or frames', async () => {
  vi.useFakeTimers();
  await start();
  await act(async () => { vi.advanceTimersByTime(BROWSER_IDLE_MS - 1_000); socket.message(page); });
  expect(socket.close).not.toHaveBeenCalled();
  await act(async () => { vi.advanceTimersByTime(1_000); });
  expect(socket.close).toHaveBeenCalledOnce();
  expect(requests.at(-1)?.method).toBe('DELETE');
});

test('leaving during creation deletes the late session without opening a stream', async () => {
  let release!: (response: Response) => void;
  response = () => new Promise((resolve) => { release = resolve; });
  await render(); await type('Website address', 'https://example.com'); await click('Go');
  await render(false);
  await act(async () => release(Response.json({ session_id: 'late', ticket: 'late-ticket',
    stream_url: 'wss://browser.example/v1/browser/sessions/late/stream', expires_at: new Date(Date.now() + 60_000).toISOString() })));
  expect(requests.at(-1)).toMatchObject({ method: 'DELETE', url: 'https://browser.example/v1/browser/sessions/late' });
  expect(socket.readyState).toBe(0);
});

test.each([
  ['https://example.com/path', 'https://example.com/path'],
  ['example.com:8443/path', 'https://example.com:8443/path'],
])('Discover opens %s in the Browser action', async (query, address) => {
  const open = vi.fn();
  const list: DiscoverTokens = { rows: [], status: 'empty', source: null, stale: false, updatedAt: null, fetching: false, refetch: vi.fn() };
  await act(async () => root.render(<LocaleProvider><DiscoverSearch query={query} onQuery={vi.fn()} pool={[list]} trending={list}
    online onOpenRow={vi.fn()} onOpenApp={vi.fn()} onOpenName={vi.fn()} onOpenBrowser={open} /></LocaleProvider>));
  const row = [...container.querySelectorAll('button')].find((item) => item.textContent?.includes('Open in Browser'))!;
  await act(async () => row.click());
  expect(open).toHaveBeenCalledWith(address);
});

test.each([
  ['example.com:8443/path', 'https://example.com:8443/path'],
  ['example.com:8443', 'https://example.com:8443/'],
  ['example.com:8443?query=value', 'https://example.com:8443/?query=value'],
  ['example.com:8443#section', 'https://example.com:8443/#section'],
  [' example.com:443/path ', 'https://example.com/path'],
  ['https://example.com:8443/path', 'https://example.com:8443/path'],
])('normalizes the HTTPS address %s', (value, expected) => {
  expect(browserAddress(value)).toBe(expected);
});

test.each([
  'example.com:65536/path',
  'example.com:invalid/path',
  'http://example.com:8443/path',
  'ftp://example.com:8443/path',
  'https://user:password@example.com:8443/path',
  'user:password@example.com:8443/path',
  'javascript:alert(1)',
  'javascript:123',
  'data:text/html,example.com',
])('refuses the invalid or non-HTTPS address %s', (value) => {
  expect(browserAddress(value)).toBeNull();
});

test('all ten catalogues have every browser message and registrable domains use public and private suffix rules', () => {
  expect(Object.keys(BROWSER_MESSAGES).sort()).toEqual([...SUPPORTED_LOCALES].sort());
  for (const locale of SUPPORTED_LOCALES) {
    expect(Object.keys(BROWSER_MESSAGES[locale])).toEqual(Object.keys(BROWSER_MESSAGES.en));
    expect(Object.values(BROWSER_MESSAGES[locale]).every((value) => value.trim().length > 0)).toBe(true);
  }
  expect(registrableDomain('login.example.co.uk')).toBe('example.co.uk');
  expect(registrableDomain('login.wallet.github.io')).toBe('wallet.github.io');
  expect(registrableDomain('www.city.kawasaki.jp')).toBe('city.kawasaki.jp');
  expect(registrableDomain('a.b.ck')).toBe('a.b.ck');
  expect(registrableDomain('x.www.ck')).toBe('www.ck');
  expect(browserAddress('example.com')).toBe('https://example.com/');
  expect(browserAddress('https://user:password@example.com')).toBeNull();
  expect(browserAddress('javascript:alert(1)')).toBeNull();
});
