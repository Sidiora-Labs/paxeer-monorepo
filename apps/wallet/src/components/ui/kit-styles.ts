/**
 * Shared class strings and small formatters of the wallet kit.
 *
 * Every kit control carries `data-ui="<name>"` on its root element. The legacy global control rules in
 * globals.css skip such elements, so the kit draws its own size, fill and focus.
 */

/**
 * Hit area: a transparent pseudo-element centred on the control, at least 44 x 44 and never smaller than the
 * control. The control itself stays at its drawn size.
 */
export const HIT =
  "relative before:absolute before:left-1/2 before:top-1/2 before:h-full before:min-h-[var(--size-hit)] before:w-full before:min-w-[var(--size-hit)] before:-translate-x-1/2 before:-translate-y-1/2 before:content-['']";

/** Vertical-only hit extension for wide controls whose drawn height is below 44. */
export const HIT_Y =
  "relative before:absolute before:inset-x-0 before:top-1/2 before:h-full before:min-h-[var(--size-hit)] before:-translate-y-1/2 before:content-['']";

/** Press feedback (K-4): buttons scale to 0.98 over the fast motion token. */
export const PRESS_SCALE =
  'transition-[background-color,scale,opacity] duration-fast ease-standard active:scale-[var(--scale-press)]';
/** Icon controls scale to 0.97. */
export const PRESS_SCALE_ICON =
  'transition-[background-color,scale,opacity] duration-fast ease-standard active:scale-[var(--scale-press-icon)]';

/** Inset strokes; borders are never drawn with border utilities. */
export const STROKE_FOCUS = 'shadow-[inset_0_0_0_1.5px_var(--color-text-primary)]';
export const STROKE_ERROR = 'shadow-[inset_0_0_0_1.5px_var(--color-status-danger)]';
export const STROKE_STRONG = 'shadow-[inset_0_0_0_1.5px_var(--color-border-strong)]';
/** Field boundary at rest (T-14) and its focused form: the edge turns to the primary text colour (T-22). */
export const STROKE_INPUT = 'shadow-[inset_0_0_0_1px_var(--color-border-input)]';
export const HAIRLINE = 'shadow-[inset_0_0_0_1px_var(--color-border-subtle)]';
/** An outline around a box (a card or tile edge): `HAIRLINE`; the stronger edge is `STROKE_STRONG`. */
export const OUTLINE = HAIRLINE;
/** A separator line on its own (an `<hr>` or a 1-high element): 1 px in the separator colour. */
export const SEPARATOR = 'h-px w-full shrink-0 bg-pax-separator';
/** The rule under a table row or cell (`<tr>`/`<td>`): an inset bottom shadow, never a border token. */
export const TABLE_RULE = 'shadow-[inset_0_-1px_0_var(--color-border-separator)]';
/**
 * A stack whose children are divided by hairlines (what `ListGroup` draws): each child after the first gets a
 * 1 px line on top that starts at `--row-divider-inset` (16 by default).
 */
export const DIVIDED =
  "[&>*+*]:relative [&>*+*]:before:pointer-events-none [&>*+*]:before:absolute [&>*+*]:before:right-0 [&>*+*]:before:top-0 [&>*+*]:before:left-[var(--row-divider-inset,var(--space-4))] [&>*+*]:before:h-px [&>*+*]:before:bg-pax-separator [&>*+*]:before:content-['']";

/**
 * Keyboard focus (T-21): a double ring, page-coloured gap 2 then the ring 2 in the accent text role, drawn as an
 * outline so it never fights the piece's own shadow. Shown only while the keyboard is the input (`kbd:`).
 */
export const FOCUS =
  'outline-none kbd:focus-visible:outline-2 kbd:focus-visible:outline-solid kbd:focus-visible:outline-offset-[var(--size-focus-gap)] kbd:focus-visible:outline-[var(--color-focus-ring)]';

/** Focus drawn inside the piece (T-22), for rows and cells inside a clipped group. */
/** The same ring drawn on a box whose focusable child is invisible (a native select laid over it). */
export const FOCUS_WITHIN =
  'has-[:is(input,select,textarea):focus-visible]:outline-2 has-[:is(input,select,textarea):focus-visible]:outline-solid has-[:is(input,select,textarea):focus-visible]:outline-offset-[var(--size-focus-gap)] has-[:is(input,select,textarea):focus-visible]:outline-[var(--color-focus-ring)]';

