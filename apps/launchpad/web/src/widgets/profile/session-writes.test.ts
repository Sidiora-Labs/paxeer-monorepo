import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { toast } from 'sonner';
import { accountEpoch, clearAccountSession, installAccountSession, patchProfile, putWatch, deleteWatch, saveExtendedProfile, savePreferences } from './account-transport';
import { mutateWatch, watchState } from './watchlist-state';

vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));
vi.mock('@/core/sdk-config', () => ({ gatewayUrl: (path: string) => path }));
const wallet = '0x' + '1'.repeat(40);
const pool = '0x' + '2'.repeat(40);
const csrf = 'a'.repeat(64);
const signMessage = vi.fn();
const request = vi.fn<typeof fetch>();
beforeEach(() => {
  vi.stubGlobal('document', { cookie: '__Host-kindle_csrf=' + csrf });
  vi.stubGlobal('navigator', { onLine: true });
  vi.stubGlobal('fetch', request);
  request.mockImplementation(async () => Response.json({}));
  const expires = new Date(Date.now() + 3600000).toISOString();
  installAccountSession({ sessionId: crypto.randomUUID(), wallet, deviceLabel: 'test', accessExpiresAt: expires, refreshExpiresAt: expires, scopes: ['account'], revokedAt: null }, 'access', accountEpoch(), { signMessage });
});
afterEach(() => {
  clearAccountSession(false);
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('stars, removes and patches preferences and both profiles with no wallet request', async () => {
  await putWatch(pool);
  await deleteWatch(pool);
  await savePreferences({ expectedRevision: '0', locale: 'fr' });
  await patchProfile(wallet, { expectedRevision: '0', displayName: 'Alice' });
  await saveExtendedProfile(wallet, { expectedRevision: '1', displayName: 'Alice' });
  expect(signMessage).not.toHaveBeenCalled();
  expect(request.mock.calls.map(([, init]) => init?.method)).toEqual(['PUT', 'DELETE', 'PATCH', 'PATCH', 'PATCH']);
  for (const [, init] of request.mock.calls) {
    const headers = new Headers(init?.headers);
    expect(headers.get('Authorization')).toBe('Bearer access');
    expect(headers.get('X-CSRF-Token')).toBe(csrf);
    expect(headers.has('X-Kindle-Operation')).toBe(false);
  }
});

it('shows each press synchronously and serializes the second write once', async () => {
  let finish!: (response: Response) => void;
  request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const adding = mutateWatch(pool, true);
  expect(watchState().list).toEqual([pool]);
  void mutateWatch(pool, false);
  expect(watchState().list).toEqual([]);
  expect(request).toHaveBeenCalledTimes(1);
  finish(Response.json({}));
  await adding;
  expect(request.mock.calls.map(([, init]) => init?.method)).toEqual(['PUT', 'DELETE']);
  expect(watchState().list).toEqual([]);
  expect(watchState().pending).toEqual([]);
});

it('rolls back a failed write with one notice and no signature retry', async () => {
  request.mockResolvedValueOnce(Response.json({ code: 'RATE_LIMITED' }, { status: 429 }));
  const adding = mutateWatch(pool, true);
  expect(watchState().list).toEqual([pool]);
  await adding;
  expect(watchState().list).toEqual([]);
  expect(toast.error).toHaveBeenCalledTimes(1);
  expect(signMessage).not.toHaveBeenCalled();
});
