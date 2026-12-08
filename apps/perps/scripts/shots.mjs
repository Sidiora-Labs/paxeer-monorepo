// Restyle screenshots: every named surface of the app at 1440x900 (Chromium) and 390x844 (WebKit, iPhone profile, scale
// 3), dark and light, with an index. Advisory: screenshots never fail a task; behaviour is checked by scripts/walk.mjs.
//
//   node scripts/shots.mjs --base URL [--out DIR] [--surfaces FILE] [--only REGEX] [--widths d,m] [--themes dark,light]
//        [--light-id light] [--jobs 4] [--shots "/trade@1440,/trade@390,/markets@390:light"]
//
// Surfaces are data (tests/browser/restyle-surfaces.json): id, route, widths, state, steps, aliases (the state names a
// task refers to: lists, wallet-dialog, markets-sheet, account-sheet, layout-menu, markets-dropdown, trades-tab, book-tab,
// funding, funding-sheet, order-entry, limit-order, scaled-order, trailing-stop, empty, cookie-banner; `light` is any
// surface in the light theme). --shots takes plain route shots instead. Theme by localStorage paxeerNetwork_theme_id;
// cookie consent stored as "declined" except in the cookie-banner state. Surfaces marked `connect` first connect a
// read-only stub provider with a made-up address that refuses every signing and sending method.
//
// Safety, in the browser, on every page: every JSON-RPC send/sign/estimate call, any DELETE/PUT/PATCH, any GraphQL
// mutation and any other POST is aborted (the app's own presence, candle and price-feed routes excepted); a click step
// whose target reads as a submit is refused before it happens. Both are recorded in the index; exit 2 if anything was
// aborted. Output: OUT/shots/<id>@<width>-<theme>.png, OUT/index.json, OUT/index.md (OUT defaults to artifacts/shots).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, webkit, devices } from "@playwright/test";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(HERE, "..");
const opt = {};
for (let a = process.argv.slice(2), i = 0; i < a.length; i++) {
  const k = a[i].replace(/^--/, "");
  if (i + 1 < a.length && !a[i + 1].startsWith("--")) opt[k] = a[++i]; else opt[k] = true;
}
const BASE = String(opt.base || process.env.PAXEER_NETWORK_BASE_URL || "").replace(/\/$/, "");
if (!BASE) { console.error("--base URL required"); process.exit(64); }
const OUT = path.resolve(opt.out || path.join(APP, "artifacts/shots"));
const WIDTHS = String(opt.widths || "d,m").split(",");
const THEMES = String(opt.themes || "dark,light").split(",");
const LIGHT_ID = opt["light-id"] || "light";
const ONLY = opt.only ? new RegExp(opt.only) : null;
const JOBS = Number(opt.jobs || 4);
const SIZE = { d: { width: 1440, height: 900 }, m: { width: 390, height: 844 } };
const ctxOptions = (w) => w === "d" ? { viewport: SIZE.d, deviceScaleFactor: 1 } : { ...devices["iPhone 13"], viewport: SIZE.m, screen: SIZE.m };
const STUB_ADDRESS = "0x000000000000000000000000000000000000Ca7e";   // made up; holds no key

