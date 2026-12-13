// @vitest-environment jsdom
import { afterEach, expect, test, vi } from 'vitest';
import { chartFormatter } from './chart-quote';
import { drawOpening } from './opening-chart';
import { openingSwap } from './opening-swap';
import { continuousBar } from './udf-datafeed';

afterEach(() => vi.unstubAllGlobals());

const first = { time: 300000, open: 10, close: 20, high: 22, low: 9, volume: 1 };
const next = { ...first, time: 600000, open: 11, high: 18, close: 15 };

test.each(['price', 'mcap'] as const)('draws the previous close, wick and %s labels', mode => {
  vi.stubGlobal('CanvasRenderingContext2D', class {});
  const ctx = {
    scale: vi.fn(), fillText: vi.fn(), fillRect: vi.fn(), measureText: () => ({ width: 50 }),
  };
  const canvas = Object.assign(document.createElement('canvas'), { getContext: () => ctx });
  Object.defineProperties(canvas, { clientWidth: { value: 390 }, clientHeight: { value: 369 } });
  const format = chartFormatter(mode, () => null).format;
  const bar = continuousBar(next, first.close);
  drawOpening(canvas, {
    bars: [first, bar], mode, interval: '5', format, scheme: 'dark',
    palette: () => ({ up: '#44e8c8', down: '#ff6f73' }), margins: () => ({ top: 20, bottom: 15 }),
  });
  expect(bar.open).toBe(first.close);
  expect(bar.high).toBe(first.close);
  expect(ctx.fillRect).toHaveBeenCalledWith(268, 90, 9, 74);
  expect(ctx.fillText.mock.calls.map(call => call[0])).toContain(format(next.close));
  expect(canvas.dataset).toMatchObject({ close: '15', from: '300', to: '600', mode });
});

test('superseded history cannot replace a newer selection and a painted widget swaps once', () => {
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => frames.push(fn));
  const old = openingSwap('price:5');
  const active = openingSwap('price:1');
  const changed = vi.fn();
  active.subscribe(changed);
  active.show([next]);
  old.show([first]);
  expect(active.snapshot()).toEqual([next]);
  active.ready(() => true);
  active.ready(() => true);
  frames.splice(0).forEach(frame => frame(0));
  expect(active.snapshot()).toEqual([next]);
  frames.splice(0).forEach(frame => frame(16));
  active.show([first]);
  expect(active.snapshot()).toEqual([]);
  expect(changed).toHaveBeenCalledTimes(2);
});
