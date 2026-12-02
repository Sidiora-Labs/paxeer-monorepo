export type ColorScheme = 'dark' | 'light';

/**
 * Surface ladder. `page` is the lowest surface; `container` (fill 1), `card`, `control` (container high),
 * `pressed` (container higher) and `container-highest` (fill 4) step up from it. `popover` is the fill of
 * menus and popovers.
 */
export type SurfaceToken = 'page' | 'container' | 'card' | 'control' | 'pressed' | 'container-highest' | 'popover';
/** The raised set: sheets and dialogs draw on it, one step above the page set. */
export type RaisedToken = 'sheet' | 'card' | 'control' | 'pressed';
export type TextToken = 'strong' | 'primary' | 'secondary' | 'tertiary' | 'disabled';
/**
 * Action split: `fill` is the main button's fill with `on-fill` text; `fill-pressed` is that fill under the
 * press layer; `text` carries accent text, icons and the focus ring. `primary-muted` is a soft accent tint
 * (deprecated; kept for the names that still use it).
 */
export type ActionToken = 'fill' | 'on-fill' | 'fill-pressed' | 'text' | 'primary-muted';
export type StatusToken = 'success' | 'danger' | 'warning' | 'info';
export type StatusContainerToken = `${StatusToken}-container`;
/** Borders as translucent ink: `subtle` (decorative), `separator` (hairline), `input` (field edge), `strong` (selected). */
export type LineToken = 'subtle' | 'separator' | 'input' | 'strong';
/** State layers drawn over a surface at fixed opacities. */
export type StateToken = 'hover' | 'pressed' | 'focus';
/** `scrim-desktop` is the scrim of a desktop dialog (drawn with `--blur-scrim-desktop`). */
export type OverlayToken = 'scrim' | 'scrim-desktop' | 'glass' | 'nav' | 'shimmer' | 'shimmer-strong';
export type ShadowToken = 'float';

export const SURFACE_TOKENS: readonly SurfaceToken[] = [
  'page',
  'container',
  'card',
  'control',
  'pressed',
  'container-highest',
  'popover',
];
export const RAISED_TOKENS: readonly RaisedToken[] = ['sheet', 'card', 'control', 'pressed'];
export const TEXT_TOKENS: readonly TextToken[] = ['strong', 'primary', 'secondary', 'tertiary', 'disabled'];
export const ACTION_TOKENS: readonly ActionToken[] = ['fill', 'on-fill', 'fill-pressed', 'text', 'primary-muted'];
export const STATUS_TOKENS: readonly StatusToken[] = ['success', 'danger', 'warning', 'info'];
export const STATUS_CONTAINER_TOKENS: readonly StatusContainerToken[] = STATUS_TOKENS.map(
  (token) => `${token}-container` as StatusContainerToken
);
export const LINE_TOKENS: readonly LineToken[] = ['subtle', 'separator', 'input', 'strong'];
export const STATE_TOKENS: readonly StateToken[] = ['hover', 'pressed', 'focus'];
export const OVERLAY_TOKENS: readonly OverlayToken[] = ['scrim', 'scrim-desktop', 'glass', 'nav', 'shimmer', 'shimmer-strong'];
export const SHADOW_TOKENS: readonly ShadowToken[] = ['float'];

/** `base` is the earlier name of the page; it keeps the page's value (deprecated). */
export type LegacySurfaceToken = 'base';
export const LEGACY_SURFACE_TOKENS: readonly LegacySurfaceToken[] = ['base'];

export interface ThemeColors {
  surface: Record<SurfaceToken | LegacySurfaceToken, string>;
  raised: Record<RaisedToken, string>;
  action: Record<ActionToken, string>;
  text: Record<TextToken, string>;
  status: Record<StatusToken | StatusContainerToken, string>;
  border: Record<LineToken, string>;
  state: Record<StateToken, string>;
  overlay: Record<OverlayToken, string>;
}

export type ColorGroup = keyof ThemeColors;

export const COLOR_GROUP_TOKENS: Readonly<Record<ColorGroup, readonly string[]>> = {
  surface: [...SURFACE_TOKENS, ...LEGACY_SURFACE_TOKENS],
  raised: RAISED_TOKENS,
  text: TEXT_TOKENS,
  action: ACTION_TOKENS,
  status: [...STATUS_TOKENS, ...STATUS_CONTAINER_TOKENS],
  border: LINE_TOKENS,
  state: STATE_TOKENS,
  overlay: OVERLAY_TOKENS,
};

