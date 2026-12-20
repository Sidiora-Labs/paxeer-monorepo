import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, it, vi } from 'vitest';
import { chartEntry, chartLibraryPath, chartLoader } from './chart-scripts';
import { openingScript, watchChartOpening, type ChartCanvas, type ChartSeed } from './chart-opening';
import { CHART_UDF_ROUTES } from './udf-datafeed';

const pool = '0x' + 'ab'.repeat(20);

function boot(saved = {}, staged = false, atomic = false, phone = false, cached = false) {
  let placed = () => {};
  const frame = {};
  const staging = { querySelector: () => frame, remove: vi.fn() };
  const moveBefore = atomic ? vi.fn() : undefined;
  const line = { setAttribute: vi.fn() };
  const label = { textContent: '' };
  const preview = {
    hidden: true, style: {}, hasAttribute: () => true,
    querySelector: (selector: string) => selector === 'span' ? label : line,
  };
  const canvas = {
    previousElementSibling: preview,
    moveBefore, isConnected: true, hasAttribute: () => true, closest: () => staged, dataset: {}, style: {},
  } as unknown as ChartCanvas;
  const ready = vi.fn();
  const widget = vi.fn(function (options) {
    options.datafeed.onReady(ready);
  });
  const code = openingScript({
    entry: chartEntry, path: chartLibraryPath, key: 'settings', intervals: ['1', '5', '1D'],
    look: {}, frames: [],
  }, () => () => {});
  const append = vi.fn();
  const paints: FrameRequestCallback[] = [];
  const environment = {
    requestAnimationFrame: (callback: FrameRequestCallback) => paints.push(callback),
    document: {
      querySelector: () => null,
      head: { appendChild: append },
      currentScript: { previousElementSibling: canvas },
      documentElement: { getAttribute: () => 'dark' },
      createElement: (tag: string) => tag === 'div' ? staging : { dataset: {}, addEventListener: vi.fn(), remove() {} },
      body: { appendChild: vi.fn() },
    },
    window: { TradingView: phone && !cached ? undefined : { widget }, matchMedia: () => ({ matches: phone }) },
    location: { origin: 'https://localhost' },
    localStorage: { getItem: () => JSON.stringify(saved) },
    Response, setTimeout, AbortController,
    MutationObserver: class {
      constructor(callback: () => void) { placed = callback; }
      observe() {}
      disconnect() {}
    },
  };
  runInNewContext(code, environment);
  runInNewContext(code, environment);
  return { paints, append, widget, canvas, preview, label, line, ready, frame, staging, moveBefore, opening: canvas.opening!, place() { staged = false; placed(); } };
}

it('starts one versioned loader before phone hydration and keeps the replay queue', () => {
  const { widget, opening, append } = boot({}, false, false, true);
  expect(append).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ src: chartEntry }));
  expect(widget).not.toHaveBeenCalled();
  expect(opening.interval).toBe('5');
  opening.cancel();
});

it('gives the document preview a paint before starting the cached phone frame', () => {
  const { opening, widget, paints, preview } = boot({}, false, false, true, true);
  expect(widget).not.toHaveBeenCalled();
  opening.receive({
    interval: '5', pool, now: 1, documents: [], labels: { '3': '$3.00' },
    bars: [{ time: 1000, open: 2, high: 4, low: 2, close: 3, volume: 1 }],
  });
  paints.shift()!(0);
  expect(preview.hidden).toBe(false);
  expect(widget).not.toHaveBeenCalled();
  paints.shift()!(16);
  expect(widget).toHaveBeenCalledOnce();
  opening.cancel();
});

it('starts while staged and moves the same frame once when the browser preserves navigation', () => {
  const { widget, place, frame, staging, moveBefore } = boot({}, true, true);
  expect(widget.mock.calls[0][0].container).toBe(staging);
  expect(moveBefore).not.toHaveBeenCalled();
  place();
  place();
  expect(moveBefore).toHaveBeenCalledExactlyOnceWith(frame, null);
  expect(staging.remove).toHaveBeenCalledOnce();
  expect(widget).toHaveBeenCalledOnce();
});

it('removes a pending frame on cancellation without moving it into the route', () => {
  const { opening, staging, moveBefore, place } = boot({}, true, true);
  opening.cancel();
  place();
  expect(staging.remove).toHaveBeenCalledOnce();
  expect(moveBefore).not.toHaveBeenCalled();
});

it('waits for the root shell to move the host before navigating its only frame', () => {
  const { canvas, widget, place, opening } = boot({}, true);
  expect(widget).not.toHaveBeenCalled();
  place();
  place();
  expect(widget).toHaveBeenCalledTimes(1);
  expect(widget.mock.calls[0][0].container).toBe(canvas);
  opening.cancel();
});

