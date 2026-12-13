import { useLayoutEffect, useRef } from 'react';
import type { ChartPalette } from './tv-chart';
import type { Bar, ChartMode } from './udf-datafeed';

interface Drawing {
  bars: Bar[];
  format: (price: number) => string;
  interval: string;
  mode: ChartMode;
}

interface Props extends Drawing {
  palette: () => ChartPalette;
  margins: (height: number, width: number) => { top: number; bottom: number };
  scheme: string;
}

// TradingView spaces occupied buckets equally, even across trading gaps.
export function openingWindow(bars: Bar[], width: number) {
  const sparse = bars.length < 40;
  const spacing = sparse ? 12 : 6;
  const offset = sparse ? 3 : 10;
  const visible = bars.slice(-Math.max(1, Math.ceil(width / spacing - offset)));
  return {
    visible, spacing, offset,
    min: Math.min(...visible.map(bar => bar.low)),
    max: Math.max(...visible.map(bar => bar.high)),
  };
}

export function drawOpening(canvas: HTMLCanvasElement, props: Props) {
  const { bars, format, interval } = props;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!bars.length || !width || !height || !window.CanvasRenderingContext2D) return;
  const context = canvas.getContext('2d');
  if (!context) return;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  context.scale(ratio, ratio);
  const palette = props.palette();
  const last = bars[bars.length - 1];
  const color = (bar: Bar) => (bar.close >= bar.open ? palette.up : palette.down) ?? 'currentColor';
  const text = palette.scaleText ?? 'currentColor';
  context.font = (palette.scaleSize || 12) + 'px ' + (palette.fontFamily || 'sans-serif');
  context.textBaseline = 'middle';
  const label = format(last.close);
  const axis = Math.ceil(context.measureText(label).width) + 16;
  const widthPx = width - axis - 10;
  const pane = Math.max(1, height - 69);
  const { visible, min, max, spacing, offset } = openingWindow(bars, widthPx);
  const margins = props.margins(pane, width);
  // The chart maps the extrema to pixel centres, from 0 through pane - 1.
  const pixels = Math.max(1, pane - 1);
  const span = (max - min || Math.abs(min) * 0.02 || 1) * pixels /
    Math.max(1, pixels - pane * (margins.top + margins.bottom) / 100);
  const top = (max === min ? min + span / 2 : max + span * (pane / pixels) * margins.top / 100);
  const y = (value: number) => Math.round((top - value) / span * pixels);
  const x = (index: number) => Math.round(widthPx - spacing * (visible.length - index - 0.5 + offset));
  const lastY = y(last.close);
  const raw = span / Math.max(2, pane / 42);
  const unit = 10 ** Math.floor(Math.log10(raw));
  const step = ([1, 2, 5].find(n => n * unit >= raw) ?? 10) * unit;
  for (let i = 0; i < 50; i++) {
    const price = (Math.floor(top / step) - i) * step;
    const row = y(price);
    if (row >= pane || price < 0) break;
    context.fillStyle = palette.grid ?? 'transparent';
    context.fillRect(0, row, widthPx, 1);
    context.fillStyle = text;
    if (row >= 8 && Math.abs(row - lastY) > 18)
      context.fillText(format(price), widthPx + 6, row, axis - 10);
  }
  const daily = /[DW]$/.test(interval);
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC', ...(daily ? { day: 'numeric', month: 'short' } : { hour: '2-digit', minute: '2-digit' }),
  });
  const body = spacing === 12 ? 9 : 5;
  visible.forEach((bar, index) => {
    const center = x(index);
    context.fillStyle = color(bar);
    context.fillRect(center, y(bar.high), 1, Math.max(1, y(bar.low) - y(bar.high)));
    context.fillRect(center - Math.floor(body / 2), y(Math.max(bar.open, bar.close)), body,
      Math.max(1, Math.abs(y(bar.open) - y(bar.close))));
    if ((visible.length - index - 1) % Math.ceil(74 / spacing) === 0 && center > 22) {
      context.fillStyle = text;
      context.fillText(time.format(bar.time), center - 17, pane + 15);
    }
  });
  context.fillStyle = color(last);
  for (let i = 0; i < widthPx; i += 3) context.fillRect(i, lastY, 1, 1);
  context.fillRect(widthPx, lastY - 10, axis, 20);
  context.fillStyle = palette.surface ?? 'black';
  context.fillText(label, widthPx + 6, lastY, axis - 10);
  let left = 10;
  let row = 16;
  for (const key of ['open', 'high', 'low', 'close'] as const) {
    const value = format(last[key]);
    const size = context.measureText(value).width + 25;
    if (left + size > width) { left = 10; row += 19; }
    context.fillStyle = palette.legendText ?? text;
    context.fillText(key[0].toUpperCase(), left, row);
    context.fillStyle = color(last);
    context.fillText(value, left + 12, row);
    left += size;
  }
  Object.assign(canvas.dataset, {
    close: last.close, from: visible[0].time / 1000, to: last.time / 1000,
    min, max, bottom: top - span, top, interval, mode: props.mode,
  });
}

export function OpeningChart(props: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const draw = () => drawOpening(element, props);
    draw();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(draw);
    observer.observe(element);
    return () => observer.disconnect();
  }, [props]);
  if (!props.bars.length) return null;
  return <canvas ref={canvas} data-opening-chart aria-hidden="true"
    className="pointer-events-none absolute inset-0 h-full w-full bg-surface-1" />;
}
