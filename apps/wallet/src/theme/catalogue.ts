import {
  MOTION_TOKENS_MS,
  motionDurations,
  motionEase,
  motionEaseOut,
  motionEasePush,
} from './motion';
import { DESKTOP_RAMP, PHONE_RAMP, surfaceTokens } from './tokens';
import type { ThemeData, ThemeId, ThemePalette, ThemeSelection } from './schema';
import { LEGACY_COLOR_ALIASES } from './schema';

export const qrColors = { background: '#ffffff', foreground: '#000000' } as const;

/*
 * Neutrals: light hue 268 (chroma 2.8), dark hue 277 (chroma at most 6.6); accent hue 291. The lightness steps
 * between surface levels are fixed: dark card − page 10.3 L*, control 18.1, pressed 24.5, highest 30.7; the
 * raised set 10.3 / 18.1 / 24.5 / 35.8 above the page. Light: page 95.7, container 97.2, card 100, control 92.6,
 * pressed 90.5, highest 84.1.
 */
const light: ThemePalette = {
  id: 'light',
  label: 'Light',
  scheme: 'light',
  canvas: '#F0F3F8',
  colors: {
    surface: {
      page: '#F0F3F8',
      base: '#F0F3F8',
      container: '#F4F7FD',
      card: '#FFFFFF',
      control: '#E7EAEF',
      pressed: '#E1E4E9',
      'container-highest': '#CFD2D6',
      popover: '#F0F3F8',
    },
    raised: {
      sheet: '#F0F3F8',
      card: '#FFFFFF',
      control: '#E7EAEF',
      pressed: '#E1E4E9',
    },
    action: {
      fill: '#2B4FDA',
      'on-fill': '#FFFFFF',
      'fill-pressed': '#2646C0',
      text: '#294DDA',
      'primary-muted': 'rgba(43, 79, 218, 0.10)',
    },
    text: {
      strong: '#0E1016',
      primary: '#0E1016',
      secondary: '#4B5262',
      tertiary: '#5D6679',
      disabled: '#98A2B3',
    },
    status: {
      success: '#087645',
      danger: '#C22C33',
      warning: '#945700',
      info: '#2C5282',
      'success-container': '#E7F4EE',
      'danger-container': '#FAEBEB',
      'warning-container': '#F8F0E6',
      'info-container': '#EAEEF3',
    },
    border: {
      subtle: 'rgba(16, 18, 24, 0.06)',
      separator: 'rgba(16, 18, 24, 0.24)',
      input: 'rgba(16, 18, 24, 0.55)',
      strong: 'rgba(16, 18, 24, 0.55)',
    },
    state: {
      hover: 'rgba(0, 0, 0, 0.05)',
      pressed: 'rgba(0, 0, 0, 0.08)',
      focus: 'rgba(0, 0, 0, 0.12)',
    },
    overlay: {
      scrim: 'rgba(0, 0, 0, 0.40)',
      'scrim-desktop': 'rgba(18, 19, 23, 0.32)',
      glass: 'rgba(255, 255, 255, 0.75)',
      nav: 'rgba(255, 255, 255, 0.75)',
      shimmer: 'rgba(33, 34, 38, 0.04)',
      'shimmer-strong': 'rgba(33, 34, 38, 0.06)',
    },
  },
  shadow: { float: '0 8px 24px -8px rgba(0, 0, 0, 0.18)' },
};

const dark: ThemePalette = {
  id: 'dark',
  label: 'Dark',
  scheme: 'dark',
  canvas: '#0A0C12',
  colors: {
    surface: {
      page: '#0A0C12',
      base: '#0A0C12',
      container: '#181C24',
      card: '#1F232C',
      control: '#2F333D',
      pressed: '#3E424C',
      'container-highest': '#4C505A',
      popover: '#1F232C',
    },
    raised: {
      sheet: '#1F232C',
      card: '#2F333D',
      control: '#3E424C',
      pressed: '#585C67',
    },
    action: {
      fill: '#2A68E6',
      'on-fill': '#FFFFFF',
      'fill-pressed': '#255CCA',
      text: '#8FA9FF',
      'primary-muted': 'rgba(79, 125, 255, 0.14)',
    },
    text: {
      strong: '#FFFFFF',
      primary: '#F2F4F8',
      secondary: '#E0E5EE',
      tertiary: '#D4DAE4',
      disabled: '#5C6475',
    },
    status: {
      success: '#2FD27D',
      danger: '#FF6A66',
      warning: '#F5B544',
      info: '#63B3ED',
      'success-container': '#213C37',
      'danger-container': '#3E2B33',
      'warning-container': '#3D372F',
      'info-container': '#293747',
    },
    border: {
      subtle: 'rgba(255, 255, 255, 0.06)',
      separator: 'rgba(255, 255, 255, 0.16)',
      input: 'rgba(235, 238, 245, 0.45)',
      strong: 'rgba(255, 255, 255, 0.40)',
    },
    state: {
      hover: 'rgba(255, 255, 255, 0.06)',
      pressed: 'rgba(255, 255, 255, 0.10)',
      focus: 'rgba(255, 255, 255, 0.14)',
    },
    overlay: {
      scrim: 'rgba(0, 0, 0, 0.50)',
      'scrim-desktop': 'rgba(0, 0, 0, 0.56)',
      glass: 'rgba(47, 51, 61, 0.60)',
      nav: 'rgba(47, 51, 61, 0.60)',
      shimmer: 'rgba(255, 255, 255, 0.04)',
      'shimmer-strong': 'rgba(255, 255, 255, 0.06)',
    },
  },
  shadow: { float: '0 8px 24px -8px rgba(0, 0, 0, 0.60)' },
};

