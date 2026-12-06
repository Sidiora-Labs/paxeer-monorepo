'use client';

import { useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ChevronLeft, X } from 'lucide-react';
import { DesktopFooter } from '@/components/nav/DesktopFooter';
import { DesktopHeader } from '@/components/nav/DesktopHeader';
import { IconButton } from '@/components/ui/controls';
import { StepIndicator } from '@/components/ui/feedback';
import { FOCUS } from '@/components/ui/kit-styles';
import { hideSiblings } from '@/components/ui/overlay/layers';
import { PinnedActions } from '@/components/ui/primitives';
import { cn } from '@/lib/cn';
import { useInterface } from '@/theme/interface';
import { ShellCoreContext } from '@/widgets/shell/context';
import { useKeyboardInset } from '@/widgets/shell/useKeyboardInset';
import type { SetupHost } from './types';
import { useSetupWords } from './wording';

/** Page title of a step: large title on the phone, 24 in the desktop card. */
export const STEP_TITLE =
  'text-large-title font-bold text-pax-strong desktop:text-size-24 desktop:font-semibold';
/** Supporting line under a step title. */
export const STEP_BODY = 'mt-2 text-callout text-pax-secondary';

export interface SetupFrameProps {
  host: SetupHost;
  embedded?: boolean;
  /** `data-view` of the frame root. */
  view: string;
  /** Header back (or close on the first step of the shell host); none on steps that cannot go back. */
  onBack?: () => void;
  /** The header control is a close cross (leaving the flow from its first step inside the shell). */
  closes?: boolean;
  steps?: { current: number; total: number };
  /** The one main button of the step; pinned on the phone, the last row of the card on the desktop. */
  pinned?: ReactNode;
  pinnedFootnote?: ReactNode;
  /** The phrase step's wider card (3 x 4 grid on the desktop). */
  wide?: boolean;
  /** Content centred (the done step). */
  centred?: boolean;
  children: ReactNode;
  notice?: ReactNode;
}

/**
 * `windowed`: the desktop shell flow, drawn inside the shell's `WindowLayer` (R42), which gives the page, the
 * brand-only header, the Close control, the column and the scroll; the frame keeps the card and, after the first
 * step, its Back link.
 */
