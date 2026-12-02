import { motionDurations } from './motion';
import type { TypeStep } from './schema';

/**
 * Closed phone type ramp (px): tab label 10/12, caption 2 11/13, caption 12/16, footnote 13/18, subhead 15/20,
 * callout 16/21, title and body 17/22, price 28/34, large title 34/41, amount 36/44, display 44/52 (the total).
 */
export const PHONE_RAMP: readonly TypeStep[] = [
  [10, 12],
  [11, 13],
  [12, 16],
  [13, 18],
  [15, 20],
  [16, 21],
  [17, 22],
  [28, 34],
  [34, 41],
  [36, 44],
  [44, 52],
];

/** Closed desktop type ramp (px). Amount 36/44 and display 44/52 are shared with the phone. */
export const DESKTOP_RAMP: readonly TypeStep[] = [
  [11, 16],
  [12, 16],
  [13, 18],
  [14, 20],
  [15, 22],
  [16, 24],
  [17, 24],
  [18, 28],
  [20, 28],
  [24, 32],
  [30, 36],
  [36, 44],
  [44, 52],
];

/**
 * Every size that has a `--font-size-<px>` property or a `text-size-<px>` utility. A size outside a ramp
 * resolves to that ramp's nearest step (a tie takes the larger step), so no size outside the ramp renders.
 */
export const NAMED_TYPE_SIZES: readonly number[] = [
  8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 20, 22, 24, 28, 30, 32, 34, 36, 42, 44, 45, 52,
];

/** Older size names by their px size: `--type-size-*` (text-xs … text-xl) and the named font sizes. */
const NAMED_SIZE_ALIASES: ReadonlyArray<readonly [string, number]> = [
  ['xs', 12],
  ['sm', 14],
  ['md', 16],
  ['lg', 18],
  ['xl', 20],
];

export function nearestStep(ramp: readonly TypeStep[], px: number): TypeStep {
  return ramp.reduce((best, step) => {
    const distance = Math.abs(step[0] - px);
    const bestDistance = Math.abs(best[0] - px);
    return distance < bestDistance || (distance === bestDistance && step[0] > best[0]) ? step : best;
  });
}

const rem = (px: number) => `${Math.round((px / 16) * 10000) / 10000}rem`;

function typeProperties(ramp: readonly TypeStep[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const px of NAMED_TYPE_SIZES) {
    const [size, line] = nearestStep(ramp, px);
    out[`--font-size-${px}`] = rem(size);
    out[`--line-height-${px}`] = rem(line);
  }
  for (const [name, px] of NAMED_SIZE_ALIASES) {
    const [size, line] = nearestStep(ramp, px);
    out[`--type-size-${name}`] = rem(size);
    out[`--type-line-${name}`] = rem(line);
  }
  const named: ReadonlyArray<readonly [string, number]> = [
    ['xs', 12],
    ['sm', 14],
    ['md', 16],
    ['lg', 20],
    ['xl', 28],
    ['2xl', 24],
    ['3xl', 30],
    ['display', 44],
  ];
  for (const [name, px] of named) {
    const [size, line] = nearestStep(ramp, px);
    out[`--font-size-${name}`] = rem(size);
    out[`--line-height-${name}`] = rem(line);
  }
  return out;
}