export const DEFAULT_SELECTION: ThemeSelection = { theme: 'system' };

const easing = (curve: readonly number[]) => `cubic-bezier(${curve.join(', ')})`;

export const themeCatalogue: ThemeData = {
  themes: { light, dark },
  properties: surfaceTokens,
  typography: {
    sizes: { xs: 0.75, sm: 0.9375, md: 1, lg: 1.0625, xl: 1.75 },
    lineHeights: { tight: 1.2, body: 1.5 },
    weights: { light: 400, regular: 400, medium: 500, semibold: 600, bold: 700 },
    phoneRamp: PHONE_RAMP,
    desktopRamp: DESKTOP_RAMP,
    tracking: { amount: '-0.03em', display: '-0.015em', title: '-0.01em', label: '0.06em' },
    // The Apple names first (iOS and macOS unchanged), then `system-ui`, so any other desktop and Android reach
    // their interface typeface (Segoe UI on Windows, Roboto on Android, the desktop's own on Linux); the named
    // families after it are only for engines without `system-ui`. One stack for the page, the library root and
    // every portal (globals.css points the library's stacks at it).
    sans: '-apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, "Segoe UI", Roboto, "Helvetica Neue", Helvetica, Arial, sans-serif',
    mono: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  },
  layout: {
    space: {
      '0': 0,
      '0.5': 0.125,
      '1.5': 0.375,
      '2.5': 0.625,
      '3.5': 0.875,
      '7': 1.75,
      '9': 2.25,
      '11': 2.75,
      '14': 3.5,
      '28': 7,
      '32': 8,
      '36': 9,
      '40': 10,
      '44': 11,
      '48': 12,
      '52': 13,
      '56': 14,
      '60': 15,
      '64': 16,
      '72': 18,
      '80': 20,
      '96': 24,
      '1': 0.25,
      '2': 0.5,
      '3': 0.75,
      '4': 1,
      '5': 1.25,
      '6': 1.5,
      '8': 2,
      '10': 2.5,
      '12': 3,
      '16': 4,
      '20': 5,
      '24': 6,
    },
    control: 2.75,
    touchTargetPx: 44,
    rootPx: 16,
    radius: { sm: 0.5, md: 0.75, lg: 1, xl: 1.25, full: 999 },
  },
  motion: {
    fast: motionDurations.fast * 1000,
    normal: motionDurations.normal * 1000,
    slow: motionDurations.slow * 1000,
    ease: easing(motionEase),
    easeOut: easing(motionEaseOut),
    easePush: easing(motionEasePush),
    tokens: MOTION_TOKENS_MS,
  },
  aliases: [
    ...LEGACY_COLOR_ALIASES,
    ['--color-control-track', '--color-text-tertiary'],
    ['--color-control-step-idle', '--color-text-tertiary'],
    ['--pax-bg', '--color-surface-page'],
    ['--pax-surface', '--color-surface-card'],
    ['--pax-card', '--color-surface-card'],
    ['--pax-accent', '--color-action-fill'],
    ['--pax-accent-dim', '--color-action-primary-muted'],
    ['--pax-mid-dark', '--color-text-disabled'],
    ['--pax-mid', '--color-text-tertiary'],
    ['--pax-subtle', '--color-text-secondary'],
    ['--pax-light', '--color-text-primary'],
    ['--pax-off-white', '--color-text-strong'],
    ['--pax-success', '--color-status-success'],
    ['--pax-error', '--color-status-danger'],
    ['--pax-warning', '--color-status-warning'],
  ],
  defaults: DEFAULT_SELECTION,
};

export const THEME_IDS = Object.keys(themeCatalogue.themes) as ThemeId[];
export const DEFAULT_THEME_COLOR = dark.canvas;
