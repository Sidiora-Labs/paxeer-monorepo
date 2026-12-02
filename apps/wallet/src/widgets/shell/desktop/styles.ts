/**
 * Class strings shared by the pieces of the desktop frame. Token utilities only (TOKEN-MAP);
 * focus comes from the kit's keyboard-only ring.
 */
import { FOCUS, FOCUS_INSET, HAIRLINE, STROKE_STRONG } from '@/components/ui/kit-styles';

/**
 * The edge of a header trigger whose popover is open: the filled control takes the kit's strong edge (3:1 against
 * the page in both themes), the same role as a selected mark.
 */
export const OPEN_EDGE = STROKE_STRONG;

export { FOCUS, FOCUS_INSET, HAIRLINE };

/** Hover and press layers of a neutral control, with the standard 150 ms change. */
export const HOVER =
  'transition-colors duration-fast ease-standard hover:bg-pax-state-hover active:bg-pax-state-pressed';

/** A 44 high pill in the header (network, account, search). */
export const HEADER_PILL = `inline-flex h-hit min-w-0 items-center gap-2 rounded-full px-3 text-callout font-medium text-pax-primary ${HOVER} ${FOCUS}`;

/** A 44 circle in the header (theme, search below 1280). */
export const HEADER_CIRCLE = `inline-flex size-hit shrink-0 items-center justify-center rounded-full text-pax-secondary hover:text-pax-primary ${HOVER} ${FOCUS}`;

/** A text link of the footer. */
// Hit area by padding with a matching negative margin: the text stays put, the target reaches 44×44.
export const FOOTER_LINK = `-mx-2 inline-flex min-h-hit min-w-hit items-center justify-center gap-1 px-2 rounded-control text-pax-secondary transition-colors duration-fast ease-standard hover:text-pax-primary ${FOCUS}`;

/** A quiet text button (back link, toast action). */
export const TEXT_BUTTON = `inline-flex min-h-hit items-center gap-1 rounded-control px-2 text-callout font-medium text-pax-action-text ${HOVER} ${FOCUS}`;

/** The heading of a desktop page (24/32 semibold on the desktop ramp). */
export const PAGE_HEADING =
  'min-w-0 text-heading font-semibold tracking-title text-pax-strong outline-none';

export const PANE_HEADING = 'min-w-0 text-title font-semibold text-pax-strong outline-none';

export const PAGE_ENTER =
  'motion-safe:animate-[desktopPageEnter_var(--motion-page)_var(--motion-ease-out)]';
export const PAGE_MOTION_CSS = `@keyframes desktopPageEnter {
  from { opacity: 0; transform: translateY(var(--space-1)); }
  to { opacity: 1; transform: translateY(0); }
}`;

export const TOAST_EXIT =
  'motion-safe:animate-[desktopToastExit_var(--motion-page)_var(--motion-ease-out)_forwards]';
export const TOAST_MOTION_CSS = `@keyframes desktopToastExit {
  to { opacity: 0; transform: translateY(calc(-1 * var(--offset-toast-enter))); }
}`;
