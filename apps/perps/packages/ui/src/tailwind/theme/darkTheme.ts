import plugin from "tailwindcss/plugin";
import {
  DENSITY_CSS_VARS,
  DENSITY_CSS_VARS_PHONE,
  PHONE_MEDIA_QUERY,
  TOKEN_CSS_VARS,
} from "./tokens";

/**
 * paxeer-network Design System v2 dark palette — the SDK default dark theme.
 *
 * Shape tokens (typeface, type scale, radii, widths, control heights,
 * elevation) come from `TOKEN_CSS_VARS`. Built-in gradient utilities receive
 * matching RGB values at both stops, so brand buttons and gradient text appear
 * solid under this preset. Treatments with different stop opacities can still fade.
 * For color-shifting gradients, use `PURPLE_DARK_THEME_CSS_VARS` or define
 * custom `cssVars`.
 */
export const DARK_THEME_CSS_VARS = {
  ...TOKEN_CSS_VARS,

  // Main brand accent for primary actions and emphasis.
  "--oui-color-primary": "255 255 255",
  // Primary-light slot; intentionally equal to primary in this flat palette.
  "--oui-color-primary-light": "255 255 255",
  // Primary button fill, distinct from the main brand accent.
  "--oui-color-primary-darken": "255 255 255",
  // Text and icons displayed on a primary-colored surface.
  "--oui-color-primary-contrast": "0 0 0",

  // Default link accent.
  "--oui-color-link": "238 240 244",
  // Light link accent slot; equal to the default in this flat palette.
  "--oui-color-link-light": "255 255 255",

  // Supporting foreground color for secondary text and controls.
  "--oui-color-secondary": "255 255 255",
  // Muted foreground color for tertiary text and icons.
  "--oui-color-tertiary": "218 218 218",
  // More subdued foreground color for quaternary details.
  "--oui-color-quaternary": "218 218 218",

  // Error or loss status color.
  "--oui-color-danger": "255 68 124",
  // Light danger slot; equal to danger in this flat palette.
  "--oui-color-danger-light": "255 68 124",
  // Danger-darken slot; intentionally equal to danger in this flat palette.
  "--oui-color-danger-darken": "217 45 107",
  // Text and icons displayed on danger-colored surfaces.
  "--oui-color-danger-contrast": "6 9 15",

  // Success or gain status color.
  "--oui-color-success": "0 180 158",
  // Light success slot; equal to success in this flat palette.
  "--oui-color-success-light": "15 203 180",
  // Success-darken slot; intentionally equal to success in this flat palette.
  "--oui-color-success-darken": "0 134 118",
  // Text and icons displayed on success-colored surfaces.
  "--oui-color-success-contrast": "6 9 15",

  // Warning status color.
  "--oui-color-warning": "255 182 93",
  // Light warning slot; equal to warning in this flat palette.
  "--oui-color-warning-light": "255 207 139",
  // Warning-darken slot; intentionally equal to warning in this flat palette.
  "--oui-color-warning-darken": "255 125 0",
  // Text and icons displayed on warning-colored surfaces.
  "--oui-color-warning-contrast": "6 9 15",

  // Reserved fill surface for consumers; no built-in component currently uses it.
  "--oui-color-fill": "36 32 47",
  // Reserved active fill surface; no built-in component currently uses it.
  "--oui-color-fill-active": "40 44 52",

  // Neutral surface slots progress from lighter details to darker backgrounds.
  // These are common uses, not fixed component roles.
  // 1: prominent small surfaces, such as switch tracks.
  "--oui-color-base-1": "83 94 123",
  // 2: buttons, avatars, and other raised details.
  "--oui-color-base-2": "74 83 105",
  // 3: muted or disabled controls.
  "--oui-color-base-3": "57 65 85",
  // 4: interactive control surfaces, including buttons.
  "--oui-color-base-4": "51 57 72",
  // 5: selected, hovered, or disabled control surfaces.
  "--oui-color-base-5": "40 46 58",
  // 6: input fields, tooltips, and other control surfaces.
  "--oui-color-base-6": "16 21 30",
  // 7: tabs, selectors, and secondary content surfaces.
  "--oui-color-base-7": "14 18 26",
  // 8: sheets, popovers, dropdowns, and similar containers.
  "--oui-color-base-8": "10 13 20",
  // 9: larger panels, tables, and content sections.
  "--oui-color-base-9": "8 11 17",
  // 10: the deepest page background and overlays.
  "--oui-color-base-10": "6 9 15",
  // Desktop trading workspace backdrop: panels sit on it.
  "--oui-color-canvas": "0 0 0",
  // Colour behind sheets and dialogs, used with an alpha.
  "--oui-color-scrim": "0 0 0",

  // Theme foreground used by base-contrast text and icon classes.
  "--oui-color-base-foreground": "255 255 255",
  // Source color for translucent borders and dividers.
  "--oui-color-line": "255 255 255",

  // Light color used for text and fixed-color surfaces across built-in themes.
  "--oui-color-base-static": "255 255 255",
  // Dark text and icons for base-static-colored surfaces.
  "--oui-color-base-static-contrast": "0 0 0",

  // Sell-side and trading-loss color; a distinct semantic token from danger.
  "--oui-color-trading-loss": "255 70 91",
  // Contrast text and icons for trading-loss-colored surfaces.
  "--oui-color-trading-loss-contrast": "6 9 15",
  // Buy-side and trading-profit color; a distinct semantic token from success.
  "--oui-color-trading-profit": "0 192 135",
  // Contrast text and icons for trading-profit-colored surfaces.
  "--oui-color-trading-profit-contrast": "6 9 15",

  // Gradient utilities read space-separated RGB start and end colors.
  // Matching RGB values appear solid at equal opacity; callers can still
  // create a fade by varying opacity or a color shift by using different RGBs.
  // Primary gradient start: main brand accent.
  "--oui-gradient-primary-start": "255 255 255",
  // Primary gradient end: match the start for a solid primary fill.
  "--oui-gradient-primary-end": "255 255 255",

  // Secondary gradient start: brand accent in this preset.
  "--oui-gradient-secondary-start": "98 104 114",
  // Secondary gradient end: match the start for a solid fill.
  "--oui-gradient-secondary-end": "38 42 49",

  // Success gradient start: positive status color.
  "--oui-gradient-success-start": "0 180 158",
  // Success gradient end: match the start for a solid fill.
  "--oui-gradient-success-end": "0 180 158",

  // Danger gradient start: negative status color.
  "--oui-gradient-danger-start": "255 68 124",
  // Danger gradient end: match the start for a solid fill.
  "--oui-gradient-danger-end": "255 68 124",

  // Warning gradient start: caution status color.
  "--oui-gradient-warning-start": "255 182 93",
  // Warning gradient end: match the start for a solid fill.
  "--oui-gradient-warning-end": "255 182 93",

  // Neutral gradient start: subdued surface color.
  "--oui-gradient-neutral-start": "38 41 46",
  // Neutral gradient end: match the start for a solid fill.
  "--oui-gradient-neutral-end": "27 29 34",

  // Brand gradient start: brand accent used by gradient treatments.
  "--oui-gradient-brand-start": "255 255 255",
  // Brand gradient end: match the start for a solid brand fill.
  "--oui-gradient-brand-end": "255 255 255",
  // Position of the brand gradient's first color stop.
  "--oui-gradient-brand-stop-start": "6.62%",
  // Position of its last color stop; positions do not affect a solid fill.
  "--oui-gradient-brand-stop-end": "86.5%",
  // Direction of the brand gradient; irrelevant when both colors match.
  "--oui-gradient-brand-angle": "17.44deg",
};

export type ThemeCssVars = typeof DARK_THEME_CSS_VARS;

export const darkThemePlugin = () =>
  plugin(function ({ addBase }) {
    addBase({
      ":root": { ...DARK_THEME_CSS_VARS, ...DENSITY_CSS_VARS },
    });
    // Density differs by width, so it lives outside the theme variables
    // (those are written inline on <html> and would win over this block).
    addBase({
      [PHONE_MEDIA_QUERY]: { ":root": DENSITY_CSS_VARS_PHONE },
    });
  });
