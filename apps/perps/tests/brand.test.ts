import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { WORKSPACE_THEME_CSS_VARS as dark } from "../apps/web/src/theme/workspaceTheme";
import { WORKSPACE_LIGHT_THEME_CSS_VARS as light } from "../apps/web/src/theme/workspaceLightTheme";

function luminance(rgb: string) {
  const [r, g, b] = rgb.split(" ").map((channel) => {
    const c = Number(channel) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function checkContrast(fg: string, bg: string) {
  const a = luminance(fg);
  const b = luminance(bg);
  const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  assert.ok(ratio >= 4.5, `${fg} against ${bg} has contrast ${ratio}`);
}

for (const [name, palette, accent] of [
  ["dark", dark, "81 134 255"],
  ["light", light, "2 44 227"],
] as const) {
  test(`${name} actions and links use the brand accent with readable labels`, () => {
    assert.equal(palette["--oui-color-primary"], accent);
    assert.equal(palette["--oui-color-link"], accent);
    for (const fill of ["primary", "primary-darken", "primary-light"] as const)
      checkContrast(palette["--oui-color-primary-contrast"], palette[`--oui-color-${fill}`]);
    for (const surface of ["base-9", "base-10", "canvas"] as const) {
      const background = palette[`--oui-color-${surface}`];
      checkContrast(palette["--oui-color-link"], background);
      checkContrast(palette["--oui-color-secondary"], background);
    }
  });
}

test("app shortcuts have matching PNG dimensions and a maskable icon", () => {
  const asset = (path: string) =>
    readFileSync(new URL(`../apps/web/public${path}`, import.meta.url));
  const manifest = JSON.parse(asset("/manifest.json").toString());
  assert.equal(manifest.name, "xTrades");
  assert.equal(manifest.short_name, manifest.name);
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.start_url, "/");
  assert.equal(manifest.background_color, "#080A10");
  assert.equal(manifest.theme_color, manifest.background_color);
  assert.deepEqual(
    manifest.icons.map(({ sizes, purpose }: { sizes: string; purpose: string }) => [sizes, purpose]),
    [["192x192", "any"], ["512x512", "any"], ["512x512", "maskable"]],
  );
  for (const { src, sizes, type } of manifest.icons) {
    const bytes = asset(src);
    assert.equal(type, "image/png");
    assert.equal(bytes.toString("ascii", 1, 4), "PNG");
    assert.equal(`${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`, sizes);
  }
  assert.deepEqual(asset("/favicon.ico"), asset("/icons/favicon.ico"));
});