// ---- safety ----------------------------------------------------------------------------------------------------
const SIGN_RPC = /^(eth_send|eth_sign|personal_sign|eth_signTypedData|eth_estimateGas|wallet_sendCalls|wallet_grantPermissions|eth_signTransaction)/;
const ANALYTICS = /(analytics|telemetry|tagmanager|insights|vitals|beacon|tracking|collector)/i;
const DENY_NAME = /^(buy|sell)\s*\/\s*(long|short)\b|place order|^confirm\b|\bconfirm$|^sign\b|sign in|^approve|close all|cancel all|^submit|enable trading|^create (api|account|sub)|^settle|^reverse\b|market close|limit close|^flash close/i;
const DENY_IN_DIALOG = /^(deposit|withdraw|transfer|convert|save|create|confirm|reverse|settle|submit|apply|update|set|ok|yes|continue|next)\b/i;
const rpcMethods = (body) => {
  try { const j = JSON.parse(body); return (Array.isArray(j) ? j : [j]).map((x) => x && x.method).filter(Boolean); }
  catch { return [...String(body).matchAll(/"method"\s*:\s*"([^"]+)"/g)].map((m) => m[1]); }
};
async function guard(page, rec) {
  await page.route("**/*", async (route) => {
    const req = route.request(), u = new URL(req.url()), m = req.method();
    if (ANALYTICS.test(u.hostname)) return route.abort();
    let why = null;
    if (m === "DELETE" || m === "PUT" || m === "PATCH") why = "write method";
    else if (m === "POST") {
      let body = ""; try { body = req.postData() || ""; } catch {}
      const methods = rpcMethods(body), isRpc = /"jsonrpc"/.test(body), isGql = /graphql/.test(u.pathname);
      if (isRpc && methods.some((x) => SIGN_RPC.test(x))) why = "rpc " + methods.filter((x) => SIGN_RPC.test(x)).join(",");
      else if (isGql && /^\s*\{?\s*"?query"?\s*:\s*"\s*mutation\b|\bmutation\s*[\w({]/.test(body)) why = "graphql mutation";
      else if (!isRpc && !isGql && !(u.origin === BASE && /^\/(api\/(presence|candle|price-feed)|_next)/.test(u.pathname))) why = "post";
    }
    if (why) { rec.aborted.push({ why, method: m, url: (u.origin + u.pathname).slice(0, 160) }); return route.abort(); }
    return route.fallback();
  });
}
async function refuseIfSubmit(loc) {
  const info = await loc.evaluate((el) => {
    const b = el.closest("button,[role=button],a,input[type=submit],[role=menuitem],[role=tab]") || el;
    return { name: (b.getAttribute("aria-label") || b.innerText || b.value || "").replace(/\s+/g, " ").trim(), id: b.id || "",
      type: b.getAttribute("type") || "", isTab: b.getAttribute("role") === "tab",
      inDialog: !!b.closest("[role=dialog],[role=alertdialog],[data-vaul-drawer],[class*=sheet]") };
  });
  if (info.id === "order-entry-submit-button" || DENY_NAME.test(info.name)
      || (info.inDialog && !info.isTab && (info.type === "submit" || DENY_IN_DIALOG.test(info.name))))
    return `refused click on "${info.name}"${info.id ? " #" + info.id : ""}`;
  return null;
}
// The read-only stub provider: answers the account and chain, refuses every signing and sending method.
function INIT_STUB(address) {
  const provider = { isMetaMask: true, isConnected: () => true, on: () => {}, removeListener: () => {},
    request: async ({ method }) => {
      if (/sign|send|transaction|estimategas|watchasset|addethereumchain/i.test(String(method))) { const e = new Error("read-only stub: refused " + method); e.code = 4001; throw e; }
      if (method === "eth_accounts" || method === "eth_requestAccounts") return [address];
      if (method === "eth_chainId") return "0x7d";
      if (method === "net_version") return "125";
      if (method === "wallet_switchEthereumChain" || method === "wallet_requestPermissions") return null;
      if (method === "wallet_getPermissions") return [{ parentCapability: "eth_accounts" }];
      const e = new Error("read-only stub: unsupported " + method); e.code = 4200; throw e;
    } };
  Object.defineProperty(window, "ethereum", { value: provider, configurable: true });
}
async function connectStub(page) {
  const cw = page.getByTestId("oui-testid-nav-bar-connectWallet-btn").first();
  await cw.click({ timeout: 15000 });
  const inj = page.getByRole("dialog").getByRole("button", { name: "Injected", exact: true }).first();
  await inj.click({ timeout: 15000 });   // the only control ever pressed in the connect dialog
  await cw.waitFor({ state: "hidden", timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(2500);
}

// ---- steps -----------------------------------------------------------------------------------------------------
async function runSteps(page, steps, rec) {
  for (const st of steps) {
    const sel = st.click ?? st.hover ?? st.focus ?? st.fill ?? st.waitFor ?? null;
    const loc = sel ? (st.nth != null ? page.locator(sel).nth(st.nth) : page.locator(sel).first()) : null;
    try {
      if (st.click != null) {
        await loc.waitFor({ state: "visible", timeout: st.timeout || 12000 });
        const refusal = await refuseIfSubmit(loc);
        if (refusal) { rec.refused.push(refusal); throw new Error(refusal); }
        await loc.click({ timeout: st.timeout || 8000, force: !!st.force }).catch(async (e) => {
          if (!/not stable|intercepts pointer/.test(String(e.message))) throw e;
          await loc.click({ timeout: 4000, force: true });   // animated or overlapped: click the centre (still name-checked)
        });
      } else if (st.hover != null) {   // a mouse move, no "stable" wait (some controls animate forever)
        await loc.waitFor({ state: "visible", timeout: st.timeout || 12000 });
        await loc.scrollIntoViewIfNeeded({ timeout: 4000 }).catch(() => {});
        const bb = await loc.boundingBox(); if (!bb) throw new Error("hover target has no box");
        await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2, { steps: 4 });
      } else if (st.focus != null) await loc.focus({ timeout: st.timeout || 8000 });
      else if (st.fill != null) await loc.fill(String(st.value ?? ""), { timeout: st.timeout || 8000 });
      else if (st.waitFor != null) await loc.waitFor({ state: "visible", timeout: st.timeout || 10000 });
      else if (st.press) await page.keyboard.press(st.press);
      else if (st.tab) for (let i = 0; i < st.tab; i++) await page.keyboard.press("Tab");
      else if (st.wait) await page.waitForTimeout(st.wait);
      else if ("scroll" in st) {
        if (st.scroll) await page.locator(st.scroll).first().evaluate((el, block) => el.scrollIntoView({ block }), st.block || "start");
        else await page.evaluate((y) => window.scrollBy(0, y), st.y || 600);
      } else if (st.eval) await page.evaluate(st.eval);
      await page.waitForTimeout(st.after || 250);
    } catch (e) {
      if (st.optional) continue;
      rec.stepFailed = `${JSON.stringify(st)}: ${String(e.message || e).split("\n")[0].slice(0, 300)}`;
      return false;
    }
  }
  return true;
}

// ---- jobs ------------------------------------------------------------------------------------------------------
let surfaces = [];
if (opt.shots) {
  for (const item of String(opt.shots).split(",").map((x) => x.trim()).filter(Boolean)) {
    const [left, state = "default"] = item.split(":");
    const [route, w] = left.split("@");
    const id = "route" + route.replace(/[^a-zA-Z0-9]+/g, ".").replace(/\.$/, ""), wk = Number(w) === 390 ? "m" : "d";
    const theme = state === "light" ? "light" : "dark";
    const prev = surfaces.find((s) => s.id === id);
    if (prev) { if (!prev.widths.includes(wk)) prev.widths.push(wk); if (!prev.themes.includes(theme)) prev.themes.push(theme); continue; }
    surfaces.push({ id, route, widths: [wk], themes: [theme], state: "default" });
  }
} else surfaces = JSON.parse(fs.readFileSync(path.resolve(opt.surfaces || path.join(APP, "tests/browser/restyle-surfaces.json")), "utf8")).surfaces;
const jobs = [];
for (const s of surfaces) {
  if (ONLY && !ONLY.test(s.id)) continue;
  for (const w of s.widths || ["d", "m"]) if (WIDTHS.includes(w)) for (const theme of s.themes || THEMES) if (THEMES.includes(theme)) jobs.push({ s, w, theme });
}
fs.mkdirSync(path.join(OUT, "shots"), { recursive: true });
const browsers = {};
const themeAvailable = { dark: true };

async function capture({ s, w, theme }) {
  const width = SIZE[w].width;
  const file = `shots/${s.id}@${width}-${theme}.png`;
  const rec = { surface: s.id, route: s.route, state: s.state || "default", width, theme, file, aliases: s.aliases || [],
    engine: w === "d" ? "chromium" : "webkit-iphone13", status: "ok", aborted: [], refused: [], errors: [], notes: [] };
  if (theme !== "dark" && themeAvailable[theme] === false) return { ...rec, status: "theme-unavailable", file: null };
  const context = await browsers[w].newContext({ ...ctxOptions(w), reducedMotion: "reduce" });
  try {
    await context.addInitScript(([themeId, consent]) => {
      try { localStorage.setItem("paxeerNetwork_theme_id", JSON.stringify(themeId)); if (consent) localStorage.setItem("hyperpax_cookie_consent", consent); } catch {}
    }, [theme === "light" ? LIGHT_ID : "dark", s.state === "cookie-banner" ? null : "declined"]);
    if (s.connect) await context.addInitScript(INIT_STUB, STUB_ADDRESS);
    const page = await context.newPage();
    page.on("pageerror", (e) => rec.errors.push(String(e.message || e).slice(0, 240)));
    await guard(page, rec);
    if (s.hold) await page.route((u) => /\/graphql|\/api\/tickers|\/v1\/|\/v2\//.test(u.pathname) && u.origin !== BASE,
      async (r) => { await new Promise((res) => setTimeout(res, s.hold)); return r.fallback().catch(() => {}); });
    const res = await page.goto(BASE + s.route, { waitUntil: "domcontentloaded", timeout: 90000 });
    rec.httpStatus = res ? res.status() : null;
    if (!s.hold) await page.waitForFunction(() => document.body && document.body.innerText.length > 80, null, { timeout: 45000 }).catch(() => rec.notes.push("page text never appeared"));
    if (!s.hold && /^\/trade/.test(s.route)) {   // the chart draws in a same-origin iframe: wait for its canvas
      let drawn = false;
      for (const t1 = Date.now(); Date.now() - t1 < 30000 && !drawn;) {
        for (const f of page.frames()) {
          if (f === page.mainFrame()) continue;   // the chart library's own frame
          drawn = await f.evaluate(() => [...document.querySelectorAll("canvas")].some((c) => c.width > 50 && c.height > 50)).catch(() => false);
          if (drawn) break;
        }
        if (!drawn) await page.waitForTimeout(500);
      }
      if (!drawn) rec.notes.push("chart not drawn within 30 s");
    }
    await page.waitForTimeout(s.settle ?? 6000);
    if (theme !== "dark" && (await page.evaluate(() => document.documentElement.getAttribute("data-oui-theme"))) !== LIGHT_ID)
      return { ...rec, status: "theme-unavailable", file: null };
    if (s.connect) await connectStub(page).catch((e) => rec.notes.push("connect: " + String(e.message || e).split("\n")[0]));
    const steps = Array.isArray(s.steps) ? s.steps : (s.steps && s.steps[w]) || [];
    if (!(await runSteps(page, steps, rec))) rec.status = "state-not-reached";
    await page.waitForTimeout(s.after ?? 900);
    await page.screenshot({ path: path.join(OUT, file), fullPage: !!s.full, animations: "disabled", caret: "hide", timeout: 60000 });
  } catch (e) {
    rec.status = "error"; rec.notes.push(String(e.message || e).split("\n")[0].slice(0, 240)); rec.file = null;
  } finally { await context.close().catch(() => {}); }
  return rec;
}

const t0 = Date.now();
if (jobs.some((j) => j.w === "d")) browsers.d = await chromium.launch();
if (jobs.some((j) => j.w === "m")) browsers.m = await webkit.launch();
for (const theme of THEMES.filter((x) => x !== "dark")) {   // probe a non-default theme once
  if (!jobs.some((j) => j.theme === theme)) continue;
  const ctx = await (browsers.d || browsers.m).newContext({ viewport: SIZE.d });
  await ctx.addInitScript((id) => { try { localStorage.setItem("paxeerNetwork_theme_id", JSON.stringify(id)); localStorage.setItem("hyperpax_cookie_consent", "declined"); } catch {} }, LIGHT_ID);
  const p = await ctx.newPage(); await guard(p, { aborted: [] });
  await p.goto(BASE + "/markets", { waitUntil: "domcontentloaded", timeout: 90000 }); await p.waitForTimeout(5000);
  themeAvailable[theme] = (await p.evaluate(() => document.documentElement.getAttribute("data-oui-theme"))) === LIGHT_ID;
  await ctx.close();
}
const results = [];
let next = 0;
await Promise.all(Array.from({ length: Math.min(JOBS, jobs.length) }, async () => {
  while (next < jobs.length) { const r = await capture(jobs[next++]); results.push(r); process.stdout.write(r.status === "ok" ? "." : "!"); }
}));
for (const b of Object.values(browsers)) await b.close();
process.stdout.write("\n");
results.sort((a, b) => (a.surface + a.width + a.theme).localeCompare(b.surface + b.width + b.theme));
const summary = {};
for (const r of results) { const k = `${r.width}-${r.theme}`; summary[k] ||= { ok: 0, other: 0 }; summary[k][r.status === "ok" ? "ok" : "other"]++; }
const index = { base: BASE, started: new Date(t0).toISOString(), seconds: Math.round((Date.now() - t0) / 1000), themeAvailable, summary,
  aborted: results.reduce((n, r) => n + r.aborted.length, 0), refusedClicks: results.reduce((n, r) => n + r.refused.length, 0), captures: results };
fs.writeFileSync(path.join(OUT, "index.json"), JSON.stringify(index, null, 1) + "\n");
fs.writeFileSync(path.join(OUT, "index.md"), [`# Screenshots`, "", `Base ${BASE}; ${index.seconds} s; aborted requests ${index.aborted}; refused clicks ${index.refusedClicks}.`, "",
  "| surface | route | state | width | theme | status | file |", "|---|---|---|---|---|---|---|",
  ...results.map((r) => `| ${r.surface} | \`${r.route}\` | ${r.state} | ${r.width} | ${r.theme} | ${r.status}${r.stepFailed ? ": " + r.stepFailed.replace(/\|/g, "/").slice(0, 80) : ""} | ${r.file ? `[${path.basename(r.file)}](${r.file})` : ""} |`)].join("\n") + "\n");
console.log(JSON.stringify({ out: OUT, seconds: index.seconds, captures: results.length, summary, aborted: index.aborted, refusedClicks: index.refusedClicks }));
process.exit(index.aborted ? 2 : 0);
