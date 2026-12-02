import { motionDurations, motionEase } from './motion';
import { surfaceTokens } from './tokens';
import type { ThemeData, ThemeId, ThemePalette, ThemeSelection } from './schema';

export const qrColors = { background: '#ffffff', foreground: '#000000' } as const;

const light: ThemePalette = {
  id: 'light',
  label: 'Light',
  scheme: 'light',
  canvas: '#efeff4',
  colors: {
    surface: {
      base: 'var(--color-ios-light-surface)',
      raised: 'var(--color-ios-light-surface-1)',
      card: 'var(--color-ios-light-surface-2)',
      control: 'var(--color-ios-light-surface-variant)',
      overlay: 'var(--color-ios-light-surface-3)',
    },
    action: {
      primary: 'var(--color-ios-primary)',
      'primary-muted': 'var(--color-ios-primary-tint)',
      'on-primary': '#ffffff',
    },
    text: {
      strong: '#000000',
      primary: '#000000',
      secondary: 'rgba(60, 60, 67, 0.6)',
      tertiary: 'rgba(60, 60, 67, 0.3)',
      disabled: 'rgba(60, 60, 67, 0.18)',
    },
    status: { success: '#248a3d', danger: '#ff3b30', warning: '#c93400', info: '#007aff' },
    border: {
      subtle: 'var(--k-hairline-color)',
      strong: '#c6c6c8',
      separator: 'rgba(60, 60, 67, 0.29)',
    },
    overlay: {
      scrim: 'rgba(0, 0, 0, 0.4)',
      glass: 'var(--color-ios-light-glass)',
      nav: 'var(--color-ios-light-glass)',
      shimmer: 'rgba(120, 120, 128, 0.08)',
      'shimmer-strong': 'rgba(120, 120, 128, 0.16)',
    },
  },
  shadow: { sheet: 'var(--shadow-ios-light-glass)', menu: 'var(--shadow-ios-light-glass)' },
};

const dark: ThemePalette = {
  id: 'dark',
  label: 'Dark',
  scheme: 'dark',
  canvas: '#000000',
  colors: {
    surface: {
      base: 'var(--color-ios-dark-surface)',
      raised: 'var(--color-ios-dark-surface-1)',
      card: 'var(--color-ios-dark-surface-2)',
      control: 'var(--color-ios-dark-surface-variant)',
      overlay: 'var(--color-ios-dark-surface-3)',
    },
    action: {
      primary: 'var(--color-ios-primary)',
      'primary-muted': 'var(--color-ios-primary-tint)',
      'on-primary': '#ffffff',
    },
    text: {
      strong: '#ffffff',
      primary: '#ffffff',
      secondary: 'rgba(235, 235, 245, 0.6)',
      tertiary: 'rgba(235, 235, 245, 0.3)',
      disabled: 'rgba(235, 235, 245, 0.18)',
    },
    status: { success: '#30d158', danger: '#ff453a', warning: '#ff9f0a', info: '#0a84ff' },
    border: {
      subtle: 'var(--k-hairline-color)',
      strong: '#38383a',
      separator: 'rgba(84, 84, 88, 0.6)',
    },
    overlay: {
      scrim: 'rgba(0, 0, 0, 0.4)',
      glass: 'var(--color-ios-dark-glass)',
      nav: 'var(--color-ios-dark-glass)',
      shimmer: 'rgba(118, 118, 128, 0.18)',
      'shimmer-strong': 'rgba(118, 118, 128, 0.32)',
    },
  },
  shadow: { sheet: 'var(--shadow-ios-dark-glass)', menu: 'var(--shadow-ios-dark-glass)' },
};

export const DEFAULT_SELECTION: ThemeSelection = { theme: 'system' };

export const themeCatalogue: ThemeData = {
  themes: { light, dark },
  properties: surfaceTokens,
  typography: {
    sizes: { xs: 0.75, sm: 0.875, md: 1, lg: 1.25, xl: 1.75 },
    lineHeights: { tight: 1.2, body: 1.5 },
    weights: { light: 300, regular: 400, medium: 500, semibold: 600, bold: 700 },
    sans: '-apple-system, SF Pro Text, SF UI Text, system-ui, Helvetica Neue, Helvetica, Arial, sans-serif',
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
    ease: `cubic-bezier(${motionEase.join(', ')})`,
  },
  aliases: [
    ['--pax-bg', '--color-surface-base'],
    ['--pax-surface', '--color-surface-raised'],
    ['--pax-card', '--color-surface-card'],
    ['--pax-accent', '--color-action-primary'],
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
