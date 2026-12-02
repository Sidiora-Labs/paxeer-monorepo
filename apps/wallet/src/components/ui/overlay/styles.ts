import { POPOVER_OFFSET_PX, WINDOW_MARGIN_PX } from '@/theme/tokens';
/**
 * Class strings of the overlay kit. Every colour, radius, shadow, layer, size and motion value comes from the
 * token file through its utilities; nothing here carries a raw value.
 *
 * Motion: `data-state="closed"` is the enter start and the exit end. Entering takes the popup-in / dialog
 * durations, leaving the popup-out duration; every duration is 0 under reduced motion (token file), and the
 * overlay then leaves at once (presence.ts reads the computed duration).
 */

/** Radius of a desktop popover and dialog (nearest token step; see the needs file). */
const PANEL_RADIUS = 'rounded-20';

export const OVERLAY = {
  /* ---------------------------------------------------------------- modal layers */
  /**
   * The layer's own root on `body`: one stacking context per modal layer, at the dialog layer. Out of the page's
   * flow (fixed, no size), so opening a layer never changes the document's height or width.
   */
  dialogRoot: 'fixed left-0 top-0 size-0 z-dialog',
  /** Full-window box that centres the panel and keeps the window margin (16). */
  dialogPositioner: 'group/overlay fixed inset-0 flex items-center justify-center p-4',
  scrim:
    'absolute inset-0 bg-pax-scrim desktop:bg-pax-scrim-desktop desktop:backdrop-blur-[var(--blur-scrim-desktop)] transition-opacity duration-backdrop ease-standard group-data-[state=closed]/overlay:opacity-0 group-data-[state=closed]/overlay:duration-popup-out',
  /** Panel: a column whose body scrolls between a fixed header and a fixed action row; never taller than the window less 32. */
  dialogPanel: [
    'relative flex w-full max-h-[calc(100dvh-2*var(--space-gutter))] flex-col gap-5 overflow-hidden py-6 outline-none',
    PANEL_RADIUS,
    'bg-pax-raised-sheet text-pax-primary shadow-float',
    'transition-[opacity,scale] duration-dialog ease-standard',
    'group-data-[state=closed]/overlay:scale-[var(--scale-popup)] group-data-[state=closed]/overlay:opacity-0 group-data-[state=closed]/overlay:duration-popup-out',
  ].join(' '),
  dialogWidth: {
    420: 'max-w-dialog-420',
    480: 'max-w-dialog-480',
    512: 'max-w-dialog-512',
  } as Record<420 | 480 | 512, string>,
  dialogHeader: 'flex min-h-hit shrink-0 items-center gap-2 px-6',
  /** 44 controls whose glyph lines up with the panel padding. */
  dialogHeaderControl: 'text-pax-secondary first:-ms-3 last:-me-3',
  dialogTitle: 'min-w-0 flex-1 text-title font-semibold text-pax-primary outline-none',
  /** The close control keeps the end of the row also when the title is hidden. */
  dialogClose: 'ms-auto',
  dialogBody: 'relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 text-body',
  dialogFooter: 'flex shrink-0 items-center justify-end gap-3 px-6',

  alertPanel: 'px-6',
  alertTitle: 'text-title font-semibold text-pax-primary outline-none',
  alertBody: 'min-h-0 overflow-y-auto overscroll-contain text-subhead text-pax-secondary',
  alertButton: '',
  alertActions: 'flex shrink-0 flex-wrap items-center justify-end gap-3',

  /* ---------------------------------------------------------------- popover */
  /**
   * Out of the page's flow like the dialog root; inside a dialog the root sits in the dialog's stacking context,
   * above its panel.
   */
  popoverRoot: 'fixed left-0 top-0 size-0 z-popover',
  popoverPanel: [
    'fixed overflow-y-auto overscroll-contain p-2 outline-none',
    'max-w-[calc(100vw-2*var(--space-gutter))]',
    PANEL_RADIUS,
    'bg-pax-popover text-pax-primary shadow-float',
    'transition-[opacity,scale] duration-popup-in-large ease-standard',
    'data-[side=bottom]:origin-top data-[side=top]:origin-bottom',
    'data-[state=closed]:scale-[var(--scale-popup)] data-[state=closed]:opacity-0 data-[state=closed]:duration-popup-out',
  ].join(' '),
  popoverWidth320: 'w-popover',
} as const;

/** Popover geometry in px for the placement computation: gap to the anchor and distance kept from the window. */
export const POPOVER_GEOMETRY = { offset: POPOVER_OFFSET_PX, margin: WINDOW_MARGIN_PX } as const;
