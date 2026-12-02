'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { compactFigure, useFitText } from '@/components/ui';

export function compactAccountFigure(text: string): string {
  const compacted = compactFigure(text);
  const match = /^(.*?)(\d+(?:\.\d+)?)e(\d+)(.*)$/.exec(compacted);
  if (!match) return compacted;
  const [, prefix, mantissa, exponent, suffix] = match;
  const [whole, fraction = ''] = mantissa.split('.');
  const power = Number(exponent) - fraction.length - 12;
  const units = BigInt(whole + fraction);
  const trillions = power >= 0 ? units * 10n ** BigInt(power) : units / 10n ** BigInt(-power);
  return `${prefix}${new Intl.NumberFormat('en', { useGrouping: true }).format(trillions)}T${suffix}`;
}

function AccountRowFigure({ value }: { value: string }) {
  const target = useRef<HTMLSpanElement>(null);
  const measure = useRef<HTMLSpanElement>(null);
  const [compact, setCompact] = useState(false);
  useLayoutEffect(() => {
    const element = target.current;
    const probe = measure.current;
    if (!element || !probe) return;
    const fit = () => setCompact(probe.scrollWidth > element.clientWidth);
    fit();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    observer.observe(probe);
    return () => observer.disconnect();
  }, [value]);
  return (
    <span
      ref={target}
      data-ui="fit-text"
      aria-label={value}
      className="relative block w-full min-w-0 whitespace-nowrap text-caption tabular-nums"
    >
      {compact ? compactAccountFigure(value) : value}
      <span
        aria-hidden="true"
        className="pointer-events-none invisible absolute inset-x-0 top-0 h-0 overflow-hidden"
      >
        <span ref={measure} className="inline-block whitespace-nowrap">
          {value}
        </span>
      </span>
    </span>
  );
}

function AccountTotalFigure({ value }: { value: string }) {
  const target = useRef<HTMLSpanElement>(null);
  const measure = useRef<HTMLSpanElement>(null);
  const [compact, setCompact] = useState(false);
  useFitText(target, value, { measure, onCompact: setCompact });
  return (
    <span
      ref={target}
      data-ui="fit-text"
      aria-label={value}
      className="relative block w-full min-w-0 whitespace-nowrap text-amount font-semibold tabular-nums"
    >
      {compact ? compactAccountFigure(value) : value}
      <span
        aria-hidden="true"
        className="pointer-events-none invisible absolute inset-x-0 top-0 h-0 overflow-hidden"
      >
        <span ref={measure} className="inline-block whitespace-nowrap">
          {value}
        </span>
      </span>
    </span>
  );
}

export function AccountFigure({ value, row = false }: { value: string; row?: boolean }) {
  return row ? <AccountRowFigure value={value} /> : <AccountTotalFigure value={value} />;
}
