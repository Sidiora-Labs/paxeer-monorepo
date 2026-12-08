/**
 * Shape tokens shared by every theme: typeface, type scale, letter spacing,
 * corner radii, dialog widths, control heights, elevation and motion.
 * Themes spread these first and add their colour roles; a theme can still
 * override any key through `ThemeConfig.cssVars`.
 */
export const TOKEN_CSS_VARS = {
  // Interface typeface (self-hosted variable font) with platform and CJK fallbacks.
  "--oui-font-family":
    '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Noto Sans CJK SC", "Noto Sans", sans-serif',

  // Type scale: size and line height per Tailwind `fontSize` key.
  "--oui-font-size-3xs": "0.625rem", // 10px
  "--oui-font-size-2xs": "0.6875rem", // 11px
  "--oui-font-size-xs": "0.75rem", // 12px
  "--oui-font-size-sm": "0.875rem", // 14px
  "--oui-font-size-base": "1rem", // 16px
  "--oui-font-size-lg": "1.125rem", // 18px
  "--oui-font-size-xl": "1.25rem", // 20px
  "--oui-font-size-2xl": "1.5rem", // 24px
  "--oui-font-size-3xl": "1.75rem", // 28px
  "--oui-font-size-4xl": "2rem", // 32px
  "--oui-font-size-5xl": "2.5rem", // 40px
  "--oui-font-size-6xl": "3rem", // 48px

  "--oui-line-height-3xs": "0.875rem", // 14px
  "--oui-line-height-2xs": "1rem", // 16px
  "--oui-line-height-xs": "1rem", // 16px
  "--oui-line-height-sm": "1.25rem", // 20px
  "--oui-line-height-base": "1.5rem", // 24px
  "--oui-line-height-lg": "1.5rem", // 24px
  "--oui-line-height-xl": "1.75rem", // 28px
  "--oui-line-height-2xl": "2rem", // 32px
  "--oui-line-height-3xl": "2.25rem", // 36px
  "--oui-line-height-4xl": "2.5rem", // 40px
  "--oui-line-height-5xl": "3rem", // 48px
  "--oui-line-height-6xl": "3.5rem", // 56px

  // Letter spacing for the 3xl size and larger.
  "--oui-letter-spacing-tight": "-0.01em",

  // Corner radii. sm: tags and badges; base/md: containers and fields;
  // lg: desktop dialogs; xl: sheets and tiles; 2xl: large cards; full: controls.
  "--oui-rounded-sm": "4px",
  "--oui-rounded": "8px",
  "--oui-rounded-md": "8px",
  "--oui-rounded-lg": "12px",
  "--oui-rounded-xl": "16px",
  "--oui-rounded-2xl": "24px",
  "--oui-rounded-full": "9999px",

  // Dialog and panel maximum widths.
  "--oui-spacing-xs": "20rem", // 320px
  "--oui-spacing-sm": "22.5rem", // 360px
  "--oui-spacing-md": "26.25rem", // 420px
  "--oui-spacing-lg": "30rem", // 480px
  "--oui-spacing-xl": "35rem", // 560px

  // Control heights per size key (buttons, chips, fields).
  "--oui-control-xs": "1.5rem", // 24px
  "--oui-control-sm": "2rem", // 32px
  "--oui-control-md": "2.5rem", // 40px
  "--oui-control-lg": "3rem", // 48px
  "--oui-control-xl": "3.5rem", // 56px

  // Elevation: menus and popovers (1), dialogs, sheets and toasts (2).
  "--oui-shadow-1": "0 8px 12px rgb(0 0 0 / 0.12)",
  "--oui-shadow-2": "0 8px 24px rgb(0 0 0 / 0.12)",

  // Disabled controls.
  "--oui-opacity-disabled": "0.5",

  // Factor on the fixed alphas of the `line` colours (hairlines).
  "--oui-line-k": "1",
};

/**
 * Density: page gutters and row pitches. Written by the theme plugin on
 * `:root` with a phone block below 1024px, so they are not part of the
 * per-theme variables (those are applied inline and would win over it).
 */
export const DENSITY_CSS_VARS = {
  "--oui-space-gutter-dense": "1rem", // 16px: trading surfaces
  "--oui-space-gutter": "1.5rem", // 24px: account, portfolio, settings
  "--oui-space-pane-gap": "0.75rem", // 12px: between desktop trading panels
  "--oui-row-book": "1.25rem", // 20px order book and trades row
  "--oui-row-dense": "2.5rem", // 40px markets row, option row
  "--oui-row-table": "3rem", // 48px positions and orders row
  "--oui-row-setting": "3.5rem", // 56px settings row
  "--oui-panel-header": "2.75rem", // 44px desktop trading panel header
  "--oui-toolbar": "2.25rem", // 36px chart toolbar and footer
};

export const DENSITY_CSS_VARS_PHONE = {
  "--oui-row-book": "1.875rem", // 30px
  "--oui-row-dense": "3.75rem", // 60px
  "--oui-row-setting": "4rem", // 64px
};

export const PHONE_MEDIA_QUERY = "@media (max-width: 1023.98px)";
