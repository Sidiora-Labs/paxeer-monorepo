'use client';

/**
 * A one-line figure of the token page fitted by the kit (R37): `useFitText` steps it down the interface's ramp to
 * the floor, and at the floor the figure is compacted with the kit's `compactFigure` (K, M, B, T). Never wrapped,
 * never ended with "…". `role` names the visible text (a hidden copy of the whole text is the measure).
 */

import { useRef, useState, type ElementType } from 'react';
import { compactFigure, useFitText } from '@/components/ui/amount';
import { cn } from '@/lib/cn';

export function Figure({
  text,
  className,
  role,
  as: Tag = 'p',
  compact: shorten = compactFigure,
}: {
  text: string;
  className?: string;
  role?: string;
  as?: ElementType;
  /** The figure's form at the floor; the kit's `compactFigure` unless a view states its own grouping rule. */
  compact?: (text: string) => string;
}) {
  const ref = useRef<HTMLElement>(null);
  const measure = useRef<HTMLSpanElement>(null);
  const [compact, setCompact] = useState(false);
  useFitText(ref, text, { measure, onCompact: setCompact });
  const shown = compact ? shorten(text) : text;
  return (
    <Tag
      ref={ref}
      aria-label={shown !== text ? text : undefined}
      className={cn('block w-full min-w-0 whitespace-nowrap', className)}
    >
      <span data-role={role}>{shown}</span>
      {/* In flow at no height: the box asks for the whole text's width, so a compacted figure grows back. */}
      <span aria-hidden="true" className="pointer-events-none invisible block h-0 overflow-hidden">
        <span ref={measure} className="inline-block whitespace-nowrap">
          {text}
        </span>
      </span>
    </Tag>
  );
}
