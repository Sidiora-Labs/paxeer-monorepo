import { test, expect } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

// The restyle behaviour walk as a browser test: the base commit and the working tree are built, served and walked side
// by side (scripts/walk.mjs compare --base), and only a behaviour difference fails. Screenshots are never asserted.
// Runs only when RESTYLE_WALK_BASE names the commit to compare against (the same check as
// `node scripts/walk.mjs compare --base <commit>`), e.g.
//   RESTYLE_WALK_BASE=main PERPS_DATA_ORIGIN=http://127.0.0.1:18787 pnpm exec playwright test restyle-walk
// PAXEER_NETWORK_BASE_URL, when set, is used as the already served working tree.
const base = process.env.RESTYLE_WALK_BASE;
const appDir = path.resolve(__dirname, "../..");
const outDir = path.join(appDir, "artifacts/restyle-walk");

test.describe("restyle behaviour walk", () => {
  test.skip(!base, "set RESTYLE_WALK_BASE to the commit to compare against");

  test("controls, order form, navigation and requests match the base commit", async ({}, testInfo) => {
    test.setTimeout(90 * 60_000);
    const args = ["scripts/walk.mjs", "compare", "--base", String(base), "--out", outDir];
    if (process.env.PAXEER_NETWORK_BASE_URL) args.push("--head-url", process.env.PAXEER_NETWORK_BASE_URL);
    const run = spawnSync(process.execPath, args, { cwd: appDir, stdio: "inherit", env: process.env });
    const diff = path.join(outDir, "walk-diff.md");
    if (existsSync(diff)) await testInfo.attach("walk-diff.md", { path: diff, contentType: "text/markdown" });
    const verdict = existsSync(diff) ? readFileSync(diff, "utf8").split("\n")[0] : "no walk-diff.md written";
    // 0 same; 3 nothing differs but a capture did not settle (re-run, not a difference); anything else fails
    expect([0, 3], `${verdict} (exit ${run.status}); see ${diff}`).toContain(run.status);
  });
});
