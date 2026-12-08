import plugin from "tailwindcss/plugin";

export const basePlugin = () =>
  plugin(function ({ addComponents, addBase }) {
    addBase({
      html: {
        // fontSize: "var(--paxeer-network-font-size-base)",
        backgroundColor: "rgb(var(--oui-color-base-10))",
        color: "rgb(var(--oui-color-base-foreground) / 0.98)",
        fontFamily: "var(--oui-font-family)",
      },
      body: {
        // fontSize: "var(--oui-font-size-base)",
        backgroundColor: "rgb(var(--oui-color-base-10))",
        color: "rgb(var(--oui-color-base-foreground) / 0.98)",
        fontFamily: "var(--oui-font-family)",
        fontWeight: "400",
        WebkitFontSmoothing: "antialiased",
        MozOsxFontSmoothing: "grayscale",
      },
      "h1, h2, h3, h4, h5, h6, [role='heading']": {
        fontWeight: "600",
      },
      // Zero-specificity so explicit font-weight utilities still win.
      ":where(.oui-text-2xl, .oui-text-3xl, .oui-text-4xl, .oui-text-5xl)": {
        fontWeight: "600",
      },
    });
    // Figures: tabular digits with a slashed zero, for prices, sizes and
    // every column of numbers.
    addComponents({
      ".num": {
        fontVariantNumeric: "tabular-nums slashed-zero",
        fontFeatureSettings: '"tnum" 1, "zero" 1',
      },
      // Column heads and stat labels on the desktop trading surfaces.
      ".micro": {
        fontSize: "var(--oui-font-size-2xs, 0.6875rem)",
        lineHeight: "var(--oui-line-height-2xs, 1rem)",
        fontWeight: "600",
        textTransform: "uppercase",
        letterSpacing: "0.04em",
        color: "rgb(var(--oui-color-base-foreground) / 0.54)",
      },
    });
  });
