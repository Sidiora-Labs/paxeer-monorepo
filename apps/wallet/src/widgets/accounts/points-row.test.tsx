// @vitest-environment jsdom
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { NextRequest } from 'next/server';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { GET } from '@/app/api/points/balance/[address]/route';
import { LocaleProvider } from '@/providers/LocaleProvider';
import { preferencesRepository } from '@/platform/storage/repositories';
import { SUPPORTED_LOCALES, type Locale } from '@/lib/locale';
import { getPriorityMessages } from '@/lib/locale/priority-messages';
import type { ListedAccount } from '@/wallet/WalletProvider';
import { AccountDetails } from './AccountDetails';
import { accountEditPage } from './accountFacts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const first: ListedAccount = {
  id: 'local:first',
  mode: 'local',
  address: `0x${'a'.repeat(40)}`,
  name: 'Savings',
  secretId: 'first',
  kind: 'single-key',
  path: null,
  hidden: false,
  lastOfSecret: true,
};
const second: ListedAccount = {
  ...first,
  id: 'local:second',
  address: `0x${'b'.repeat(40)}`,
  name: 'Spending',
  secretId: 'second',
};
let selected: ListedAccount;
let active: ListedAccount;
let loading: boolean;
let isTop: boolean;
let root: Root;
let container: HTMLDivElement;
let mounted: boolean;

vi.mock('@/wallet/WalletProvider', () => ({
  useWallet: () => ({
    accounts: [first, second],
    activeAccount: active,
    status: loading ? 'loading' : 'ready',
    mode: active.mode,
    busy: false,
    identity: null,
  }),
}));
vi.mock('@/providers/WalletProvider', () => ({
  useWalletState: () => ({ ready: !loading, activeAccount: active }),
}));
vi.mock('@/widgets/lock', () => ({ useProof: () => vi.fn() }));
vi.mock('@/widgets/shell/useShell', () => ({
  useShell: () => ({
    pop: vi.fn(),
    toast: vi.fn(),
    openExplorer: vi.fn(),
    setDirty: vi.fn(),
  }),
  useFrameInfo: () => ({ route: { name: 'accounts', page: accountEditPage(selected) }, isTop }),
  useShellHeader: () => undefined,
}));

beforeEach(() => {
  selected = first;
  active = first;
  loading = false;
  isTop = true;
  mounted = false;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  preferencesRepository.update((current) => ({ ...current, language: 'en' }));
});

afterEach(async () => {
  if (mounted) await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  preferencesRepository.update((current) => ({ ...current, language: 'en' }));
});

async function render(locale: Locale = 'en') {
  preferencesRepository.update((current) => ({ ...current, language: locale }));
  await act(async () => {
    root.render(
      <LocaleProvider>
        <AccountDetails />
      </LocaleProvider>
    );
    mounted = true;
  });
}

function pointsRow(locale: Locale = 'en') {
  return Array.from(container.querySelectorAll('[data-read-row-title]')).find(
    (element) => element.textContent === getPriorityMessages(locale).points
  )?.closest('[data-ui="list-row"]');
}

function answer(body: unknown, status = 200) {
  const fetcher = vi.fn<typeof fetch>(async () => Response.json(body, { status }));
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
}

function pendingReads() {
  const reads: {
    url: string;
    signal: AbortSignal | null | undefined;
    resolve: (response: Response) => void;
  }[] = [];
  vi.stubGlobal('fetch', (input: Parameters<typeof fetch>[0], init?: RequestInit) =>
    new Promise<Response>((resolve) => {
      reads.push({ url: String(input), signal: init?.signal, resolve });
    })
  );
  return reads;
}

