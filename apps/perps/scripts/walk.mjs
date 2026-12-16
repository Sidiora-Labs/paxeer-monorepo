// Restyle behaviour walk: what a change of appearance must not change, recorded on one build and compared on another.
//
//   node scripts/walk.mjs compare --base <commit> [--out DIR] [--modes d,m] [--jobs 3] [--head-url URL] [--base-url URL]
//                                 [--rebuild-head] [--keep] [--data-origin URL]
//   node scripts/walk.mjs record  --base URL --out DIR [--fixtures DIR] [--origin TEXT] [--modes d,m] [--jobs 4]
//   node scripts/walk.mjs compare --baseline A/walk.json --current B/walk.json [--out B/walk-diff.md]
//   node scripts/walk.mjs run     --base URL --out DIR --baseline A/walk.json [--fixtures A/fixtures]
//
// Run from apps/perps. `compare --base <commit>` is the whole check in one run, with no stored expectations: the base
// commit is checked out into a temporary git worktree, installed, built against the data origin and served; the working
// tree's build (apps/web/.next-production, as `pnpm build` leaves it; built here when absent or with --rebuild-head) is
// served beside it; both are walked with one shared data store, so they see identical inputs; the two records are
// compared into OUT/walk-diff.md (OUT defaults to artifacts/restyle-walk). The data origin is PERPS_DATA_ORIGIN (or
// --data-origin; default http://127.0.0.1:18787), the same origin the working tree was built against
// (NEXT_PUBLIC_PERPS_GATEWAY_URL); it should be a read-only data origin. --base-url / --head-url use an already served
// build instead of building one.
//
// Exit: compare/run 0 same, 1 behaviour differences, 2 a write was attempted or a build id changed during a walk,
// 3 no difference found but a capture did not settle (re-run); record 0 (2 as above).
// Browsers: the app's own @playwright/test (Chromium and WebKit; `pnpm exec playwright install chromium webkit`).
//
// What it records, at d = 1440x900 Chromium and m = 390x844 WebKit (iPhone 13 profile), cookie consent stored:
//  - surfaces: per route and per overlay that opens, the interactive controls from the accessibility tree as
//    "role "name" [states]" with numbers in names normalised to # and repetition collapsed (x2, x3, x4+); compared as
//    multisets, so order and live figures do not count.
//  - orderForm: the order entry form without an account and in a connected read-only shell (an injected stub provider
//    with a made-up address that refuses every sign/send/estimate method): controls, fields, defaults, the type list, and
//    per order type and side the field values and text produced by a fixed set of typed inputs; field values kept across
//    side/type changes; the price an order-book row puts into the form; the leverage and margin-mode dialogs (opened,
//    never confirmed). On a phone the form is reached through openMobileOrderForm(), which works for the inline form of
//    today and for a form behind pinned Buy/Sell buttons (records whether typed values survive closing and reopening).
//  - navigation: the pathname+search each nav control reaches.
// Names (of triggers, tabs, links, fields, menu options) are taken from the source text (text nodes / textContent), not
// from rendered text, so a letter case that only comes from styling never reads as a rename; names are also compared
// without regard to letter case. A scroll arrow that renders only while its strip overflows (the market header's stats
// strip, the tab lists' scroll indicators) is left out of the controls: whether a strip overflows is layout, not behaviour.
// The compare lists the ordered structural changes (ORDERED below, each naming its ruling) in their own section, not
// counted; nothing else goes there.
// On a trade page whose panel row opens on another tab, the walk also opens the panel main shows on load
// (DEFAULT_PANELS: Positions) and reads the controls and popup triggers of both views, so a panel a merged tab row no
// longer shows on load is still compared where it is. An overlay is keyed by the control that opens it (its name, or
// "icon") and what opens, not by the part of the page the control sits in, so a control moved between the top bar and
// the page compares as itself; a tap that opens nothing is not a surface.
// Every result is read once the page (or, for the order form, the form) has settled: no change to it for a short quiet
// window and no finite animation running, waited for by that condition (capped), never on a fixed timer; an inline
// overlay is what a tap added to the page as it stood, settled, just before the tap.
// Every control is pressed ONCE: never a second press of the same control on a failure (a control that needs two presses
// where the baseline needs one must read as a difference). Before the press the page has settled and the control's box
// is stable (the same box on two reads 200 ms apart) and hit-testable at its centre; the press's result is then waited
// for by condition, with caps of 10-20 s, so a slow host costs time, not a verdict. An opened overlay is pinned when it is
// chosen (marked, then read through the mark), so its role, controls and text come from the same element.
//  - requests: per route, method + origin role (web, api, feed, other:<host>) + normalised path, as a set.
//  - writes: every attempted write (any DELETE/PUT/PATCH; a POST that is not a GraphQL query, a JSON-RPC read or the
//    app's own presence heartbeat; a send/sign/estimate RPC; a stub-provider sign/send). They are aborted, never sent.
//
// Frozen data: every data response (the api origin's REST, GraphQL and RPC; the web origin's /api/*) and every market
// socket snapshot is read through a fixture store: the first request for a key goes out once, later ones (and every run
// given --fixtures) are answered from the store, so the base and the working tree see identical inputs. Market sockets
// are answered by a local fake that replays the stored snapshot and repeats it (same values) to stay fresh. Chart
// candles get "no_data" (the chart is not part of the walk).
//
// Never pressed: any control reading as a submit or a write (DENY below, the order-entry submit button, type=submit).
// The guard runs before every click and refuses; refusals are recorded in walk.json (refused).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import os from "node:os";
import net from "node:net";
import { spawn, execFileSync } from "node:child_process";
import { AsyncLocalStorage } from "node:async_hooks";
import { chromium, webkit, devices } from "@playwright/test";

const HERE = path.dirname(fileURLToPath(import.meta.url));

const VERSION = "walk-6";
const argv = process.argv.slice(2);
const CMD = argv[0];
const opt = {};
for (let i = 1; i < argv.length; i++) {
  const k = argv[i].replace(/^--/, "");
  if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) opt[k] = argv[++i];
  else opt[k] = true;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sortObj = (v) => Array.isArray(v) ? v.map(sortObj) : v && typeof v === "object"
  ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortObj(v[k])])) : v;

// ---------------------------------------------------------------------------------------------------------------
// Safety: the click guard
const DENY = /(buy\s*\/\s*long|sell\s*\/\s*short|place\s*order|\bconfirm\b|deposit|withdraw|transfer|convert|\bsign\b|sign[\s-]?(in|up)|log[\s-]?in|approve|close\s*all|cancel\s*all|^\s*create|^\s*save\b|submit|settle|claim|\bjoin\b|delete|remove|disconnect|reverse|market\s*close|limit\s*close|close\s*position|\bsend\b|\bswap\b|bridge|\bstake\b|faucet|continue with|enable trading|accept all|essential only|^\s*copy\b|share|export|revoke|reset)/i;
const DENY_TESTID = /(submit|confirm|cancelall|deposit|withdraw|transfer|disconnect|delete|create)/i;
const walkScope = new AsyncLocalStorage();   // per-walk state when two walks run at once
const refusedAll = [];
const refusedNow = () => (walkScope.getStore() || { refused: refusedAll }).refused;
const newHealth = () => ({ clicks: 0, clickFailures: 0, retries: 0, connect: {}, loadavg: {} });
const healthAll = newHealth();
const healthNow = () => (walkScope.getStore() || { health: healthAll }).health;
async function describe(loc) {
  return loc.evaluate((el) => {
    const t = (s) => (s || "").replace(/\s+/g, " ").trim();
    return { label: t(el.getAttribute("aria-label")), text: t(el.textContent || el.innerText).slice(0, 80), id: el.id || "",
      testid: el.getAttribute("data-testid") || "", type: el.getAttribute("type") || "", tag: el.tagName.toLowerCase(),
      inForm: !!el.closest(".oui-orderEntry"), submitInside: !!el.querySelector("#order-entry-submit-button,[type=submit]"),
      inConnect: (() => { const d = el.closest('[role="dialog"],[role="alertdialog"]'); return !!d && [...d.querySelectorAll("button")].some((b) => /^injected$/i.test((b.innerText || "").trim())); })() };
  }, null, { timeout: 15000 });
}
// allow: names that are allowed even though they would otherwise be refused (only the stub connector, "Injected").
async function safeClick(loc, why, { allow = null, timeout = 15000, force = false } = {}) {
  let d;
  try { d = await describe(loc); } catch (e) { return { ok: false, err: "gone" }; }
  healthNow().clicks++;
  const name = `${d.label} ${d.text}`.trim();
  const bad = d.id === "order-entry-submit-button" || d.type === "submit" || d.submitInside || DENY_TESTID.test(d.testid) ||
    (DENY.test(name) && !(allow && allow.test(name))) ||
    (d.inConnect && !(allow && allow.test(name)));   // in the connect dialog only the allowed choice is ever pressed
  if (bad) { refusedNow().push({ why, name: name.slice(0, 80), id: d.id, testid: d.testid }); return { ok: false, err: "refused" }; }
  await readyToPress(loc, { force });
  try { await loc.click({ timeout, force }); return { ok: true }; } catch (e) { healthNow().clickFailures++; return { ok: false, err: "unclickable" }; }
}

// ---------------------------------------------------------------------------------------------------------------
// Fixture store: read-through for HTTP data and socket snapshots
class Store {
  constructor(dir) {
    this.http = {}; this.ws = {}; this.pending = new Map(); this.hits = 0; this.misses = 0;
    if (dir) {
      try { this.http = JSON.parse(fs.readFileSync(path.join(dir, "http.json"), "utf8")); } catch {}
      try { this.ws = JSON.parse(fs.readFileSync(path.join(dir, "ws.json"), "utf8")); } catch {}
    }
    this.loaded = Object.keys(this.http).length + Object.keys(this.ws).length;
  }
  save(dir) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "http.json"), JSON.stringify(sortObj(this.http), null, 0));
    fs.writeFileSync(path.join(dir, "ws.json"), JSON.stringify(sortObj(this.ws), null, 0));
  }
  async get(kind, key, fetcher) {
    const tab = this[kind];
    if (tab[key]) { this.hits++; return tab[key]; }
    if (this.pending.has(kind + key)) return this.pending.get(kind + key);
    this.misses++;
    const p = fetcher().then((v) => { if (v) tab[key] = v; this.pending.delete(kind + key); return v; },
      (e) => { this.pending.delete(kind + key); throw e; });
    this.pending.set(kind + key, p);
    return p;
  }
}

const EPOCH_MS = (n) => typeof n === "number" && n > 1.5e12 && n < 2.3e12;
function shiftTimes(v, delta) {
  if (Array.isArray(v)) return v.map((x) => shiftTimes(x, delta));
  if (v && typeof v === "object") { const o = {}; for (const [k, x] of Object.entries(v)) o[k] = shiftTimes(x, delta); return o; }
  return EPOCH_MS(v) ? v + delta : v;
}
const normNum = (s) => String(s).replace(/[-+−]?\$?\d[\d,]*(\.\d+)?(e[-+]?\d+)?%?/gi, "#");
function normVars(v) {
  if (Array.isArray(v)) return v.map(normVars);
  if (v && typeof v === "object") { const o = {}; for (const k of Object.keys(v).sort()) o[k] = normVars(v[k]); return o; }
  if (typeof v === "number" && (EPOCH_MS(v) || (v > 1.5e9 && v < 2.3e9))) return "T";
  if (typeof v === "string" && /^\d{10,13}$/.test(v)) return "T";
  return v;
}
const RPC_READ = /^(eth_(chainId|blockNumber|call|getBalance|getCode|getStorageAt|getTransactionCount|getTransactionByHash|getTransactionReceipt|getBlockBy\w+|getBlockTransactionCount\w*|getBlockReceipts|getLogs|gasPrice|feeHistory|maxPriorityFeePerGas|accounts|newFilter|newBlockFilter|getFilterChanges|getFilterLogs|uninstallFilter|syncing|protocolVersion)|net_\w+|web3_clientVersion)$/;
const TIME_PARAMS = new Set(["from", "to", "t", "_", "ts", "timestamp", "now", "start", "end", "since", "until", "countback"]);

function classify(u, baseHost) {
  if (u.host === baseHost) {
    if (u.pathname.startsWith("/api/price-feed/")) return "feed";
    return "web";
  }
  if (/^\/(graphql|rpc|api\/|ws\/|v1\/|v2\/)/.test(u.pathname)) return "api";
  return "other:" + normNum(u.host);
}
const ASSET = /^\/(_next\/|static\/|assets\/|brand\/|fonts?\/|images?\/|favicon)|\.(js|mjs|css|map|woff2?|ttf|otf|png|svg|jpe?g|gif|webp|ico|json\.br)$/i;
const ANALYTICS = /(analytics|telemetry|tagmanager|insights|vitals|beacon|metrics|tracking|collector)/i;

