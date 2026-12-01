export type ColorScheme = 'dark' | 'light';

export type SurfaceToken = 'base' | 'raised' | 'card' | 'control' | 'overlay';
export type TextToken = 'strong' | 'primary' | 'secondary' | 'tertiary' | 'disabled';
export type ActionToken = 'primary' | 'primary-muted' | 'on-primary';
export type StatusToken = 'success' | 'danger' | 'warning' | 'info';
export type LineToken = 'subtle' | 'strong' | 'separator';
export type OverlayToken = 'scrim' | 'glass' | 'nav' | 'shimmer' | 'shimmer-strong';
export type ShadowToken = 'sheet' | 'menu';

export const SURFACE_TOKENS: readonly SurfaceToken[] = [
  'base',
  'raised',
  'card',
  'control',
  'overlay',
];
export const TEXT_TOKENS: readonly TextToken[] = [
  'strong',
  'primary',
  'secondary',
  'tertiary',
  'disabled',
];
export const ACTION_TOKENS: readonly ActionToken[] = ['primary', 'primary-muted', 'on-primary'];
export const STATUS_TOKENS: readonly StatusToken[] = ['success', 'danger', 'warning', 'info'];
export const LINE_TOKENS: readonly LineToken[] = ['subtle', 'strong', 'separator'];
export const OVERLAY_TOKENS: readonly OverlayToken[] = [
  'scrim',
  'glass',
  'nav',
  'shimmer',
  'shimmer-strong',
];
export const SHADOW_TOKENS: readonly ShadowToken[] = ['sheet', 'menu'];

export interface ThemeColors {
  surface: Record<SurfaceToken, string>;
  action: Record<ActionToken, string>;
  text: Record<TextToken, string>;
  status: Record<StatusToken, string>;
  border: Record<LineToken, string>;
  overlay: Record<OverlayToken, string>;
}

export type ColorGroup = keyof ThemeColors;

export const COLOR_GROUP_TOKENS: Readonly<Record<ColorGroup, readonly string[]>> = {
  surface: SURFACE_TOKENS,
  text: TEXT_TOKENS,
  action: ACTION_TOKENS,
  status: STATUS_TOKENS,
  border: LINE_TOKENS,
  overlay: OVERLAY_TOKENS,
};

export const COLOR_PROPERTIES: readonly string[] = (
  Object.keys(COLOR_GROUP_TOKENS) as ColorGroup[]
).flatMap((group) => COLOR_GROUP_TOKENS[group].map((token) => `--color-${group}-${token}`));

export type ThemeId = 'light' | 'dark';
export type ThemeChoice = ThemeId | 'system';

export interface ThemePalette {
  id: ThemeId;
  label: string;
  scheme: ColorScheme;
  canvas: string;
  colors: ThemeColors;
  shadow: Record<ShadowToken, string>;
}

export interface TypographyScale {
  sizes: Record<'xs' | 'sm' | 'md' | 'lg' | 'xl', number>;
  lineHeights: Record<'tight' | 'body', number>;
  weights: Record<'light' | 'regular' | 'medium' | 'semibold' | 'bold', number>;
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
