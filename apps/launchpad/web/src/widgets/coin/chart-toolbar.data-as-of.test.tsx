// @vitest-environment jsdom
import React from 'react';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ChartFreshness } from '@/widgets/trading/udf-datafeed';
import { dataAsOfTime } from '@/core/market/platform-metrics';
import { ChartToolbar, type ChartToolbarProps } from './chart-toolbar';

const noop = () => {};
const at = (ageMs: number) => new Date(Date.now() - ageMs).toISOString();
const HOUR = 3_600_000;
// The candle watermark stands at the block time of the coin's newest trade: old for a quiet coin.
const connected = (candleAgeMs = 5_000): ChartFreshness => ({ sourceObservedAt: at(candleAgeMs), lastReceivedAt: Date.now(), lastSourceHeight: '41234567', connectionStatus: 'live', lagReason: null });

function props(overrides: Partial<ChartToolbarProps> = {}): ChartToolbarProps {
  return { interval: '5', onIntervalChange: noop, mode: 'price', onModeChange: noop, mcapDisabledReason: null, markers: false, onMarkersChange: noop, markerActors: [], freshness: connected(), onRetry: noop, ...overrides };
}

function status(overrides: Partial<ChartToolbarProps>): HTMLElement {
  const view = document.createElement('div');
  view.innerHTML = renderToStaticMarkup(<ChartToolbar {...props(overrides)} />);
  return view.querySelector<HTMLElement>('[role="status"]')!;
}

function expectNotLive(node: HTMLElement, sourceTime: string) {
  const label = node.querySelector('[data-freshness-label]')!;
  expect(label.textContent).toBe(`Data as of ${dataAsOfTime(sourceTime)}`);
  expect(label.querySelector('time')?.getAttribute('dateTime')).toBe(sourceTime);
  expect(node.textContent).not.toMatch(/\bLive\b/);
  expect(node.innerHTML).not.toMatch(/text-success|bg-success/);
  expect(label.className).toContain('text-text-muted');
}

function expectLive(node: HTMLElement) {
  expect(node.querySelector('[data-freshness-label]')?.textContent).toBe('Live');
  expect(node.innerHTML).toContain('bg-success');
  expect(node.textContent).not.toContain('Data as of');
}

function chartToolbarStaleIsNotLive() {
  // The pool's envelope is stale: the chart reads as of the chain time that envelope stands at.
  const sourceTime = '2026-10-12T15:00:00.000Z';
  expectNotLive(status({ stale: true, staleSourceTime: sourceTime }), sourceTime);
  // The time shown is the pool's source time, not the candle watermark's (the newest trade's block time).
  const node = status({ freshness: connected(2 * HOUR), stale: true, staleSourceTime: sourceTime });
  expectNotLive(node, sourceTime);
  expect(node.querySelector('time')?.getAttribute('dateTime')).not.toBe(connected(2 * HOUR).sourceObservedAt);
  // Millions of blocks behind: the source time is weeks old.
  const weeks = at(30 * 24 * HOUR);
  expectNotLive(status({ stale: true, staleSourceTime: weeks }), weeks);
  // A connected stream over a stale source has nothing to retry.
  expect(status({ stale: true, staleSourceTime: sourceTime }).querySelector('button')?.classList.contains('invisible')).toBe(true);
  expect(status({ stale: true, staleSourceTime: sourceTime }).querySelector('button')?.classList.contains('hidden')).toBe(true);
  // A stale source over a broken stream still offers the retry beside its source time.
  const offline = status({ freshness: { ...connected(), connectionStatus: 'offline' }, stale: true, staleSourceTime: sourceTime });
  expectNotLive(offline, sourceTime);
  expect(offline.querySelector('button')?.classList.contains('invisible')).toBe(false);
  expect(offline.querySelector('button')?.classList.contains('hidden')).toBe(false);
}

function chartToolbarQuietCoinStaysLive() {
  // Nobody traded this coin for two hours, every service is current: the chart is live.
  expectLive(status({ freshness: connected(2 * HOUR) }));
  expectLive(status({ freshness: connected(30 * 24 * HOUR), stale: false, staleSourceTime: '2026-10-12T15:00:00.000Z' }));
  expectLive(status({}));
  // A current source never shows a pool source time, even when one is known.
  expect(status({ freshness: connected(2 * HOUR), staleSourceTime: at(HOUR) }).querySelector('time')).toBeNull();
}

function chartToolbarStaleWithoutSourceTimeKeepsStatus() {
  // Stale but no usable source time: the label is what the connection says.
  expectLive(status({ freshness: connected(2 * HOUR), stale: true }));
  expectLive(status({ freshness: connected(2 * HOUR), stale: true, staleSourceTime: null }));
  expectLive(status({ freshness: connected(2 * HOUR), stale: true, staleSourceTime: 'not a time' }));
  expect(status({ freshness: { ...connected(2 * HOUR), connectionStatus: 'degraded' }, stale: true }).querySelector('[data-freshness-label]')?.textContent).toBe('May be out of date');
  // A closed chart says so, stale or not.
  expect(status({ freshness: { ...connected(2 * HOUR), connectionStatus: 'closed' }, stale: true, staleSourceTime: at(HOUR) }).textContent).toContain('Chart closed');
  // Waiting for the first trade keeps its own label while no source time is known.
  expect(status({ waitingForFirstTrade: true, stale: true }).textContent).toContain('Waiting for trades');
  // A late source with a known time says when the data is from, also while the feed waits for trades.
  const waiting = at(HOUR);
  expectNotLive(status({ waitingForFirstTrade: true, stale: true, staleSourceTime: waiting }), waiting);
}

function chartToolbarBlockNumberEllipsizes() {
  for (const node of [status({ freshness: connected(2 * HOUR) }), status({ freshness: connected(2 * HOUR), stale: true, staleSourceTime: at(HOUR) })]) {
    const block = node.querySelector<HTMLElement>('[data-numeric]')!;
    expect(block.textContent).toBe('Last update at block 41234567');
    // Cut only with an ellipsis, the full text on hover.
    expect(block.className.split(' ')).toContain('truncate');
    expect(block.getAttribute('title')).toBe('Last update at block 41234567');
    expect(node.className.split(' ')).toContain('min-w-0');
    // The status label and the retry button never shrink.
    expect(node.firstElementChild?.className.split(' ')).toContain('shrink-0');
    expect(node.querySelector('button')?.className.split(' ')).toContain('shrink-0');
  }
  // A quiet coin keeps its block number beside a live status.
  expectLive(status({ freshness: connected(2 * HOUR) }));
}

describe('ChartToolbar data age', () => {
  it(chartToolbarStaleIsNotLive.name, chartToolbarStaleIsNotLive);
  it(chartToolbarQuietCoinStaysLive.name, chartToolbarQuietCoinStaysLive);
  it(chartToolbarStaleWithoutSourceTimeKeepsStatus.name, chartToolbarStaleWithoutSourceTimeKeepsStatus);
  it(chartToolbarBlockNumberEllipsizes.name, chartToolbarBlockNumberEllipsizes);
});