// Per-context recorder + routing
async function instrument(ctx, { store, baseHost, rec }) {
  const add = (s) => rec.requests.add(s);
  await ctx.route("**/*", async (route) => {
    const req = route.request();
    let u;
    try { u = new URL(req.url()); } catch { return route.continue(); }
    if (!/^https?:$/.test(u.protocol)) return route.continue();
    const m = req.method();
    const role = classify(u, baseHost);
    const isData = role === "api" || (role !== "other" && !role.startsWith("other:") && u.pathname.startsWith("/api/") && u.pathname !== "/api/build-id");
    if (role.startsWith("other:")) {
      if (ANALYTICS.test(u.host)) return route.abort();
      if (m !== "GET") { add(`${m} ${role}`); return route.abort(); }
      if (ASSET.test(u.pathname)) return route.continue();
      add(`${m} ${role}`); return route.continue();
    }
    if (ASSET.test(u.pathname) && !isData) return route.continue();
    const origin = req.headers()["origin"];
    const cors = origin ? { "access-control-allow-origin": origin, "access-control-allow-credentials": "true", vary: "Origin" } : {};
    if (m === "OPTIONS") return route.fulfill({ status: 204, headers: { ...cors, "access-control-allow-methods": "GET,POST,OPTIONS",
      "access-control-allow-headers": req.headers()["access-control-request-headers"] || "content-type" } });
    // what the request is
    let body = null, label = "";
    const pd = req.postData();
    if (pd) { try { body = JSON.parse(pd); } catch { body = pd; } }
    let write = null;
    if (/^(DELETE|PUT|PATCH)$/.test(m)) write = "method";
    if (m === "POST") {
      if (/\/graphql$/.test(u.pathname)) {
        const qs = (Array.isArray(body) ? body : [body]).map((b) => (b && b.query) || "");
        if (qs.some((q) => /^\s*mutation\b/.test(q))) write = "graphql mutation";
        label = " " + (Array.isArray(body) ? body : [body]).map((b) => (b && (b.operationName || ((b.query || "").match(/(?:query|subscription)\s+(\w+)/) || [])[1])) || "anon").join(",");
      } else if (/\/rpc$/.test(u.pathname) || (body && (body.jsonrpc || (Array.isArray(body) && body[0] && body[0].jsonrpc)))) {
        const ms = (Array.isArray(body) ? body : [body]).map((b) => b && b.method);
        if (ms.some((x) => !RPC_READ.test(String(x)))) write = "rpc " + ms.filter((x) => !RPC_READ.test(String(x))).join(",");
        label = " " + [...new Set(ms)].sort().join(",");
      } else if (role === "web" && u.pathname === "/api/presence") {
        label = "";
      } else write = "post";
    }
    const pathN = normNum(u.pathname.replace(/\/0x[0-9a-f]{8,}/gi, "/0x#"));
    const qkeys = [...new Set([...u.searchParams.keys()])].sort();
    const head = `${m} ${role} ${pathN}${qkeys.length ? "?" + qkeys.join("&") : ""}`;
    if (/\/rpc$/.test(u.pathname) && label) for (const x of label.trim().split(",")) add(`${head} ${x}`);   // batching varies with timing
    else add(head + label);
    if (write) { rec.writes.push({ why: write, method: m, role, path: u.pathname, label: label.trim() }); return route.abort(); }
    if (!isData) return route.continue();
    // frozen data
    if (role === "feed" && /\/history$/.test(u.pathname)) return route.fulfill({ status: 200, headers: { "content-type": "application/json", ...cors }, body: '{"s":"no_data"}' });
    if (role === "web" && u.pathname === "/api/presence" && m === "POST") return route.fulfill({ status: 200, headers: { "content-type": "application/json", ...cors }, body: '{"ok":true}' });
    const q = new URLSearchParams([...u.searchParams].filter(([k]) => !TIME_PARAMS.has(k)).sort());
    let bkey = "";
    if (body && typeof body === "object") {
      const strip = (b) => b && typeof b === "object" ? (b.jsonrpc ? { method: b.method, params: normVars(b.params) }
        : { op: b.operationName || null, query: (b.query || "").replace(/\s+/g, " ").trim(), variables: normVars(b.variables || {}) }) : b;
      bkey = JSON.stringify(Array.isArray(body) ? body.map(strip) : strip(body));
    } else if (body) bkey = String(body);
    const key = `${role} ${m} ${u.pathname}?${q}${bkey ? " " + crypto.createHash("sha1").update(bkey).digest("hex").slice(0, 16) : ""}`;
    let hit;
    try {
      hit = await store.get("http", key, async () => {
        const r = await route.fetch({ timeout: 60000 });
        const h = r.headers();
        return { status: r.status(), type: h["content-type"] || "application/json", body: (await r.body()).toString("base64") };
      });
    } catch (e) { return route.abort().catch(() => {}); }
    if (!hit) return route.abort().catch(() => {});
    let out = Buffer.from(hit.body, "base64");
    if (body && typeof body === "object" && /json/.test(hit.type)) {   // answer JSON-RPC with the caller's own ids
      try {
        const j = JSON.parse(out.toString("utf8"));
        if (Array.isArray(body) && Array.isArray(j)) j.forEach((x, i) => { if (x && body[i] && "id" in body[i]) x.id = body[i].id; });
        else if (!Array.isArray(body) && j && body.jsonrpc && "id" in body) j.id = body.id;
        out = Buffer.from(JSON.stringify(j));
      } catch {}
    }
    return route.fulfill({ status: hit.status, headers: { "content-type": hit.type, ...cors }, body: out }).catch(() => {});
  });

  // market sockets: a local fake that replays stored snapshots
  await ctx.routeWebSocket((url) => /\/ws\/[^/?]+$/.test(url.pathname) || /\/graphql$/.test(url.pathname), (ws) => {
    const u = new URL(ws.url());
    const role = classify(new URL(u.href.replace(/^ws/, "http")), baseHost);
    const p = normNum(u.pathname);
    add(`WS ${role} ${p}`);
    const timers = [];
    ws.onClose(() => timers.forEach(clearInterval));
    if (/\/graphql$/.test(u.pathname)) {          // account subscriptions: acknowledged, never answered
      ws.onMessage((msg) => {
        let j; try { j = JSON.parse(String(msg)); } catch { return; }
        if (j.type === "connection_init") ws.send(JSON.stringify({ type: "connection_ack" }));
        else if (j.type === "ping") ws.send(JSON.stringify({ type: "pong" }));
        else if (j.type === "subscribe") add(`WS-SUB ${role} ${p} ${((j.payload && j.payload.query) || "").match(/subscription\s+(\w+)/)?.[1] || "anon"}`);
      });
      timers.push(setInterval(() => { try { ws.send(JSON.stringify({ type: "ping" })); } catch {} }, 20000));
      return;
    }
    const SNAP = "walk-fixture";
    ws.send(JSON.stringify({ event: "welcome", ts: Date.now(), snapshotId: SNAP }));
    ws.onMessage(async (msg) => {
      let j; try { j = JSON.parse(String(msg)); } catch { return; }
      if (j.event === "ping") { try { ws.send(JSON.stringify({ event: "pong", ts: Date.now() })); } catch {} return; }
      if (j.event !== "subscribe" || typeof j.topic !== "string") return;
      add(`WS-SUB ${role} ${p} ${normNum(j.topic.replace(/^[A-Z0-9]+@/, "SYM@"))}`);
      const key = `${u.pathname} ${j.topic}`;
      let snap;
      try { snap = await store.get("ws", key, () => fetchSnapshot(u.href, j.topic)); } catch { snap = null; }
      try {
        ws.send(JSON.stringify({ event: "subscribed", topic: j.topic, ts: Date.now(), snapshotId: SNAP }));
        if (!snap || !snap.frame) return;
        let seq = 1;
        const frame = () => {
          const f = shiftTimes(snap.frame, Date.now() - snap.ts);
          return JSON.stringify({ ...f, topic: j.topic, ts: Date.now(), snapshotId: SNAP, seq, ...(seq === 1 ? { snapshot: true } : {}) });
        };
        ws.send(frame());
        if (/@perp_trade|fills|trades/i.test(j.topic)) return;   // a repeated tape frame would add rows
        timers.push(setInterval(() => { seq++; const f = JSON.parse(frame()); delete f.snapshot; try { ws.send(JSON.stringify(f)); } catch {} }, 20000));
      } catch {}
    });
  });
}

