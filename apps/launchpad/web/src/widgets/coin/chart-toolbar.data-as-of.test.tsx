// @vitest-environment jsdom
import React from 'react';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ChartFreshness } from '@/widgets/trading/udf-datafeed';
import { dataAsOfTime } from '@/core/market/platform-metrics';
import { CHART_FRESHNESS_BOUND_MS, ChartToolbar, type ChartToolbarProps } from './chart-toolbar';

const noop = () => {};
const at = (ageMs: number) => new Date(Date.now() - ageMs).toISOString();
const current = (): ChartFreshness => ({ sourceObservedAt: at(5_000), lastReceivedAt: Date.now(), lastSourceHeight: '41234567', connectionStatus: 'live', lagReason: null });

function props(overrides: Partial<ChartToolbarProps> = {}): ChartToolbarProps {
  return { interval: '5', onIntervalChange: noop, mode: 'price', onModeChange: noop, mcapDisabledReason: null, markers: false, onMarkersChange: noop, markerActors: [], freshness: current(), onRetry: noop, ...overrides };
}

function status(overrides: Partial<ChartToolbarProps>): HTMLElement {
  const view = document.createElement('div');
  view.innerHTML = renderToStaticMarkup(<ChartToolbar {...props(overrides)} />);
  return view.querySelector<HTMLElement>('[role="status"]')!;
}

function expectNotLive(node: HTMLElement, observedAt: string) {
  const label = node.querySelector('[data-freshness-label]')!;
  expect(label.textContent).toBe(`Data as of ${dataAsOfTime(observedAt)}`);
  expect(label.querySelector('time')?.getAttribute('dateTime')).toBe(observedAt);
  expect(node.textContent).not.toMatch(/\bLive\b/);
  expect(node.innerHTML).not.toMatch(/text-success|bg-success/);
  expect(label.className).toContain('text-text-muted');
}

function chartToolbarStaleIsNotLive() {
  // A candle watermark older than the freshness bound is not live, however connected the stream is.
  const old = at(CHART_FRESHNESS_BOUND_MS + 60_000);
  expectNotLive(status({ freshness: { ...current(), sourceObservedAt: old } }), old);
  // Millions of blocks behind: the source time is weeks old.
  const weeks = at(30 * 24 * 3600_000);
  expectNotLive(status({ freshness: { ...current(), sourceObservedAt: weeks } }), weeks);
  // A stale envelope is not live even with a recent watermark.
  const fresh = current();
  expectNotLive(status({ freshness: fresh, stale: true }), fresh.sourceObservedAt!);
  // A connected stream whose data is old has nothing to retry.
  expect(status({ freshness: { ...current(), sourceObservedAt: old } }).querySelector('button')?.classList.contains('invisible')).toBe(true);
}

function chartToolbarCurrentIsLive() {
  const node = status({});
  expect(node.querySelector('[data-freshness-label]')?.textContent).toBe('Live');
  expect(node.innerHTML).toContain('bg-success');
  expect(node.textContent).not.toContain('Data as of');
  // Exactly at the bound the data still counts as current.
  const edge = Date.now() - CHART_FRESHNESS_BOUND_MS + 5_000;
  expect(status({ freshness: { ...current(), sourceObservedAt: new Date(edge).toISOString() } }).textContent).toContain('Live');
}

function chartToolbarBlockNumberEllipsizes() {
  const node = status({ freshness: { ...current(), sourceObservedAt: at(3_600_000) } });
  const block = node.querySelector<HTMLElement>('[data-numeric]')!;
  expect(block.textContent).toBe('Last update at block 41234567');
  // Cut only with an ellipsis, the full text on hover.
  expect(block.className.split(' ')).toContain('truncate');
  expect(block.getAttribute('title')).toBe('Last update at block 41234567');
  expect(node.className.split(' ')).toContain('min-w-0');
}

function chartToolbarOldDataWithoutSourceTimeKeepsStatus() {
  expect(status({ freshness: { ...current(), sourceObservedAt: null } }).textContent).toContain('Live');
  expect(status({ freshness: { ...current(), sourceObservedAt: at(3_600_000), connectionStatus: 'closed' } }).textContent).toContain('Chart closed');
}

describe('ChartToolbar data age', () => {
  it(chartToolbarStaleIsNotLive.name, chartToolbarStaleIsNotLive);
  it(chartToolbarCurrentIsLive.name, chartToolbarCurrentIsLive);
  it(chartToolbarBlockNumberEllipsizes.name, chartToolbarBlockNumberEllipsizes);
  it(chartToolbarOldDataWithoutSourceTimeKeepsStatus.name, chartToolbarOldDataWithoutSourceTimeKeepsStatus);
});