it('opens one frame before identity and hands each document to the saved interval once', async () => {
  const loader = readFileSync(new URL('../../../public' + chartLoader, import.meta.url));
  expect(chartEntry).toBe(chartLoader + '?v=' + createHash('sha256').update(loader).digest('hex').slice(0, 16));
  const { widget, canvas, ready, opening } = boot({ interval: '1D', mode: 'mcap' });
  expect(widget).toHaveBeenCalledTimes(1);
  expect(widget).toHaveBeenCalledWith(expect.objectContaining({ container: canvas, interval: '1D' }));
  const path = CHART_UDF_ROUTES.symbols + '?symbol=' + pool;
  opening.receive({ interval: '1D', pool, now: 1, documents: [[path, { pool }]] });
  expect(ready).not.toHaveBeenCalled();
  const onReady = vi.fn(callback => callback());
  opening.attach({ onReady } as unknown as Parameters<typeof opening.attach>[0]);
  expect(ready).toHaveBeenCalledTimes(1);
  const signal = new AbortController().signal;
  const url = new URL(path, 'https://localhost');
  expect(opening.take(new URL(path + '0', url), signal)).toBeUndefined();
  expect(await (await opening.take(url, signal))?.json()).toEqual({ pool });
  expect(opening.take(url, signal)).toBeUndefined();
  opening.cancel();
  expect(canvas.opening).toBeUndefined();
});

it('fills the inline seed from matching hydration props only once', async () => {
  const { opening } = boot();
  const url = new URL('/candles', 'https://localhost');
  const signal = new AbortController().signal;
  const seed: ChartSeed = { interval: '5', pool, now: 1, documents: [[url.pathname, { pool }]] };
  opening.receive({ ...seed, documents: [] });
  opening.receive({ ...seed, pool: 'other' });
  opening.receive({ ...seed, now: 2 });
  expect(opening.take(url, signal)).toBeUndefined();
  opening.receive(seed);
  expect(await (await opening.take(url, signal))?.json()).toEqual({ pool });
  opening.receive(seed);
  expect(opening.take(url, signal)).toBeUndefined();
  opening.cancel();
});

it('answers the first bars even if panels never settle and the market never attaches', async () => {
  const { canvas, widget, ready, opening } = boot();
  const datafeed = widget.mock.calls[0][0].datafeed;
  const bars = [{ time: 1000, open: 2, high: 4, low: 2, close: 3, volume: 1 }];
  const result = vi.fn();
  datafeed.getBars({}, '5', { firstDataRequest: true, to: 2 }, result);
  expect(result).not.toHaveBeenCalled();
  opening.receive({
    interval: '5', pool, now: 1, documents: [], bars,
    config: { supported_resolutions: [], supports_marks: false, supports_timescale_marks: false,
      supports_time: true, exchanges: [], symbols_types: [] },
    info: { ticker: pool } as ChartSeed['info'],
  });
  await vi.waitFor(() => expect(result).toHaveBeenCalledWith(bars, { noData: false }));
  const earlier = vi.fn();
  datafeed.getBars({}, '5', { firstDataRequest: false, to: 1 }, earlier);
  await vi.waitFor(() => expect(earlier).toHaveBeenCalledWith([], { noData: true }));
  expect(ready).toHaveBeenCalledTimes(1);
  expect(canvas.style.visibility).toBe('visible');
  expect(widget.mock.calls[0][0].container).toBe(canvas);
  expect(widget).toHaveBeenCalledTimes(1);
  opening.cancel();
});

it.each(['before', 'between'])('keeps seeded history when adoption is %s the two reads', async when => {
  const { widget, opening } = boot();
  const datafeed = widget.mock.calls[0][0].datafeed;
  const bars = [{ time: 1000, open: 2, high: 4, low: 2, close: 3, volume: 1 }];
  opening.receive({
    interval: '5', pool, now: 1, documents: [], bars,
    config: { supported_resolutions: [], supports_marks: false, supports_timescale_marks: false,
      supports_time: true, exchanges: [], symbols_types: [] },
    info: { ticker: pool } as ChartSeed['info'],
  });
  const live = { symbol: () => pool, getBars: vi.fn(), subscribeBars: vi.fn() };
  const attach = () => opening.attach(live as unknown as Parameters<typeof opening.attach>[0]);
  const first = vi.fn();
  const prior = vi.fn();
  if (when === 'before') attach();
  datafeed.getBars({}, '5', { firstDataRequest: true, to: 2 }, first);
  if (when === 'between') attach();
  await vi.waitFor(() => expect(first).toHaveBeenCalledWith(bars, { noData: false }));
  datafeed.getBars({}, '5', { firstDataRequest: false, to: 1 }, prior);
  await vi.waitFor(() => expect(prior).toHaveBeenCalledWith([], { noData: true }));
  expect(live.getBars).not.toHaveBeenCalled();
  datafeed.subscribeBars({}, '5');
  datafeed.getBars({}, '5', { firstDataRequest: true, to: 2 }, first);
  expect(live.subscribeBars).toHaveBeenCalledOnce();
  expect(live.getBars).toHaveBeenCalledOnce();
  opening.cancel();
});