function fetchSnapshot(url, topic) {
  return new Promise((resolve) => {
    let done = false;
    const ws = new WebSocket(url);
    const finish = (v) => { if (done) return; done = true; try { ws.close(); } catch {} resolve(v); };
    const t = setTimeout(() => finish({ frame: null, ts: Date.now(), note: "no snapshot in 10 s" }), 10000);
    ws.onopen = () => ws.send(JSON.stringify({ event: "subscribe", topic }));
    ws.onmessage = (m) => {
      let j; try { j = JSON.parse(String(m.data)); } catch { return; }
      if (j.topic === topic && j.snapshot && "data" in j) { clearTimeout(t); finish({ frame: { data: j.data }, ts: j.ts || Date.now() }); }
      else if (j.event === "error" && j.topic === topic) { clearTimeout(t); finish({ frame: null, ts: Date.now(), note: "error event" }); }
    };
    ws.onerror = () => { clearTimeout(t); finish(null); };
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Accessibility-tree controls
const INTERACTIVE = new Set(["button", "link", "textbox", "searchbox", "checkbox", "switch", "radio", "tab", "combobox",
  "listbox", "option", "slider", "spinbutton", "menuitem", "menuitemcheckbox", "menuitemradio", "treeitem"]);
const KEEP_STATE = /^(disabled|checked|checked=mixed|selected|pressed|pressed=mixed|expanded)$/;
function parseAria(yaml) {
  const out = [];
  let last = null, lastIndent = -1;
  for (const line of String(yaml).split("\n")) {
    const pm = line.match(/^(\s*)- \/(url|placeholder):\s*(.*)$/);
    if (pm) {
      if (last && pm[1].length > lastIndent) last[pm[2]] = pm[3].replace(/^"|"$/g, "");
      continue;
    }
    const m = line.match(/^(\s*)- (\w+)(?: "((?:[^"\\]|\\.)*)")?((?: \[[^\]]+\])*)(?::(?: (.*))?)?$/);
    if (!m) continue;
    if (!INTERACTIVE.has(m[2])) { if (m[1].length <= lastIndent) last = null; continue; }
    const states = [...(m[4] || "").matchAll(/\[([^\]]+)\]/g)].map((x) => x[1]).filter((s) => KEEP_STATE.test(s)).sort();
    last = { role: m[2], name: (m[3] || "").replace(/\\"/g, '"'), states, value: m[5] && !/^\s*$/.test(m[5]) ? m[5].replace(/^"|"$/g, "") : "" };
    lastIndent = m[1].length;
    out.push(last);
  }
  return out;
}
const clean = (s) => normNum(String(s || "").replace(/\s+/g, " ").trim()).slice(0, 90);
function entryOf(c) {
  let s = `${c.role} "${clean(c.name)}"`;
  if (c.states.length) s += " [" + c.states.join(",") + "]";
  if (c.value && /combobox|slider|spinbutton/.test(c.role)) s += ` = ${clean(c.value)}`;
  if (c.url) s += ` -> ${clean(c.url.replace(/^https?:\/\/[^/]+/, ""))}`;
  if (c.placeholder) s += ` ph=${clean(c.placeholder)}`;
  return s;
}
function collapse(entries) {
  const n = new Map();
  for (const e of entries) n.set(e, (n.get(e) || 0) + 1);
  return [...n].map(([e, k]) => k === 1 ? e : `${e} x${k >= 4 ? "4+" : k}`).sort();
}
function multisetMinus(a, b) {   // raw entry arrays
  const n = new Map();
  for (const e of b) n.set(e, (n.get(e) || 0) + 1);
  const out = [];
  for (const e of a) { const k = n.get(e) || 0; if (k > 0) n.set(e, k - 1); else out.push(e); }
  return out;
}
// Scroll arrows that render only while their strip overflows: the market header's stats strip (an absolutely placed
// button at the strip's edge) and the tab lists' scroll indicators. Whether a strip overflows is layout (its width, the
// figures in it), so these are left out of the controls; everything else in the strip is still read.
const OVERFLOW_ARROWS = ".oui-symbol-info-bar-desktop button.oui-absolute.oui-inset-y-0, button.oui-scroll-indicator-leading, button.oui-scroll-indicator-tailing";
async function rawControls(loc) {
  try {
    const entries = parseAria(await loc.ariaSnapshot({ timeout: 15000 })).map(entryOf);
    const arrows = await loc.evaluate((root, sel) => [...root.querySelectorAll(sel)].filter((e) => e.checkVisibility())
      .map((e) => (e.getAttribute("aria-label") || e.textContent || "").replace(/\s+/g, " ").trim()), OVERFLOW_ARROWS).catch(() => []);
    return multisetMinus(entries, arrows.map((name) => entryOf({ role: "button", name, states: [] })));
  } catch { return null; }
}
async function stableControls(page, loc, { tries = 6, gap = 1200, minus = null, raw = false } = {}) {
  let prev = null, cur = null, stable = false;
  for (let i = 0; i < tries; i++) {
    cur = await rawControls(loc);
    if (cur && minus) cur = multisetMinus(cur, (await rawControls(minus)) || []);
    if (cur && prev && JSON.stringify(collapse(cur)) === JSON.stringify(collapse(prev))) { stable = true; break; }
    prev = cur;
    await sleep(gap);
  }
  return raw ? { controls: collapse(cur || []), stable, raw: cur || [] } : { controls: collapse(cur || []), stable };
}

// ---------------------------------------------------------------------------------------------------------------
// Browsers, pages
const MODES = {
  d: { engine: chromium, ctx: { viewport: { width: 1440, height: 900 } } },
  m: { engine: webkit, ctx: { ...devices["iPhone 13"], viewport: { width: 390, height: 844 } } },
};
const STUB_ADDRESS = "0x000000000000000000000000000000000000Ca7e";   // made up; holds no key
const INIT_CONSENT = () => { try { localStorage.setItem("hyperpax_cookie_consent", "declined"); } catch {} };
function INIT_STUB(address) {
  const writes = []; window.__walkWrites = writes;
  const provider = { isConnected: () => true, on: () => {}, removeListener: () => {},
    request: async ({ method }) => {
      if (/sign|send|transaction|estimategas|watchasset|addethereumchain/i.test(String(method))) {
        writes.push(String(method));
        const e = new Error("read-only walk stub: refused " + method); e.code = 4001; throw e;
      }
      if (method === "eth_accounts" || method === "eth_requestAccounts") return [address];
      if (method === "eth_chainId") return "0x7d";
      if (method === "net_version") return "125";
      if (method === "wallet_switchEthereumChain" || method === "wallet_requestPermissions") return null;
      if (method === "wallet_getPermissions") return [{ parentCapability: "eth_accounts" }];
      const e = new Error("read-only walk stub: unsupported " + method); e.code = 4200; throw e;
    } };
  Object.defineProperty(window, "ethereum", { value: provider, configurable: true });
}
async function newCtx(env, mode, { stub = false } = {}) {
  const rec = { requests: new Set(), writes: [] };
  const ctx = await env.browsers[mode].newContext(MODES[mode].ctx);
  await ctx.addInitScript(INIT_CONSENT);
  if (stub) await ctx.addInitScript(INIT_STUB, STUB_ADDRESS);
  await instrument(ctx, { store: env.store, baseHost: env.baseHost, rec });
  ctx.__rec = rec;
  return ctx;
}
// The page (or one part of it) has settled: no DOM change under ROOT for QUIET ms and no finite animation running anywhere
// in the document (a sheet sliding in, a menu fading out). Waited for by that condition; CAP bounds it on a page that keeps
// changing. Returns whether it settled within the cap.
async function settled(page, { root = "body", quiet = 400, cap = 10000 } = {}) {
  const loc = page.locator(root).first();
  if (!(await loc.count().catch(() => 0))) return false;
  return loc.evaluate((el, { quiet, cap }) => new Promise((resolve) => {
    let last = performance.now(); const t0 = last;
    const mo = new MutationObserver(() => { last = performance.now(); });
    mo.observe(el, { subtree: true, childList: true, attributes: true, characterData: true });
    const tick = () => {
      const now = performance.now();
      const moving = document.getAnimations().some((a) => a.playState === "running" && a.effect && a.effect.getComputedTiming().iterations !== Infinity);
      if ((now - last >= quiet && !moving) || now - t0 >= cap) { mo.disconnect(); resolve(now - t0 < cap); } else setTimeout(tick, 50);
    };
    setTimeout(tick, 50);
  }), { quiet, cap }).catch(() => false);
}
// The one press of a control waits for a settled page and the control's stable box (two reads 200 ms apart agree) that is
// hit-testable at its centre (the element there is the control or inside it); up to 10 s, by that condition.
async function readyToPress(loc, { force = false } = {}) {
  const page = loc.page();
  await settled(page);
  await loc.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {});
  let prev = null;
  for (const t0 = Date.now(); Date.now() - t0 < 10000; await sleep(200)) {
    const box = await loc.boundingBox().catch(() => null);
    const same = box && prev && ["x", "y", "width", "height"].every((k) => Math.abs(box[k] - prev[k]) < 0.5);
    prev = box;
    if (!same) continue;
    if (force) return true;
    const hit = await loc.evaluate((el) => { const r = el.getBoundingClientRect();
      const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!e && (e === el || el.contains(e) || e.contains(el)); }).catch(() => false);
    if (hit) return true;
  }
  return false;
}
async function load(page, url) {
  await page.goto(url, { waitUntil: "domcontentloaded", timeout: 90000 });
  // the app shell (header or main) and, on trade pages, the order form: waited for, not assumed (a loaded host is slow)
  await page.locator('header,[role="banner"],main,nav[aria-label="Legal"]').first().waitFor({ state: "visible", timeout: 60000 }).catch(() => {});
  if (/\/trade(\/|\?|$)/.test(new URL(url).pathname + "/")) await page.locator(".oui-orderEntry").first().waitFor({ state: "attached", timeout: 60000 }).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
  await settled(page);
}
const OVERLAY_SEL = '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],[data-radix-popper-content-wrapper]';
// The topmost visible overlay, pinned: the element is chosen and marked in one step and every later read goes through
// that mark, so overlays opening or closing meanwhile (an index-based locator re-resolves on every use) cannot move a
// read to another element or to none.
let overlaySeq = 0;
async function topOverlay(page) {
  const id = String(++overlaySeq);
  const ok = await page.evaluate(([sel, id]) => {
    const all = [...document.querySelectorAll(sel)];
    for (let i = all.length - 1; i >= 0; i--) {
      const e = all[i], r = e.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden") { e.setAttribute("data-walk-overlay", id); return true; }
    }
    return false;
  }, [OVERLAY_SEL, id]).catch(() => false);
  return ok ? page.locator(`[data-walk-overlay="${id}"]`) : null;
}
// An opened overlay is read only once it holds content and its controls have settled (sheets animate in; a loaded host is slow).
async function settledOverlay(page, { wait = 12000 } = {}) {
  const t0 = Date.now();
  let o = null;
  while (Date.now() - t0 < wait) {
    o = await topOverlay(page);
    if (o) {
      const hasContent = await o.evaluate((e) => (e.innerText || "").trim().length > 0 || !!e.querySelector("button,a,input,[role]")).catch(() => false);
      const moving = await o.evaluate((e) => e.getAnimations({ subtree: true }).some((a) => a.playState === "running")).catch(() => false);
      if (hasContent && !moving) break;
    }
    await sleep(300);
  }
  return o;
}
async function readOverlay(page, o) {
  let r = await stableControls(page, o, { tries: 10, gap: 1000 });
  if (!r.controls.length) { const o2 = (await settledOverlay(page)) || o; r = await stableControls(page, o2, { tries: 6, gap: 1000 }); o = o2; }
  return { o, ...r };
}
async function closeOverlay(page) {
  for (let i = 0; i < 2; i++) {
    if (!(await topOverlay(page))) return true;
    await page.keyboard.press("Escape").catch(() => {});
    for (const t0 = Date.now(); Date.now() - t0 < 10000 && (await topOverlay(page)); ) await sleep(100);
  }
  await settled(page);
  return !(await topOverlay(page));
}

// ---------------------------------------------------------------------------------------------------------------
// Walk parts
const ROUTE_WINDOW_MS = 15000;
const ROUTES = ["/trade", "/trade/grid", "/markets", "/portfolio", "/portfolio/positions", "/portfolio/orders",
  "/portfolio/assets", "/portfolio/feeTier", "/portfolio/apiKey", "/portfolio/agents", "/portfolio/history",
  "/portfolio/setting", "/privacy", "/terms", "/cookies"];

// The panel tabs whose content main shows on load (the data list opens on Positions). Where a build's tab row opens on
// another tab (a phone row that merges the order book, the trades and the data list), the walk opens these as well and
// reads both views. Trade pages only: elsewhere a tab of that name can be a page link.
const DEFAULT_PANELS = [/^Positions$/i];
async function openDefaultPanels(page) {
  let opened = false;
  for (const name of DEFAULT_PANELS) {
    const tab = page.getByRole("tab", { name }).first();
    if (!(await tab.count()) || !(await tab.isVisible().catch(() => false))) continue;
    if ((await tab.getAttribute("aria-selected").catch(() => null)) === "true") continue;
    if ((await safeClick(tab, "default panel")).ok) { opened = true; await settled(page); }
  }
  return opened;
}
// two views of one page: every control of the view with the default panel open, and the controls of the view on load
// that it does not show (the panel it hid); tabs come from the opened view only (their selected state is that view's)
const mergeViews = (onLoad, opened) => [...opened, ...multisetMinusCI(onLoad, opened).filter((e) => !/^tab /.test(e))];

async function walkRoute(env, mode, route) {
  const ctx = await newCtx(env, mode);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message).split("\n")[0].slice(0, 160)));
  try {
    const tLoad = Date.now();
    await load(page, env.base + route);
    const form = page.locator(".oui-orderEntry").first();
    const hasForm = (await form.count()) > 0;
    const v0 = await stableControls(page, page.locator("body"), { minus: hasForm ? form : null, raw: true });
    let { controls, stable } = v0, opened = false;
    if (/^\/trade(\/|$)/.test(route) && (opened = await openDefaultPanels(page))) {
      const v1 = await stableControls(page, page.locator("body"), { minus: hasForm ? form : null, raw: true });
      controls = collapse(mergeViews(v0.raw, v1.raw)); stable = v0.stable && v1.stable;
    }
    const rest = ROUTE_WINDOW_MS - (Date.now() - tLoad);   // every route page is watched for the same minimum time
    if (rest > 0) await sleep(rest);
    const url = new URL(page.url());
    return { key: `${mode}:${route}`, surface: { controls, stable, landed: url.pathname + url.search, orderFormExcluded: hasForm,
      ...(opened ? { defaultPanelOpened: true } : {}) },
      requests: [...ctx.__rec.requests].sort(), writes: ctx.__rec.writes, errors: [...new Set(errors)].sort() };
  } finally { await ctx.close().catch(() => {}); }
}

// Triggers that open overlays on /trade without an account. Marked in the page; keyed by what the trigger says.
async function markTriggers(page, mode) {
  return page.evaluate((mode) => {
    const t = (s) => (s || "").replace(/\s+/g, " ").trim();
    const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && e.checkVisibility(); };
    const props = (el) => { for (const k in el) if (k.startsWith("__reactProps$")) return el[k]; return null; };
    // the source text of the visible text nodes (not innerText: a letter case set by styling must not rename a trigger)
    const st = (el) => { if (!el) return ""; let out = ""; const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) if (n.parentElement && n.parentElement.checkVisibility()) out += n.nodeValue;
      return t(out); };
    const seen = new Set(), list = [];
    const add = (el, src) => {
      if (!el || seen.has(el) || !vis(el)) return;
      if (el.closest(".oui-orderEntry") || el.closest("iframe")) return;
      for (const s of seen) if (s.contains(el) || el.contains(s)) return;
      seen.add(el);
      const img = el.querySelector("img[alt]");
      const g = el.querySelector("svg g[id]") || el.querySelector("svg[id]");
      const pth = el.querySelector("svg path[d]");
      let h = 0; const d = pth ? pth.getAttribute("d").slice(0, 120) : ""; for (let i = 0; i < d.length; i++) h = (h * 31 + d.charCodeAt(i)) >>> 0;
      const desc = t(el.getAttribute("aria-label")) || st(el).slice(0, 40) || (img && "img:" + img.alt) ||
        (g && "icon:" + g.id) || (pth && "icon:" + h.toString(36)) || el.getAttribute("data-testid") || el.tagName.toLowerCase();
      list.push({ el, desc: src + ":" + desc.replace(/radix-:[a-z0-9]+:/gi, "radix").replace(/\d[\d,.]*/g, "#") });
    };
    const banner = document.querySelector("header,[role=banner]");
    if (banner) for (const e of banner.querySelectorAll("*")) { const p = props(e); if (p && (p.onClick || p.onPointerDown) && !/^(Trade|Portfolio|Markets|Grid)$/i.test(st(e)) && !e.closest("[role=tablist]")) add(e, "header"); }
    for (const e of document.querySelectorAll('[aria-haspopup],[role="combobox"],#language-switcher-icon')) add(e, "popup");
    const dl = [...document.querySelectorAll('[role="checkbox"]')].find((e) => /hide other symbols/i.test(t(e.getAttribute("aria-label")) || st(e.parentElement)));
    if (dl) { let n = dl.parentElement; for (let i = 0; i < 4 && n; i++, n = n.parentElement) { const b = [...n.querySelectorAll("button")].find((b) => !t(b.textContent) && b !== dl); if (b) { add(b, "datalist"); break; } } }
    if (mode === "m") {
      const main = document.querySelector("main") || document.body;
      const txt = (re) => [...main.querySelectorAll("div,span,button")].find((e) => re.test(st(e)) && props(e) && props(e).onClick && vis(e));
      add(txt(/^ETH$/i), "symbol"); add(txt(/^Total value/i), "symbol"); add(txt(/^Est\. funding rate$/i), "book");
      for (const e of main.querySelectorAll('[role="button"][aria-label]')) add(e, "book");
    }
    // one trigger per description is walked; the others are counted (x2, x3, x4+)
    const groups = new Map();
    for (const x of list) { if (!groups.has(x.desc)) groups.set(x.desc, []); groups.get(x.desc).push(x); }
    document.querySelectorAll("[data-walk-trigger]").forEach((e) => e.removeAttribute("data-walk-trigger"));
    return [...groups].sort((a, b) => a[0] < b[0] ? -1 : 1).map(([desc, xs], i) => { xs[0].el.setAttribute("data-walk-trigger", String(i)); return { desc, n: xs.length }; });
  }, mode);
}

