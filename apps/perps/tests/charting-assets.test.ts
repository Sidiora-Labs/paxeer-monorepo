import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const DOCKERFILE = readFileSync(
  fileURLToPath(new URL("../Dockerfile", import.meta.url)),
  "utf8",
);

const CHART_ASSETS = [
  "charting_library.standalone.js",
  "bundles/library.f5eaeb6901219f861981.js",
  "bundles/7346.a2efeed47130dd4e832c.js",
  "bundles/runtime.4d986d07cb97d8edacba.js",
  "bundles/en.4026.6f886b4ecb915f046a50.js",
  "bundles/9662.03109f673cda5962c847.css",
] as const;

test("runtime image carries the TradingView charting asset tree", () => {
  const runner = DOCKERFILE.slice(DOCKERFILE.indexOf(" AS runner"));

  assert.match(
    runner,
    /COPY --from=charting --chown=nextjs:nodejs \/charting_library \.\/apps\/web\/public\/static\/charting_library/,
  );
  assert.match(
    runner,
    /COPY --from=charting --chown=nextjs:nodejs \/datafeeds \.\/apps\/web\/public\/static\/datafeeds/,
  );

  for (const asset of CHART_ASSETS) {
    assert.match(
      DOCKERFILE,
      new RegExp(`\\b${asset.replaceAll(".", "\\.")}\\b`),
      `Dockerfile does not validate ${asset}`,
    );
  }
});
