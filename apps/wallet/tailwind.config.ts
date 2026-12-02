import { themeCatalogue } from './src/theme/catalogue';
import { MOTION_TOKENS_MS } from './src/theme/motion';
import { NAMED_TYPE_SIZES, SIZE_KEYS } from './src/theme/tokens';
import type { Config } from 'tailwindcss';
import plugin from 'tailwindcss/plugin';

// Every named text size resolves to a step of the closed ramp of the interface (see src/theme/tokens.ts).
const TYPE_SIZES = NAMED_TYPE_SIZES;

/** Role utilities of the type ramp: `text-<role>` sets size and line height of one ramp step. */
const TYPE_ROLES: ReadonlyArray<readonly [string, number]> = [
  ['tab', 10],
  ['caption2', 11],
  ['caption', 12],
  ['footnote', 13],
  ['menu', 14],
  ['subhead', 15],
  ['callout', 16],
  ['body', 17],
  ['title', 17],
  ['heading', 24],
  ['price', 28],
  ['large-title', 34],
  ['amount', 36],
];


const MOTION_KEYS = Object.keys(MOTION_TOKENS_MS);

const config = {
  content: ['./src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        pax: {
          bg: 'var(--color-surface-base)',
          surface: 'var(--color-surface-raised)',
          card: 'var(--color-surface-card)',
          accent: 'var(--color-action-primary)',
          'accent-dim': 'var(--color-action-primary-muted)',
          'mid-dark': 'var(--color-text-disabled)',
          mid: 'var(--color-text-tertiary)',
          subtle: 'var(--color-text-secondary)',
          light: 'var(--color-text-primary)',
          'off-white': 'var(--color-text-strong)',
          muted: 'var(--color-text-secondary)',
          'subtle-bg': 'var(--color-surface-control)',
          success: 'var(--color-status-success)',
          error: 'var(--color-status-danger)',
          warning: 'var(--color-status-warning)',
          info: 'var(--color-status-info)',
          overlay: 'var(--color-surface-overlay)',
          control: 'var(--color-surface-control)',
          'on-accent': 'var(--color-action-on-primary)',
          line: 'var(--color-border-subtle)',
          'line-strong': 'var(--color-border-strong)',
          scrim: 'var(--color-overlay-scrim)',
          'scrim-desktop': 'var(--color-overlay-scrim-desktop)',
          glass: 'var(--color-overlay-glass)',
          'error-muted': 'var(--color-status-danger-muted)',
          'success-muted': 'var(--color-status-success-muted)',
          'warning-muted': 'var(--color-status-warning-muted)',
          'info-muted': 'var(--color-status-info-muted)',
          'error-surface': 'var(--color-status-danger-surface)',
          'success-surface': 'var(--color-status-success-surface)',
          'warning-surface': 'var(--color-status-warning-surface)',
          'accent-muted': 'var(--color-action-primary-muted-surface)',
          pressed: 'var(--color-surface-pressed)',
          'accent-text': 'var(--color-action-text)',
          'qr-light': 'var(--color-qr-light)',
          'qr-dark': 'var(--color-qr-dark)',
          // Roles (see TOKEN-MAP): surface ladder, raised set, text, action split, status, lines, states.
          page: 'var(--color-surface-page)',
          container: 'var(--color-surface-container)',
          'container-high': 'var(--color-surface-control)',
          'container-higher': 'var(--color-surface-pressed)',
          'container-highest': 'var(--color-surface-container-highest)',
          popover: 'var(--color-surface-popover)',
          'raised-sheet': 'var(--color-raised-sheet)',
          'raised-card': 'var(--color-raised-card)',
          'raised-control': 'var(--color-raised-control)',
          'raised-pressed': 'var(--color-raised-pressed)',
          strong: 'var(--color-text-strong)',
          primary: 'var(--color-text-primary)',
          secondary: 'var(--color-text-secondary)',
          tertiary: 'var(--color-text-tertiary)',
          disabled: 'var(--color-text-disabled)',
          fill: 'var(--color-action-fill)',
          'on-fill': 'var(--color-action-on-fill)',
          'fill-pressed': 'var(--color-action-fill-pressed)',
          'action-text': 'var(--color-action-text)',
          'action-muted': 'var(--color-action-primary-muted)',
          danger: 'var(--color-status-danger)',
          'success-container': 'var(--color-status-success-container)',
          'danger-container': 'var(--color-status-danger-container)',
          'warning-container': 'var(--color-status-warning-container)',
          'info-container': 'var(--color-status-info-container)',
          separator: 'var(--color-border-separator)',
          input: 'var(--color-border-input)',
          'state-hover': 'var(--color-state-hover)',
          'state-pressed': 'var(--color-state-pressed)',
          'state-focus': 'var(--color-state-focus)',
          'focus-ring': 'var(--color-focus-ring)',
          nav: 'var(--color-overlay-nav)',
          'token-fallback': 'var(--color-token-fallback)',
          'token-letter': 'var(--color-token-letter)',
        },
      },
      textColor: { 'pax-accent': 'var(--color-action-text)' },
      spacing: {
        px: 'var(--space-px)',
        'card-inline': 'var(--space-card-inline)',
        'icon-30': 'var(--size-icon-30)',
        'icon-42': 'var(--size-icon-42)',
        ...Object.fromEntries(SIZE_KEYS.map((key) => [key, `var(--size-${key})`])),
        gutter: 'var(--space-gutter)',
        section: 'var(--space-section)',
        'gutter-desktop': 'var(--space-gutter-desktop)',
        'grabber-w': 'var(--size-grabber-width)',
        'grabber-h': 'var(--size-grabber-height)',
        'grabber-offset': 'var(--offset-grabber)',
        'palette-top': 'var(--offset-palette-top)',
        'popover-offset': 'var(--offset-popover)',
        'palette-inset': 'var(--space-palette-inset)',
        ...Object.fromEntries(
          Object.keys(themeCatalogue.layout.space).map((step) => [
            step,
            `var(--space-${step.replace('.', '-')})`,
          ])
        ),
      },
      fontSize: {
        xs: ['var(--type-size-xs)', { lineHeight: 'var(--type-line-xs)' }],
        sm: ['var(--type-size-sm)', { lineHeight: 'var(--type-line-sm)' }],
        base: ['var(--type-size-md)', { lineHeight: 'var(--type-line-md)' }],
        lg: ['var(--type-size-lg)', { lineHeight: 'var(--type-line-lg)' }],
        xl: ['var(--type-size-xl)', { lineHeight: 'var(--type-line-xl)' }],
        '2xl': ['var(--font-size-2xl)', { lineHeight: 'var(--line-height-2xl)' }],
        '3xl': ['var(--font-size-3xl)', { lineHeight: 'var(--line-height-3xl)' }],
        display: ['var(--font-size-display)', { lineHeight: 'var(--line-height-display)' }],
        ...Object.fromEntries(
          TYPE_SIZES.map((size) => [
            `size-${size}`,
            [`var(--font-size-${size})`, { lineHeight: `var(--line-height-${size})` }],
          ])
        ),
        ...Object.fromEntries(
          TYPE_ROLES.map(([role, size]) => [
            role,
            [`var(--font-size-${size})`, { lineHeight: `var(--line-height-${size})` }],
          ])
        ),
      },
      fontFamily: {
        sans: ['var(--font-sans)'],
        display: ['var(--font-display)'],
        mono: ['var(--font-mono)'],
      },
      fontVariantNumeric: {
        tabular: 'tabular-nums',
      },
      borderRadius: {
        '4': 'var(--radius-4)',
        '6': 'var(--radius-6)',
        '8': 'var(--radius-8)',
        '10': 'var(--radius-10)',
        '12': 'var(--radius-12)',
        '14': 'var(--radius-14)',
        '16': 'var(--radius-16)',
        '20': 'var(--radius-20)',
        '24': 'var(--radius-24)',
        '32': 'var(--radius-32)',
        card: 'var(--radius-card)',
        inset: 'var(--radius-inset)',
        control: 'var(--radius-control)',
        sheet: 'var(--radius-sheet)',
        dialog: 'var(--radius-dialog)',
        notice: 'var(--radius-notice)',
        'scale-xs': 'var(--radius-scale-xs)',
        'scale-sm': 'var(--radius-scale-sm)',
        'scale-md': 'var(--radius-scale-md)',
        'scale-lg': 'var(--radius-scale-lg)',
        'scale-xl': 'var(--radius-scale-xl)',
        'scale-2xl': 'var(--radius-scale-2xl)',
        sm: 'var(--radius-2xs)',
        md: 'var(--radius-xs)',
        lg: 'var(--radius-sm)',
        xl: 'var(--radius-md)',
        full: 'var(--radius-full)',
        '2xl': 'var(--radius-lg)',
        '3xl': 'var(--radius-xl)',
      },
      boxShadow: {
        card: 'var(--elevation-card)',
        menu: 'var(--elevation-menu)',
        sheet: 'var(--elevation-sheet)',
        popover: 'var(--elevation-popover)',
        float: 'var(--elevation-float)',
        focus: 'var(--shadow-focus)',
        'focus-inset': 'var(--shadow-focus-inset)',
        invalid: 'var(--shadow-invalid)',
      },
      zIndex: {
        page: 'var(--z-page)',
        header: 'var(--z-header)',
        'tab-bar': 'var(--z-tab-bar)',
        pinned: 'var(--z-pinned)',
        'page-sheet': 'var(--z-page-sheet)',
        'bottom-sheet': 'var(--z-bottom-sheet)',
        popover: 'var(--z-popover)',
        dialog: 'var(--z-dialog)',
        toast: 'var(--z-toast)',
        lock: 'var(--z-lock)',
        splash: 'var(--z-splash)',
        palette: 'var(--z-palette)',
      },
      height: {
        button: 'var(--size-button)',
        row: 'var(--size-row)',
        'row-card': 'var(--size-row-card)',
        band: 'var(--size-band)',
        hit: 'var(--size-hit)',
        'tab-bar': 'var(--size-tab-bar)',
        'card-compact': 'var(--size-card-compact)',
        'card-row': 'var(--size-card-row)',
        'card-expanded': 'var(--size-card-expanded)',
        'chart-area': 'var(--size-chart-area)',
      },
      minHeight: {
        'card-featured': 'var(--size-card-featured)',
        'card-small': 'var(--size-card-small)',
        'card-medium': 'var(--size-card-medium)',
        'card-token': 'var(--size-card-token)',
      },
      minWidth: {
        table: 'var(--size-table-min)',
      },
      maxWidth: {
        'size-140': 'var(--size-copy-140)',
        'size-180': 'var(--size-copy-180)',
        'size-260': 'var(--size-copy-260)',
        'size-430': 'var(--size-panel-430)',
        column: 'var(--size-column)',
      },
      maxHeight: {
        sheet: 'var(--size-sheet-max)',
        dialog: 'var(--size-dialog-max-height)',
        'sheet-large': 'var(--size-sheet-large)',
      },
      fontWeight: {
        light: 'var(--font-weight-light)',
        normal: 'var(--font-weight-regular)',
        medium: 'var(--font-weight-medium)',
        semibold: 'var(--font-weight-semibold)',
        bold: 'var(--font-weight-bold)',
      },
      lineHeight: {
        tight: 'var(--line-height-compact)',
        snug: 'var(--line-height-snug)',
        normal: 'var(--line-height-body)',
        relaxed: 'var(--line-height-relaxed)',
      },
      letterSpacing: {
        label: 'var(--tracking-label)',
        amount: 'var(--tracking-amount)',
        display: 'var(--tracking-display)',
        title: 'var(--tracking-title)',
        code: 'var(--tracking-code)',
      },
      transitionDuration: {
        DEFAULT: 'var(--motion-fast)',
        fast: 'var(--motion-fast)',
        normal: 'var(--motion-normal)',
        slow: 'var(--motion-slow)',
        spinner: 'var(--motion-shimmer)',
        ...Object.fromEntries(MOTION_KEYS.map((key) => [key, `var(--motion-${key})`])),
      },
      transitionTimingFunction: {
        pax: 'var(--pax-ease)',
        standard: 'var(--motion-ease-standard)',
        out: 'var(--motion-ease-out)',
        push: 'var(--motion-ease-push)',
      },
      animation: {
        'fade-in': 'fadeIn var(--motion-normal) var(--motion-ease-standard)',
        'slide-up': 'slideUp var(--motion-slow) var(--motion-ease-standard)',
        'scale-in': 'scaleIn var(--motion-fast) var(--motion-ease-standard)',
        shake: 'shake var(--motion-shake) var(--motion-ease-standard)',
        'toast-enter': 'toastEnter var(--motion-page) var(--motion-ease-out)',
      },
      keyframes: {
        fadeIn: {
          from: { opacity: '0' },
          to: { opacity: '1' },
        },
        slideUp: {
          from: { transform: 'translateY(100%)' },
          to: { transform: 'translateY(0)' },
        },
        shake: {
          '0%, 100%': { transform: 'translateX(0)' },
          '16%, 50%, 83%': { transform: 'translateX(calc(-1 * var(--offset-shake)))' },
          '33%, 66%': { transform: 'translateX(var(--offset-shake))' },
        },
        toastEnter: {
          from: { opacity: '0', transform: 'translateY(calc(-1 * var(--offset-toast-enter)))' },
        },
        scaleIn: {
          from: { transform: 'scale(0.95)', opacity: '0' },
          to: { transform: 'scale(1)', opacity: '1' },
        },
      },
    },
  },
  plugins: [
    plugin(({ matchUtilities, theme }) => {
      matchUtilities(
        {
          'wallet-space-y': (value) => ({
            '& > :not([hidden]) ~ :not([hidden])': {
              '--tw-space-y-reverse': '0',
              marginTop: `calc(${value} * calc(1 - var(--tw-space-y-reverse)))`,
              marginBottom: `calc(${value} * var(--tw-space-y-reverse))`,
            },
          }),
        },
        { values: theme('spacing'), supportsNegativeValues: true }
      );
    }),
  ],
} satisfies Config;

export default config;