async function walkOverlays(env, mode) {
  const ctx = await newCtx(env, mode);
  const page = await ctx.newPage();
  const out = {};
  try {
    await load(page, env.base + "/trade");
    // wallet connection
    const cw = page.getByTestId("oui-testid-nav-bar-connectWallet-btn").first();
    if (await safeClick(cw, "overlay wallet-connect").then((r) => r.ok)) {
      const o0 = await settledOverlay(page);
      if (o0) {
        const { o, controls, stable } = await readOverlay(page, o0);
        out[`${mode}:/trade#wallet-connect`] = { overlay: (await o.getAttribute("role").catch(() => null)) || "popper", controls, stable,
          text: await o.innerText().then((x) => [...new Set(x.split("\n").map(clean).filter(Boolean))].sort()).catch(() => []) };
      } else out[`${mode}:/trade#wallet-connect`] = { overlay: "none", controls: [] };
      if (!(await closeOverlay(page))) await load(page, env.base + "/trade");
    }
    const overlayText = async (o) => {
      const lines = await o.evaluate((root) => { const t = (s) => (s || "").replace(/\s+/g, " ").trim(); const out = [];
        const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let n = w.nextNode(); n; n = w.nextNode()) { const s = t(n.nodeValue); if (s && n.parentElement && n.parentElement.checkVisibility()) out.push(s); }
        return out; }).catch(() => []);
      return [...new Set(lines.map((x) => clean(x)).filter((x) => x && x !== "#"))].sort().slice(0, 80);
    };
    const put = (desc, n, rec) => {
      if (rec.overlay === "none") return;   // a tap that opens nothing is not a surface
      const sig = (rec.controls && rec.controls.length ? rec.controls : rec.text || []).slice(0, 2).join(" | ");
      // keyed by the control (its name, or "icon"), not by where it was found (header, popup trigger, data list, ...)
      const name = desc.split(":").slice(1).join(":");
      const label = /^(icon:|img:|radix|div$|span$|svg$|button$)/.test(name) ? "icon" : name;
      let key = `${mode}:/trade#${label} -> ${rec.overlay}${sig ? ": " + sig : ""}`;
      if (out[key]) { out[key].triggers = String(Math.min(4, (parseInt(out[key].triggers) || 1) + n)).replace("4", "4+"); return; }
      out[key] = { ...rec, triggers: n >= 4 ? "4+" : String(n) };
    };
    // the triggers of the view on load (view 0) and, where a default panel had to be opened, of that view (view 1); each
    // is pressed in the first view it was found in
    let trig = await markTriggers(page, mode);
    const viewOf = new Map(trig.map((x) => [x.desc, 0]));
    let inView = 0;
    if (await openDefaultPanels(page)) {
      inView = 1;
      for (const x of await markTriggers(page, mode)) if (!viewOf.has(x.desc)) viewOf.set(x.desc, 1);
    }
    const reload = async () => { await load(page, env.base + "/trade"); inView = 0; };
    const toView = async (v) => { if (v === inView) return; if (v === 0) await reload(); else { await openDefaultPanels(page); inView = 1; } };
    const todo = [...viewOf].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1)).map(([d]) => d);
    for (const desc of todo) {
      if (/connectWallet|^header:Connect/i.test(desc)) continue;
      await toView(viewOf.get(desc));
      trig = await markTriggers(page, mode);
      const i = trig.findIndex((x) => x.desc === desc);
      if (i < 0) { put(desc, 1, { overlay: "trigger gone", controls: [] }); continue; }
      const n = trig[i].n;
      const el = page.locator(`[data-walk-trigger="${i}"]`);
      const enabled = await el.evaluate((e) => !(e.disabled || e.getAttribute("aria-disabled") === "true" || e.hasAttribute("data-disabled"))).catch(() => false);
      if (!enabled) { put(desc, n, { overlay: "disabled", controls: [] }); continue; }
      // the page as it stands, settled, just before the tap: an inline result is what the tap added to it
      await settled(page);
      let pre = (await rawControls(page.locator("body"))) || [];
      const urlBefore = page.url();
      let r = await safeClick(el, `overlay ${desc}`);
      // ONE press, after a settled page and a stable box (safeClick); no second press on a fresh page
      if (!r.ok) { put(desc, n, { overlay: r.err === "refused" ? "refused" : "unclickable", controls: [] }); continue; }
      // the one press's result: the page settled (up to 15 s), then an overlay (up to 10 s) unless the page is calm
      const calm = await settled(page, { quiet: 600, cap: 15000 });
      if (page.url() !== urlBefore) {
        const u = new URL(page.url());
        put(desc, n, { overlay: "navigates", landed: u.pathname + u.search, controls: [] });
        await reload(); continue;
      }
      const o0 = (await topOverlay(page)) || !calm ? await settledOverlay(page, { wait: 10000 }) : null;
      let rec;
      if (o0) { const { o, controls, stable } = await readOverlay(page, o0); rec = { overlay: (await o.getAttribute("role").catch(() => null)) || "popper", controls, stable, text: await overlayText(o) }; }
      else {
        const now = (await rawControls(page.locator("body"))) || [];
        const added = multisetMinus(now, pre);
        rec = { overlay: added.length ? "inline" : "none", controls: collapse(added), stable: true };
      }
      put(desc, n, rec);
      if (!(await closeOverlay(page)) || rec.overlay === "inline") await reload();
    }
    // mobile chart area tabs and the data list tabs: controls of each tab panel
    for (const tab of await page.getByRole("tab").all()) {
      const name = ((await tab.getAttribute("aria-label")) || (await tab.textContent().catch(() => "")) || "").replace(/\s+/g, " ").trim();
      if (!name || !(await tab.isVisible().catch(() => false))) continue;
      if (!/^(Trades|Data|Last trades|Pending|TP\/SL|Filled|Position history|Order history|History|Liquidation|Assets|Funding)$/i.test(name)) continue;
      if (!(await safeClick(tab, `tab ${name}`)).ok) continue;
      await settled(page);
      const panel = page.getByRole("tabpanel", { name, exact: true }).first();
      if (await panel.count()) out[`${mode}:/trade#tab:${name}`] = { overlay: "tabpanel", ...(await stableControls(page, panel, { tries: 10, gap: 1000 })) };
    }
    return { surfaces: out, requests: [...ctx.__rec.requests], writes: ctx.__rec.writes };
  } finally { await ctx.close().catch(() => {}); }
}

async function walkNav(env, mode) {
  const ctx = await newCtx(env, mode);
  const page = await ctx.newPage();
  const nav = {};
  const where = () => { const u = new URL(page.url()); return u.pathname + u.search; };
  const symbolShown = () => page.evaluate(() => { const e = document.querySelector('[aria-haspopup="menu"] img[src*="symbol_logo"]');
    return e ? (e.closest("[aria-haspopup]").textContent || "").replace(/\s+/g, " ").trim() : ""; }).catch(() => "");
  // one click; if nothing moved, a second (some rows take two); records where it lands, the symbol shown and the clicks
  const tryNav = async (key, loc) => {
    const c = await loc.count().catch(() => 0);
    if (!c) { nav[key] = "(absent)"; return; }
    const before = where() + " " + (await symbolShown());
    for (let n = 1; n <= 2; n++) {
      const r = await safeClick(loc.first(), `nav ${key}`);
      if (!r.ok) { nav[key] = `(${r.err})`; return; }
      await page.waitForLoadState("domcontentloaded").catch(() => {});
      await settled(page, { quiet: 800 });
      const now = where() + " " + (await symbolShown());
      if (now !== before || n === 2) {
        nav[key] = now.trim() + (n === 2 ? " (2 clicks)" : "");
        if (/symbol=/.test(now)) await page.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {}), await settled(page);
        return;
      }
    }
  };
  try {
    if (mode === "d") {
      await load(page, env.base + "/trade");
      // the desktop route buttons: in the top bar (banner) or in a left rail (navigation landmark); found by role and
      // name in either, so moving them between the two does not read as removed
      for (const n of ["Portfolio", "Markets", "Grid", "Trade"]) await tryNav(`topnav:${n}`, page.getByRole("banner").getByRole("button", { name: n, exact: true })
        .or(page.getByRole("navigation").getByRole("button", { name: n, exact: true })).first());
      await load(page, env.base + "/trade");
      for (const l of await page.getByRole("navigation", { name: "Legal" }).getByRole("link").all()) {
        const n = ((await l.textContent()) || "").replace(/\s+/g, " ").trim(); nav[`footer:${n}:href`] = await l.getAttribute("href");
      }
      await tryNav("footer:Privacy Policy", page.getByRole("link", { name: "Privacy Policy", exact: true }));
      await load(page, env.base + "/trade");
      const search = page.getByPlaceholder("Search market", { exact: true }).first();
      if (await search.count()) { await search.fill("XAU"); await settled(page); await tryNav("trade:side-markets:search XAU row", page.getByRole("row").filter({ hasText: /^XAU/ })); }
      else nav["trade:side-markets:search XAU"] = "(absent)";
      await load(page, env.base + "/portfolio");
      for (const n of ["Positions", "Orders", "Assets", "Fee tier", "API Keys", "Agents", "Settings", "Overview"]) await tryNav(`portfolio-sidenav:${n}`, page.getByText(n, { exact: true }));
      await load(page, env.base + "/markets");
      await tryNav("markets:row BTC", page.getByRole("row").filter({ hasText: /^BTC/ }));
    } else {
      await load(page, env.base + "/trade");
      for (const n of ["Markets", "Portfolio", "Trade"]) await tryNav(`bottombar:${n}`, page.getByText(n, { exact: true }).last());
      await load(page, env.base + "/portfolio");
      // "Performance" is a section heading there, not a control, on every build: not walked
      for (const n of ["History", "Settings"]) {
        // the entry's own handler: the label's clickable ancestor, or else the one handler inside the label's tile (a
        // History tile carries its handler on the icon beside the label); the label itself can be covered by its tile
        const lab = page.getByText(n, { exact: true }).first();
        if (await lab.count()) await lab.evaluate((el) => { const rp = (e) => { for (const k in e) if (k.startsWith("__reactProps$")) return e[k]; return null; };
          for (let e = el, i = 0; e && e !== document.body && i < 3; e = e.parentElement, i++) {
            const p = rp(e); if (p && p.onClick) { e.setAttribute("data-walk-nav", "1"); return; }
            const inner = [...e.querySelectorAll("*")].filter((d) => { const q = rp(d); return q && q.onClick; });
            if (inner.length === 1) { inner[0].setAttribute("data-walk-nav", "1"); return; }
            if (inner.length > 1) break;
          }
          el.setAttribute("data-walk-nav", "1"); });
        await tryNav(`portfolio:${n}`, page.locator('[data-walk-nav="1"]'));
        await load(page, env.base + "/portfolio");
      }
      await load(page, env.base + "/markets");
      await tryNav("markets:row BTC", page.getByText("BTC", { exact: true }));
      await load(page, env.base + "/trade");
      await page.evaluate(() => {
        const rp = (el) => { for (const k in el) if (k.startsWith("__reactProps$")) return el[k]; return null; };
        const main = document.querySelector("main") || document.body;
        const e = [...main.querySelectorAll("div,span,button")].find((x) => /^ETH$/.test((x.innerText || "").trim()) && rp(x) && rp(x).onClick && x.checkVisibility());
        if (e) e.setAttribute("data-walk-symbol", "1");
      });
      const sb = page.locator('[data-walk-symbol="1"]').first();
      if (await sb.count() && (await safeClick(sb, "open markets sheet")).ok) {
        const o = await settledOverlay(page);
        if (o) await tryNav("trade:markets sheet row BTC", o.getByText("BTC", { exact: true }));
        else nav["trade:markets sheet row BTC"] = "(sheet did not open)";
      } else nav["trade:markets sheet row BTC"] = "(symbol control absent)";
    }
    return { nav, requests: [...ctx.__rec.requests], writes: ctx.__rec.writes };
  } finally { await ctx.close().catch(() => {}); }
}

// ---------------------------------------------------------------------------------------------------------------
// Order form
const FORM = ".oui-orderEntry";
async function formState(page) {
  const form = page.locator(FORM).first();
  if (!(await form.count())) return null;
  const st = await form.evaluate((root) => {
    const t = (s) => (s || "").replace(/\s+/g, " ").trim();
    const vis = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && e.checkVisibility(); };
    const stableId = (s) => s && !/^:r|radix-/.test(s) ? s : "";
    const fields = {};
    for (const i of root.querySelectorAll("input,textarea")) {
      if (!vis(i) || i.type === "hidden") continue;
      const lab = (i.id && root.querySelector(`label[for="${CSS.escape(i.id)}"]`)) || i.closest("label");
      let key = i.name || stableId(i.id) || i.getAttribute("data-testid") || t(i.getAttribute("aria-label")) || t(lab && lab.textContent) || "input";
      while (fields[key]) key += "+";
      fields[key] = { label: t(i.getAttribute("aria-label")) || t(lab && lab.textContent), placeholder: i.placeholder || "", value: i.value,
        disabled: !!i.disabled, readOnly: !!i.readOnly, type: i.type };
    }
    const toggles = {};
    for (const e of root.querySelectorAll('[role="switch"],[role="checkbox"],[role="radio"]')) {
      if (!vis(e)) continue;
      const lab = (e.id && root.querySelector(`label[for="${CSS.escape(e.id)}"]`)) || (e.parentElement && e.parentElement.querySelector("label"));
      let key = t(e.getAttribute("aria-label")) || t(lab && lab.textContent) || stableId(e.id) || e.getAttribute("data-testid") || e.getAttribute("role");
      while (toggles[key]) key += "+";
      toggles[key] = { checked: e.getAttribute("aria-checked"), disabled: !!e.disabled || e.getAttribute("aria-disabled") === "true" };
    }
    const sub = root.querySelector("#order-entry-submit-button");
    const text = [];
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) { const s = t(n.nodeValue); if (s && n.parentElement && n.parentElement.checkVisibility()) text.push(s); }
    // words and figures of the visible text, as a sorted multiset: independent of how markup splits text nodes
    const tokens = text.join(" ").match(/[-+]?\d[\d,]*(?:\.\d+)?%?|--|[A-Za-z][A-Za-z.'/]*[A-Za-z]|[A-Za-z]/g) || [];
    return { fields, toggles, submit: sub ? { label: t(sub.textContent), disabled: !!sub.disabled, side: sub.getAttribute("data-type") } : null, text: tokens.sort() };
  });
  return st;
}
const valuesOf = (st) => st ? Object.fromEntries(Object.entries(st.fields).map(([k, v]) => [k, v.value])) : null;