function Frame({
  host,
  view,
  onBack,
  closes,
  steps,
  pinned,
  pinnedFootnote,
  wide,
  centred,
  children,
  notice,
  windowed = false,
  embedded = false,
}: SetupFrameProps & { windowed?: boolean }) {
  const W = useSetupWords();
  const keyboard = useKeyboardInset();
  const backLabel = closes ? W.close : W.back;
  const pinnedStyle =
    keyboard > 0 ? ({ '--safe-area-bottom': `${keyboard - 8}px` } as CSSProperties) : undefined;
  const stepLabel = steps ? W.stepLabel(steps.current, steps.total) : '';
  return (
    <main
      data-view={view}
      data-setup-host={host}
      className={cn(
        'relative mx-auto flex w-full max-w-column flex-col bg-pax-surface text-pax-primary',
        'phone:pt-[var(--safe-area-top)]',
        embedded
          ? 'desktop:my-8 desktop:max-w-form-narrow desktop:bg-transparent'
          : windowed
            ? 'desktop:max-w-none desktop:bg-transparent'
            : 'min-h-dvh desktop:max-w-none desktop:bg-pax-page'
      )}
    >
      {!windowed && !embedded && (
        <div className="hidden desktop:block">
          <DesktopHeader variant="brand-only" />
        </div>
      )}
      <header className="sticky top-0 z-header flex h-header shrink-0 items-center gap-2 bg-pax-surface ps-1.5 pe-4 desktop:hidden">
        {onBack ? (
          <IconButton label={backLabel} glyph={24} onClick={onBack}>
            {closes ? (
              <X aria-hidden="true" />
            ) : (
              <ChevronLeft aria-hidden="true" className="rtl:rotate-180" />
            )}
          </IconButton>
        ) : (
          <span aria-hidden="true" className="size-hit shrink-0" />
        )}
        {steps && (
          <StepIndicator
            current={steps.current}
            total={steps.total}
            label={stepLabel}
            className="me-hit flex-1"
          />
        )}
      </header>
      <div
        className={cn(
          'contents desktop:mx-auto desktop:block desktop:w-full desktop:flex-1',
          windowed || embedded
            ? 'desktop:max-w-none'
            : cn(
                'desktop:px-4 desktop:pb-12 desktop:pt-20',
                wide ? 'desktop:max-w-phrase-card' : 'desktop:max-w-form-narrow'
              )
        )}
      >
        {onBack && !(windowed && closes) && (
          <button
            type="button"
            onClick={onBack}
            className={cn(
              'hidden h-hit items-center gap-1 rounded-control text-subhead font-semibold text-pax-action-text desktop:mb-2 desktop:inline-flex dense:h-8',
              !windowed && !embedded && 'desktop:-mt-10',
              FOCUS
            )}
          >
            {closes ? (
              <X aria-hidden="true" className="size-icon-sm" />
            ) : (
              <ArrowLeft aria-hidden="true" className="size-icon-sm rtl:rotate-180" />
            )}
            {backLabel}
          </button>
        )}
        <div
          data-slot="setup-card"
          className="contents desktop:block desktop:overflow-hidden desktop:rounded-card desktop:bg-pax-card"
        >
          <div className="contents desktop:flex desktop:flex-col desktop:p-6">
            {steps && (
              <StepIndicator
                current={steps.current}
                total={steps.total}
                label={stepLabel}
                className="hidden desktop:mb-6 desktop:flex"
              />
            )}
            <div
              className={cn(
                'flex min-h-0 flex-1 flex-col px-4 pt-6 desktop:px-0 desktop:pt-0',
                centred && 'items-center justify-center text-center',
                // The pinned band (button, its 16 lift and a footnote line) keeps the end of the content free.
                pinned && !embedded
                  ? 'phone:pb-[calc(var(--safe-area-bottom)+var(--size-button)+var(--size-hit)+var(--space-section))]'
                  : 'phone:pb-8'
              )}
            >
              {children}
              {notice}
            </div>
            {pinned && (
              <div style={pinnedStyle} className={cn('desktop:mt-6', embedded && 'mt-6')}>
                <PinnedActions
                  footnote={pinnedFootnote}
                  className={cn(
                    'desktop:static desktop:mx-0 desktop:max-w-none desktop:px-0 desktop:before:hidden',
                    embedded && 'static mx-0 max-w-none before:hidden'
                  )}
                >
                  {pinned}
                </PinnedActions>
              </div>
            )}
          </div>
        </div>
      </div>
      {!windowed && !embedded && (
        <div className="hidden desktop:block">
          <DesktopFooter variant="privacy-only" />
        </div>
      )}
    </main>
  );
}

/**
 * The frame of a setup step. First run: the page itself (signed-out frame). Shell on the desktop: in place, inside
 * the shell's `WindowLayer` that its host opens (R42: a view never builds its own full-window layer). Shell on the
 * phone: a full-window layer above the shell, with its own scroll; the shell under it is inert while it is up, and a
 * dialog of the flow (or of the shell) opened above it makes the layer inert in turn.
 */
export function SetupFrame(props: SetupFrameProps) {
  const core = useContext(ShellCoreContext);
  const rootInterface = useInterface();
  const desktop = (core?.interface ?? rootInterface) === 'desktop';
  const [mounted, setMounted] = useState(false);
  const layer = useRef<HTMLDivElement>(null);
  useEffect(() => setMounted(true), []);
  const phoneLayer = props.host === 'shell' && !desktop;
  // The shell under the phone layer is out of reach: inert and hidden from assistive technology. No scroll lock:
  // the opaque layer covers the window.
  useEffect(() => {
    if (!mounted || !phoneLayer || !layer.current) return;
    return hideSiblings(layer.current);
  }, [mounted, phoneLayer]);
  if (props.host === 'first-run') return <Frame {...props} />;
  if (desktop) return <Frame {...props} windowed />;
  if (!mounted) return null;
  return createPortal(
    <div
      ref={layer}
      data-setup-layer=""
      className="fixed inset-0 z-bottom-sheet overflow-y-auto overscroll-contain bg-pax-surface"
    >
      <Frame {...props} />
    </div>,
    document.body
  );
}
