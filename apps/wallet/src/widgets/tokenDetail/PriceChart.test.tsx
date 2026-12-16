// @vitest-environment jsdom
import { act, useState, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PriceChart, type ChartPoint } from './PriceChart';
import { PriceHero, type PriceChangeInfo } from './PriceHero';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const RISING: ChartPoint[] = [
  { time: Date.UTC(2026, 0, 1, 10), price: 2 },
  { time: Date.UTC(2026, 0, 1, 11), price: 1 },
  { time: Date.UTC(2026, 0, 1, 12), price: 4 },
];
const FALLING: ChartPoint[] = [
  { time: Date.UTC(2026, 0, 1, 10), price: 4 },
  { time: Date.UTC(2026, 0, 1, 11), price: 5 },
  { time: Date.UTC(2026, 0, 1, 12), price: 3 },
];

function change(points: readonly ChartPoint[], to: number): PriceChangeInfo {
  const first = points[0].price;
  const dollar = to - first;
  return { pct: first > 0 ? (dollar / first) * 100 : 0, dollar, positive: dollar >= 0 };
}

/** Hero and chart wired as on the token detail page. */
function Scrubbed({ points, price }: { points: ChartPoint[]; price: number }) {
  const [scrub, setScrub] = useState<ChartPoint | null>(null);
  const range = change(points, points[points.length - 1].price);
  return (
    <>
      <PriceHero
        loading={false}
        displayPrice={scrub ? scrub.price : price}
        change={scrub ? change(points, scrub.price) : range}
      />
      <PriceChart
        points={points}
        positive={range.positive}
        label="Price chart"
        onScrub={setScrub}
      />
    </>
  );
}

let root: Root | null = null;
let container: HTMLDivElement;

async function render(element: ReactElement) {
  await act(async () => {
    root ??= createRoot(container);
    root.render(element);
  });
}

function chart() {
  return container.querySelector<HTMLElement>('[data-ui="price-chart"]')!;
}

function pointer(type: string, clientX: number) {
  chart().dispatchEvent(
    new MouseEvent(type, { bubbles: true, clientX, buttons: type === 'pointerup' ? 0 : 1 })
  );
}

function stroke() {
  return container.querySelector('[data-role="chart-line"]')?.getAttribute('stroke');
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    width: 375,
    height: 200,
    right: 375,
    bottom: 200,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  container.remove();
  vi.restoreAllMocks();
});

describe('Token price chart', () => {
  it('a pointer move sets the hero price and the scrub change; release restores', async () => {
    await render(<Scrubbed points={RISING} price={4} />);
    const price = () => container.querySelector('[data-role="token-price"]')?.textContent;
    const changeRow = () => container.querySelector('[data-role="token-change"]')?.textContent;
    expect(price()).toBe('$4.00');
    expect(changeRow()).toContain('+$2.00');
    expect(changeRow()).toContain('100.00%');

    await act(async () => {
      pointer('pointerdown', 0);
      pointer('pointermove', 180);
    });
    expect(price()).toBe('$1.00');
    expect(changeRow()).toContain('−$1.00');
    expect(changeRow()).toContain('−50.00%');
    expect(container.querySelector('[data-role="chart-time"]')).not.toBeNull();
    expect(
      container.querySelector('[data-role="chart-baseline"]')?.getAttribute('stroke-dasharray')
    ).toBe('4 4');
    // The line keeps the range colour while the scrub change is negative.
    expect(stroke()).toBe('var(--color-status-success)');

    await act(async () => pointer('pointerup', 180));
    expect(price()).toBe('$4.00');
    expect(changeRow()).toContain('+$2.00');
    expect(container.querySelector('[data-role="chart-time"]')).toBeNull();
  });

  it('keyboard moves the cursor point by point and Escape ends', async () => {
    await render(<Scrubbed points={RISING} price={4} />);
    const price = () => container.querySelector('[data-role="token-price"]')?.textContent;
    const key = (k: string) =>
      chart().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }));
    expect(chart().tabIndex).toBe(0);
    await act(async () => key('Home'));
    expect(price()).toBe('$2.00');
    await act(async () => key('ArrowRight'));
    expect(price()).toBe('$1.00');
    await act(async () => key('Escape'));
    expect(price()).toBe('$4.00');
  });

  it('the line colour follows the sign of the range change', async () => {
    await render(<Scrubbed points={FALLING} price={3} />);
    expect(stroke()).toBe('var(--color-status-danger)');
  });

  it('shows the empty state with a flat line', async () => {
    await render(<PriceChart points={[]} positive label="Price chart" />);
    expect(container.textContent).toContain('No price data');
    expect(container.querySelector('[data-role="chart-line"]')).toBeNull();
  });

  it('shows a single price point as available history', async () => {
    await render(
      <PriceChart points={RISING.slice(0, 1)} state="ok" positive label="Price chart" />
    );
    expect(chart().dataset.state).toBe('ok');
    expect(container.querySelector('circle')).not.toBeNull();
    expect(container.textContent).not.toContain('No price data');
  });

  it('shows the error state with a retry', async () => {
    const onRetry = vi.fn();
    await render(
      <PriceChart points={RISING} positive label="Price chart" error onRetry={onRetry} />
    );
    expect(container.textContent).toContain('Chart unavailable');
    const retry = Array.from(container.querySelectorAll('button')).find(
      (item) => item.textContent === 'Try again'
    );
    await act(async () => retry!.click());
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('shows unsupported history separately from an empty read without a retry', async () => {
    const onRetry = vi.fn();
    await render(
      <PriceChart points={[]} state="unsupported" positive label="Price chart" onRetry={onRetry} />
    );
    expect(chart().dataset.state).toBe('unsupported');
    expect(container.textContent).toContain('Price history is not supported for this token');
    expect(container.textContent).not.toContain('No price data');
    expect(container.textContent).not.toContain('Chart unavailable');
    expect(container.querySelector('button')).toBeNull();
    expect(onRetry).not.toHaveBeenCalled();
  });

  it('keeps the previous line while a range loads', async () => {
    await render(
      <PriceChart points={[]} previous={RISING} refetching positive label="Price chart" />
    );
    expect(container.querySelector('[aria-label="Loading chart"]')).not.toBeNull();
    expect(container.textContent).not.toContain('No price data');
  });
});
