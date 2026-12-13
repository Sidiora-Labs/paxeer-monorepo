// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { chartAssets, scheduleChartAssets } from './chart-assets';
import { startHistory, takeHistory, openingTime } from './opening-history';
import { coinLink } from './coin-navigation';

const read = vi.hoisted(() => vi.fn());
// This test waits for intent imports. Keep the widget's dependency tree
// out of the fake-timer test while exercising the actual history module.
vi.mock('@/widgets/trading/tv-chart', () => ({ default: () => null }));
vi.mock('@/widgets/trading/udf-datafeed', () => ({
  fetchCanonicalCandlePage: read, resolutionToSeconds: () => 300,
}));

afterEach(() => {
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  read.mockReset();
  document.body.replaceChildren();
});

test('one read per intent, supersession aborts, unused results expire', async () => {
  vi.useFakeTimers();
  read.mockResolvedValue({ revision: '8' });
  startHistory('a', '5');
  startHistory('a', '5');
  await vi.dynamicImportSettled();
  expect(read).toHaveBeenCalledTimes(1);
  const first = read.mock.calls[0][6] as AbortSignal;
  startHistory('b', '5');
  expect(first.aborted).toBe(true);
  await vi.dynamicImportSettled();
  expect(read).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(2000);
  expect(read.mock.calls[1][6].aborted).toBe(true);
});

test('a matching opening range reuses a validated answer once', async () => {
  vi.useFakeTimers();
  read.mockResolvedValue({ revision: '12' });
  startHistory('p', '5');
  const now = openingTime('p', '5');
  const take = () => takeHistory('p', '5', 300, now - 301 * 300, now + 120, location.origin, new AbortController().signal);
  expect(await takeHistory('p', '5', 300, now - 15000, now + 60, location.origin, new AbortController().signal)).toBeNull();
  expect(await take()).toEqual({ revision: '12' });
  expect(read.mock.calls[0].slice(2, 4)).toEqual([
    new Date((now - 302 * 300) * 1000).toISOString(), new Date((now + 120) * 1000).toISOString(),
  ]);
  expect(await take()).toBeNull();
  expect(read).toHaveBeenCalledTimes(1);
});

test('scrolling fifty links starts no history, only a held mouse hover does', async () => {
  vi.useFakeTimers();
  const links = Array.from({ length: 50 }, (_, i) => {
    const target = document.createElement('a');
    target.href = '/coin/' + i;
    const events = coinLink({ poolAddress: String(i), name: 'Test', symbol: 'T', image: null });
    document.body.append(target);
    target.addEventListener('pointermove', () => events.onPointerMove({ target, pointerType: 'mouse', buttons: 0 } as unknown as React.PointerEvent));
    target.addEventListener('pointerleave', events.onPointerLeave);
    target.dispatchEvent(new Event('scroll'));
    return target;
  });
  vi.advanceTimersByTime(200);
  await vi.dynamicImportSettled();
  expect(read).not.toHaveBeenCalled();
  links[0].dispatchEvent(new Event('pointermove'));
  vi.advanceTimersByTime(79);
  links[0].dispatchEvent(new Event('pointerleave'));
  links[1].dispatchEvent(new Event('pointermove'));
  vi.advanceTimersByTime(80);
  await vi.dynamicImportSettled();
  expect(read).toHaveBeenCalledTimes(1);
  expect(read.mock.calls[0][0]).toBe('1');
});

test('warm assets stay idle while hidden or saving data and are fetched only once', async () => {
  vi.useFakeTimers();
  const fetcher = vi.fn(async () => new Response(''));
  vi.stubGlobal('fetch', fetcher);
  vi.stubGlobal('requestIdleCallback', undefined);
  const connection = { saveData: false };
  Object.defineProperty(navigator, 'connection', { configurable: true, value: connection });
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  const stop = scheduleChartAssets();
  await vi.advanceTimersByTimeAsync(200);
  expect(fetcher).not.toHaveBeenCalled();
  hidden.mockReturnValue(false);
  connection.saveData = true;
  document.dispatchEvent(new Event('visibilitychange'));
  await vi.advanceTimersByTimeAsync(200);
  expect(fetcher).not.toHaveBeenCalled();
  connection.saveData = false;
  document.dispatchEvent(new Event('visibilitychange'));
  await vi.advanceTimersByTimeAsync(200);
  expect(fetcher).toHaveBeenCalledTimes(chartAssets.length);
  stop();
  hidden.mockRestore();
  Reflect.deleteProperty(navigator, 'connection');
});
