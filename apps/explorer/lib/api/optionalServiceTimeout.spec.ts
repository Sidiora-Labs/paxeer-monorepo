// @vitest-environment jsdom

import { afterEach, expect, it, vi } from 'vitest';

import { withTimeout } from './useApiQuery';

afterEach(() => {
  vi.useRealTimers();
});

it.each([ 8000, 30000 ])('aborts only at the configured deadline of %i ms', async(ms) => {
  vi.useFakeTimers();
  const parent = new AbortController();
  const request = withTimeout(parent.signal, ms, (signal) => new Promise(resolve => {
    signal.addEventListener('abort', () => resolve(signal.reason.name));
  }));
  vi.advanceTimersByTime(ms - 1);
  expect(vi.getTimerCount()).toBe(1);
  vi.advanceTimersByTime(1);
  await expect(request).resolves.toBe('TimeoutError');
  expect(parent.signal.aborted).toBe(false);
});

it('detaches after an answer and propagates a page cancellation separately', async() => {
  vi.useFakeTimers();
  const parent = new AbortController();
  const detach = vi.spyOn(parent.signal, 'removeEventListener');
  const finished = await withTimeout(parent.signal, 8000, async(signal) => signal);
  expect(detach).toHaveBeenCalledWith('abort', expect.any(Function));
  expect(vi.getTimerCount()).toBe(0);
  const running = withTimeout(parent.signal, 8000, (signal) => new Promise(resolve => {
    signal.addEventListener('abort', () => resolve(signal.reason.name));
  }));
  parent.abort();
  await expect(running).resolves.toBe('AbortError');
  expect(finished.aborted).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
});
