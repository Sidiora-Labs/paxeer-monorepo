// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from 'vitest/lib';

const visible = (value: 'visible' | 'hidden') => Object.defineProperty(document, 'visibilityState', { configurable: true, value });

describe('incipio pool browser loader', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    visible('visible');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async() => ({ complete: true, pools: [] }),
    }));
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('loads when a hidden tab becomes visible after the initial due time', async() => {
    visible('hidden');
    const useIncipioPools = (await import('./useIncipioPools')).default;
    renderHook(() => useIncipioPools());
    await act(async() => {
      vi.advanceTimersByTime(3_000);
    });
    expect(fetch).not.toHaveBeenCalled();

    visible('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await act(async() => {
      await Promise.resolve();
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('keeps a due read pending while hidden and starts it on visibilitychange', async() => {
    vi.mocked(fetch).mockResolvedValue({ ok: true, json: async() => ({ complete: false, pools: [] }) } as Response);
    const useIncipioPools = (await import('./useIncipioPools')).default;
    renderHook(() => useIncipioPools());
    await act(async() => {
      vi.advanceTimersByTime(3_000);
      await Promise.resolve();
    });
    expect(fetch).toHaveBeenCalledTimes(1);

    visible('hidden');
    await act(async() => {
      vi.advanceTimersByTime(5_000);
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    visible('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await act(async() => {
      await Promise.resolve();
    });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('shares one refresh until the last subscriber leaves and can restart', async() => {
    const useIncipioPools = (await import('./useIncipioPools')).default;
    const first = renderHook(useIncipioPools);
    const second = renderHook(useIncipioPools);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(fetch).toHaveBeenCalledTimes(1);
    first.unmount();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(fetch).toHaveBeenCalledTimes(2);
    second.unmount();
    await vi.advanceTimersByTimeAsync(120_000);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(fetch).toHaveBeenCalledTimes(2);
    const next = renderHook(useIncipioPools);
    next.unmount();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(fetch).toHaveBeenCalledTimes(2);
    renderHook(useIncipioPools);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('retries a non-ok response', async() => {
    vi.mocked(fetch)
      .mockResolvedValueOnce({ ok: false, status: 503 } as Response)
      .mockResolvedValue({ ok: true, json: async() => ({ complete: true, pools: [] }) } as Response);
    const useIncipioPools = (await import('./useIncipioPools')).default;
    renderHook(() => useIncipioPools());
    await act(async() => {
      vi.advanceTimersByTime(3_000);
      await Promise.resolve();
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    await act(async() => {
      vi.advanceTimersByTime(5_000);
      await Promise.resolve();
    });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