/** Interface-independent tokens and the phone values of the interface-dependent ones. */
export const surfaceTokens: Readonly<Record<string, string>> = {
  ...typeProperties(PHONE_RAMP),
  '--tracking-label': '0.06em',
  '--tracking-amount': '-0.03em',
  '--tracking-display': '-0.015em',
  '--tracking-title': '-0.01em',
  '--line-height-compact': '1.25',
  '--line-height-snug': '1.375',
  '--line-height-relaxed': '1.625',

  '--space-px': '1px',
  '--space-1px': '1px',
  '--space-card-inline': '1.125rem',
  '--space-gutter': '1rem',
  '--space-section': '1.5rem',
  '--space-bounce': '0.25rem',
  '--space-typing': '0.3125rem',

  // Radii (px in the comment). Base 8: xs 2.67, sm 5.33, md 8, lg 10.67, xl 16, 2xl 24.
  '--radius-2xs': '0.125rem',
  '--radius-xs': '0.375rem',
  '--radius-4': '0.25rem',
  '--radius-6': '0.375rem',
  '--radius-8': '0.5rem',
  '--radius-10': '0.625rem',
  '--radius-12': '0.75rem',
  '--radius-14': '0.875rem',
  '--radius-16': '1rem',
  '--radius-20': '1.25rem',
  '--radius-24': '1.5rem',
  '--radius-32': '2rem',
  '--radius-scale-xs': '0.1667rem',
  '--radius-scale-sm': '0.3333rem',
  '--radius-scale-md': '0.5rem',
  '--radius-scale-lg': '0.6667rem',
  '--radius-scale-xl': '1rem',
  '--radius-scale-2xl': '1.5rem',
  '--radius-card': '1.25rem',
  '--radius-inset': '1.5rem',
  '--radius-control': '0.75rem',
  '--radius-sheet': '2rem',
  '--radius-dialog': '2rem',
  '--radius-notice': '0.75rem',

  // Control heights 28 / 32 / 40 / 48, hit target 44, main button 52 on a phone.
  '--size-control-xs': '1.75rem',
  '--size-control-sm': '2rem',
  '--size-control-md': '2.5rem',
  '--size-control-lg': '3rem',
  '--size-segment-sm': '2.25rem',
  '--size-lock-card': '23.75rem',
  '--size-hit': '2.75rem',
  '--size-button': '3.25rem',
  '--size-band': '3.5rem',
  '--size-chip': '2.75rem',
  '--size-search': '2.75rem',
  '--size-field': '3rem',
  '--size-segment': '2.75rem',
  '--size-flip': '2.75rem',
  '--size-seam': '0.25rem',
  '--size-amount-cell': '7.25rem',
  '--size-notice': '2.75rem',
  // Rows: one line 44, with a 40 icon 56, settings 52, two lines 72.
  '--size-row-compact': '2.75rem',
  '--size-row-settings': '3.25rem',
  '--size-row': '3.5rem',
  '--size-row-tall': '4.5rem',
  '--size-row-card': '4.5rem',
  '--size-row-option': '3.75rem',
  // Bars and sheets.
  '--size-header': '2.75rem',
  '--size-large-title': '3.25rem',
  '--size-tab-bar': '4rem',
  '--size-tab-clearance': '6rem',
  '--size-sheet-header': '2.75rem',
  '--size-grabber-width': '2.25rem',
  '--size-grabber-height': '0.25rem',
  '--offset-grabber': '0.5rem',
  '--size-close-disc': '2rem',
  '--size-sheet-max': '85dvh',
  '--size-dialog': '18.75rem',
  '--size-dialog-max-height': '60dvh',
  '--size-dialog-max': '48rem',
  '--size-dialog-width': '28rem',
  '--size-modal-max-height': '70dvh',
  '--size-toast': '21.25rem',
  '--size-button-min': '7.5rem',
  '--size-field-area': '7.5rem',
  '--size-field-area-inner': '5.5rem',
  '--size-sheet-large': 'calc(100dvh - max(var(--safe-area-top), 1rem))',
  '--size-shimmer-line': '7.5rem',
  // QR card 200 / 240 (desktop receive); desktop frame widths and the current-link underline.
  '--size-qr': '12.5rem',
  '--size-qr-lg': '15rem',
  '--size-column-gap': '3rem',
  '--size-header-search': '15rem',
  '--size-account-name': '10rem',
  '--size-network-pill': '14rem',
  '--size-underline': '2px',
  '--size-underline-offset': '0.5rem',
  '--size-form-top': '5rem',
  '--offset-toast-enter': '0.5rem',
  // R37: a fitted figure steps down its ramp to this floor (28 phone, 24 desktop), then is compacted.
  '--font-size-fit-floor': '1.75rem',
  '--tracking-code': '0.25em',
  // Glyphs and icons: 20 glyph, 24 tab icon, token icons 16 … 48, desktop icons 14 … 24.
  '--size-glyph': '1.25rem',
  '--size-icon-xs': '0.875rem',
  '--size-icon-sm': '1rem',
  '--size-icon-md': '1.25rem',
  '--size-icon-lg': '1.5rem',
  '--size-icon-18': '1.125rem',
  '--size-icon-28': '1.75rem',
  '--size-icon-30': '1.875rem',
  '--size-icon-32': '2rem',
  '--size-icon-40': '2.5rem',
  '--size-icon-42': '2.625rem',
  '--size-icon-48': '3rem',
  '--size-icon-tab': '1.5rem',
  '--size-close-glyph': '1rem',
  '--size-chevron': '1rem',
  '--size-dot': '0.5rem',
  '--size-spinner': '1.25rem',
  '--size-spinner-lg': '2.5rem',
  '--size-empty-disc': '6rem',
  '--size-empty-glyph': '3rem',
  '--size-copy-140': '8.75rem',
  '--size-copy-180': '11.25rem',
  '--size-copy-260': '16.25rem',
  '--size-copy-320': '20rem',
  '--size-panel-430': '26.875rem',
  '--size-offline-icon': '4.5rem',
  '--size-success-mark': '6.25rem',
  '--size-slider-track': '0.375rem',
  '--size-slider-thumb': '1.125rem',
  '--size-plot': '10rem',
  '--size-plot-desktop': '20rem',
  '--size-plot-desktop-narrow': '13.75rem',
  '--size-phrase-card': '35rem',
  '--size-chart-area': '19.375rem',
  '--size-table-min': '42rem',
  '--size-column': '30rem',
  '--size-card-compact': '6.25rem',
  '--size-card-row': '8.75rem',
  '--size-card-expanded': '11.25rem',
  '--size-card-featured': '12.5rem',
  '--size-card-small': '5rem',
  '--size-card-medium': '5.9375rem',
  '--size-card-token': '6.875rem',
  '--size-card-app': '5.5rem',
  /** Narrowest text column beside a leading avatar before the text goes under it; in em, so it grows with the text size. */
  '--size-text-column-min': '8em',
  '--size-glass-blur': '1.25rem',
  '--size-scrollbar': '0.75rem',
  // Glyph strokes.
  '--stroke-close': '2.5',
  '--stroke-tab-current': '2.25',
  '--stroke-tab-idle': '1.75',
  // Desktop frame (blueprint): grid, columns, forms, header, popovers and dialogs.
  '--size-grid-max': '72rem',
  '--space-gutter-desktop': '2rem',
  '--size-desktop-header': '4rem',
  '--size-side-column': '24.75rem',
  '--size-form': '30rem',
  '--size-form-narrow': '26.25rem',
  '--size-prose': '42rem',
  '--size-measure': '36rem',
  '--size-settings-list': '15rem',
  '--size-settings-pane': '40rem',
  '--size-chart-min': '22rem',
  '--size-popover': '20rem',
  '--size-dialog-420': '26.25rem',
  '--size-dialog-480': '30rem',
  '--size-dialog-512': '32rem',

  // Focus: a 2 gap in the surface colour, then a 2 ring (double ring); inset 2 for clipped groups.
  '--size-focus-ring': '0.125rem',
  '--size-focus-gap': '0.125rem',
  '--offset-focus-ring': '0.125rem',
  '--size-invalid-ring': '0.1875rem',
  '--color-focus-ring': 'var(--color-action-text)',
  '--color-focus-gap': 'var(--color-surface-page)',
  '--shadow-focus':
    '0 0 0 var(--size-focus-gap) var(--color-focus-gap), 0 0 0 calc(var(--size-focus-gap) + var(--size-focus-ring)) var(--color-focus-ring)',
  '--shadow-focus-inset': 'inset 0 0 0 var(--size-focus-ring) var(--color-focus-ring)',
  '--shadow-invalid':
    '0 0 0 var(--size-invalid-ring) color-mix(in srgb, var(--color-status-danger) 14%, transparent)',
  '--color-icon': 'currentColor',
  '--color-qr-light': '#FFFFFF',
  '--color-qr-dark': '#000000',
  '--color-switch-thumb': 'var(--color-qr-light)',
  /** Token icon disc when an asset has no colour of its own. */
  '--color-token-fallback': '#5C6370',
  '--color-token-letter': '#FFFFFF',

  // Layers.
  '--z-page': '0',
  '--z-header': '10',
  '--z-tab-bar': '20',
  '--z-pinned': '30',
  '--z-page-sheet': '40',
  '--z-bottom-sheet': '70',
  '--z-popover': '80',
  '--z-dialog': '90',
  '--z-toast': '100',
  '--z-lock': '110',
  '--z-splash': '120',
  // Command palette (desktop): its layer is the dialog layer.
  '--z-palette': 'var(--z-dialog)',
  '--blur-scrim-desktop': '2px',
  '--offset-popover': '0.875rem',
  '--size-palette': '36rem',
  '--size-palette-row': '3rem',
  '--size-palette-list-max': '60vh',
  '--offset-palette-top': '18vh',
  '--offset-palette-enter': '-0.5rem',
  '--space-palette-inset': '1rem',
  '--palette-scrim': 'color-mix(in srgb, var(--color-surface-page) 5%, transparent)',
  '--palette-backdrop': 'blur(12px) saturate(140%)',

  // Motion that does not follow the reduced-motion switch of the resolver (decorative loops).
  '--motion-shimmer': `${motionDurations.shimmer}s`,
  '--motion-scan': `${motionDurations.scan}s`,
  '--scale-press': '0.98',
  '--scale-press-icon': '0.97',
  '--scale-popup': '0.96',
  '--offset-push-under': '-30%',
  '--offset-shake': '0.25rem',
  '--offset-scan': '0.5rem',

  '--safe-area-top': 'env(safe-area-inset-top, 0px)',
  '--safe-area-bottom': 'env(safe-area-inset-bottom, 0px)',
  '--safe-area-left': 'env(safe-area-inset-left, 0px)',
  '--safe-area-right': 'env(safe-area-inset-right, 0px)',
};

