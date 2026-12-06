'use client';

/**
 * Token price chart: a line at the plot height its class gives (160 on the phone), no fill,
 * grid or axis.
 * Scrubbing (pointer or keyboard) moves a cursor to the nearest point; the
 * line left of it keeps the range colour, right of it turns tertiary, and a
 * dashed baseline marks the first point's price.
 *
 * Drawn here rather than with the kit's chart block, which lacks the scrub
 * details, keyboard, refetch and error states (kit gap: chart block 6.38).
 */

import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useTokenDetailWords, useTokenDetailLocale } from './words';
import type { Locale } from '@/lib/locale';
import { formatDate } from '@/lib/locale/formatters';
import { Spinner } from '@/components/ui/feedback';
import { cn } from '@/lib/cn';
import { RegionMessage } from '@/widgets/portfolio/states';
import { usePortfolioWords } from '@/widgets/portfolio/words';
import type { TokenChartView } from './tokenViewStates';

export interface ChartPoint {
  time: number;
  price: number;
}

export interface PriceChartProps {
  points: readonly ChartPoint[];
  /** First load of the page: the shimmer block. */
  loading?: boolean;
  /** A range change is loading: the previous line in tertiary with a spinner. */
  refetching?: boolean;
  /** The line shown while refetching (the last range's points). */
  previous?: readonly ChartPoint[];
  error?: boolean;
  state?: TokenChartView['state'];
  onRetry?: () => void;
  /** The range change is ≥ 0 (success colour) or < 0 (danger). */
  positive: boolean;
  /** Accessible summary: "Price chart, {range}, {change}". */
  label: string;
  onScrub?: (point: ChartPoint | null) => void;
  /** Height class of the plot; the drawing follows the measured box. */
  className?: string;
}

const PLOT_TOP = 24;
const PLOT_FOOT = 4;
const RIGHT_INSET = 16;
const LABEL_EDGE = 16;
const TERTIARY = 'var(--color-text-tertiary)';
const RAISED = 'var(--color-surface-card)';

export function scrubTimeLabel(time: number, locale: Locale = 'en'): string {
  return formatDate(time, locale, { timeStyle: 'short' });
}

function geometry(points: readonly ChartPoint[], width: number, height: number) {
  const PLOT_BOTTOM = height - PLOT_FOOT;
  const prices = points.map((point) => point.price);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const span = max - min;
  const plotWidth = Math.max(1, width - RIGHT_INSET);
  const x = (index: number) => (points.length > 1 ? (index / (points.length - 1)) * plotWidth : 0);
  const y = (price: number) =>
    span > 0
      ? PLOT_TOP + (1 - (price - min) / span) * (PLOT_BOTTOM - PLOT_TOP)
      : (PLOT_TOP + PLOT_BOTTOM) / 2;
  const path = (from: number, to: number) =>
    points
      .slice(from, to + 1)
      .map(
        (point, offset) =>
          `${offset ? 'L' : 'M'}${x(from + offset).toFixed(2)},${y(point.price).toFixed(2)}`
      )
      .join(' ');
  return { x, y, path, plotWidth, plotBottom: PLOT_BOTTOM };
}

