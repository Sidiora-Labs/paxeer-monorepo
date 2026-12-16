'use client';

import { useEffect, useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { ArrowLeft, ChevronLeft } from 'lucide-react';
import { DesktopFooter } from '@/components/nav/DesktopFooter';
import { DesktopHeader } from '@/components/nav/DesktopHeader';
import { IconButton } from '@/components/ui/controls';
import { StepIndicator } from '@/components/ui/feedback';
import { FOCUS } from '@/components/ui/kit-styles';
import { PinnedActions } from '@/components/ui/primitives';
import { cn } from '@/lib/cn';
import { useKeyboardInset } from '@/widgets/shell/useKeyboardInset';
import { useFirstRunHeld } from './first-run-hold';
import { useOnboardingCopy } from './onboarding-copy';

/** Page title of a step: large title on the phone, 24 in the desktop card. */
export const FRAME_TITLE =
  'text-large-title font-bold text-pax-strong desktop:text-size-24 desktop:font-semibold';
/** Supporting line under a step title. */
export const FRAME_BODY = 'mt-2 text-callout text-pax-secondary';

/**
 * The desktop card follows a step change by morphing its height over the `morph` motion token (270 ms,
 * 0 under reduced motion).
 */
const MORPH_DURATION_VAR = '--motion-morph';
const MORPH_EASE_VAR = '--motion-ease-standard';
/** Height of the last desktop card, so the next step's card starts from it. */
let lastCardHeight = 0;

function isDesktop(): boolean {
  return (
    typeof document !== 'undefined' &&
    document.documentElement.getAttribute('data-interface') === 'desktop'
  );
}

/** A layout effect in the browser; nothing on the server (no warning in a server render). */
const useClientLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/** Morphs the height of the desktop card from the previous step's card and on every content change. */
function useCardMorph(card: React.RefObject<HTMLDivElement | null>) {
  useClientLayoutEffect(() => {
    const element = card.current;
    if (!element || !isDesktop() || typeof element.animate !== 'function') return;
    let animating: Animation | null = null;
    let current = element.getBoundingClientRect().height;
    const styles = getComputedStyle(document.documentElement);
    const duration = parseFloat(styles.getPropertyValue(MORPH_DURATION_VAR)) || 0;
    const easing = styles.getPropertyValue(MORPH_EASE_VAR).trim() || 'ease';
    const morph = (from: number, to: number) => {
      if (duration <= 0 || from <= 0 || Math.abs(from - to) < 1) return;
      animating?.cancel();
      animating = element.animate([{ height: `${from}px` }, { height: `${to}px` }], {
        duration,
        easing,
      });
      animating.onfinish = animating.oncancel = () => {
        animating = null;
      };
    };
    morph(lastCardHeight, current);
    lastCardHeight = current;
    const observer = new ResizeObserver(() => {
      if (animating) return;
      const next = element.getBoundingClientRect().height;
      if (Math.abs(next - current) < 1) return;
      const from = current;
      current = next;
      lastCardHeight = next;
      morph(from, next);
    });
    observer.observe(element.firstElementChild ?? element);
    return () => {
      observer.disconnect();
      animating?.cancel();
    };
  }, [card]);
}

export interface OnboardingFrameProps {
  /** `data-view` of the page root (`main`). */
  view: string;
  /** Header back; without it the frame draws no header (step 0, status pages). */
  onBack?: () => void;
  backLabel?: string;
  /** Optional step indicator in the header (the calling flow's segments). */
  steps?: { current: number; total: number; label: string };
  /** The pinned bottom area (buttons); in the desktop card it follows the content. */
  pinned?: ReactNode;
  pinnedFootnote?: ReactNode;
  pinnedAccessory?: ReactNode;
  /** Content is centred vertically between the insets (status pages) instead of flowing under the header. */
  centred?: boolean;
  /** The page does not scroll (welcome). */
  fixed?: boolean;
  /** Bottom pad (px) the phone content keeps free for the pinned area. */
  pinnedPad?: number;
  className?: string;
  children: ReactNode;
}

/**
 * The full-screen onboarding frame outside the shell.
 * Phone: `surface.raised`, column W centred above 480, a 44 header with the back control and an optional
 * step indicator, content 24 below it, a pinned slot 16 above the bottom inset riding 8 above the keyboard.
 * Desktop (first-run frame): the brand-only header, a 32 "Back" link, a card of at most 420 that starts 80
 * below the header and morphs its height between steps, the privacy-only footer.
 */
export function OnboardingFrame({
  view,
  onBack,
  backLabel,
  steps,
  pinned,
  pinnedFootnote,
  pinnedAccessory,
  centred = false,
  fixed = false,
  pinnedPad,
  className,
  children,
}: OnboardingFrameProps) {
  const copy = useOnboardingCopy();
  const keyboard = useKeyboardInset();
  const held = useFirstRunHeld();
  const card = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLElement>(null);
  const pinnedHost = useRef<HTMLDivElement>(null);
  useCardMorph(card);
  useClientLayoutEffect(() => {
    const element = frame.current;
    const actions = pinnedHost.current?.firstElementChild;
    if (!fixed || !element || !(actions instanceof HTMLElement)) return;
    const measure = () => {
      const bottom = parseFloat(getComputedStyle(actions).bottom) || 0;
      element.style.setProperty(
        '--onboarding-pinned-height',
        `${actions.getBoundingClientRect().height + bottom}px`
      );
      // An enclosing lock screen can place its return control above this frame.
      element.style.setProperty(
        '--onboarding-frame-top',
        `${Math.max(0, element.getBoundingClientRect().top)}px`
      );
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(actions);
    observer?.observe(element);
    if (element.parentElement) observer?.observe(element.parentElement);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [fixed, Boolean(pinned), keyboard]);
  const back = backLabel ?? copy.back;
  // The kit's pinned area sits 16 above `--safe-area-bottom`; with the keyboard open it sits 8 above it.
  const pinnedStyle =
    keyboard > 0 ? ({ '--safe-area-bottom': `${keyboard - 8}px` } as CSSProperties) : undefined;
  const pad = pinned ? (pinnedPad ?? 80) : 32;
  return (
    <main
      ref={frame}
      data-view={view}
      data-first-run-hold={held ? '' : undefined}
      className={cn(
        'relative mx-auto flex w-full max-w-column flex-col bg-pax-surface text-pax-primary',
        // A fixed page fills the viewport; on a short landscape viewport it keeps a floor and the document scrolls.
        fixed
          ? 'phone:h-[calc(100dvh-var(--onboarding-frame-top,0px))] phone:min-h-[560px]'
          : 'min-h-dvh',
        'phone:pt-[var(--safe-area-top)]',
        'desktop:min-h-dvh desktop:max-w-none desktop:bg-pax-page',
        className
      )}
    >
      <div className="hidden desktop:block">
        <DesktopHeader variant="brand-only" />
      </div>
      {onBack && (
        <header className="sticky top-0 z-header flex h-header shrink-0 items-center gap-2 bg-pax-surface pl-1.5 pr-4 desktop:hidden">
          <IconButton label={back} glyph={24} onClick={onBack}>
            <ChevronLeft aria-hidden="true" />
          </IconButton>
          {steps && (
            <StepIndicator
              current={steps.current}
              total={steps.total}
              label={steps.label}
              className="mr-[34px] flex-1"
            />
          )}
        </header>
      )}
      <div className="contents desktop:mx-auto desktop:block desktop:w-full desktop:max-w-form-narrow desktop:flex-1 desktop:px-4 desktop:pb-12 desktop:pt-20">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className={cn(
              // A block-level flex box so its negative margin keeps the card's top 80 below the header.
              'hidden h-8 w-fit items-center gap-1 rounded-control text-subhead font-semibold text-pax-action-text desktop:-mt-10 desktop:mb-2 desktop:flex',
              FOCUS
            )}
          >
            <ArrowLeft aria-hidden="true" className="size-4" />
            {back}
          </button>
        )}
        <div
          ref={card}
          data-slot="first-run-card"
          className="contents desktop:block desktop:overflow-hidden desktop:rounded-card desktop:bg-pax-card"
        >
          <div className="contents desktop:flex desktop:flex-col desktop:p-6">
            <div
              className={cn(
                'flex min-h-0 flex-1 flex-col px-4 desktop:px-0',
                centred
                  ? 'items-center justify-center text-center'
                  : onBack
                    ? 'pt-6 desktop:pt-0'
                    : '',
                !fixed && 'phone:pb-[var(--frame-pad)]'
              )}
              style={
                fixed
                  ? undefined
                  : ({ '--frame-pad': `calc(var(--safe-area-bottom) + ${pad}px)` } as CSSProperties)
              }
            >
              {children}
            </div>
            {pinned && (
              <div ref={pinnedHost} style={pinnedStyle} className="desktop:mt-6">
                <PinnedActions
                  footnote={pinnedFootnote}
                  accessory={pinnedAccessory}
                  className="desktop:static desktop:mx-0 desktop:max-w-none desktop:px-0 desktop:before:hidden"
                >
                  {pinned}
                </PinnedActions>
              </div>
            )}
          </div>
        </div>
      </div>
      <div className="hidden desktop:block">
        <DesktopFooter variant="privacy-only" />
      </div>
    </main>
  );
}