/** Every colour role as its CSS property `--color-<group>-<role>`. */
export const COLOR_PROPERTIES: readonly string[] = (Object.keys(COLOR_GROUP_TOKENS) as ColorGroup[]).flatMap(
  (group) => COLOR_GROUP_TOKENS[group].map((token) => `--color-${group}-${token}`)
);

/**
 * Names kept from the earlier token set (they stay valid and resolve to the role on the right). A later pass
 * removes them; new code uses the role names.
 */
export const LEGACY_COLOR_ALIASES: ReadonlyArray<readonly [string, string]> = [
  ['--color-surface-raised', '--color-surface-card'],
  ['--color-surface-overlay', '--color-surface-popover'],
  ['--color-surface-container-high', '--color-surface-control'],
  ['--color-surface-container-higher', '--color-surface-pressed'],
  ['--color-action-primary', '--color-action-fill'],
  ['--color-action-on-primary', '--color-action-on-fill'],
  ['--color-status-success-muted', '--color-status-success-container'],
  ['--color-status-danger-muted', '--color-status-danger-container'],
  ['--color-status-warning-muted', '--color-status-warning-container'],
  ['--color-status-info-muted', '--color-status-info-container'],
  ['--color-status-success-surface', '--color-status-success-container'],
  ['--color-status-danger-surface', '--color-status-danger-container'],
  ['--color-status-warning-surface', '--color-status-warning-container'],
  ['--color-status-info-surface', '--color-status-info-container'],
  ['--color-action-primary-muted-surface', '--color-surface-control'],
];

export type ThemeId = 'light' | 'dark';
export type ThemeChoice = ThemeId | 'system';

export interface ThemePalette {
  id: ThemeId;
  label: string;
  scheme: ColorScheme;
  /** The page colour; also the browser and installed-app colour. */
  canvas: string;
  colors: ThemeColors;
  shadow: Record<ShadowToken, string>;
}

/** One step of a type ramp: size and line height in px. */
export type TypeStep = readonly [size: number, line: number];

export interface TypographyScale {
  sizes: Record<'xs' | 'sm' | 'md' | 'lg' | 'xl', number>;
  lineHeights: Record<'tight' | 'body', number>;
  /** 400 / 500 / 600 / 700 only; `light` is kept as a name and resolves to 400. */
  weights: Record<'light' | 'regular' | 'medium' | 'semibold' | 'bold', number>;
  /** Closed phone ramp (px). */
  phoneRamp: readonly TypeStep[];
  /** Closed desktop ramp (px). */
  desktopRamp: readonly TypeStep[];
  tracking: Record<'amount' | 'display' | 'title' | 'label', string>;
  sans: string;
  mono: string;
}

export interface LayoutScale {
  space: Record<
    | '0'
    | '0.5'
    | '1'
    | '1.5'
    | '2'
    | '2.5'
    | '3'
    | '3.5'
    | '4'
    | '5'
    | '6'
    | '7'
    | '8'
    | '9'
    | '10'
    | '11'
    | '12'
    | '14'
    | '16'
    | '20'
    | '24'
    | '28'
    | '32'
    | '36'
    | '40'
    | '44'
    | '48'
    | '52'
    | '56'
    | '60'
    | '64'
    | '72'
    | '80'
    | '96',
    number
  >;
  control: number;
  touchTargetPx: number;
  rootPx: number;
  radius: Record<'sm' | 'md' | 'lg' | 'xl' | 'full', number>;
}

export interface MotionScale {
  fast: number;
  normal: number;
  slow: number;
  ease: string;
  easeOut: string;
  easePush: string;
  /** Every motion token in ms; each becomes `--motion-<name>` (0 under reduced motion). */
  tokens: Readonly<Record<string, number>>;
}

export interface ThemeData {
  themes: Record<ThemeId, ThemePalette>;
  properties: Readonly<Record<string, string>>;
  typography: TypographyScale;
  layout: LayoutScale;
  motion: MotionScale;
  aliases: ReadonlyArray<readonly [string, string]>;
  defaults: ThemeSelection;
}

export interface ThemeSelection {
  theme: ThemeChoice;
}

export interface ThemeEnvironment {
  colorScheme: ColorScheme;
  reducedMotion: boolean;
}

export interface ResolvedTheme {
  id: ThemeId;
  themeColor: string;
  scheme: ColorScheme;
  reducedMotion: boolean;
  properties: Record<string, string>;
}

export const DEFAULT_ENVIRONMENT: ThemeEnvironment = { colorScheme: 'dark', reducedMotion: false };