export function PriceChart({
  points,
  loading = false,
  refetching = false,
  previous,
  error = false,
  state,
  onRetry,
  positive,
  label,
  onScrub,
  className = 'h-plot',
}: PriceChartProps) {
  const words = useTokenDetailWords();
  const locale = useTokenDetailLocale();
  const w = usePortfolioWords();
  const box = useRef<HTMLDivElement>(null);
  const timeRef = useRef<HTMLSpanElement>(null);
  const [width, setWidth] = useState(375);
  const [height, setHeight] = useState(160);
  const [cursor, setCursor] = useState<number | null>(null);
  const [labelWidth, setLabelWidth] = useState(0);

  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const measure = () => {
      if (element.clientWidth > 0) setWidth(element.clientWidth);
      if (element.clientHeight > 0) setHeight(element.clientHeight);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    setLabelWidth(timeRef.current?.offsetWidth ?? 0);
  }, [cursor]);

  const drawn =
    refetching && points.length < 2 && previous && previous.length > 1 ? previous : points;
  const hasLine = drawn.length > 0;
  const failed = error || state === 'failed';
  const interactive = points.length > 1 && !refetching && !failed && !loading;
  const stroke = positive ? 'var(--color-status-success)' : 'var(--color-status-danger)';

  const scrubTo = (index: number | null) => {
    if (index === null || !interactive) {
      setCursor(null);
      onScrub?.(null);
      return;
    }
    const clamped = Math.min(points.length - 1, Math.max(0, index));
    setCursor(clamped);
    onScrub?.(points[clamped]);
  };

  const fromPointer = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const plotWidth = Math.max(1, (rect.width || width) - RIGHT_INSET);
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / plotWidth));
    scrubTo(Math.round(ratio * (points.length - 1)));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!interactive) return;
    const last = points.length - 1;
    const keys: Record<string, () => number | null> = {
      ArrowLeft: () => (cursor === null ? last : cursor - 1),
      ArrowRight: () => (cursor === null ? last : cursor + 1),
      Home: () => 0,
      End: () => last,
      Escape: () => null,
    };
    const next = keys[event.key];
    if (!next) return;
    if (event.key !== 'Escape' || cursor !== null) event.preventDefault();
    scrubTo(next());
  };

  if (loading) {
    return (
      <div
        aria-hidden="true"
        data-role="chart-loading"
        className={cn('w-full animate-pulse rounded-inset bg-pax-container-high', className)}
      />
    );
  }

  if (failed && !refetching) {
    return (
      <div
        data-ui="price-chart"
        data-state="failed"
        className={cn('flex w-full flex-col items-center justify-center', className)}
      >
        <RegionMessage
          tone="unavailable"
          text={w.chartFailed}
          action={onRetry ? { label: w.tryAgain, onPress: onRetry } : undefined}
        />
        <p className="text-footnote text-pax-secondary">{words.chartSource}</p>
      </div>
    );
  }

  if (state === 'unsupported' && !refetching) {
    return (
      <div
        data-ui="price-chart"
        data-state="unsupported"
        className={cn('flex w-full items-center justify-center', className)}
      >
        <RegionMessage tone="empty" text={words.chartUnsupported} />
      </div>
    );
  }

  const { x, y, path, plotWidth, plotBottom } = geometry(
    hasLine
      ? drawn
      : [
          { time: 0, price: 0 },
          { time: 1, price: 0 },
        ],
    width,
    height
  );
  const HEIGHT = height;
  const PLOT_BOTTOM = plotBottom;
  const scrubbing = cursor !== null && interactive && cursor < points.length;
  const cursorX = scrubbing ? x(cursor) : 0;
  const labelLeft = Math.max(
    0,
    Math.min(Math.max(cursorX - labelWidth / 2, LABEL_EDGE), width - LABEL_EDGE - labelWidth)
  );
  const lastIndex = drawn.length - 1;

  return (
    <div
      ref={box}
      role="img"
      tabIndex={0}
      aria-label={label}
      data-ui="price-chart"
      data-state={refetching ? 'loading' : (state ?? (points.length ? 'ok' : 'empty'))}
      className={cn(
        'relative w-full touch-none select-none rounded-inset outline-none focus-visible:shadow-focus-inset',
        className
      )}
      onPointerDown={(event) => {
        if (!interactive) return;
        event.currentTarget.setPointerCapture?.(event.pointerId);
        fromPointer(event);
      }}
      onPointerMove={(event) => {
        if (!interactive) return;
        if (event.buttons || event.pointerType === 'mouse' || cursor !== null) fromPointer(event);
      }}
      onPointerUp={() => scrubTo(null)}
      onPointerCancel={() => scrubTo(null)}
      onPointerLeave={() => scrubTo(null)}
      onKeyDown={onKeyDown}
      onBlur={() => cursor !== null && scrubTo(null)}
    >
      {
        <>
          <svg
            aria-hidden="true"
            width="100%"
            height={HEIGHT}
            viewBox={`0 0 ${width} ${HEIGHT}`}
            preserveAspectRatio="none"
            className="block overflow-visible"
          >
            {!hasLine ? (
              <line
                x1={0}
                x2={plotWidth}
                y1={HEIGHT / 2}
                y2={HEIGHT / 2}
                stroke={TERTIARY}
                strokeWidth={2}
              />
            ) : refetching ? (
              <path
                d={path(0, lastIndex)}
                fill="none"
                stroke={TERTIARY}
                strokeWidth={2}
                strokeLinejoin="round"
              />
            ) : scrubbing ? (
              <>
                <line
                  data-role="chart-baseline"
                  x1={0}
                  x2={plotWidth}
                  y1={y(points[0].price)}
                  y2={y(points[0].price)}
                  stroke={TERTIARY}
                  strokeWidth={1}
                  strokeDasharray="4 4"
                />
                <line
                  x1={cursorX}
                  x2={cursorX}
                  y1={PLOT_TOP}
                  y2={PLOT_BOTTOM}
                  stroke={TERTIARY}
                  strokeWidth={1}
                />
                <path
                  data-role="chart-line"
                  d={path(0, cursor)}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={2}
                  strokeLinejoin="round"
                />
                {cursor < lastIndex && (
                  <path
                    d={path(cursor, lastIndex)}
                    fill="none"
                    stroke={TERTIARY}
                    strokeWidth={2}
                    strokeLinejoin="round"
                  />
                )}
                <circle
                  cx={cursorX}
                  cy={y(points[cursor].price)}
                  r={6}
                  fill={stroke}
                  stroke={RAISED}
                  strokeWidth={2}
                />
              </>
            ) : (
              <>
                <path
                  data-role="chart-line"
                  d={path(0, lastIndex)}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={2}
                  strokeLinejoin="round"
                />
                <circle
                  cx={x(lastIndex)}
                  cy={y(drawn[lastIndex].price)}
                  r={4}
                  fill={stroke}
                  stroke={RAISED}
                  strokeWidth={2}
                />
              </>
            )}
          </svg>
          {scrubbing && (
            <span
              ref={timeRef}
              data-role="chart-time"
              className="absolute top-0 max-w-full break-words text-caption tabular-nums text-pax-secondary"
              style={{ left: labelLeft }}
            >
              {scrubTimeLabel(points[cursor].time, locale)}
            </span>
          )}
          {refetching && (
            <span className="absolute inset-0 flex items-center justify-center">
              <Spinner size={20} label={w.loadingChart} />
            </span>
          )}
          {!hasLine && !refetching && (
            <p className="absolute inset-x-0 top-1/2 mt-3 text-center text-footnote text-pax-secondary">
              {words.noPriceData}
            </p>
          )}
        </>
      }
    </div>
  );
}
