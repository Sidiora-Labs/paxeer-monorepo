import { withTV } from "tailwind-variants/transformer";
import {
  darkThemePlugin,
  basePlugin,
  sizePlugin,
  chartPlugin,
  gradientPlugin,
  positionPlugin,
  componentsPlugin,
  scrollBarPlugin,
} from "./src/tailwind";

/** @type {import('tailwindcss').Config} */
module.exports = withTV({
  mode: "jit",
  darkMode: ["class"],
  content: [
    "./src/**/*.{ts,js,tsx,jsx}",
    "../ui-connector/src/**/*.{ts,js,tsx,jsx}",
    "../ui-orders/src/**/*.{ts,js,tsx,jsx}",
    "../ui-order-entry/src/**/*.{ts,js,tsx,jsx}",
    "../ui-positions/src/**/*.{ts,js,tsx,jsx}",
    "../ui-leverage/src/**/*.{ts,js,tsx,jsx}",
    "../ui-share/src/**/*.{ts,js,tsx,jsx}",
    "../trading-rewards/src/**/*.{ts,js,tsx,jsx}",
    "../portfolio/src/**/*.{ts,js,tsx,jsx}",
    "../ui-scaffold/src/**/*.{ts,js,tsx,jsx}",
    "../affiliate/src/**/*.{ts,js,tsx,jsx}",
    "../markets/src/**/*.{ts,js,tsx,jsx}",
    "../vaults/src/**/*.{ts,js,tsx,jsx}",
    "../chart/src/**/*.{ts,js,tsx,jsx}",
    "../ui-transfer/src/**/*.{ts,js,tsx,jsx}",
    "../trading/src/**/*.{ts,js,tsx,jsx}",
    "../ui-order-entry/src/**/*.{ts,js,tsx,jsx}",
    "../ui-tpsl/src/**/*.{ts,js,tsx,jsx}",
    "../ui-tradingview/src/**/*.{ts,js,tsx,jsx}",
    "../ui-chain-selector/src/**/*.{ts,js,tsx,jsx}",
    "../wallet-connector/src/**/*.{ts,js,tsx,jsx}",
    "../wallet-connector-privy/src/**/*.{ts,js,tsx,jsx}",
    "../trading-leaderboard/src/**/*.{ts,js,tsx,jsx}",
    "../app/src/**/*.{ts,js,tsx,jsx}",
    "../ui-notification/src/**/*.{ts,js,tsx,jsx}",
  ],
  prefix: "oui-",
  theme: {
    screens: {
      sm: "375px",
      md: "480px",
      lg: "768px",
      xl: "1024px",
      "2xl": "1280px",
      "3xl": "1440px",
      "4xl": "1680px",
      "5xl": "1920px",
    },
    fontSize: {
      "3xs": [
        "var(--oui-font-size-3xs, 0.625rem)",
        { lineHeight: "var(--oui-line-height-3xs, 0.875rem)" },
      ], // 10/14
      "2xs": [
        "var(--oui-font-size-2xs, 0.6875rem)",
        { lineHeight: "var(--oui-line-height-2xs, 1rem)" },
      ], // 11/16
      xs: [
        "var(--oui-font-size-xs, 0.75rem)",
        { lineHeight: "var(--oui-line-height-xs, 1rem)" },
      ], // 12/16
      sm: [
        "var(--oui-font-size-sm, 0.875rem)",
        { lineHeight: "var(--oui-line-height-sm, 1.25rem)" },
      ], // 14/20
      base: [
        "var(--oui-font-size-base, 1rem)",
        { lineHeight: "var(--oui-line-height-base, 1.5rem)" },
      ], // 16/24
      lg: [
        "var(--oui-font-size-lg, 1.125rem)",
        { lineHeight: "var(--oui-line-height-lg, 1.5rem)" },
      ], // 18/24
      xl: [
        "var(--oui-font-size-xl, 1.25rem)",
        { lineHeight: "var(--oui-line-height-xl, 1.75rem)" },
      ], // 20/28
      "2xl": [
        "var(--oui-font-size-2xl, 1.5rem)",
        { lineHeight: "var(--oui-line-height-2xl, 2rem)" },
      ], // 24/32
      "3xl": [
        "var(--oui-font-size-3xl, 1.75rem)",
        { lineHeight: "var(--oui-line-height-3xl, 2.25rem)", letterSpacing: "var(--oui-letter-spacing-tight, -0.01em)" },
      ], // 28/36
      "4xl": [
        "var(--oui-font-size-4xl, 2rem)",
        { lineHeight: "var(--oui-line-height-4xl, 2.5rem)", letterSpacing: "var(--oui-letter-spacing-tight, -0.01em)" },
      ], // 32/40
      "5xl": [
        "var(--oui-font-size-5xl, 2.5rem)",
        { lineHeight: "var(--oui-line-height-5xl, 3rem)", letterSpacing: "var(--oui-letter-spacing-tight, -0.01em)" },
      ], // 40/48
      "6xl": [
        "var(--oui-font-size-6xl, 3rem)",
        { lineHeight: "var(--oui-line-height-6xl, 3.5rem)", letterSpacing: "var(--oui-letter-spacing-tight, -0.01em)" },
      ], // 48/56
    },
    borderRadius: {
      none: "0",
      sm: "var(--oui-rounded-sm, 0.25rem)", // 4px: tags, badges
      DEFAULT: "var(--oui-rounded, 0.5rem)", // 8px: containers, fields
      md: "var(--oui-rounded-md, 0.5rem)", // 8px
      lg: "var(--oui-rounded-lg, 0.75rem)", // 12px: desktop dialogs
      xl: "var(--oui-rounded-xl, 1rem)", // 16px: sheets, tiles
      "2xl": "var(--oui-rounded-2xl, 1.5rem)", // 24px: large cards
      full: "var(--oui-rounded-full, 9999px)", // controls
    },
    boxShadow: {
      sm: "var(--oui-shadow-1, 0 8px 12px rgb(0 0 0 / 0.12))",
      DEFAULT: "var(--oui-shadow-1, 0 8px 12px rgb(0 0 0 / 0.12))",
      md: "var(--oui-shadow-1, 0 8px 12px rgb(0 0 0 / 0.12))",
      lg: "var(--oui-shadow-2, 0 8px 24px rgb(0 0 0 / 0.12))",
      xl: "var(--oui-shadow-2, 0 8px 24px rgb(0 0 0 / 0.12))",
      "2xl": "var(--oui-shadow-2, 0 8px 24px rgb(0 0 0 / 0.12))",
      inner: "inset 0 2px 4px 0 rgb(0 0 0 / 0.05)",
      none: "none",
    },
    extend: {
      spacing: {
        13: "3.25rem",
        // Control heights per size key, and the density row pitches.
        "control-xs": "var(--oui-control-xs, 1.5rem)", // 24px
        "control-sm": "var(--oui-control-sm, 2rem)", // 32px
        "control-md": "var(--oui-control-md, 2.5rem)", // 40px
        "control-lg": "var(--oui-control-lg, 3rem)", // 48px
        "control-xl": "var(--oui-control-xl, 3.5rem)", // 56px
        "row-book": "var(--oui-row-book, 1.25rem)", // 20px, 30px on phone
        "row-dense": "var(--oui-row-dense, 2.5rem)", // 40px, 60px on phone
        "row-table": "var(--oui-row-table, 3rem)", // 48px
        "row-setting": "var(--oui-row-setting, 3.5rem)", // 56px, 64px on phone
        gutter: "var(--oui-space-gutter, 1.5rem)", // 24px
        "gutter-dense": "var(--oui-space-gutter-dense, 1rem)", // 16px
        "pane-gap": "var(--oui-space-pane-gap, 0.75rem)", // 12px
        "panel-header": "var(--oui-panel-header, 2.75rem)", // 44px
        toolbar: "var(--oui-toolbar, 2.25rem)", // 36px
      },
      opacity: {
        disabled: "var(--oui-opacity-disabled, 0.5)",
      },
      cursor: {
        "svg-edit":
          'url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20width%3D%2214%22%20height%3D%2214%22%20viewBox%3D%220%200%2014%2014%22%20fill%3D%22none%22%3E%3Cg%20clip-path%3D%22url%28%23clip0_22040_41827%29%22%3E%3Cpath%20d%3D%22M11.4548%200.693201C11.1139%200.352266%2010.5611%200.352266%2010.2202%200.693201L8.98558%201.92784L12.0722%205.01442L13.3068%203.77979C13.6477%203.43885%2013.6477%202.88609%2013.3068%202.54515L11.4548%200.693201Z%22%20fill%3D%22white%22%20fill-opacity%3D%220.98%22%2F%3E%3Cpath%20d%3D%22M11.1462%205.9404L8.0596%202.85381L0.960453%209.95296L0.443602%2013.0541C0.394363%2013.3495%200.650496%2013.6056%200.945935%2013.5564L4.04704%2013.0395L11.1462%205.9404Z%22%20fill%3D%22white%22%20fill-opacity%3D%220.98%22%2F%3E%3C%2Fg%3E%3Cdefs%3E%3CclipPath%20id%3D%22clip0_22040_41827%22%3E%3Crect%20width%3D%2214%22%20height%3D%2214%22%20fill%3D%22white%22%2F%3E%3C%2FclipPath%3E%3C%2Fdefs%3E%3C%2Fsvg%3E") 2 12, auto',
      },
      maxWidth: {
        xs: "var(--oui-spacing-xs, 20rem)", // 320px
        sm: "var(--oui-spacing-sm, 22.5rem)", // 360px
        md: "var(--oui-spacing-md, 26.25rem)", // 420px
        lg: "var(--oui-spacing-lg, 30rem)", // 480px
        xl: "var(--oui-spacing-xl, 35rem)", // 560px
      },
      colors: {
        primary: {
          DEFAULT: "rgb(var(--oui-color-primary) / <alpha-value>)",
          light: "rgb(var(--oui-color-primary-light) / <alpha-value>)",
          darken: "rgb(var(--oui-color-primary-darken) / <alpha-value>)",
          contrast: "rgb(var(--oui-color-primary-contrast) / <alpha-value>)",
        },
        secondary: {
          DEFAULT: "rgb(var(--oui-color-secondary) / <alpha-value>)",
        },
        tertiary: {
          DEFAULT: "rgb(var(--oui-color-tertiary) / <alpha-value>)",
        },

        quaternary: {
          DEFAULT: "rgb(var(--oui-color-quaternary) / <alpha-value>)",
        },
        link: {
          DEFAULT: "rgb(var(--oui-color-link) / <alpha-value>)",
          light: "rgb(var(--oui-color-link-light) / <alpha-value>)",
        },
        danger: {
          DEFAULT: "rgb(var(--oui-color-danger) / <alpha-value>)",
          light: "rgb(var(--oui-color-danger-light) / <alpha-value>)",
          darken: "rgb(var(--oui-color-danger-darken) / <alpha-value>)",
          contrast: "rgb(var(--oui-color-danger-contrast) / <alpha-value>)",
        },
        warning: {
          DEFAULT: "rgb(var(--oui-color-warning) / <alpha-value>)",
          light: "rgb(var(--oui-color-warning-light) / <alpha-value>)",
          darken: "rgb(var(--oui-color-warning-darken) / <alpha-value>)",
          contrast: "rgb(var(--oui-color-warning-contrast) / <alpha-value>)",
        },
        success: {
          DEFAULT: "rgb(var(--oui-color-success) / <alpha-value>)",
          light: "rgb(var(--oui-color-success-light) / <alpha-value>)",
          darken: "rgb(var(--oui-color-success-darken) / <alpha-value>)",
          contrast: "rgb(var(--oui-color-success-contrast) / <alpha-value>)",
        },
        fill: {
          DEFAULT: "rgb(var(--oui-color-fill) / <alpha-value>)",
          active: "rgb(var(--oui-color-fill-active) / <alpha-value>)",
        },
        base: {
          1: "rgb(var(--oui-color-base-1) / <alpha-value>)",
          2: "rgb(var(--oui-color-base-2) / <alpha-value>)",
          3: "rgb(var(--oui-color-base-3) / <alpha-value>)",
          4: "rgb(var(--oui-color-base-4) / <alpha-value>)",
          5: "rgb(var(--oui-color-base-5) / <alpha-value>)",
          6: "rgb(var(--oui-color-base-6) / <alpha-value>)",
          7: "rgb(var(--oui-color-base-7) / <alpha-value>)",
          8: "rgb(var(--oui-color-base-8) / <alpha-value>)",
          9: "rgb(var(--oui-color-base-9) / <alpha-value>)",
          10: "rgb(var(--oui-color-base-10) / <alpha-value>)",
          contrast: {
            // DEFAULT:"rgb(var(--oui-color-base-foreground) / <alpha-value>)",
            DEFAULT: "rgb(var(--oui-color-base-foreground) / 0.98)",
            80: "rgb(var(--oui-color-base-foreground) / 0.80)",
            54: "rgb(var(--oui-color-base-foreground) / 0.54)",
            36: "rgb(var(--oui-color-base-foreground) / 0.36)",
            30: "rgb(var(--oui-color-base-foreground) / 0.30)",
            20: "rgb(var(--oui-color-base-foreground) / 0.2)",
            16: "rgb(var(--oui-color-base-foreground) / 0.16)",
            12: "rgb(var(--oui-color-base-foreground) / 0.12)",
            10: "rgb(var(--oui-color-base-foreground) / 0.10)",
            8: "rgb(var(--oui-color-base-foreground) / 0.08)",
            6: "rgb(var(--oui-color-base-foreground) / 0.06)",
            4: "rgb(var(--oui-color-base-foreground) / 0.04)",
          },
          static: {
            DEFAULT: "rgb(var(--oui-color-base-static) / 0.98)",
            80: "rgb(var(--oui-color-base-static) / 0.80)",
            54: "rgb(var(--oui-color-base-static) / 0.54)",
            36: "rgb(var(--oui-color-base-static) / 0.36)",
            20: "rgb(var(--oui-color-base-static) / 0.2)",
            contrast: {
              DEFAULT: "rgb(var(--oui-color-base-static-contrast) / 0.98)",
              80: "rgb(var(--oui-color-base-static-contrast) / 0.80)",
              54: "rgb(var(--oui-color-base-static-contrast) / 0.54)",
              36: "rgb(var(--oui-color-base-static-contrast) / 0.36)",
              20: "rgb(var(--oui-color-base-static-contrast) / 0.2)",
            },
          },
        },
        canvas: "rgb(var(--oui-color-canvas, 0 0 0) / <alpha-value>)",
        scrim: "rgb(var(--oui-color-scrim, 0 0 0) / <alpha-value>)",
        line: {
          4: "rgb(var(--oui-color-line, 255 255 255) / calc(0.04 * var(--oui-line-k, 1)))",
          6: "rgb(var(--oui-color-line, 255 255 255) / calc(0.06 * var(--oui-line-k, 1)))",
          DEFAULT: "rgb(var(--oui-color-line, 255 255 255) / calc(0.08 * var(--oui-line-k, 1)))",
          10: "rgb(var(--oui-color-line, 255 255 255) / calc(0.10 * var(--oui-line-k, 1)))",
          12: "rgb(var(--oui-color-line, 255 255 255) / calc(0.12 * var(--oui-line-k, 1)))",
          16: "rgb(var(--oui-color-line, 255 255 255) / calc(0.16 * var(--oui-line-k, 1)))",
        },
        trade: {
          loss: {
            DEFAULT: "rgb(var(--oui-color-trading-loss) / <alpha-value>)",
            contrast:
              "rgb(var(--oui-color-trading-loss-contrast) / <alpha-value>)",
          },

          profit: {
            DEFAULT: "rgb(var(--oui-color-trading-profit) / <alpha-value>)",
            contrast:
              "rgb(var(--oui-color-trading-profit-contrast) / <alpha-value>)",
          },
        },
        // gradient: {
        //   success: 'linear-gradient(var(--oui-linear-degree, 90deg), var(--oui-color-success) 0%, var(--oui-color-success-darken) 100%)',
        // }
      },
      animation: {
        "rotate-360": "rotate 1s linear infinite",
        "accordion-down": "accordion-down 0.2s ease-out",
        "accordion-up": "accordion-up 0.2s ease-out",
        "collapsible-down": "collapsible-down 0.2s ease-out",
        "collapsible-up": "collapsible-up 0.2s ease-out",
        "scan-qr-code": "scan-qr-code 6s infinite linear",
        pop: "pop 0.2s ease-out",
      },
      keyframes: {
        rotate: {
          "0%": { transform: "rotate(0deg)" },
          "50%": { transform: "rotate(240deg)" },
          "100%": { transform: "rotate(360deg)" },
        },
        "accordion-down": {
          from: { height: 0 },
          to: { height: "var(--radix-accordion-content-height)" },
        },
        "accordion-up": {
          from: { height: "var(--radix-accordion-content-height)" },
          to: { height: 0 },
        },
        "collapsible-down": {
          from: { height: 0 },
          to: { height: "var(--radix-collapsible-content-height)" },
        },
        "collapsible-up": {
          from: { height: "var(--radix-collapsible-content-height)" },
          to: { height: 0 },
        },
        "scan-qr-code": {
          "0%": {
            transform: "translateY(0)",
          },
          "50%": {
            transform: "translateY(320px)",
          },
          "100%": {
            transform: "translateY(0)",
          },
        },
        pop: {
          "0%": {
            transform: "scale(1)",
          },
          "100%": {
            transform: "scale(1.05)",
          },
        },
      },
    },
  },
  plugins: [
    darkThemePlugin(),
    basePlugin(),
    sizePlugin(),
    chartPlugin(),
    gradientPlugin(),
    positionPlugin(),
    componentsPlugin(),
    scrollBarPlugin(),
    require("tailwindcss-animate"),
  ],
});
