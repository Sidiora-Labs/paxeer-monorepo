import { test, expect } from "@playwright/test";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import net from "node:net";
import path from "node:path";

// The closing restyle walk: every route, and every overlay that opens without an account, captured by scripts/shots.mjs
// at 1440x900 (Chromium) and 390x844 (WebKit, phone profile) in the dark and the light theme. The screenshots are judged
// by eye against the model screens; this test checks that the surface list covers every route at both widths and that
// every capture was taken, in both themes, without a single write leaving the page.
//
// The capture runs only when RESTYLE_SURFACES_CAPTURE is set; without it only the surface list checks run.
//
//   pnpm run build && RESTYLE_SURFACES_CAPTURE=1 pnpm exec playwright test restyle-surfaces
//
// The served build is PAXEER_NETWORK_BASE_URL when set; otherwise apps/web/.next-production (as `pnpm run build` leaves
// it) is served on a free loopback port for the run. The data origin is the one the build was made against
// (NEXT_PUBLIC_PERPS_GATEWAY_URL); point it at a read-only origin. Output: artifacts/restyle-surfaces/index.md.

type Width = "d" | "m";
type Surface = {
  id: string;
  route: string;
  widths?: Width[];
  themes?: string[];
  state?: string;
  steps?: unknown;
  connect?: boolean;
  full?: boolean;
  aliases?: string[];
};
type Capture = {
  surface: string;
  route: string;
  width: number;
  theme: string;
  status: string;
  file: string | null;
  aborted: unknown[];
  refused: string[];
  stepFailed?: string;
};
type ShotsIndex = {
  themeAvailable: Record<string, boolean>;
  aborted: number;
  refusedClicks: number;
  captures: Capture[];
};

const appDir = path.resolve(__dirname, "../..");
const surfacesFile = path.join(__dirname, "restyle-surfaces.json");
const outDir = path.join(appDir, "artifacts/restyle-surfaces");
const WIDTH_PX: Record<Width, number> = { d: 1440, m: 390 };
const THEMES = ["dark", "light"];
const capture = process.env.RESTYLE_SURFACES_CAPTURE;

// The routes of the closing walk: each one is captured at 1440 and 390.
const ROUTES = [
  "/trade",
  "/trade/grid",
  "/markets",
  "/portfolio",
  "/portfolio/positions",
  "/portfolio/orders",
  "/portfolio/assets",
  "/portfolio/feeTier",
  "/portfolio/apiKey",
  "/portfolio/agents",
  "/portfolio/history",
  "/portfolio/setting",
  "/privacy",
  "/terms",
  "/cookies",
];

const surfaces: Surface[] = JSON.parse(
  readFileSync(surfacesFile, "utf8"),
).surfaces;
const pathOf = (route: string) =>
  new URL(route, "http://surface.invalid").pathname;
const widthsOf = (s: Surface): Width[] => s.widths ?? ["d", "m"];
const hasSteps = (s: Surface) =>
  Array.isArray(s.steps)
    ? s.steps.length > 0
    : !!s.steps && typeof s.steps === "object";
// What opens without an account: every surface that does not first connect the read-only stub provider.
const walked = surfaces.filter((s) => !s.connect);

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const port = (srv.address() as net.AddressInfo).port;
      srv.close(() => resolve(port));
    });
  });
}

async function answers(url: string): Promise<boolean> {
  try {
    const r = await fetch(url + "/api/build-id", {
      signal: AbortSignal.timeout(3000),
    });
    return r.ok;
  } catch {
    return false;
  }
}

// The served build: the given one, or apps/web/.next-production started here and stopped after the run.
async function servedBuild(): Promise<{
  url: string;
  server: ChildProcess | null;
}> {
  const given = process.env.PAXEER_NETWORK_BASE_URL?.replace(/\/$/, "");
  if (given) return { url: given, server: null };
  const webDir = path.join(appDir, "apps/web");
  expect(
    existsSync(path.join(webDir, ".next-production/BUILD_ID")),
    "no production build under apps/web/.next-production; run `pnpm run build` first or set PAXEER_NETWORK_BASE_URL",
  ).toBe(true);
  const nextBin = [
    path.join(webDir, "node_modules/.bin/next"),
    path.join(appDir, "node_modules/.bin/next"),
  ].find((p) => existsSync(p));
  expect(nextBin, "no next binary; run `pnpm install` first").toBeTruthy();
  const port = await freePort();
  const url = `http://127.0.0.1:${port}`;
  mkdirSync(outDir, { recursive: true });
  const server = spawn(
    nextBin!,
    ["start", "-p", String(port), "-H", "127.0.0.1"],
    {
      cwd: webDir,
      env: {
        ...process.env,
        PAXEER_NETWORK_BUILD_DIR: ".next-production",
        NODE_ENV: "production",
      },
      stdio: "ignore",
    },
  );
  for (const t0 = Date.now(); Date.now() - t0 < 120_000; ) {
    if (server.exitCode !== null) break;
    if (await answers(url)) return { url, server };
    await new Promise((r) => setTimeout(r, 700));
  }
  server.kill("SIGTERM");
  throw new Error(`the production build did not answer on ${url} within 120 s`);
}