describe('account points through the points route', () => {
  const nativeFetch = globalThis.fetch;
  let server: Server;
  let origin: string;
  let upstreamStatus: number;
  let upstreamRequests: string[];
  let routeRequests: string[];
  let completedReads: Promise<Response>[];

  beforeAll(async () => {
    server = createServer((request, response) => {
      upstreamRequests.push(request.url!);
      response.writeHead(upstreamStatus, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ found: true, balance: { available: 1234.5, pending: 900 } }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  beforeEach(() => {
    upstreamStatus = 200;
    upstreamRequests = [];
    routeRequests = [];
    completedReads = [];
    vi.stubEnv('POINTS_API_ORIGIN', origin);
    vi.stubGlobal('fetch', (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      if (typeof input === 'string' && input.startsWith('/wallet/api/points/balance/')) {
        routeRequests.push(input);
        const address = input.split('/').filter(Boolean).at(-1)!;
        const read = GET(
          new NextRequest(new URL(input, origin), { ...init, signal: init?.signal ?? undefined }),
          { params: Promise.resolve({ address }) }
        );
        completedReads.push(read);
        return read;
      }
      return nativeFetch(input, init);
    });
  });

  afterEach(() => vi.unstubAllEnvs());

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
      server.closeAllConnections();
    });
  });

  async function openAccount() {
    await render();
    await act(async () => {
      await Promise.all(completedReads);
    });
    expect(routeRequests).toEqual([`/wallet/api/points/balance/${first.address}/`]);
    expect(container.textContent).toContain(first.address);
  }

  test('shows the available balance returned through the route', async () => {
    await openAccount();
    expect(upstreamRequests).toEqual([`/points/balance/${first.address}`]);
    expect(pointsRow()?.querySelector('[data-read-row-value]')?.textContent).toBe('1,234.5');
  });

  test('keeps the account usable without a row when the points service is unset', async () => {
    vi.stubEnv('POINTS_API_ORIGIN', undefined);
    await openAccount();
    expect(upstreamRequests).toEqual([]);
    expect(pointsRow()).toBeUndefined();
    expect(container.querySelector('input')?.value).toBe(first.name);
  });

  test('hides the row on service failure and reads again when the account page reopens', async () => {
    upstreamStatus = 503;
    await openAccount();
    expect(upstreamRequests).toEqual([`/points/balance/${first.address}`]);
    expect(pointsRow()).toBeUndefined();
    await act(async () => root.render(<LocaleProvider>{null}</LocaleProvider>));
    upstreamStatus = 200;
    routeRequests = [];
    completedReads = [];
    await openAccount();
    expect(upstreamRequests).toEqual([
      `/points/balance/${first.address}`,
      `/points/balance/${first.address}`,
    ]);
    expect(pointsRow()?.querySelector('[data-read-row-value]')?.textContent).toBe('1,234.5');
  });
});

test.each([0, 1234.5])('shows an answered points balance of %s on the account page', async (value) => {
  const fetcher = answer({ found: true, balance: { available: value, pending: 900 } });
  await render();
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(
    `/wallet/api/points/balance/${first.address}/`,
    expect.objectContaining({ cache: 'no-store', signal: expect.any(AbortSignal) })
  );
  const row = pointsRow();
  expect(row).toBeTruthy();
  expect(row?.querySelector('[data-read-row-value]')?.textContent).toBe(
    new Intl.NumberFormat('en').format(value)
  );
  expect(container.textContent).toContain(first.address);
});

test.each([
  ['unset', 503, { error: { code: 'points_service_not_configured' } }],
  ['failing', 502, { error: { code: 'UPSTREAM_UNAVAILABLE' } }],
  ['not found', 200, { found: false, balance: null }],
  ['invalid', 200, { balance: { available: 'unavailable' } }],
] as const)('hides the row when the service is %s', async (_name, status, body) => {
  const fetcher = answer(body, status);
  await render();
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(container.querySelector('[data-account-details]')).not.toBeNull();
  expect(container.textContent).toContain(first.address);
  expect(container.textContent).not.toContain('Points');
});

test('hides the row after a connection fails', async () => {
  const fetcher = vi.fn().mockRejectedValue(new TypeError('Connection failed'));
  vi.stubGlobal('fetch', fetcher);
  await render();
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(container.textContent).not.toContain('Points');
  expect(container.textContent).toContain(first.address);
});

test('hides the row until the service answers', async () => {
  const reads = pendingReads();
  await render();
  expect(reads).toHaveLength(1);
  expect(container.textContent).not.toContain('Points');
  await act(async () => reads[0].resolve(Response.json({ balance: '42' })));
  expect(pointsRow()?.querySelector('[data-read-row-value]')?.textContent).toBe('42');
});

test('reads the viewed account even when a different account is active', async () => {
  active = second;
  const fetcher = answer({ balance: 42 });
  await render();
  expect(fetcher.mock.calls[0][0]).toBe(`/wallet/api/points/balance/${first.address}/`);
  expect(container.textContent).toContain(first.address);
  expect(container.textContent).not.toContain(second.address);
  expect(pointsRow()).toBeTruthy();
});