/**
 * Values that differ on the desktop interface (`html[data-interface="desktop"]`): the desktop type ramp, the
 * desktop main button (48) and the desktop card radius (24).
 */
export const desktopTokens: Readonly<Record<string, string>> = {
  ...typeProperties(DESKTOP_RAMP),
  '--size-button': '3rem',
  '--radius-card': '1.5rem',
  '--font-size-fit-floor': '1.5rem',
};

/** Gap between a popover and its anchor (`--offset-popover`) and the window margin (`--space-gutter`), in px for JS placement. */
export const POPOVER_OFFSET_PX = 14;
/** Icon stroke widths (lucide `strokeWidth`): tab glyph current / at rest, back chevron, close cross. */
export const ICON_STROKE = { tabCurrent: 2.25, tab: 1.75, chevron: 2, close: 2.5 } as const;
/** Size tokens that become spacing keys (w-, h-, size-, min-h-, max-w-, inset, gap …); read by the Tailwind config and `cn`. */
export const SIZE_KEYS = [
  'hit', 'button', 'band', 'chip', 'search', 'field', 'segment', 'flip', 'seam', 'amount-cell', 'notice',
  'row-compact', 'row-settings', 'row', 'row-tall', 'row-card', 'row-option', 'header', 'large-title', 'tab-bar',
  'tab-clearance', 'sheet-header', 'close-disc', 'dialog', 'glyph', 'icon-xs', 'icon-sm', 'icon-md',
  'icon-lg', 'icon-18', 'icon-28', 'icon-32', 'icon-40', 'icon-48', 'icon-tab', 'close-glyph', 'chevron',
  'dot', 'spinner', 'spinner-lg', 'empty-disc', 'empty-glyph', 'copy-320', 'plot', 'plot-desktop', 'plot-desktop-narrow', 'phrase-card', 'control-xs',
  'control-sm', 'control-md', 'control-lg', 'segment-sm', 'lock-card', 'popover', 'side-column', 'form', 'form-narrow', 'prose',
  'measure', 'settings-list', 'settings-pane', 'desktop-header', 'grid-max', 'chart-min', 'dialog-420',
  'dialog-480', 'dialog-512', 'toast', 'palette', 'palette-row', 'palette-list-max',
  'button-min', 'field-area', 'field-area-inner', 'sheet-large', 'shimmer-line',
  'qr', 'qr-lg', 'column-gap', 'header-search', 'account-name', 'network-pill', 'underline', 'underline-offset', 'form-top',
  'card-app', 'text-column-min',
] as const;
export const WINDOW_MARGIN_PX = 16;