test.describe("restyle surface list", () => {
  test("every route of the walk is captured at 1440 and 390 as it opens", () => {
    for (const route of ROUTES) {
      const plain = walked.filter(
        (s) => pathOf(s.route) === route && !hasSteps(s) && !s.full,
      );
      const widths = new Set(plain.flatMap(widthsOf));
      expect([...widths].sort(), `widths captured for ${route}`).toEqual([
        "d",
        "m",
      ]);
    }
  });

  test("every surface opens on a route of the walk, at known widths, in both themes", () => {
    const ids = surfaces.map((s) => s.id);
    expect(new Set(ids).size, "surface ids are unique").toBe(ids.length);
    for (const s of surfaces) {
      expect(ROUTES, `${s.id} opens on a route of the walk`).toContain(
        pathOf(s.route),
      );
      expect(widthsOf(s).length, `${s.id} has a width`).toBeGreaterThan(0);
      for (const w of widthsOf(s))
        expect(["d", "m"], `${s.id} width`).toContain(w);
      expect(s.themes ?? THEMES, `${s.id} is captured in both themes`).toEqual(
        expect.arrayContaining(THEMES),
      );
    }
  });

  test("the overlays that open without an account are listed at both widths", () => {
    const overlays = walked.filter(hasSteps);
    expect(overlays.length).toBeGreaterThan(0);
    const widths = new Set(overlays.flatMap(widthsOf));
    expect([...widths].sort()).toEqual(["d", "m"]);
    for (const s of overlays) {
      if (Array.isArray(s.steps)) continue;
      // per-width steps: each listed width names its own (an empty list where the state shows as the page opens)
      const perWidth = s.steps as Record<string, unknown>;
      for (const w of widthsOf(s))
        expect(Array.isArray(perWidth[w]), `${s.id} steps at ${w}`).toBe(true);
    }
  });
});

test.describe("restyle surface captures", () => {
  test.skip(!capture, "set RESTYLE_SURFACES_CAPTURE to capture every surface");
  test("every route and overlay captured at 1440 and 390 in the dark and the light theme", async ({}, testInfo) => {
    test.setTimeout(90 * 60_000);
    const { url, server } = await servedBuild();
    mkdirSync(outDir, { recursive: true });
    const list = path.join(outDir, "surfaces.json");
    writeFileSync(list, JSON.stringify({ surfaces: walked }, null, 1) + "\n");
    const run = (() => {
      try {
        return spawnSync(
          process.execPath,
          [
            "scripts/shots.mjs",
            "--base",
            url,
            "--out",
            outDir,
            "--surfaces",
            list,
            "--themes",
            THEMES.join(","),
          ],
          { cwd: appDir, stdio: "inherit", env: process.env },
        );
      } finally {
        server?.kill("SIGTERM");
      }
    })();
    const indexFile = path.join(outDir, "index.json");
    expect(
      existsSync(indexFile),
      `shots.mjs wrote no index (exit ${run.status})`,
    ).toBe(true);
    await testInfo.attach("index.md", {
      path: path.join(outDir, "index.md"),
      contentType: "text/markdown",
    });
    const index: ShotsIndex = JSON.parse(readFileSync(indexFile, "utf8"));

    // nothing left the page as a write, no control reading as a submit was pressed
    expect(index.aborted, "aborted write requests").toBe(0);
    expect(index.refusedClicks, "refused clicks").toBe(0);
    expect(run.status, "shots.mjs exit").toBe(0);
    expect(index.themeAvailable.light, "the light theme applies").toBe(true);

    const key = (id: string, width: number, theme: string) =>
      `${id}@${width}-${theme}`;
    const byKey = new Map(
      index.captures.map((c) => [key(c.surface, c.width, c.theme), c]),
    );
    const missing: string[] = [];
    const notReached: string[] = [];
    for (const s of walked) {
      for (const w of widthsOf(s)) {
        for (const theme of THEMES) {
          const k = key(s.id, WIDTH_PX[w], theme);
          const c = byKey.get(k);
          if (
            !c ||
            !c.file ||
            !existsSync(path.join(outDir, c.file)) ||
            statSync(path.join(outDir, c.file)).size === 0
          ) {
            missing.push(`${k}: ${c ? c.status : "not captured"}`);
            continue;
          }
          if (c.status !== "ok")
            notReached.push(
              `${k}: ${c.status}${c.stepFailed ? ` (${c.stepFailed})` : ""}`,
            );
        }
      }
    }
    expect(missing, "captures without a screenshot").toEqual([]);
    // a capture whose steps did not reach its state shows the wrong screen: a finding for the file that owns the control
    expect(notReached, "surfaces whose state was not reached").toEqual([]);
  });
});