test('removes the old balance as soon as the viewed account changes', async () => {
  const reads = pendingReads();
  await render();
  await act(async () => reads[0].resolve(Response.json({ balance: 42 })));
  expect(pointsRow()).toBeTruthy();
  selected = second;
  await render();
  expect(reads).toHaveLength(2);
  expect(reads[0].signal?.aborted).toBe(true);
  expect(reads[1].url).toBe(`/wallet/api/points/balance/${second.address}/`);
  expect(container.textContent).not.toContain('Points');
  await act(async () => reads[1].resolve(Response.json({ error: 'unavailable' }, { status: 503 })));
  expect(container.textContent).not.toContain('Points');
});

test('ignores a late response from the previous account', async () => {
  const reads = pendingReads();
  await render();
  selected = second;
  await render();
  await act(async () => reads[1].resolve(Response.json({ balance: 84 })));
  expect(pointsRow()?.querySelector('[data-read-row-value]')?.textContent).toBe('84');
  await act(async () => reads[0].resolve(Response.json({ balance: 42 })));
  expect(pointsRow()?.querySelector('[data-read-row-value]')?.textContent).toBe('84');
});

test('cancels the points request when the account page closes', async () => {
  const reads = pendingReads();
  await render();
  await act(async () => root.unmount());
  mounted = false;
  expect(reads[0].signal?.aborted).toBe(true);
  await act(async () => reads[0].resolve(Response.json({ balance: 42 })));
  expect(container.textContent).toBe('');
});

test('waits for the account to finish loading before reading points', async () => {
  loading = true;
  const fetcher = answer({ balance: 42 });
  await render();
  expect(fetcher).not.toHaveBeenCalled();
  expect(container.querySelector('[data-account-details-loading]')).not.toBeNull();
  loading = false;
  await render();
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(pointsRow()).toBeTruthy();
});

test('waits until the account page is visible before requesting points', async () => {
  isTop = false;
  const fetcher = answer({ balance: 42 });
  await render();
  expect(fetcher).not.toHaveBeenCalled();
  expect(pointsRow()).toBeUndefined();
  isTop = true;
  await render();
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(pointsRow()?.querySelector('[data-read-row-value]')?.textContent).toBe('42');
});

test('cancels a covered account page read and ignores its late answer', async () => {
  const reads = pendingReads();
  await render();
  isTop = false;
  await render();
  expect(reads).toHaveLength(1);
  expect(reads[0].signal?.aborted).toBe(true);
  isTop = true;
  await render();
  expect(reads).toHaveLength(2);
  await act(async () => reads[1].resolve(Response.json({ balance: 84 })));
  await act(async () => reads[0].resolve(Response.json({ balance: 42 })));
  expect(pointsRow()?.querySelector('[data-read-row-value]')?.textContent).toBe('84');
});

test('refreshes points when returning to the account page and hides a failed balance', async () => {
  const fetcher = answer({ balance: 42 });
  await render();
  expect(pointsRow()?.querySelector('[data-read-row-value]')?.textContent).toBe('42');
  isTop = false;
  await render();
  expect(pointsRow()).toBeUndefined();
  expect(fetcher).toHaveBeenCalledTimes(1);
  fetcher.mockResolvedValue(Response.json({ error: 'unavailable' }, { status: 503 }));
  isTop = true;
  await render();
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(pointsRow()).toBeUndefined();
  expect(container.querySelector('input')?.value).toBe(first.name);
});

const pointLabels: Record<Locale, string> = {
  en: 'Points',
  es: 'Puntos',
  fr: 'Points',
  de: 'Punkte',
  pt: 'Pontos',
  ar: '\u0627\u0644\u0646\u0642\u0627\u0637',
  it: 'Punti',
  hi: '\u0905\u0902\u0915',
  ja: '\u30dd\u30a4\u30f3\u30c8',
  ko: '\ud3ec\uc778\ud2b8',
};

const pointValues: Record<Locale, string> = {
  en: '1,234.5',
  es: '1234,5',
  fr: '1\u202f234,5',
  de: '1.234,5',
  pt: '1.234,5',
  ar: '\u0661\u066c\u0662\u0663\u0664\u066b\u0665',
  it: '1234,5',
  hi: '1,234.5',
  ja: '1,234.5',
  ko: '1,234.5',
};

test.each(SUPPORTED_LOCALES)('localizes the points label and balance in %s', async (locale) => {
  answer({ balance: 1234.5 });
  await render(locale);
  expect(getPriorityMessages(locale).points).toBe(pointLabels[locale]);
  const row = pointsRow(locale);
  expect(row).toBeTruthy();
  expect(row?.querySelector('[data-read-row-value]')?.textContent).toBe(pointValues[locale]);
});