it('can read before market attachment without starting a second live subscription', async () => {
  const { widget, opening, ready } = boot();
  const temporary = { onReady: (callback: () => void) => callback(), dispose: vi.fn() };
  type Feed = Parameters<typeof opening.attach>[0];
  await opening.recover(async () => temporary as unknown as Feed);
  expect(ready).toHaveBeenCalledOnce();
  widget.mock.calls[0][0].datafeed.subscribeBars({}, '5');
  const subscribeBars = vi.fn();
  opening.attach({ subscribeBars } as unknown as Feed);
  expect(subscribeBars).toHaveBeenCalledOnce();
  opening.cancel();
  expect(temporary.dispose).toHaveBeenCalledOnce();
});

it('falls back once after six seconds unless readiness or cleanup cancels it', () => {
  vi.useFakeTimers();
  try {
    const retry = vi.fn();
    const stop = watchChartOpening(retry);
    watchChartOpening(retry);
    vi.advanceTimersByTime(5999);
    expect(retry).not.toHaveBeenCalled();
    stop();
    vi.advanceTimersByTime(1);
    expect(retry).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(6000);
    expect(retry).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});

it('renders the validated close and reuses both history answers when the phone mounts late', async () => {
  const { opening, preview, label, line } = boot({}, false, false, true);
  const bars = [
    { time: 1000, open: 2, high: 4, low: 2, close: 3, volume: 1 },
    { time: 2000, open: 3, high: 4, low: 3, close: 4, volume: 1 },
  ];
  opening.receive({
    interval: '5', pool, now: 2, documents: [], bars, labels: { '4': '$4.00' },
    config: { supported_resolutions: [], supports_marks: false, supports_timescale_marks: false,
      supports_time: true, exchanges: [], symbols_types: [] },
    info: { ticker: pool } as ChartSeed['info'],
  });
  expect(preview.hidden).toBe(false);
  expect(label.textContent).toBe('C $4.00');
  expect(line.setAttribute).toHaveBeenCalledWith('points', '0,92 100,8');
  const live = { symbol: () => pool, getBars: vi.fn() };
  opening.attach(live as unknown as Parameters<typeof opening.attach>[0]);
  const result = vi.fn();
  opening.getBars!({}, '5', { firstDataRequest: true, from: 0, to: 3 }, result, vi.fn());
  await vi.waitFor(() => expect(result).toHaveBeenCalledWith(bars, { noData: false }));
  opening.getBars!({}, '5', { firstDataRequest: false, from: 0, to: 1 }, result, vi.fn());
  await vi.waitFor(() => expect(result).toHaveBeenCalledWith([], { noData: true }));
  expect(live.getBars).not.toHaveBeenCalled();
  opening.cancel();
  expect(preview.hidden).toBe(true);
});

it.each([{ mode: 'mcap' }, { interval: '1' }])('never previews another unit or interval for %o', settings => {
  const { opening, preview } = boot(settings);
  opening.receive({
    interval: '5', pool, now: 1, documents: [], labels: { '3': '$3.00' },
    bars: [{ time: 1000, open: 2, high: 4, low: 2, close: 3, volume: 1 }],
  });
  expect(preview.hidden).toBe(true);
  opening.cancel();
});

it('can still show a late route price after the live feed attaches', () => {
  const { opening, preview, label } = boot();
  const live = { symbol: () => pool, onReady: vi.fn(), getBars: vi.fn() };
  opening.attach(live as unknown as Parameters<typeof opening.attach>[0]);
  opening.receive({
    interval: '5', pool, now: 2, documents: [], labels: { '3': '$3.00' },
    bars: [{ time: 1000, open: 2, high: 4, low: 2, close: 3, volume: 1 }],
  });
  expect(preview.hidden).toBe(false);
  expect(label.textContent).toBe('C $3.00');
  expect(live.getBars).not.toHaveBeenCalled();
  opening.cancel();
});

it('paints a daily preview independently of incomplete widget history', () => {
  const { opening, preview, label, line } = boot();
  opening.receive({
    interval: '5', pool, now: 2, documents: [], historyOnly: true,
    bars: [{ time: 1000, open: 2, high: 4, low: 2, close: 3, volume: 1 }], labels: { 3: '$3.00' },
  });
  expect(preview.hidden).toBe(true);
  opening.preview({ pool: 'other', closes: [2, 3], label: '$3.00' });
  expect(preview.hidden).toBe(true);
  opening.preview({ pool, closes: [2, 3], label: '$3.00' });
  expect(preview.hidden).toBe(false);
  expect(label.textContent).toBe('C $3.00');
  expect(line.setAttribute).toHaveBeenCalledWith('points', '0,92 100,8');
  opening.cancel();
});

it.each([{ mode: 'mcap' }, { interval: '1' }])('respects saved settings for the opening price %o', settings => {
  const { opening, preview } = boot(settings);
  opening.preview({ pool, closes: [3], label: '$3.00' });
  expect(preview.hidden).toBe(true);
  opening.cancel();
});
