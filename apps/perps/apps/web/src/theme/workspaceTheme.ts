export const WORKSPACE_THEME_CSS_VARS = {
  /* colors */
  "--oui-color-primary": "255 255 255",
  "--oui-color-primary-light": "255 255 255",
  "--oui-color-primary-darken": "255 255 255",
  "--oui-color-primary-contrast": "0 0 0",

  "--oui-color-link": "238 240 244",
  "--oui-color-link-light": "255 255 255",

  "--oui-color-secondary": "255 255 255",
  "--oui-color-tertiary": "218 218 218",
  "--oui-color-quaternary": "218 218 218",

  "--oui-color-danger": "255 68 124",
  "--oui-color-danger-light": "255 68 124",
  "--oui-color-danger-darken": "217 45 107",
  "--oui-color-danger-contrast": "6 9 15",

  "--oui-color-success": "0 180 158",
  "--oui-color-success-light": "15 203 180",
  "--oui-color-success-darken": "0 134 118",
  "--oui-color-success-contrast": "6 9 15",

  "--oui-color-warning": "255 182 93",
  "--oui-color-warning-light": "255 207 139",
  "--oui-color-warning-darken": "255 125 0",
  "--oui-color-warning-contrast": "6 9 15",

  "--oui-color-fill": "36 32 47",
  "--oui-color-fill-active": "40 44 52",

  "--oui-color-base-1": "83 94 123",
  "--oui-color-base-2": "74 83 105",
  "--oui-color-base-3": "57 65 85",
  "--oui-color-base-4": "51 57 72",
  "--oui-color-base-5": "40 46 58",
  "--oui-color-base-6": "16 21 30",
  "--oui-color-base-7": "14 18 26",
  "--oui-color-base-8": "10 13 20",
  "--oui-color-base-9": "8 11 17",
  "--oui-color-base-10": "6 9 15",
  // Desktop trading workspace backdrop: panels sit on it.
  "--oui-color-canvas": "0 0 0",
  // Colour behind sheets and dialogs, used with an alpha.
  "--oui-color-scrim": "0 0 0",

  "--oui-color-base-foreground": "255 255 255",
  "--oui-color-line": "255 255 255",

  "--oui-color-trading-loss": "255 70 91",
  "--oui-color-trading-loss-contrast": "6 9 15",
  "--oui-color-trading-profit": "0 192 135",
  "--oui-color-trading-profit-contrast": "6 9 15",

  /* gradients */
  "--oui-gradient-primary-start": "255 255 255",
  "--oui-gradient-primary-end": "255 255 255",

  "--oui-gradient-secondary-start": "98 104 114",
  "--oui-gradient-secondary-end": "38 42 49",

  "--oui-gradient-success-start": "0 180 158",
  "--oui-gradient-success-end": "0 180 158",

  "--oui-gradient-danger-start": "255 68 124",
  "--oui-gradient-danger-end": "255 68 124",

  "--oui-gradient-warning-start": "255 182 93",
  "--oui-gradient-warning-end": "255 182 93",

  "--oui-gradient-neutral-start": "38 41 46",
  "--oui-gradient-neutral-end": "27 29 34",

  "--oui-gradient-brand-start": "255 255 255",
  "--oui-gradient-brand-end": "255 255 255",
};

/** Chart colours for the dark theme (hex: the charting library needs it). */
export const CHART_DARK_COLOR_CONFIG = {
  chartBG: "#080B11",
  upColor: "#00C087",
  downColor: "#FF465B",
  pnlUpColor: "#00C087",
  pnlDownColor: "#FF465B",
  pnlZeroColor: "#8C8E91",
  textColor: "#FFFFFF",
  qtyTextColor: "#F4F7F9",
  volumeUpColor: "#064134",
  volumeDownColor: "#521D27",
  closeIconColor: "rgba(255,255,255,0.8)",
  font: "regular 11px Inter",
};