async function selectType(page, label) {
  const form = page.locator(FORM).first();
  const btn = form.getByRole("button", { name: label, exact: true });
  if (await btn.count() && await btn.first().isEnabled().catch(() => false)) { const r = await safeClick(btn.first(), `type ${label}`); await settled(page); return r.ok ? "button" : r.err; }
  const combos = form.getByRole("combobox");
  for (let i = 0; i < await combos.count(); i++) {
    const cb = combos.nth(i);
    if (/order size|initial margin/i.test((await cb.textContent().catch(() => "")) || "")) continue;
    if (!(await cb.isEnabled().catch(() => false))) continue;
    if (!(await safeClick(cb, `type menu for ${label}`)).ok) continue;
    await page.getByRole("option").first().waitFor({ state: "visible", timeout: 15000 }).catch(() => {}); await settled(page);
    const op = page.getByRole("option", { name: label, exact: true });
    if (await op.count()) { const r = await safeClick(op.first(), `type ${label}`); await settled(page); return r.ok ? "menu" : r.err; }
    await page.keyboard.press("Escape"); await settled(page);
  }
  return "unavailable";
}
async function typeList(page) {
  const form = page.locator(FORM).first();
  const list = [];
  for (const b of await form.getByRole("button").all()) { const n = ((await b.getAttribute("aria-label")) || (await b.textContent().catch(() => "")) || "").replace(/\s+/g, " ").trim(); if (/^(Limit|Market)$/i.test(n)) list.push(`button:${n}${(await b.isEnabled()) ? "" : " [disabled]"}`); }
  const combos = form.getByRole("combobox");
  for (let i = 0; i < await combos.count(); i++) {
    const cb = combos.nth(i);
    const label = ((await cb.textContent().catch(() => "")) || "").replace(/\s+/g, " ").trim();
    if (!(await cb.isEnabled().catch(() => false))) { list.push(`menu:${clean(label)} [disabled]`); continue; }
    if (!(await safeClick(cb, "list types")).ok) continue;
    await page.getByRole("option").first().waitFor({ state: "visible", timeout: 15000 }).catch(() => {}); await settled(page);
    const opts = (await page.getByRole("option").allTextContents()).map((s) => s.replace(/\s+/g, " ").trim());
    list.push(`menu:${clean(label)}: ${opts.join(" | ")}`);
    await page.keyboard.press("Escape"); await settled(page);
  }
  return list;
}
async function setSide(page, side) {
  const b = page.locator(FORM).first().getByTestId(`oui-testid-orderEntry-side-${side}-button`).first();
  if (!(await b.count())) {
    const alt = page.locator(FORM).first().getByRole("button", { name: side === "buy" ? "Buy" : "Sell", exact: true }).first();
    if (!(await alt.count())) return "absent";
    return (await safeClick(alt, `side ${side}`)).ok ? "ok" : "fail";
  }
  const r = await safeClick(b, `side ${side}`); await settled(page, { root: FORM }); return r.ok ? "ok" : r.err;
}
async function fillField(page, key, value) {
  const form = page.locator(FORM).first();
  const loc = form.locator(`input[name="${key}"], input[id="${key}"], input[data-testid="${key}"]`).first();
  if (!(await loc.count()) || !(await loc.isVisible().catch(() => false)) || !(await loc.isEditable().catch(() => false))) return false;
  await loc.fill(String(value)).catch(() => {});
  await settled(page, { root: FORM });
  return true;
}
async function clearForm(page) {
  const form = page.locator(FORM).first();
  for (const i of await form.locator("input").all()) {
    if (!(await i.isVisible().catch(() => false)) || !(await i.isEditable().catch(() => false))) continue;
    if (await i.inputValue().catch(() => "")) await i.fill("").catch(() => {});
  }
  await settled(page, { root: FORM });
}
// Inputs per order type: [field, value] in order; only fields that exist are filled.
const TYPE_INPUTS = {
  Limit: [[["order_price_input", "1000"], ["order_quantity_input", "0.5"]], [["order_quantity_input", "0"]], [["order_quantity_input", "100000"]], [["order_quantity_input", ""], ["order_total_input", "250"]]],
  Market: [[["order_quantity_input", "0.5"]], [["order_quantity_input", ""], ["order_total_input", "250"]], [["order_quantity_input", "100000"]]],
  "Stop limit": [[["order_trigger_price_input", "1500"], ["order_price_input", "1000"], ["order_quantity_input", "0.5"]]],
  "Stop market": [[["order_trigger_price_input", "1500"], ["order_quantity_input", "0.5"]]],
  Scaled: [[["order_start_price_input", "1000"], ["order_end_price_input", "1100"], ["order_total_orders_input", "5"], ["order_quantity_input", "1"]]],
  "Trailing stop": [[["order_activated_price_input", "1500"], ["order_callback_rate_input", "1"], ["order_quantity_input", "0.5"]], [["order_callback_value_input", "10"]]],
};
const TYPES = Object.keys(TYPE_INPUTS);

// The one place that knows how a phone reaches the order form. Today: the form is inline in the trade page (scroll to it,
// press the side). A restructured build: pinned Buy/Sell buttons open the same form in a sheet.
async function openMobileOrderForm(page, side) {
  const form = page.locator(FORM).first();
  // an inline form that is mounted but not yet shown (a slow host, a lazy chunk) is waited for, never bypassed by a press
  if (await form.count() && !(await form.isVisible().catch(() => false)) && !(await formInStep(page))) {
    await form.waitFor({ state: "visible", timeout: 15000 }).catch(() => {});
  }
  if (await form.count() && await form.isVisible().catch(() => false)) {
    await form.scrollIntoViewIfNeeded().catch(() => {});
    const r = await setSide(page, side);
    return { access: "inline", side: r };
  }
  // pinned buttons outside the form; never the submit (refused by the guard), only while the form is not shown
  const re = side === "buy" ? /^buy\b/i : /^sell\b/i;
  const cands = page.getByRole("button").filter({ hasText: re });
  for (const b of await cands.all()) {
    if (!(await b.isVisible().catch(() => false))) continue;
    const d = await describe(b).catch(() => null);
    if (!d || d.inForm || d.id === "order-entry-submit-button" || d.type === "submit") continue;
    // a pinned "Buy / Long" reads as a submit to the guard: allow it only here, where the form is not on screen
    const r = await safeClick(b, `open order form ${side}`, { allow: /^(buy|sell)(\s*\/\s*(long|short))?$/i });
    if (!r.ok) { if (r.err === "refused" || r.err === "gone") continue; return { access: "unreachable" }; }
    // the one press's result: up to 20 s for the form; no press of a second button after it
    await form.waitFor({ state: "visible", timeout: 20000 }).catch(() => {});
    if (await form.isVisible().catch(() => false)) {
      // "sheet" only when the form now sits in an opened step; a press that merely let a late inline form render is inline
      const r = await setSide(page, side);
      return (await formInStep(page)) ? { access: "sheet", side: "ok" } : { access: "inline", side: r };
    }
    return { access: "unreachable" };   // pressed once; the form did not show within 20 s
  }
  return { access: "unreachable" };
}
// Whether the order form is shown inside a step (a dialog or sheet) rather than inline in the page.
async function formInStep(page) {
  const form = page.locator(FORM).first();
  if (!(await form.count())) return false;
  return form.evaluate((el) => !!el.closest('[role="dialog"],[role="alertdialog"]')).catch(() => false);
}
async function closeMobileOrderForm(page) {
  const hiddenWithin = async (ms) => {
    const t0 = Date.now();
    do { if (!(await page.locator(FORM).first().isVisible().catch(() => false))) return true; await sleep(100); } while (Date.now() - t0 < ms);
    return false;
  };
  if (await hiddenWithin(0)) return true;
  await page.keyboard.press("Escape").catch(() => {});
  if (await hiddenWithin(10000)) return true;
  const close = page.getByRole("dialog").getByRole("button", { name: /^close$/i }).first();
  if (await close.count()) { await safeClick(close, "close order sheet"); if (await hiddenWithin(10000)) return true; }
  return !(await page.locator(FORM).first().isVisible().catch(() => false));
}
async function openForm(page, mode, side) {
  if (mode === "m") return openMobileOrderForm(page, side);
  const r = await setSide(page, side);
  return { access: "inline", side: r };
}

