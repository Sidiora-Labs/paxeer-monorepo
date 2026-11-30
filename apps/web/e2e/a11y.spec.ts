import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { formatMoney } from "../packages/layerx-ui/src/lib/format.ts";
import {
  MINIMUM_TEXT_CONTRAST,
  a11y,
  assertSemanticTokenContrast,
  formatExplicitCurrencyAmount,
  semanticContrastResults,
  semanticTokenValuesByScheme,
} from "../src/kit/a11y.ts";

const tokensUrl = new URL(
  "../packages/layerx-ui/src/styles/tokens.css",
  import.meta.url,
);

function compositeAlphaTokens(source: string, backdrop: string): string {
  const schemes = semanticTokenValuesByScheme(source);
  const blocks: string[] = [];
  const colour = "(#[0-9a-f]{6}|rgba\\([^()]+\\))";
  const composite = (value: string, scheme: "light" | "dark"): string => {
    if (value.startsWith("#")) return value;
    const channels = value.match(
      /^rgba\(\s*(\d+),\s*(\d+),\s*(\d+),\s*([\d.]+)\s*\)$/u,
    );
    assert.ok(channels, `${value} is an RGBA colour`);
    const background = schemes.get(scheme)?.get(backdrop);
    assert.ok(background && /^#[0-9a-f]{6}$/iu.test(background));
    const alpha = Number(channels[4]);
    assert.ok(alpha >= 0 && alpha <= 1);
    return (
      "#" +
      channels
        .slice(1, 4)
        .map((channel, index) => {
          const base = Number.parseInt(
            background.slice(1 + index * 2, 3 + index * 2),
            16,
          );
          return Math.round(Number(channel) * alpha + base * (1 - alpha))
            .toString(16)
            .padStart(2, "0");
        })
        .join("")
    );
  };
  return source.replaceAll(/[^{};]*[{};]/gu, (part) => {
    if (part.endsWith("{")) {
      blocks.push(part);
      return part;
    }
    if (part.endsWith("}")) {
      blocks.pop();
      return part;
    }
    const scheme = blocks.some((block) =>
      /prefers-color-scheme:\s*dark|data-theme="dark"/u.test(block),
    )
      ? "dark"
      : "light";
    return part
      .replaceAll(
        new RegExp(
          `light-dark\\(\\s*${colour}\\s*,\\s*${colour}\\s*\\)`,
          "giu",
        ),
        (_match, light: string, dark: string) =>
          `light-dark(${composite(light, "light")}, ${composite(dark, "dark")})`,
      )
      .replaceAll(/rgba\([^()]+\)/gu, (value) => composite(value, scheme));
  });
}

test("the authoritative semantic token combinations meet WCAG AA text contrast", async () => {
  const source = await readFile(tokensUrl, "utf8");
  const palette = await readFile(
    new URL(
      "../../explorer/toolkit/theme/foundations/palette.ts",
      import.meta.url,
    ),
    "utf8",
  );
  const softColours = ["LIGHT_ROLES", "DARK_ROLES"].map((scheme) => {
    const block = palette.match(
      new RegExp(`const ${scheme} = \\{([\\s\\S]*?)\\n\\};`, "u"),
    );
    assert.ok(block);
    const value = block[1]!.match(/\bnegativeSoft:\s*'([^']+)'/u)?.[1];
    assert.ok(value);
    return value;
  });
  const normalizeRgba = (value: string) =>
    value
      .toLowerCase()
      .replaceAll(
        /rgba\(([^)]+)\)/gu,
        (_match, channels: string) =>
          `rgba(${channels.split(",").map(Number).join(",")})`,
      );
  const escape = (value: string) =>
    normalizeRgba(value).replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  assert.match(
    normalizeRgba(source),
    new RegExp(
      `--destructive-soft:\\s*light-dark\\(\\s*${escape(softColours[0]!)}\\s*,\\s*${escape(softColours[1]!)}\\s*\\);`,
      "u",
    ),
  );
  const stylesheets = ["--background", "--surface", "--surface-sunken"].map(
    (backdrop) => compositeAlphaTokens(source, backdrop),
  );
  const failures = stylesheets
    .flatMap((stylesheet) => semanticContrastResults(stylesheet))
    .filter((result) => result.ratio < MINIMUM_TEXT_CONTRAST);
  for (const stylesheet of stylesheets) {
    assert.doesNotThrow(
      () => assertSemanticTokenContrast(stylesheet),
      JSON.stringify(failures),
    );
    for (const result of semanticContrastResults(stylesheet)) {
      assert.ok(
        result.ratio >= MINIMUM_TEXT_CONTRAST,
        `${result.foreground} on ${result.background} in ${result.scheme} scheme is ${result.ratio.toFixed(2)}:1`,
      );
    }
  }
});

