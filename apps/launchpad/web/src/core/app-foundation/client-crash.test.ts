// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { installBuildRecovery, reserveReload } from './build-recovery';
import { clientCrash, installCrashHandlers, setCrashSession } from './client-crash';
import { isChunkFailure } from './recovery';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  sessionStorage.clear();
});

test('deduplicates across handlers and boundaries, caps attempts and never retries', async () => {
  const send = vi.fn().mockRejectedValue(new Error('offline'));
  vi.stubGlobal('fetch', send);
  const cleanup = installCrashHandlers();
  setCrashSession(true);
  const reason = new TypeError('Test failure?secret=unsafe');
  window.dispatchEvent(new ErrorEvent('error', { error: reason }));
  clientCrash(reason, 'page');
  window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: 'Rejected' }));
  for (let i = 0; i < 8; i++) clientCrash(new Error('case ' + i), 'global');
  cleanup();
  await Promise.resolve();
  expect(send).toHaveBeenCalledTimes(5);
  expect(send.mock.calls[0][0]).toBe('/api/client-crash');
  const options = send.mock.calls[0][1];
  expect(options).toMatchObject({ credentials: 'omit', referrerPolicy: 'origin', keepalive: true });
  expect(options.body).not.toContain('unsafe');
  expect(JSON.parse(options.body)).toMatchObject({ name: 'TypeError', signedIn: true, boundary: 'error' });
  expect(JSON.parse(send.mock.calls[1][1].body).boundary).toBe('unhandledrejection');
});

test('probe runs only while visible, at most once per minute, and stops on a changed commit', async () => {
  vi.useFakeTimers();
  vi.stubEnv('NEXT_PUBLIC_BUILD_COMMIT', 'a'.repeat(40));
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  const fetcher = vi.fn().mockResolvedValueOnce({ ok: true, json: async () => ({ commit: 'unknown' }) })
    .mockResolvedValue({ ok: true, json: async () => ({ commit: 'b'.repeat(40) }) });
  vi.stubGlobal('fetch', fetcher);
  const cleanup = installBuildRecovery();
  await vi.advanceTimersByTimeAsync(61_000);
  expect(fetcher).not.toHaveBeenCalled();
  visibility.mockReturnValue('visible');
  document.dispatchEvent(new Event('visibilitychange'));
  document.dispatchEvent(new Event('visibilitychange'));
  await vi.advanceTimersByTimeAsync(59_999);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher).toHaveBeenCalledWith('/api/health', expect.objectContaining({ cache: 'no-store' }));
  await vi.advanceTimersByTimeAsync(120_000);
  expect(fetcher).toHaveBeenCalledTimes(2);
  cleanup();
});

test('a reload permit lasts across module reloads, separately for each target', () => {
  const url = new URL('/docs?test=private', location.href);
  expect(reserveReload(url, 0)).toBe(true);
  expect(reserveReload(url, 59999)).toBe(false);
  expect(reserveReload(new URL('/create', url), 100)).toBe(true);
  expect(reserveReload(url, 60000)).toBe(true);
  expect(JSON.stringify(sessionStorage)).not.toContain('private');
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
  expect(reserveReload(url, 120000)).toBe(false);
});

test('recognizes both engines’ failed imports without treating an API outage as a stale build', () => {
  expect(isChunkFailure(new Error('Importing a module script failed.'))).toBe(true);
  expect(isChunkFailure('Failed to fetch dynamically imported module')).toBe(true);
  expect(isChunkFailure(Object.assign(new Error(), { name: 'ChunkLoadError' }))).toBe(true);
  expect(isChunkFailure(new Error('Failed to fetch'))).toBe(false);
});