export const FOCUS_INSET =
  'outline-none kbd:focus-visible:outline-2 kbd:focus-visible:outline-solid kbd:focus-visible:-outline-offset-2 kbd:focus-visible:outline-[var(--color-focus-ring)]';

/** Pressed state layer on a neutral fill (T-17/T-18). */
export const PRESS_OVERLAY = 'active:shadow-[inset_0_0_0_100vmax_var(--color-state-pressed)]';
/** The main button fill under a press: its own role, so the label keeps text contrast (T-18). */
export const PRESS_FILL = 'active:bg-pax-fill-pressed';

/**
 * Type styles, one class string per style. Every size is a step of the closed ramp (T-28..T-31); the earlier
 * keys stay and point at the nearest step.
 */
export const TYPE = {
  display: 'text-display font-semibold tracking-display tabular-nums',
  heroAmount: 'text-display font-semibold tracking-display tabular-nums',
  amount: 'text-amount font-semibold tracking-amount tabular-nums',
  swapAmount: 'text-amount font-semibold tracking-amount tabular-nums',
  price: 'text-price font-bold tracking-title tabular-nums',
  largeTitle: 'text-large-title font-bold tracking-title',
  title1: 'text-price font-bold tracking-title',
  title2: 'text-size-24 font-bold tracking-title',
  title3: 'text-size-22 font-bold',
  headline: 'text-size-20 font-semibold',
  formHeading: 'text-size-20 font-bold',
  converted: 'text-size-22 font-normal',
  title: 'text-title font-semibold',
  navTitle: 'text-title font-semibold',
  body: 'text-body font-normal',
  bodyStrong: 'text-body font-semibold',
  button: 'text-body font-semibold',
  callout: 'text-callout font-normal',
  subhead: 'text-subhead font-normal',
  rowSub: 'text-subhead font-normal',
  rowSubStrong: 'text-subhead font-semibold',
  caption: 'text-footnote font-medium',
  footnote: 'text-footnote font-normal',
  eyebrow: 'text-footnote font-semibold uppercase tracking-label',
  chipLabel: 'text-callout font-semibold',
  segment: 'text-footnote font-semibold',
  badge: 'text-caption font-semibold',
  micro: 'text-caption font-medium',
  caption2: 'text-caption2 font-medium',
  tabLabel: 'text-tab font-medium',
  keypadDigit: 'text-price font-normal tabular-nums',
} as const;

export type StatusRole = 'success' | 'danger' | 'warning' | 'info';
export type DiscRole = 'accent' | StatusRole;

/** Fill (the solid tone container, T-15) and ink (role colour) per role. */
export const ROLE_SOFT: Record<DiscRole, string> = {
  accent: 'bg-pax-action-muted',
  success: 'bg-pax-success-container',
  danger: 'bg-pax-danger-container',
  warning: 'bg-pax-warning-container',
  info: 'bg-pax-info-container',
};
export const ROLE_INK: Record<DiscRole, string> = {
  accent: 'text-pax-action-text',
  success: 'text-pax-success',
  danger: 'text-pax-danger',
  warning: 'text-pax-warning',
  info: 'text-pax-info',
};

/** Masked figures for a hidden balance: totals take six dots, row values and changes four. */
export function maskFigure(kind: 'total' | 'row' = 'row'): string {
  return kind === 'total' ? '••••••' : '••••';
}

/** Formats a wait in whole seconds as m:ss, or h:mm:ss from one hour. */
export function formatWait(seconds: number): string {
  const total = Math.max(0, Math.ceil(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  const two = (value: number) => String(value).padStart(2, '0');
  return hours > 0 ? `${hours}:${two(minutes)}:${two(rest)}` : `${minutes}:${two(rest)}`;
}

/** Short form of an address or hash (K-30): first 6 characters and last 4. */
export function shortForm(value: string): string {
  if (value.length <= 13) return value;
  const head = value.slice(0, 6);
  return `${head}…${value.slice(-4)}`;
}

/** Signed change with a true minus sign. */
export function signed(value: string | null | undefined, sign: 'up' | 'down' | 'zero'): string {
  if (value === null || value === undefined || value === '') return '—';
  const bare = value.replace(/^[+−-]/, '');
  return sign === 'up' ? `+${bare}` : sign === 'down' ? `−${bare}` : bare;
}
