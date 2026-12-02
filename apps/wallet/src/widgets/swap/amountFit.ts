'use client';

/**
 * Measured fit of a swap amount: the largest step of the type ramp (36 down to 13) at which the text fits the
 * cell's width, measured with the cell's own font. The amount is never cut and never ends in an ellipsis.
 */
import { useLayoutEffect, useState, type RefObject } from 'react';

/**
 * Steps of the type ramp, largest first, as role utilities (static strings, so the build keeps them). The rendered
 * size of each step depends on the interface's ramp, so it is read from the page, never assumed.
 */
export const FIT_STEPS = [
  'text-amount',
  'text-large-title',
  'text-price',
  'text-body',
  'text-callout',
  'text-subhead',
  'text-footnote',
] as const;

export type FitStep = (typeof FIT_STEPS)[number];

/** The first (largest) step whose measured width fits `room`; the smallest step when none fits. */
export function pickFit(widthAt: (step: FitStep) => number, room: number): FitStep {
  if (!(room > 0)) return FIT_STEPS[0];
  for (const step of FIT_STEPS) {
    if (widthAt(step) <= room) return step;
  }
  return FIT_STEPS[FIT_STEPS.length - 1];
}

let canvas: HTMLCanvasElement | null = null;

function textWidth(text: string, style: CSSStyleDeclaration, px: number): number {
  canvas ??= document.createElement('canvas');
  const context = canvas.getContext('2d');
  if (!context) return 0;
  context.font = `${style.fontWeight} ${px}px ${style.fontFamily}`;
  return context.measureText(text).width;
}

/** Rendered font size (px) of each step, read from a probe inside `host`. */
function stepSizes(host: HTMLElement): Map<FitStep, number> {
  const sizes = new Map<FitStep, number>();
  const probe = document.createElement('span');
  probe.setAttribute('aria-hidden', 'true');
  probe.style.position = 'absolute';
  probe.style.visibility = 'hidden';
  host.appendChild(probe);
  for (const step of FIT_STEPS) {
    probe.className = step;
    sizes.set(step, Number.parseFloat(window.getComputedStyle(probe).fontSize) || 0);
  }
  probe.remove();
  return sizes;
}

/** Fits `text` into the element's content width; re-measures when the element resizes. */
export function useAmountFit(ref: RefObject<HTMLElement | null>, text: string): FitStep {
  const [step, setStep] = useState<FitStep>(FIT_STEPS[0]);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const run = () => {
      const style = window.getComputedStyle(element);
      const room =
        element.clientWidth -
        Number.parseFloat(style.paddingLeft || '0') -
        Number.parseFloat(style.paddingRight || '0');
      const sizes = stepSizes(element);
      setStep(
        pickFit((candidate) => textWidth(text || '0', style, sizes.get(candidate) ?? 0), room)
      );
    };
    run();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(run);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, text]);
  return step;
}