test("application styling imports the owner package without redefining its primitives", async () => {
  const stylesheet = await readFile(
    new URL("../src/app/globals.css", import.meta.url),
    "utf8",
  );
  assert.match(stylesheet, /@import "@layerx\/ui\/styles\.css";/u);
  assert.doesNotMatch(
    stylesheet,
    /--(?:background|foreground|primary|accent|success|destructive|warning)\s*:/u,
  );
});

test("amount formatting is locale-aware and always names an explicit currency code", () => {
  assert.equal(
    formatExplicitCurrencyAmount(1234.5, { currency: "EUR", locale: "de-DE" }),
    "+1.234,50 EUR",
  );
  assert.equal(
    formatExplicitCurrencyAmount(-1234.5, { currency: "USD", locale: "en-US" }),
    "-USD 1,234.50",
  );
  assert.equal(
    formatMoney(1234.5, { currency: "EUR", locale: "de-DE" }),
    "+ 1.234,50 EUR",
  );
  assert.throws(
    () => formatExplicitCurrencyAmount(1, { currency: "eur", locale: "de-DE" }),
    /uppercase ISO 4217/u,
  );
});

test("the accessibility contract fixes touch targets and text expansion", () => {
  assert.equal(a11y().minimumTouchTargetCssPixels, 44);
  assert.equal(a11y().supportedTextExpansion, 1.5);
});

test("the browser CI suite selects accessibility specs and a coarse-pointer tablet", async () => {
  const playwrightConfig = await readFile(
    new URL("../playwright.config.ts", import.meta.url),
    "utf8",
  );
  assert.match(playwrightConfig, /"browser\/\*\*\/\*\.spec\.ts"/u);
  assert.match(playwrightConfig, /name: "touch-tablet-shell"/u);
  assert.match(playwrightConfig, /testMatch: "browser\/a11y\.spec\.ts"/u);
  assert.match(
    playwrightConfig,
    /name: "touch-tablet-shell"[\s\S]*?hasTouch: true/u,
  );
});

test("layered surfaces retain focus trapping, Escape dismissal and mobile avoidance", async () => {
  const [modal, sheet, drawer, viewport] = await Promise.all([
    readFile(
      new URL(
        "../packages/layerx-ui/src/components/modal.tsx",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(
      new URL(
        "../packages/layerx-ui/src/components/sheet.tsx",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(
      new URL(
        "../packages/layerx-ui/src/components/drawer.tsx",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(new URL("../src/app/layout.tsx", import.meta.url), "utf8"),
  ]);
  for (const surface of [modal, sheet, drawer]) {
    assert.match(surface, /@radix-ui\/react-dialog/u);
    assert.match(surface, /<Dialog\.Overlay/u);
    assert.match(surface, /<Dialog\.Content/u);
  }
  assert.match(sheet, /data-sheet-drag-handle/u);
  assert.match(sheet, /event\.clientY - startY >= 72/u);
  assert.match(sheet, /safe-area-inset-bottom/u);
  assert.match(viewport, /interactiveWidget: "resizes-content"/u);
});