// Connected = the outcome (the connect button is gone), not whether the click call returned cleanly: the sheet that closes
// on a successful pick can detach the button mid-click.
async function connectStub(page) {
  const cw = page.getByTestId("oui-testid-nav-bar-connectWallet-btn").first();
  await cw.waitFor({ state: "visible", timeout: 45000 }).catch(() => {});
  if (!(await cw.count())) return "no connect button";
  const gone = async (ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (!(await cw.isVisible().catch(() => false))) return true; await sleep(500); } return false; };
  // ONE press of the connect button and ONE of the injected choice (each after a settled page and a stable box); no
  // second attempt and no reconnect after a reload
  // pressed unless the connect choice is already shown (an unrelated popper, such as the phone's QR hint, is no reason
  // to skip the one press)
  const inj = page.getByRole("dialog").getByRole("button", { name: "Injected", exact: true }).first();
  if (!(await inj.isVisible().catch(() => false))) await safeClick(cw, "connect (stub)");
  await inj.waitFor({ state: "visible", timeout: 20000 }).catch(() => {});
  if (await inj.count()) {
    const r = await safeClick(inj, "connect injected stub", { allow: /^injected$/i });
    if (r.err === "refused") return "refused by guard";
  }
  if (await gone(20000)) { await settled(page, { quiet: 1000 }); return "connected"; }
  return "did not connect";
}
async function walkForm(env, mode, { connected }) {
  const ctx = await newCtx(env, mode, { stub: connected });
  const page = await ctx.newPage();
  const out = { };
  try {
    await load(page, env.base + "/trade");
    if (connected) {
      out.connect = await connectStub(page);
      healthNow().connect[mode] = out.connect;
    }
    const first = await openForm(page, mode, "buy");
    out.access = first.access;
    const form = page.locator(FORM).first();
    if (!(await form.count())) { out.error = "no order form"; return { form: out, writes: ctx.__rec.writes, requests: [...ctx.__rec.requests] }; }
    out.controls = (await stableControls(page, form, { tries: 3, gap: 700 })).controls;
    out.defaults = await formState(page);
    out.types = await typeList(page);
    out.cases = {};
    if (!connected) {
      // without an account: Limit only; typed inputs and the side switch
      for (const side of ["buy", "sell"]) {
        await openForm(page, mode, side);
        for (let i = 0; i < TYPE_INPUTS.Limit.length; i++) {
          for (const [k, v] of TYPE_INPUTS.Limit[i]) await fillField(page, k, v);
          await settled(page, { root: FORM });
          out.cases[`Limit/${side}/${i}`] = { inputs: TYPE_INPUTS.Limit[i].map((x) => x.join("=")).join(" "), state: await formState(page) };
        }
        await clearForm(page);
      }
    } else {
      for (const type of TYPES) {
        for (const side of ["buy", "sell"]) {
          await openForm(page, mode, side);
          await clearForm(page);
          const how = await selectType(page, type);
          const c = { select: how, initial: await formState(page), steps: [] };
          if (how === "button" || how === "menu") {
            for (const step of TYPE_INPUTS[type]) {
              const filled = [];
              for (const [k, v] of step) if (await fillField(page, k, v)) filled.push(`${k}=${v}`);
              await settled(page, { root: FORM });
              c.steps.push({ inputs: step.map((x) => x.join("=")).join(" "), filled, state: await formState(page) });
            }
          }
          out.cases[`${type}/${side}`] = c;
          await clearForm(page);
        }
      }
      await selectType(page, "Limit");
      await openForm(page, mode, "buy");
      // slider: keyboard on the thumb (Home 0%, PageUp, End 100%)
      const thumb = form.getByRole("slider").first();
      if (await thumb.count()) {
        const s = {};
        await fillField(page, "order_price_input", "1000");
        for (const [k, key] of [["0%", "Home"], ["+10%", "PageUp"], ["100%", "End"]]) {
          await thumb.focus().catch(() => {}); await page.keyboard.press(key).catch(() => {}); await settled(page, { root: FORM });
          s[k] = { values: valuesOf(await formState(page)), aria: await thumb.getAttribute("aria-valuenow").catch(() => null) };
        }
        out.slider = s;
        await clearForm(page);
      } else {
        // no thumb in the accessibility tree: press the track at fixed fractions (a track press only moves the slider)
        const track = form.locator('span[dir="ltr"][data-orientation="horizontal"]').first();
        const s = {};
        if (await track.count()) {
          await fillField(page, "order_price_input", "1000");
          for (const f of [0.25, 0.5, 1]) {
            const bb = await track.boundingBox();
            if (bb) { await page.mouse.click(bb.x + Math.min(bb.width - 1, bb.width * f), bb.y + bb.height / 2); await settled(page, { root: FORM }); }
            s[`${f * 100}%`] = { values: valuesOf(await formState(page)), disabled: await track.getAttribute("data-disabled") !== null };
          }
          await clearForm(page);
        }
        out.slider = Object.keys(s).length ? s : "no slider";
      }
      // TP/SL on, prices in, then off; post-only / IOC / FOK exclusivity
      await fillField(page, "order_price_input", "1000"); await fillField(page, "order_quantity_input", "0.5");
      const tpsl = form.getByRole("switch", { name: "TP/SL" }).first();
      if (await tpsl.count()) {
        await safeClick(tpsl, "tpsl on"); await settled(page, { root: FORM });
        const tp = form.getByTestId("oui-testid-orderEntry-tpsl-tpPrice-input").first();
        const sl = form.getByTestId("oui-testid-orderEntry-tpsl-slPrice-input").first();
        if (await tp.count()) await tp.fill("1200").catch(() => {});
        if (await sl.count()) await sl.fill("900").catch(() => {});
        await settled(page, { root: FORM });
        out.tpsl = await formState(page);
        await safeClick(tpsl, "tpsl off"); await settled(page, { root: FORM });
      } else out.tpsl = "no TP/SL switch";
      const excl = {};
      for (const name of ["Post only", "IOC", "FOK", "Reduce only", "Hidden"]) {
        const cb = form.getByRole(name === "Reduce only" ? "switch" : "checkbox", { name, exact: true }).first();
        if (!(await cb.count())) { excl[name] = "absent"; continue; }
        await safeClick(cb, `toggle ${name}`); await settled(page, { root: FORM });
        excl[name] = (await formState(page)).toggles;
        await safeClick(cb, `untoggle ${name}`); await settled(page, { root: FORM });
      }
      out.toggles = excl;
      // typed values across side and type changes
      await clearForm(page); await selectType(page, "Limit"); await openForm(page, mode, "buy");
      await fillField(page, "order_price_input", "1000"); await fillField(page, "order_quantity_input", "0.5"); await settled(page, { root: FORM });
      const keep = [["typed", valuesOf(await formState(page))]];
      await setSide(page, "sell"); keep.push(["side sell", valuesOf(await formState(page))]);
      await selectType(page, "Market"); keep.push(["type Market", valuesOf(await formState(page))]);
      await selectType(page, "Limit"); keep.push(["type Limit", valuesOf(await formState(page))]);
      await selectType(page, "Stop limit"); keep.push(["type Stop limit", valuesOf(await formState(page))]);
      await selectType(page, "Limit"); await setSide(page, "buy"); keep.push(["back Limit buy", valuesOf(await formState(page))]);
      out.keepValues = keep;
      // the form's state across closing and reopening (only where the form is behind a step)
      // Judged on where the form is at this moment, not on how it was first reached: an inline form is never "closed".
      if (mode === "m" && out.access === "sheet" && await formInStep(page)) {
        await settled(page, { root: FORM });
        const before = valuesOf(await formState(page));
        // nothing the walk typed is in the form (the typing did not take; keepValues shows that): no reopen to judge
        if (!before || !["order_price_input", "order_quantity_input"].some((k) => before[k])) out.stateSurvivesReopen = "n/a, nothing typed";
        else if (!(await closeMobileOrderForm(page))) out.stateSurvivesReopen = "n/a, the step did not close";
        else {
          const again = await openMobileOrderForm(page, "buy");
          // the reopened step animates in (inputs have no size until it settles): read until it matches or 5 s pass
          let same = false;
          for (const t0 = Date.now(); again.access === "sheet" && !same && Date.now() - t0 < 15000; await sleep(400)) {
            same = JSON.stringify(valuesOf(await formState(page))) === JSON.stringify(before);
          }
          out.stateSurvivesReopen = again.access === "sheet" ? same : `n/a, reopened ${again.access}`;
        }
      } else out.stateSurvivesReopen = "n/a, inline";
      // an order-book row's price lands in the price field
      await clearForm(page); await selectType(page, "Limit");
      if (mode === "m") await closeMobileOrderForm(page);
      const tapped = await page.evaluate(() => {
        const t = (s) => (s || "").replace(/\s+/g, " ").trim();
        const rp = (el) => { for (const k in el) if (k.startsWith("__reactProps$")) return el[k]; return null; };
        const re = /^(\d[\d,]*\.\d+)( [\d.,]+){1,2}$/;
        const c = [...document.querySelectorAll("button,[role=button],div,span")].filter((e) => {
          if (e.closest(".oui-orderEntry") || !e.checkVisibility()) return false;
          const p = rp(e); if (!(e.tagName === "BUTTON" || e.getAttribute("role") === "button" || (p && p.onClick))) return false;
          return re.test(t(e.innerText));
        });
        const inner = c.filter((e) => !c.some((o) => o !== e && e.contains(o)));
        inner.sort((a, b) => parseFloat(t(b.innerText).replace(/,/g, "")) - parseFloat(t(a.innerText).replace(/,/g, "")));
        const pick = inner[Math.floor(inner.length / 2)];
        if (!pick) return null;
        pick.setAttribute("data-walk-book-row", "1");
        return t(pick.innerText);
      });
      if (tapped) await safeClick(page.locator('[data-walk-book-row="1"]').first(), "order book row");
      await settled(page);
      if (mode === "m") await openMobileOrderForm(page, "buy");
      out.bookRowToPrice = { row: tapped, price: valuesOf(await formState(page))?.order_price_input ?? null };
      // leverage and margin mode dialogs: opened, recorded, closed (never confirmed)
      for (const [k, name] of [["leverage", "Adjust leverage"], ["marginMode", "Switch Margin Mode"]]) {
        if (mode === "m") await openMobileOrderForm(page, "buy");
        const b = form.getByRole("button", { name, exact: true }).first();
        if (!(await b.count())) { out[k] = "absent"; continue; }
        if (!(await b.isEnabled())) { out[k] = "disabled"; continue; }
        if (!(await safeClick(b, `open ${k}`)).ok) { out[k] = "unclickable"; continue; }
        const o0 = await settledOverlay(page);
        out[k] = o0 ? (await readOverlay(page, o0)).controls : "no overlay";
        if (!(await closeOverlay(page))) { await load(page, env.base + "/trade"); await connectStub(page); }
      }
    }
    out.stubWrites = await page.evaluate(() => window.__walkWrites || []).catch(() => []);
    return { form: out, writes: ctx.__rec.writes, requests: [...ctx.__rec.requests] };
  } finally { await ctx.close().catch(() => {}); }
}

// ---------------------------------------------------------------------------------------------------------------
async function pool(items, n, fn) {
  const res = []; let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; res[k] = await fn(items[k]); } }));
  return res;
}
async function buildId(base) {
  try { const r = await fetch(base + "/api/build-id", { signal: AbortSignal.timeout(10000) }); return (await r.json()).buildId || null; } catch { return null; }
}

async function recordInner(o, shared, myRefused) {
  const base = String(o.base || "").replace(/\/$/, "");
  if (!base || !o.out) { console.error("record needs --base URL --out DIR"); process.exit(64); }
  const OUT = path.resolve(o.out);
  fs.mkdirSync(OUT, { recursive: true });
  const t0 = Date.now();
  const store = shared || new Store(o.fixtures ? path.resolve(o.fixtures) : null);
  const modes = String(o.modes || "d,m").split(",");
  const env = { base, baseHost: new URL(base).host, store, browsers: {} };
  const idBefore = await buildId(base);
  healthNow().loadavg.start = os.loadavg()[0].toFixed(1);
  for (const m of modes) env.browsers[m] = await MODES[m].engine.launch();
  const jobs = Number(o.jobs || 4);
  const walk = { meta: { tool: VERSION, base, origin: o.origin || base, buildIdBefore: idBefore, started: new Date().toISOString(),
    modes: Object.fromEntries(modes.map((m) => [m, m === "d" ? "1440x900 chromium" : "390x844 webkit iPhone 13"])),
    browsers: Object.fromEntries(modes.map((m) => [m, env.browsers[m].version()])), fixturesIn: o.fixtures || null, stubAddress: STUB_ADDRESS },
    surfaces: {}, requests: {}, requestsAll: {}, navigation: {}, orderForm: {}, writes: [], errors: {} };
  const log = (s) => console.log(`${o.label ? o.label + " " : ""}[${((Date.now() - t0) / 1000).toFixed(0)}s] ${s}`);
  const perMode = [];
  for (const mode of modes) perMode.push(await (async () => {
    // prime the fixtures with one load first so parallel pages share the same first answers
    const routes = await pool(ROUTES, jobs, async (r) => { const x = await walkRoute(env, mode, r); log(`${mode} ${r}: ${x.surface.controls.length} controls`); return x; });
    const [ov, nav, f0, f1] = await Promise.all([
      walkOverlays(env, mode).then((x) => (log(`${mode} overlays: ${Object.keys(x.surfaces).length}`), x)),
      walkNav(env, mode).then((x) => (log(`${mode} nav: ${Object.keys(x.nav).length}`), x)),
      walkForm(env, mode, { connected: false }).then((x) => (log(`${mode} form (no account)`), x)),
      walkForm(env, mode, { connected: true }).then((x) => (log(`${mode} form (stub shell)`), x)),
    ]);
    return { mode, routes, ov, nav, f0, f1 };
  })());
  for (const { mode, routes, ov, nav, f0, f1 } of perMode) {
    for (const r of routes) { walk.surfaces[r.key] = r.surface; walk.requests[r.key] = r.requests; walk.writes.push(...r.writes.map((w) => ({ at: r.key, ...w }))); if (r.errors.length) walk.errors[r.key] = r.errors; }
    Object.assign(walk.surfaces, ov.surfaces);
    walk.navigation[mode] = nav.nav;
    walk.orderForm[`${mode}:no-account`] = f0.form;
    walk.orderForm[`${mode}:stub-shell`] = f1.form;
    for (const [k, x] of [[`${mode}:overlays`, ov], [`${mode}:nav`, nav], [`${mode}:form`, f0], [`${mode}:form-shell`, f1]]) walk.writes.push(...x.writes.map((w) => ({ at: k, ...w })));
    for (const w of f1.form.stubWrites || []) walk.writes.push({ at: `${mode}:form-shell`, why: "stub provider", method: w });
    const all = new Set();
    for (const r of routes) r.requests.forEach((x) => all.add(x));
    for (const x of [ov, nav, f0, f1]) (x.requests || []).forEach((y) => all.add(y));
    walk.requestsAll[mode] = [...all].sort();
  }
  walk.refused = myRefused.map((r) => `${r.why}: ${r.name}`).filter((v, i, a) => a.indexOf(v) === i).sort();
  for (const b of Object.values(env.browsers)) await b.close();
  const idAfter = await buildId(base);
  healthNow().loadavg.end = os.loadavg()[0].toFixed(1);
  walk.meta.health = healthNow();
  Object.assign(walk.meta, { buildIdAfter: idAfter, buildChanged: idBefore !== idAfter, finished: new Date().toISOString(),
    durationSec: Math.round((Date.now() - t0) / 1000), fixtures: { loaded: store.loaded, hits: store.hits, fetchedLive: store.misses } });
  store.save(path.join(OUT, "fixtures"));
  walk.meta.fixturesOut = path.join(OUT, "fixtures");
  fs.writeFileSync(path.join(OUT, "walk.json"), JSON.stringify(sortObj(walk), null, 1) + "\n");
  log(`walk.json: ${Object.keys(walk.surfaces).length} surfaces, ${walk.writes.length} writes, build ${idBefore}${idBefore !== idAfter ? " -> " + idAfter + " (CHANGED)" : ""}, ${walk.meta.durationSec}s`);
  return { walk, file: path.join(OUT, "walk.json"), bad: walk.writes.length > 0 || walk.meta.buildChanged };
}
async function record(o = opt, shared = null) {
  const myRefused = [];
  const scope = { refused: myRefused, health: typeof newHealth === "function" ? newHealth() : null };
  return walkScope.run(scope, () => recordInner(o, shared, myRefused));
}

// ---------------------------------------------------------------------------------------------------------------
// Compare
function diffJson(a, b, p = "", out = []) {
  if (JSON.stringify(a) === JSON.stringify(b)) return out;
  if (a && b && typeof a === "object" && typeof b === "object" && !Array.isArray(a) && !Array.isArray(b)) {
    for (const k of [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()) diffJson(a[k], b[k], p ? `${p}.${k}` : k, out);
    return out;
  }
  if (Array.isArray(a) && Array.isArray(b) && a.every((x) => typeof x === "string") && b.every((x) => typeof x === "string")) {
    const rm = multisetMinus(a, b), ad = multisetMinus(b, a);
    out.push({ path: p, removed: rm, added: ad });
    return out;
  }
  out.push({ path: p, before: a === undefined ? "(absent)" : a, after: b === undefined ? "(absent)" : b });
  return out;
}
const keyRN = (e) => e.replace(/ \[[^\]]*\]| = .*| x(\d|4\+)$/g, "").toLowerCase();
// a multiset difference that ignores letter case (names from the accessibility tree follow the rendered case)
function multisetMinusCI(a, b) {
  const n = new Map();
  for (const e of b) n.set(e.toLowerCase(), (n.get(e.toLowerCase()) || 0) + 1);
  const out = [];
  for (const e of a) { const k = n.get(e.toLowerCase()) || 0; if (k > 0) n.set(e.toLowerCase(), k - 1); else out.push(e); }
  return out;
}
// Ordered structural changes: each entry names its ruling and matches exact lines (mode, route, role and name). A matching
// line is listed under "Ordered layout changes" and not counted. Only orders that change structure are here; a
// behaviour regression never is. Navigation lines are never matched: where a moved control leads is still compared.
const PORTFOLIO_PAGES = "Overview|Positions|Orders|Assets|Fee tier|API Keys|Agents|Settings";
const PORTFOLIO_ROUTES = "/portfolio(?:/(?:positions|orders|assets|feeTier|apiKey|agents|history|setting))?";
const PHONE_TRADE = "m:/trade(?:/grid)?";
const ORDERED = [
  { ruling: "portfolio sub-pages: the 8 sidebar buttons become an 8-tab strip with the same destinations, the page's own Assets / Positions tab then counted twice (c2.portfolio-shell, 179e44e932)",
    lines: [new RegExp(`^d:${PORTFOLIO_ROUTES}: removed  button "(?:${PORTFOLIO_PAGES})"$`),
      new RegExp(`^d:${PORTFOLIO_ROUTES}: added  tab "(?:${PORTFOLIO_PAGES})"(?: \\[selected\\])?$`),
      /^d:\/portfolio\/(assets|positions): changed  tab "(Assets|Positions)" \[selected\]  ->  tab "\2" \[selected\] x2$/] },
  { ruling: "phone trade page: the Chart and Data tabs gone (the chart sits outside the tabs, with that strip's collapse button; the Data figures sit in the stats strip) and Order book first in the panel row (c3.trade-mobile-compose, c096f9be98)",
    lines: [new RegExp(`^${PHONE_TRADE}: removed  tab "Chart" \\[selected\\]$`),
      new RegExp(`^${PHONE_TRADE}: removed  tab "Data"$`),
      /^m:\/trade#tab:Data: surface missing \(was tabpanel, \d+ controls\)$/,
      new RegExp(`^${PHONE_TRADE}: changed  button "" x3  ->  button "" x2$`),
      new RegExp(`^${PHONE_TRADE}: added  tab "Order book"(?: \\[selected\\])?$`)] },
  { ruling: "phone Buy and Sell added (c3.trade-mobile-compose, eea8904847)",
    lines: [new RegExp(`^${PHONE_TRADE}: added  button "(?:Buy|Sell)"$`)] },
  { ruling: "Dark and Light theme choice in Settings (746f62f08f)",
    lines: [/^[dm]:\/portfolio\/setting: added  button "(?:Dark|Light)"$/] },
  { ruling: "Sounds switch in Settings at both widths and Haptics beside it on the phone, both on by default (c2.feel-settings, 660b695e39 and f547092102)",
    lines: [/^[dm]:\/portfolio\/setting: added  switch "Sounds" \[checked\]$/,
      /^m:\/portfolio\/setting: added  switch "Haptics" \[checked\]$/] },
  // when it lands, with the exact lines it produces: the phone wallet connection as a sheet (c3.wallet-sheet)
];
function orderedRuling(line) {
  for (const o of ORDERED) if (o.lines.some((re) => re.test(line))) return o.ruling;
  return null;
}
// The overlay walk of one width failed as a whole (every trigger unclickable): its missing surfaces are not verdicts.
function overlaysDown(W, mode) {
  const v = Object.entries(W.surfaces).filter(([k]) => k.startsWith(mode + ":/trade#") && !/#(wallet-connect|tab:)/.test(k)).map(([, x]) => x.overlay);
  return v.length > 0 && v.every((o) => /^(unclickable|trigger gone|disabled)$/.test(o));
}
function compareFiles(A, B) {
  const sec = { controls: [], form: [], nav: [], requests: [], writes: [], added: [], unsettled: [] };
  // surfaces. An overlay whose trigger could not be pressed in the current walk (after one retry on a fresh page) is listed
  // as unsettled: re-run. If it persists across re-runs, the control cannot be pressed, and that is a regression.
  const FAILED = /^(unclickable|trigger gone)$/;
  const labelOf = (k) => k.split(" -> ")[0];
  const failedB = new Set(Object.entries(B.surfaces).filter(([, v]) => FAILED.test(v.overlay || "")).map(([k]) => labelOf(k).toLowerCase()));
  // each trigger that could not be pressed in the current walk excuses one missing surface of its label, no more
  const failedBn = new Map();
  for (const [k, v] of Object.entries(B.surfaces)) if (FAILED.test(v.overlay || "")) failedBn.set(labelOf(k).toLowerCase(), (failedBn.get(labelOf(k).toLowerCase()) || 0) + (parseInt(v.triggers) || 1));
  const failedA = new Set(Object.entries(A.surfaces).filter(([, v]) => FAILED.test(v.overlay || "")).map(([k]) => labelOf(k).toLowerCase()));
  // surface keys are matched without regard to letter case (a trigger's name can be cased by styling)
  const ciKeys = (S) => { const m = new Map(); for (const k of Object.keys(S).sort()) if (!m.has(k.toLowerCase())) m.set(k.toLowerCase(), k); return m; };
  const kA = ciKeys(A.surfaces), kB = ciKeys(B.surfaces);
  for (const lk of [...new Set([...kA.keys(), ...kB.keys()])].sort()) {
    const k = kA.get(lk) || kB.get(lk);
    const a = A.surfaces[kA.get(lk)], b = B.surfaces[kB.get(lk)];
    if (b && FAILED.test(b.overlay || "") && !a) { sec.unsettled.push(`${labelOf(k)}: could not be pressed in this walk (${b.overlay}); if this persists across re-runs the control cannot be pressed`); continue; }
    if (a && !b && (failedBn.get(labelOf(k).toLowerCase()) || 0) > 0) { failedBn.set(labelOf(k).toLowerCase(), failedBn.get(labelOf(k).toLowerCase()) - 1); continue; }   // reported once above
    if (a && !b && overlaysDown(B, k.split(":")[0])) { sec.unsettled.push(`${k}: not reached (the overlay walk could not press its triggers in this walk)`); continue; }
    if (a && FAILED.test(a.overlay || "") && !b && !failedB.has(labelOf(k).toLowerCase())) continue;   // the baseline's own failure
    if (b && !a && failedA.has(labelOf(k).toLowerCase())) { sec.added.push(`${k}: opened in this walk, could not be pressed in the baseline`); continue; }
    if (!a) { sec.added.push(`${k}: new surface (${(b.controls || []).length} controls)`); continue; }
    if (!b) { sec.controls.push(`${k}: surface missing (was ${a.overlay || "route"}, ${(a.controls || []).length} controls)`); continue; }
    if (b.stable === false && a.stable !== false && multisetMinusCI(a.controls || [], b.controls || []).length + multisetMinusCI(b.controls || [], a.controls || []).length > 0) {
      sec.unsettled.push(`${k}: the current capture did not settle (${(b.controls || []).length} controls vs ${(a.controls || []).length}); re-run the walk`);
      continue;
    }
    if ((a.overlay || "") !== (b.overlay || "")) sec.controls.push(`${k}: opens ${a.overlay} -> ${b.overlay}`);
    if (a.landed !== b.landed) sec.controls.push(`${k}: lands on ${a.landed} -> ${b.landed}`);
    const rm = multisetMinusCI(a.controls || [], b.controls || []), ad = multisetMinusCI(b.controls || [], a.controls || []);
    const adKeys = new Map(ad.map((e) => [keyRN(e), e]));
    for (const e of rm) {
      const m = adKeys.get(keyRN(e));
      if (m) { sec.controls.push(`${k}: changed  ${e}  ->  ${m}`); adKeys.delete(keyRN(e)); }
      else sec.controls.push(`${k}: removed  ${e}`);
    }
    for (const e of adKeys.values()) sec.added.push(`${k}: added  ${e}`);
  }
  // order form (the access path to a phone's form may change: that alone is not a difference)
  const IGN = /^(access|stateSurvivesReopen|connect)$/;
  for (const k of [...new Set([...Object.keys(A.orderForm), ...Object.keys(B.orderForm)])].sort()) {
    const a = { ...(A.orderForm[k] || {}) }, b = { ...(B.orderForm[k] || {}) };
    if (a.connect === "connected" && b.connect !== "connected" && k.endsWith(":stub-shell")) {
      sec.unsettled.push(`${k}: the read-only stub wallet did not connect (${b.connect}); the connected order form was not compared`);
      continue;
    }
    for (const x of Object.keys(a)) if (IGN.test(x)) delete a[x];
    for (const x of Object.keys(b)) if (IGN.test(x)) delete b[x];
    for (const d of diffJson(a, b)) {
      if ("removed" in d) { if (d.removed.length || d.added.length) sec.form.push(`${k} ${d.path}: ${d.removed.length ? "removed " + JSON.stringify(d.removed) : ""}${d.added.length ? " added " + JSON.stringify(d.added) : ""}`); }
      else sec.form.push(`${k} ${d.path}: ${JSON.stringify(d.before)} -> ${JSON.stringify(d.after)}`);
    }
    const sb = (B.orderForm[k] || {}).stateSurvivesReopen;
    if (sb === false) sec.form.push(`${k} stateSurvivesReopen: false (typed values lost when the order step is closed and reopened)`);
    // a step reached as a sheet that cannot be closed, or cannot be opened again, is a behaviour fault, not "n/a"
    if (typeof sb === "string" && (B.orderForm[k] || {}).access === "sheet" && /^n\/a, (the step did not close|reopened (inline|unreachable))/.test(sb))
      sec.form.push(`${k} stateSurvivesReopen: ${sb} (the order step reached as a sheet could not be closed, or not opened again)`);
    const ab = (B.orderForm[k] || {}).access;
    if (ab === "unreachable") sec.form.push(`${k} access: the order form could not be reached`);
  }
  // navigation
  const NOT_WALKED = /^portfolio:Performance$/;   // a section heading, not a control: not walked from walk-6 on
  const navOf = (W, m) => Object.fromEntries(Object.entries(W.navigation[m] || {}).filter(([k]) => !NOT_WALKED.test(k)));
  for (const m of [...new Set([...Object.keys(A.navigation), ...Object.keys(B.navigation)])].sort()) {
    for (const d of diffJson(navOf(A, m), navOf(B, m))) {
      const line = `${m} ${d.path}: ${JSON.stringify(d.before)} -> ${JSON.stringify(d.after)}`;
      if (typeof d.before === "string" && typeof d.after === "string" && d.before.toLowerCase() === d.after.toLowerCase()) continue;   // letter case only
      if (/^\((unclickable|gone|sheet did not open|symbol control absent)\)$/.test(String(d.after))) sec.unsettled.push(line + " (could not be pressed in this walk; if this persists, a regression)");
      else sec.nav.push(line);
    }
  }
  // requests. Whole walk per mode: strict (an endpoint the walk no longer reaches, or a new one, is a candidate regression).
  // Per route: which route a fallback or polled read fires on is timing (a ticker fallback, a block poll), so a per-route
  // difference whose request is still in (or already in) the whole walk's set is listed as timing and not counted.
  // Normalised before comparing: the market symbol in per-symbol stream and chart-feed paths (whether a symbol page lived
  // long enough to open its own streams is timing; where navigation lands and the symbol shown are compared under
  // Navigation), and analytics beacons (dropped in every walk).
  const normReq = (r) => ANALYTICS.test(r) ? null : r.replace(/\/ws\/(?!markets\b)[a-z0-9]+/g, "/ws/SYM").replace(/\/api\/price-feed\/(?!sid\/)[a-z0-9]+\//g, "/api/price-feed/SYM/");
  const normSet = (xs) => new Set((xs || []).map(normReq).filter(Boolean));
  const allA = (A.requestsAll || {}), allB = (B.requestsAll || {});
  const unionOf = (W, m) => normSet(W.requestsAll && W.requestsAll[m] ? W.requestsAll[m] : Object.entries(W.requests).filter(([k]) => k.startsWith(m + ":")).flatMap(([, v]) => v));
  sec.timing = [];
  for (const m of [...new Set([...Object.keys(allA), ...Object.keys(allB), "d", "m"])].sort()) {
    const a = unionOf(A, m), b = unionOf(B, m);
    const shellDown = ((B.orderForm || {})[`${m}:stub-shell`] || {}).connect !== "connected" && ((A.orderForm || {})[`${m}:stub-shell`] || {}).connect === "connected";
    for (const r of a) if (!b.has(r)) (shellDown ? sec.unsettled : sec.requests).push(`${m} (whole walk): no longer  ${r}${shellDown ? " (the stub wallet did not connect in this walk)" : ""}`);
    for (const r of b) if (!a.has(r)) sec.requests.push(`${m} (whole walk): new  ${r}`);
  }
  for (const k of [...new Set([...Object.keys(A.requests), ...Object.keys(B.requests)])].sort()) {
    const m = k.split(":")[0];
    const ua = unionOf(A, m), ub = unionOf(B, m);
    const a = normSet(A.requests[k]), b = normSet(B.requests[k]);
    for (const r of a) if (!b.has(r)) (ub.has(r) ? sec.timing : sec.requests).push(`${k}: no longer  ${r}`);
    for (const r of b) if (!a.has(r)) (ua.has(r) ? sec.timing : sec.requests).push(`${k}: new  ${r}`);
  }
  for (const w of B.writes || []) sec.writes.push(`${w.at}: ${w.why} ${w.method || ""} ${w.role || ""} ${w.path || ""} ${w.label || ""}`.trim());
  // ordered structural changes leave the counted sections (controls and additions only)
  sec.ordered = [];
  for (const s of ["controls", "added"]) {
    sec[s] = sec[s].filter((line) => { const r = orderedRuling(line); if (r) sec.ordered.push(`${line}  [ruling: ${r}]`); return !r; });
  }
  return sec;
}
function report(A, B, sec, fa, fb) {
  const n = (x) => sec[x].length;
  const regress = n("controls") + n("form") + n("nav") + n("requests") + n("writes");
  const verdict = regress === 0 && n("added") === 0 && n("unsettled") > 0 ? `INCOMPLETE: no difference found, but ${n("unsettled")} captures did not settle; re-run`
    : regress === 0 && n("added") === 0 ? "SAME: no behaviour difference"
    : regress === 0 ? `ADDITIONS ONLY: ${n("added")} added controls or surfaces, nothing removed or changed`
    : `DIFFERENT: ${regress} candidate regressions (controls ${n("controls")}, order form ${n("form")}, navigation ${n("nav")}, requests ${n("requests")}, writes ${n("writes")}), ${n("added")} additions`;
  const L = [`VERDICT ${verdict}`, "",
    `Behaviour walk compare (${VERSION}). Baseline: ${fa} (${A.meta.origin}, build ${A.meta.buildIdBefore}). Current: ${fb} (${B.meta.origin}, build ${B.meta.buildIdBefore}).`,
    "A restyle changes appearance only: it may not remove, rename or disable a control, change the order form's fields, defaults,",
    "type list, typed-input results or figures, change where navigation lands, change the requests a page makes, or attempt a write.",
    "Every line under the first five headings is therefore a candidate regression; additions are listed for review.",
    "Ignored by design: letter case of names, scroll arrows shown only while a strip overflows, where on the page a popup's",
    "control sits (an overlay is keyed by its control's name and what opens), taps that open nothing, the ordered structural",
    "changes listed in their own section, numbers inside control names, row counts above three, order of controls and requests, which route a",
    "fallback or polled read fires on (the whole walk's request set is compared strictly instead), the market symbol inside",
    "per-symbol stream and chart paths, analytics beacons, and how a phone",
    "reaches the order form (inline today, a pinned Buy/Sell step on a restructured phone layout), but not whether typed values",
    "survive closing and reopening that step.", ""];
  const sect = (t, k) => { L.push(`## ${t} (${n(k)})`); for (const s of sec[k]) L.push(`- ${s}`); L.push(""); };
  sect("Controls removed or changed", "controls"); sect("Order form", "form"); sect("Navigation", "nav");
  sect("Requests", "requests"); sect("Write attempts in the current walk", "writes"); sect("Added (review)", "added");
  sect("Captures that did not settle (re-run; not a verdict)", "unsettled");
  L.push(`## Ordered layout changes (not counted) (${sec.ordered.length})`, "Structural changes that were ordered; each line names its ruling. Where a moved control leads is still compared under Navigation.");
  for (const x of sec.ordered) L.push(`- ${x}`);
  L.push("");
  L.push(`## Request timing, not counted (${sec.timing.length})`, "A request that moved between routes but is still made by the walk.");
  for (const x of sec.timing) L.push(`- ${x}`);
  L.push("");
  if (A.meta.buildChanged || B.meta.buildChanged) L.splice(1, 0, "WARNING: a build id changed during one of the walks; that walk is not valid.");
  return { text: L.join("\n"), regress, added: n("added") };
}
function compare(fa, fb, fout) {
  const A = JSON.parse(fs.readFileSync(fa, "utf8")), B = JSON.parse(fs.readFileSync(fb, "utf8"));
  const sec = compareFiles(A, B);
  const r = report(A, B, sec, fa, fb);
  if (fout) fs.writeFileSync(fout, r.text + "\n");
  console.log(r.text.split("\n")[0]);
  return r.regress + r.added === 0 ? (sec.unsettled.length ? 3 : 0) : 1;
}

// ---------------------------------------------------------------------------------------------------------------
// compare --base <commit>: the base commit and the working tree, built, served and walked in one run
const APP = path.resolve(HERE, "..");   // apps/perps
const sh = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
async function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}
function runLogged(cmd, args, { cwd, env, log }) {
  return new Promise((resolve) => {
    const out = fs.openSync(log, "a");
    const p = spawn(cmd, args, { cwd, env, stdio: ["ignore", out, out] });
    p.on("exit", (code) => { fs.closeSync(out); resolve(code); });
    p.on("error", () => { fs.closeSync(out); resolve(127); });
  });
}
function nextBin(appDir) {
  for (const p of [path.join(appDir, "apps/web/node_modules/.bin/next"), path.join(appDir, "node_modules/.bin/next")]) if (fs.existsSync(p)) return p;
  throw new Error(`no next binary under ${appDir} (install first)`);
}
async function serve(appDir, port, log, env) {
  const p = spawn(nextBin(appDir), ["start", "-p", String(port), "-H", "127.0.0.1"], { cwd: path.join(appDir, "apps/web"), detached: true,
    env: { ...env, PAXEER_NETWORK_BUILD_DIR: ".next-production", NODE_ENV: "production" }, stdio: ["ignore", fs.openSync(log, "a"), fs.openSync(log, "a")] });
  const url = `http://127.0.0.1:${port}`;
  const t0 = Date.now();
  while (Date.now() - t0 < 120000) {
    if (p.exitCode !== null) throw new Error(`server for ${appDir} exited (${p.exitCode}); see ${log}`);
    try { const r = await fetch(url + "/api/build-id", { signal: AbortSignal.timeout(3000) }); if (r.ok) return { url, proc: p }; } catch {}
    await sleep(700);
  }
  throw new Error(`server for ${appDir} not ready in 120 s; see ${log}`);
}
// Build one tree the way `pnpm build` does, against the data origin; the build rewrites apps/web/tsconfig.json, put back.
async function buildTree(appDir, env, log) {
  const ts = path.join(appDir, "apps/web/tsconfig.json");
  const keep = fs.existsSync(ts) ? fs.readFileSync(ts) : null;
  const code = await runLogged("pnpm", ["build"], { cwd: appDir, env, log });
  if (keep) fs.writeFileSync(ts, keep);
  return code;
}

async function compareWithBase() {
  const t0 = Date.now();
  const say = (s) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${s}`);
  const OUT = path.resolve(opt.out || path.join(APP, "artifacts/restyle-walk"));
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(OUT, { recursive: true });
  const dataOrigin = String(opt["data-origin"] || process.env.PERPS_DATA_ORIGIN || "http://127.0.0.1:18787").replace(/\/$/, "");
  const env = { ...process.env, NEXT_PUBLIC_PERPS_GATEWAY_URL: process.env.NEXT_PUBLIC_PERPS_GATEWAY_URL || dataOrigin };
  const top = sh("git", ["rev-parse", "--show-toplevel"], APP);
  const prefix = sh("git", ["rev-parse", "--show-prefix"], APP).replace(/\/$/, "");   // apps/perps
  const baseSha = sh("git", ["rev-parse", "--verify", `${opt.base}^{commit}`], APP);
  const headSha = sh("git", ["rev-parse", "HEAD"], APP);
  const dirty = sh("git", ["status", "--porcelain", "--untracked-files=no", "--", "."], APP) !== "";
  say(`base ${baseSha.slice(0, 10)}, head ${headSha.slice(0, 10)}${dirty ? " + working-tree changes" : ""}, data origin ${dataOrigin}`);
  const procs = [];
  let tmp = null;
  const cleanup = () => {
    for (const p of procs) { try { process.kill(-p.pid, "SIGTERM"); } catch {} }
    if (tmp && !opt.keep) { try { sh("git", ["worktree", "remove", "--force", tmp], top); } catch { fs.rmSync(tmp, { recursive: true, force: true }); try { sh("git", ["worktree", "prune"], top); } catch {} } }
  };
  process.on("SIGINT", () => { cleanup(); process.exit(130); });
  process.on("SIGTERM", () => { cleanup(); process.exit(143); });
  try {
    // the base build
    let baseUrl = opt["base-url"] ? String(opt["base-url"]).replace(/\/$/, "") : null;
    const timing = {};
    if (!baseUrl) {
      tmp = fs.mkdtempSync(path.join(os.tmpdir(), "restyle-walk-base-"));
      fs.rmdirSync(tmp);
      sh("git", ["worktree", "add", "--no-checkout", "--detach", tmp, baseSha], top);
      sh("git", ["sparse-checkout", "set", "--cone", prefix], tmp);
      sh("git", ["checkout", "--quiet"], tmp);
      const baseApp = path.join(tmp, prefix);
      // files the repository does not carry (git-ignored, e.g. a licensed chart library) are taken from the working tree
      for (const rel of ["apps/web/public/static/charting_library", "apps/web/public/static/datafeeds"]) {
        const from = path.join(APP, rel), to = path.join(baseApp, rel);
        if (fs.existsSync(from)) fs.cpSync(from, to, { recursive: true, force: false, errorOnExist: false });
      }
      say(`base checked out in ${tmp}`);
      let t = Date.now();
      if (await runLogged("pnpm", ["install", "--frozen-lockfile"], { cwd: baseApp, env, log: path.join(OUT, "base-install.log") }) !== 0)
        throw new Error(`base install failed; see ${path.join(OUT, "base-install.log")}`);
      timing.baseInstall = Math.round((Date.now() - t) / 1000);
      say(`base installed (${timing.baseInstall}s)`);
      t = Date.now();
      if (await buildTree(baseApp, env, path.join(OUT, "base-build.log")) !== 0) throw new Error(`base build failed; see ${path.join(OUT, "base-build.log")}`);
      timing.baseBuild = Math.round((Date.now() - t) / 1000);
      say(`base built (${timing.baseBuild}s)`);
      const s = await serve(baseApp, await freePort(), path.join(OUT, "base-server.log"), env);
      procs.push(s.proc); baseUrl = s.url;
    }
    // the working tree's build
    let headUrl = opt["head-url"] ? String(opt["head-url"]).replace(/\/$/, "") : null;
    if (!headUrl) {
      if (opt["rebuild-head"] || !fs.existsSync(path.join(APP, "apps/web/.next-production/BUILD_ID"))) {
        const t = Date.now();
        if (await buildTree(APP, env, path.join(OUT, "head-build.log")) !== 0) throw new Error(`head build failed; see ${path.join(OUT, "head-build.log")}`);
        timing.headBuild = Math.round((Date.now() - t) / 1000);
        say(`head built (${timing.headBuild}s)`);
      } else say("head: reusing apps/web/.next-production");
      const s = await serve(APP, await freePort(), path.join(OUT, "head-server.log"), env);
      procs.push(s.proc); headUrl = s.url;
    }
    say(`serving base ${baseUrl}, head ${headUrl}; walking both`);
    // the two walks one after the other on one data store: identical inputs, and a walk never shares the machine with a
    // second full walk (nor with a build: the base build has finished above)
    const store = new Store(null);
    const common = { modes: opt.modes || "d,m", jobs: opt.jobs || "3" };
    const t = Date.now();
    const rb = await record({ ...common, base: baseUrl, out: path.join(OUT, "base"), origin: `base ${baseSha.slice(0, 10)}`, label: "base" }, store);
    const rh = await record({ ...common, base: headUrl, out: path.join(OUT, "head"), origin: `head ${headSha.slice(0, 10)}${dirty ? "+changes" : ""}`, label: "head" }, store);
    timing.walk = Math.round((Date.now() - t) / 1000);
    let code = compare(rb.file, rh.file, path.join(OUT, "walk-diff.md"));
    let res = [rb, rh];
    if (code === 3) {   // a capture did not settle: walk both once more (same data), and judge that pair
      say("a capture did not settle; walking both once more");
      const t2 = Date.now();
      res = [await record({ ...common, base: baseUrl, out: path.join(OUT, "base-2"), origin: `base ${baseSha.slice(0, 10)}`, label: "base" }, store),
        await record({ ...common, base: headUrl, out: path.join(OUT, "head-2"), origin: `head ${headSha.slice(0, 10)}${dirty ? "+changes" : ""}`, label: "head" }, store)];
      timing.walkAgain = Math.round((Date.now() - t2) / 1000);
      code = compare(res[0].file, res[1].file, path.join(OUT, "walk-diff.md"));
    }
    timing.total = Math.round((Date.now() - t0) / 1000);
    fs.writeFileSync(path.join(OUT, "timing.json"), JSON.stringify({ base: baseSha, head: headSha, dirty, dataOrigin, ...timing }, null, 1) + "\n");
    say(`walk-diff: ${path.join(OUT, "walk-diff.md")}; timing ${JSON.stringify(timing)}`);
    return res[0].bad || res[1].bad ? 2 : code;
  } finally { cleanup(); }
}

if (CMD === "record") { const r = await record(); process.exit(r.bad ? 2 : 0); }
else if (CMD === "compare" && opt.baseline && opt.current) process.exit(compare(path.resolve(opt.baseline), path.resolve(opt.current), opt.out ? path.resolve(opt.out) : null));
else if (CMD === "compare" && opt.base) {
  let code;
  try { code = await compareWithBase(); } catch (e) { console.error(`walk: ${e.message || e}`); code = 4; }
  process.exit(code);
} else if (CMD === "run") {
  if (!opt.fixtures && opt.baseline) opt.fixtures = path.join(path.dirname(path.resolve(opt.baseline)), "fixtures");
  const r = await record();
  const code = compare(path.resolve(opt.baseline), r.file, path.join(path.dirname(r.file), "walk-diff.md"));
  process.exit(r.bad ? 2 : code);
} else {
  console.error("usage: walk.mjs compare --base <commit> [--out DIR] | record --base URL --out DIR [--fixtures DIR] [--origin TEXT] | compare --baseline A --current B [--out F] | run --base URL --out DIR --baseline A/walk.json");
  process.exit(64);
}
