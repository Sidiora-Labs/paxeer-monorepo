import assert from "node:assert/strict";
import { createPublicKey, verify } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir, totalmem } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { JSDOM } from "jsdom";
import { helloSigningBytes, PeerIdentity } from "../src/identity.mjs";
import { PeerPage, renderStatus } from "../src/page.mjs";
import { decodeSignalFrame, signalHex } from "../src/signal.mjs";
import {
  fixtures,
  hostHelloBytes,
  RoomHost,
  roomId,
  vector,
} from "./host-signal.mjs";
import { createPeerServer } from "../scripts/serve.mjs";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
// Exact manifest_v1() bytes from the program manifest_v2_capabilities fixture,
// also consumed by identity.test.mjs.
const manifestV1 = Buffer.from(
  [
    "00010a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b",
    "0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0000",
    "00000000000200000000000000030000000000000005000000000000012c00000000000001ac0d0d0d0d0d0d0d0d0d0d0d0d",
    "0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d0d000101011414141414141414141414141414141414141414141414141414",
    "1414141414141515151515151515151515151515151515151515151515151515151515151515161616161616161616161616",
    "1616161616161616161616161616161616161616171717171717171717171717171717171717171717171717171717171717",
    "1717181818181818181818181818181818181818181818181818181818181818181800000400000008000000100000002000",
    "010000ea600004010001010000001f68747470733a2f2f776f726b65722e6578616d706c652f70617861692f76311e1e1e1e",
    "1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e01000100011f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f",
    "1f1f1f1f1f1f1f1f1f1f1f1f1f1f1f2020202020202020202020202020202020202020202020202020202020202020000000",
    "00",
  ].join(""),
  "hex",
).toString("hex");

async function eventually(predicate) {
  const deadline = Date.now() + 5000;
  while (!predicate()) {
    if (Date.now() > deadline) assert.fail("Timed out waiting for page state");
    await delay(5);
  }
}

async function environment(t) {
  const directory = await mkdtemp(join(tmpdir(), "peer-page-"));
  const path = join(directory, "identity.pkcs8");
  await writeFile(path, Buffer.from(fixtures.key.pkcs8_hex, "hex"), {
    mode: 0o600,
    flag: "wx",
  });
  const server = createPeerServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = `http://127.0.0.1:${server.address().port}`;
  const host = new RoomHost();
  const received = [];
  const connections = [];
  const hostUrl = await host.listen(t, (connection, frame) => {
    connections.push(connection);
    received.push(frame);
    connection.send(vector("offer"));
  });
  const pages = [];
  t.after(async () => {
    for (const { page, dom } of pages) {
      page.dispose();
      dom.window.close();
    }
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  return {
    path,
    origin,
    received,
    connections,
    host,
    async page({ measure = true, onStarting } = {}) {
      const dom = new JSDOM(html, { url: `${origin}/` });
      // jsdom has no WebGPU or IndexedDB. Exercise the real native identity
      // store and measured memory/probe path, without substituting those APIs.
      Object.defineProperty(dom.window.navigator, "gpu", {
        value: {
          async requestAdapter() {
            return {
              info: { description: "Fixture WebGPU" },
              features: new Set(),
              limits: { maxBufferSize: 1 << 28, maxStorageBufferBindingSize: 1 << 27 },
              async requestDevice() {
                return { destroy() {}, lost: new Promise(() => {}) };
              },
            };
          },
        },
      });
      const page = new PeerPage(dom.window.document, {
        identityOptions: { mode: "native", path },
        mode: "native",
      });
      pages.push({ page, dom });
      const document = dom.window.document;
      const starting = page.start();
      onStarting?.({ page, dom, document });
      await starting;
      document.getElementById("manifest-v1").value = manifestV1;
      document.getElementById("region").value = "US";
      document.getElementById("host").value = hostUrl;
      document.getElementById("room").value = roomId;
      document.getElementById("rpc").value = origin + "/node";
      document.getElementById("consensus").value = origin + "/consensus";
      document.getElementById("model-manifest-url").value = origin + "/manifest.json";
      if (!measure) return { page, dom, document };
      document.getElementById("measure").click();
      await eventually(
        () =>
          !document.getElementById("join").disabled ||
          document.getElementById("error").textContent,
      );
      assert.equal(document.getElementById("error").textContent, "");
      return { page, dom, document };
    },
  };
}

function submit(document, window) {
  document
    .getElementById("join-form")
    .dispatchEvent(
      new window.Event("submit", { bubbles: true, cancelable: true }),
    );
}

async function join_flow_sends_hello_with_the_stored_key_after_page_restart(t) {
  const env = await environment(t);
  const identity = await PeerIdentity.open({ mode: "native", path: env.path });
  const saved = await readFile(env.path);
  const first = await env.page();
  assert.equal(
    first.document.getElementById("peer-key").textContent,
    identity.peerKey,
  );
  assert.match(
    first.document.getElementById("adapter").textContent,
    /Fixture WebGPU/,
  );
  const measured = JSON.parse(
    first.document.getElementById("manifest").textContent,
  );
  assert.equal(measured.version, 2);
  assert.equal(measured.systemMemoryMiB, Math.floor(totalmem() / 1048576));
  assert.ok(measured.bandwidthClass >= 1 && measured.bandwidthClass <= 4);
  submit(first.document, first.dom.window);
  await eventually(() => env.received.some((frame) => frame.type === "hello"));
  const hello = env.received.find((frame) => frame.type === "hello");
  assert.equal(signalHex(hello.room_id), roomId);
  assert.equal(Object.hasOwn(hello, "sequence"), false);
  assert.equal(signalHex(hello.peer_key), identity.peerKey);
  assert.deepEqual(hello.nonce, vector("challenge").nonce);
  assert.equal(Buffer.from(hello.manifest).toString("hex"), measured.bytes);
  const key = createPublicKey({
    key: Buffer.concat([
      Buffer.from("302a300506032b6570032100", "hex"),
      Buffer.from(identity.peerKey, "hex"),
    ]),
    format: "der",
    type: "spki",
  });
  assert.deepEqual(
    Buffer.from(helloSigningBytes(roomId, hello.nonce)),
    hostHelloBytes(hello.room_id, hello.nonce),
  );
  assert.ok(
    verify(
      null,
      hostHelloBytes(hello.room_id, hello.nonce),
      key,
      Buffer.from(hello.signature),
    ),
  );
  const closed = once(env.connections[0].socket, "close");
  first.page.dispose();
  await closed;
  const second = await env.page();
  submit(second.document, second.dom.window);
  await eventually(
    () => env.received.filter((frame) => frame.type === "hello").length === 2,
  );
  const hellos = env.received.filter((frame) => frame.type === "hello");
  assert.equal(signalHex(hellos[1].peer_key), identity.peerKey);
  // The fixture host deliberately reuses its fixed challenge on reconnect.
  assert.deepEqual(hellos[1].nonce, vector("challenge").nonce);
  assert.ok(
    verify(
      null,
      hostHelloBytes(hellos[1].room_id, hellos[1].nonce),
      key,
      Buffer.from(hellos[1].signature),
    ),
  );
  assert.deepEqual(await readFile(env.path), saved);
}

async function status_panel_renders_host_offer_deal_and_unavailable_earnings(
  t,
) {
  const env = await environment(t);
  const { document, dom } = await env.page();
  submit(document, dom.window);
  await eventually(
    () =>
      document.getElementById("connection").textContent ===
      "Joined room — awaiting deal",
  );
  assert.deepEqual(
    JSON.parse(document.getElementById("offer").textContent),
    vector("offer").offer,
  );
  assert.equal(document.getElementById("layers").textContent, "Proposed [0, 4)");
  env.connections[0].send(vector("deal"));
  await eventually(
    () => document.getElementById("deal").textContent === "07".repeat(32),
  );
  assert.equal(document.getElementById("layers").textContent, "Proposed [0, 4)");
  await eventually(() => document.getElementById("error").textContent);
  assert.match(document.getElementById("error").textContent, /local peer or market/);
  assert.equal(document.getElementById("connection").textContent, "Disconnected");
  assert.deepEqual(
    JSON.parse(document.getElementById("deal-details").textContent),
    vector("deal").deal,
  );
  assert.equal(
    JSON.parse(document.getElementById("deal-details").textContent).price,
    "100000000000000000000",
  );
  assert.equal(document.getElementById("laps").textContent, "0");
  for (const id of ["earnings", "receipts"])
    assert.equal(
      document.getElementById(id).textContent,
      "Unavailable — no chain record read",
    );
  assert.notEqual(
    document.getElementById("earnings").textContent,
    vector("deal").deal.price,
  );
  // Rendering a received deal does not send an unvalidated acknowledgement.
  assert.deepEqual(
    env.received.map((frame) => frame.type),
    ["hello"],
  );
}

async function status_renderer_displays_deal_live_and_host_error_vectors(t) {
  const env = await environment(t);
  const { document } = await env.page();
  for (const name of ["offer", "deal", "deal_live", "error"]) {
    const fixture = fixtures.vectors.find((entry) => entry.name === name);
    renderStatus(
      document,
      decodeSignalFrame(fixture.json),
      fixtures.key.peer_key_hex,
    );
  }
  assert.equal(document.getElementById("deal").textContent, "07".repeat(32));
  assert.equal(
    document.getElementById("connection").textContent,
    "Waiting for committed deal",
  );
  assert.equal(document.getElementById("error").textContent, "degraded");
  assert.equal(
    document.getElementById("earnings").textContent,
    "Unavailable — no chain record read",
  );
}

async function host_error_code_is_rendered_and_socket_is_closed(t) {
  const env = await environment(t);
  const { document, dom, page } = await env.page();
  submit(document, dom.window);
  await eventually(
    () =>
      document.getElementById("connection").textContent ===
      "Joined room — awaiting deal",
  );
  const closed = once(env.connections[0].socket, "close");
  env.connections[0].send(vector("error"));
  await closed;
  assert.equal(document.getElementById("error").textContent, "degraded");
  assert.equal(document.getElementById("leave").disabled, true);
  page.showError(new Error("<img src=x onerror=alert(1)>"));
  assert.equal(document.getElementById("error").children.length, 0);
  assert.equal(
    document.getElementById("error").textContent,
    "<img src=x onerror=alert(1)>",
  );
}

async function pagehide_closes_the_real_socket_once_without_inventing_bye(t) {
  const env = await environment(t);
  const { document, dom } = await env.page();
  submit(document, dom.window);
  await eventually(
    () =>
      document.getElementById("connection").textContent ===
      "Joined room — awaiting deal",
  );
  const socket = env.connections[0].socket;
  let closes = 0;
  socket.on("close", () => closes++);
  const closed = once(socket, "close");
  assert.doesNotMatch(
    PeerPage.prototype.start.toString(),
    /["'](?:beforeunload|unload)["']/,
  );
  for (const event of ["beforeunload", "unload"])
    dom.window.dispatchEvent(new dom.window.Event(event));
  assert.equal(document.getElementById("leave").disabled, false);
  assert.equal(socket.readyState, "open");
  dom.window.dispatchEvent(new dom.window.PageTransitionEvent("pagehide"));
  await closed;
  dom.window.dispatchEvent(new dom.window.PageTransitionEvent("pagehide"));
  assert.equal(closes, 1);
  assert.deepEqual(
    env.received.map((frame) => frame.type),
    ["hello"],
  );
  assert.equal(document.getElementById("connection").textContent, "Left room");
  assert.equal(document.getElementById("leave").disabled, true);
  assert.equal(document.getElementById("join").disabled, false);
}

async function persisted_pageshow_requires_explicit_rejoin_with_the_stored_identity(t) {
  const env = await environment(t);
  const { document, dom, page } = await env.page();
  const saved = await readFile(env.path);
  const measured = JSON.parse(document.getElementById("manifest").textContent);
  const restored = new dom.window.PageTransitionEvent("pageshow", {
    persisted: true,
  });
  dom.window.dispatchEvent(restored);
  assert.equal(env.received.length, 0);
  await page.join();
  const closed = once(env.connections[0].socket, "close");
  dom.window.dispatchEvent(
    new dom.window.PageTransitionEvent("pagehide", { persisted: true }),
  );
  await closed;
  dom.window.dispatchEvent(new dom.window.PageTransitionEvent("pageshow"));
  assert.equal(env.received.length, 1);
  assert.equal(document.getElementById("join").disabled, false);
  dom.window.dispatchEvent(restored);
  await delay(10);
  assert.equal(env.received.length, 1);
  assert.equal(document.getElementById("leave").disabled, true);
  await page.join();
  await eventually(
    () =>
      env.received.length === 2 &&
      document.getElementById("connection").textContent ===
        "Joined room — awaiting deal",
  );
  const hello = env.received[1];
  assert.equal(hello.type, "hello");
  assert.equal(signalHex(hello.room_id), roomId);
  assert.equal(signalHex(hello.peer_key), fixtures.key.peer_key_hex);
  assert.equal(Buffer.from(hello.manifest).toString("hex"), measured.bytes);
  const key = createPublicKey({
    key: Buffer.concat([
      Buffer.from("302a300506032b6570032100", "hex"),
      Buffer.from(fixtures.key.peer_key_hex, "hex"),
    ]),
    format: "der",
    type: "spki",
  });
  assert.ok(
    verify(
      null,
      hostHelloBytes(hello.room_id, hello.nonce),
      key,
      Buffer.from(hello.signature),
    ),
  );
  assert.deepEqual(await readFile(env.path), saved);
  assert.equal(document.getElementById("error").textContent, "");
  dom.window.dispatchEvent(restored);
  assert.equal(env.connections.length, 2);
  page.leave();
  dom.window.dispatchEvent(restored);
  assert.equal(env.connections.length, 2);
  assert.equal(document.getElementById("leave").disabled, true);
}

async function failed_measurement_cannot_reuse_a_stale_manifest(t) {
  const env = await environment(t);
  const { document, dom, page } = await env.page();
  document.getElementById("manifest-v1").value = "bad";
  document
    .getElementById("manifest-v1")
    .dispatchEvent(new dom.window.Event("input"));
  assert.equal(document.getElementById("join").disabled, true);
  await page.measure();
  assert.match(document.getElementById("manifest-v1-error").textContent, /hexadecimal bytes/);
  assert.equal(document.getElementById("manifest").dataset.valueReady, "false");
  await assert.rejects(page.join(), /manifest/i);
  document.getElementById("manifest-v1").value = manifestV1;
  document.getElementById("probe-url").value = "bad";
  await assert.rejects(page.measure(), /URL/);
  assert.equal(document.getElementById("manifest").dataset.valueReady, "false");
  await assert.rejects(page.join(), /Measure this device/);
  assert.equal(env.received.length, 0);
}

async function static_server_serves_modules_probe_and_rejects_private_paths(t) {
  const { origin } = await environment(t);
  const index = await fetch(`${origin}/`);
  assert.equal(index.status, 200);
  assert.match(index.headers.get("content-type"), /text\/html/);
  assert.equal(await index.text(), html);
  const module = await fetch(`${origin}/src/page.mjs`);
  assert.equal(module.status, 200);
  assert.match(module.headers.get("content-type"), /text\/javascript/);
  assert.equal(module.headers.get("cross-origin-opener-policy"), "same-origin");
  assert.equal(
    module.headers.get("cross-origin-embedder-policy"),
    "require-corp",
  );
  const font = await fetch(`${origin}/fonts/Inter-latin.woff2`);
  assert.equal(index.headers.get("cache-control"), "no-store");
  assert.equal(module.headers.get("cache-control"), "no-store");
  assert.equal(font.headers.get("cache-control"), "public, max-age=2592000");
  assert.equal(font.status, 200);
  assert.equal(font.headers.get("content-type"), "font/woff2");
  const bytes = Buffer.from(await font.arrayBuffer());
  assert.equal(bytes.toString("ascii", 0, 4), "wOF2");
  assert.deepEqual(
    bytes,
    await readFile(new URL("../fonts/Inter-latin.woff2", import.meta.url)),
  );
  const head = await fetch(`${origin}/fonts/Inter-latin.woff2`, {
    method: "HEAD",
  });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("content-type"), "font/woff2");
  assert.equal(head.headers.get("cache-control"), "public, max-age=2592000");
  assert.equal(head.headers.get("content-length"), String(bytes.length));
  assert.match(
    await readFile(new URL("../fonts/OFL.txt", import.meta.url), "utf8"),
    /SIL OPEN FONT LICENSE/i,
  );
  const probe = await fetch(`${origin}/probe`);
  assert.equal(probe.headers.get("content-length"), "1048576");
  assert.equal((await probe.arrayBuffer()).byteLength, 1048576);
  assert.equal(
    (await fetch(`${origin}/src/page.mjs`, { method: "HEAD" })).status,
    200,
  );
  assert.equal(
    (await fetch(`${origin}/probe`, { method: "HEAD" })).headers.get(
      "content-length",
    ),
    "1048576",
  );
  for (const path of [
    "/fonts/OFL.txt",
    "/fonts/other.woff2",
    "/package.json",
    "/test/page.test.mjs",
    "/src/%2e%2e%2fpackage.json",
    "/src/%2e%2e%2f%2e%2e%2fpackage.json",
    "/src/missing.mjs",
  ])
    assert.ok([403, 404].includes((await fetch(`${origin}${path}`)).status));
  assert.equal((await fetch(`${origin}/src/%GG`)).status, 400);
  assert.equal((await fetch(`${origin}/`, { method: "POST" })).status, 405);
}

test(join_flow_sends_hello_with_the_stored_key_after_page_restart);
test(status_panel_renders_host_offer_deal_and_unavailable_earnings);
test(status_renderer_displays_deal_live_and_host_error_vectors);
test(host_error_code_is_rendered_and_socket_is_closed);
test(failed_measurement_cannot_reuse_a_stale_manifest);
test(pagehide_closes_the_real_socket_once_without_inventing_bye);
test(persisted_pageshow_requires_explicit_rejoin_with_the_stored_identity);
test(static_server_serves_modules_probe_and_rejects_private_paths);

const brandRoles = {
  canvas: "canvas",
  "surface-1": "surface",
  "surface-2": "raised",
  "surface-3": "hairline",
  "surface-hover": "raised",
  "surface-active": "accentSoft",
  text: "textPrimary",
  "text-muted": "textSecondary",
  "text-faint": "textMuted",
  "text-disabled": "textMuted",
  "control-edge": "borderStrong",
  accent: "accent",
  "accent-hover": "accent",
  "accent-active": "accent",
  "on-accent": "onAccent",
  "accent-soft": "accentSoft",
  danger: "negative",
  "danger-soft": "negativeSoft",
  warning: "warning",
  "warning-soft": "warningSoft",
  focus: "accent",
};

const colorLiteral =
  /#[a-f0-9]{3,8}\b|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^)]*\)/gi;

function normalizeColor(value) {
  return value.replace(/\s/g, "").toLowerCase();
}

async function page_declares_the_brand_roles_for_both_schemes() {
  const dom = new JSDOM(html);
  try {
    const palette = await readFile(
      new URL(
        "../../explorer/toolkit/theme/foundations/palette.ts",
        import.meta.url,
      ),
      "utf8",
    );
    let style = dom.window.document.querySelector("style").textContent;
    assert.match(
      style,
      /^\s*\/\* Brand roles: apps\/explorer\/toolkit\/theme\/foundations\/palette\.ts \*\//,
    );
    const paletteColors = new Set(
      [...palette.matchAll(colorLiteral)].map(([value]) => normalizeColor(value)),
    );
    for (const [value] of style.matchAll(colorLiteral))
      assert.ok(
        paletteColors.has(normalizeColor(value)),
        `Palette colour: ${value}`,
      );
    const systemColors = new Set([
      "transparent",
      "currentcolor",
      "inherit",
      "initial",
      "unset",
      "revert",
      "revert-layer",
      "canvas",
      "buttontext",
      "canvastext",
      "linktext",
      "highlighttext",
      "highlight",
    ]);
    const probe = dom.window.document.createElement("span").style;
    for (const [, declaration] of style.matchAll(/[-\w]+:\s*([^;{}]+);/g)) {
      const keywords = declaration
        .replace(/var\([^)]*\)|"[^"]*"|'[^']*'/g, "")
        .match(/\b[a-z][a-z-]*\b/gi) ?? [];
      for (const keyword of keywords) {
        probe.color = "";
        probe.color = keyword;
        if (probe.color)
          assert.ok(
            systemColors.has(keyword.toLowerCase()),
            `Palette colours or system colour keywords: ${keyword}`,
          );
      }
    }
    for (const [role, paletteRole] of Object.entries(brandRoles)) {
      for (const scheme of ["dark", "light"]) {
        const sourceRoles = palette.match(
          new RegExp(
            `const ${scheme.toUpperCase()}_ROLES = \\{([\\s\\S]*?)\\n\\};`,
          ),
        );
        assert.ok(sourceRoles, `${scheme} palette`);
        const declaration = new RegExp(
          `--sl-${role}-${scheme}:\\s*(#[a-f0-9]+|rgba?\\([^)]*\\));`,
          "i",
        );
        const source = sourceRoles[1].match(
          new RegExp(`\\b${paletteRole}:\\s*['"]([^'"]+)['"]`),
        );
        const local = style.match(declaration);
        assert.ok(source, `${role} ${scheme} source`);
        assert.ok(local, `${role} ${scheme} declaration`);
        assert.equal(
          normalizeColor(local[1]),
          normalizeColor(source[1]),
          `${role} ${scheme} value`,
        );
        style = style.replace(declaration, "");
      }
      assert.match(
        style,
        new RegExp(`--sl-${role}: var\\(--sl-${role}-dark\\);`),
      );
      assert.match(
        style,
        new RegExp(`--sl-${role}: var\\(--sl-${role}-light\\);`),
      );
    }
    assert.equal(
      dom.window.document.querySelector('meta[name="color-scheme"]').content,
      "light dark",
    );
    assert.match(style, /color-scheme: light dark/);
    assert.match(style, /@media \(prefers-color-scheme: light\)/);
    assert.doesNotMatch(style, /#[a-f0-9]{3,8}\b/i);
    assert.doesNotMatch(
      style,
      /(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^)]*\)/i,
    );
    assert.doesNotMatch(style, /box-shadow|--shadow|clamp\(/i);
  } finally {
    dom.window.close();
  }
}

async function page_names_the_families_and_radii_of_the_explorer() {
  const [typography, borders, documentSource] = await Promise.all([
    readFile(
      new URL(
        "../../explorer/toolkit/theme/foundations/typography.ts",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(
      new URL(
        "../../explorer/toolkit/theme/foundations/borders.ts",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(
      new URL("../../explorer/pages/_document.tsx", import.meta.url),
      "utf8",
    ),
  ]);
  const dom = new JSDOM(html);
  try {
    const document = dom.window.document;
    const style = document.querySelector("style").textContent;
    const body = typography.match(/BODY_TYPEFACE\s*=.*?\?\?\s*'([^']+)'/);
    const mono = typography.match(/MONO_TYPEFACE\s*=\s*'([^']+)'/);
    assert.ok(body);
    assert.ok(mono);
    const sansStack = style.match(/--font-sans:\s*([^;]+);/);
    const monoStack = style.match(/--font-mono:\s*([^;]+);/);
    assert.ok(sansStack);
    assert.ok(monoStack);
    const normalize = (value) => value.replace(/\s+/g, " ").trim();
    assert.ok(normalize(sansStack[1]).startsWith(`${body[1]},`));
    assert.equal(normalize(monoStack[1]), mono[1]);
    const fallback = documentSource.match(/@font-face\s*\{([^}]+)\}/);
    const localFallback = style.match(/@font-face\s*\{([^}]+)\}/);
    assert.ok(fallback);
    assert.ok(localFallback);
    assert.equal(normalize(localFallback[1]), normalize(fallback[1]));
    assert.match(
      documentSource,
      /href="\/explorer\/static\/fonts\/Inter-latin\.woff2"/,
    );
    assert.equal(document.querySelector("base[href]"), null);
    const preload = document.querySelector(
      'link[rel="preload"][as="font"][type="font/woff2"][crossorigin]',
    );
    assert.equal(preload?.getAttribute("href"), "/fonts/Inter-latin.woff2");
    assert.equal(
      document.querySelectorAll(
        'link[as="font"], link[as="style"], link[rel~="stylesheet"]',
      ).length,
      1,
    );
    assert.match(
      style,
      /@font-face\s*\{[^}]*font-family:\s*Inter;[^}]*src:\s*url\("\/fonts\/Inter-latin\.woff2"\) format\("woff2"\);/,
    );
    const css = [...document.querySelectorAll("style, [style]")]
      .map((node) => node.getAttribute("style") ?? node.textContent)
      .join("\n");
    assert.doesNotMatch(css, /@import|\/\//i);
    assert.deepEqual(css.match(/url\([^)]*\)/gi), [
      'url("/fonts/Inter-latin.woff2")',
    ]);
    for (const [local, source] of [
      ["control", "control"],
      ["panel", "card"],
      ["badge", "pill"],
    ]) {
      const radius = borders.match(
        new RegExp(`\\b${source}: \\{ value: '([^']+)' \\}`),
      );
      assert.ok(radius, source);
      assert.match(style, new RegExp(`--radius-${local}: ${radius[1]};`));
    }
    assert.match(
      style,
      /button\s*\{[^}]*border-radius: var\(--radius-control\)/,
    );
    assert.match(
      style,
      /input,\s*textarea\s*\{[^}]*border-radius: var\(--radius-control\)/,
    );
    assert.match(
      style,
      /section\s*\{[^}]*border-radius: var\(--radius-panel\)/,
    );
    assert.match(
      style,
      /\.step-number,\s*\.step-state\s*\{[^}]*border-radius: var\(--radius-badge\)/,
    );
    assert.doesNotMatch(style, /box-shadow|--shadow/i);
  } finally {
    dom.window.close();
  }
}

async function page_and_sources_name_no_file_of_the_launchpad() {
  const forbidden = new RegExp(
    ["apps", ["launch", "pad"].join("")].join("[/\\\\]") + "[/\\\\]",
  );
  const relative = new RegExp(
    "\\.\\.[/\\\\]" + ["launch", "pad"].join("") + "[/\\\\]",
  );
  const files = [
    new URL("../index.html", import.meta.url),
    new URL(import.meta.url),
    ...(await readdir(new URL("../src/", import.meta.url), {
      recursive: true,
      withFileTypes: true,
    }))
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name)),
  ];
  for (const file of files) {
    const source = await readFile(file, "utf8");
    assert.doesNotMatch(source, forbidden, String(file));
    assert.doesNotMatch(source, relative, String(file));
  }
}

async function empty_status_lines_take_no_room(t) {
  const env = await environment(t);
  const { document, page } = await env.page({ measure: false });
  const style = document.querySelector("style").textContent;
  const rules = [...style.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  const statuses = [
    ["connection", "status", "polite"],
    ["error", "alert", null],
    ["copy-status", "status", "polite"],
    ["validation-status", "status", null],
  ];
  for (const [id, role, live] of statuses) {
    const paragraph = document.getElementById(id);
    assert.equal(paragraph.tagName, "P");
    assert.equal(paragraph.getAttribute("role"), role);
    assert.equal(paragraph.getAttribute("aria-live"), live);
    const markup = html.match(
      new RegExp(`<p\\b[^>]*\\bid="${id}"[^>]*>([^<]*)</p>`),
    );
    assert.ok(markup, id);
    if (id === "connection") assert.equal(markup[1], "Starting…");
    else assert.equal(markup[1], "", `${id} has no whitespace text node`);
    const matching = rules.filter(([, selectors]) =>
      selectors
        .split(",")
        .some((selector) => selector.trim() === `#${id}:empty`),
    );
    assert.equal(matching.length, 1, `${id} empty rule`);
    const body = matching[0][2];
    assert.match(body, /(?:^|;)\s*margin:\s*0\s*;/);
    assert.match(body, /(?:^|;)\s*min-block-size:\s*0\s*;/);
    for (const [, selectors, declarations] of rules) {
      const sizes = [
        ...declarations.matchAll(/\bmin-(?:block-size|height):\s*([^;]+);/g),
      ];
      if (sizes.length && paragraph.matches(selectors.trim())) {
        for (const [, value] of sizes) {
          assert.ok(
            selectors.includes(`#${id}:empty`),
            `${id} has no reserved height`,
          );
          assert.equal(value.trim(), "0");
        }
      }
    }
    paragraph.textContent = "";
    assert.ok(paragraph.matches(":empty"), `${id} empty state`);
    paragraph.textContent = "Message";
    assert.equal(paragraph.matches(":empty"), false, `${id} message state`);
  }
  assert.doesNotMatch(style, /--announcement-size/);
  page.showError(new Error("Host unavailable"));
  assert.equal(document.getElementById("error").textContent, "Host unavailable");
  // A DOMException carries a number as its code.
  page.showError(new DOMException("The request stopped", "AbortError"));
  assert.equal(document.getElementById("error").textContent, "The request stopped");
  page.showError(new Error(""));
  assert.ok(document.getElementById("error").matches(":empty"));
}

async function mainnet_availability_precedes_the_join_form() {
  const dom = new JSDOM(html);
  try {
    const { document } = dom.window;
    const form = document.querySelector('[data-step="join"] #join-form');
    const notice = document.getElementById("mainnet-notice");
    assert.ok(notice, "Show mainnet availability before joining");
    assert.equal(form.previousElementSibling, notice);
    assert.equal(form.getAttribute("aria-describedby"), notice.id);
    assert.equal(notice.closest("[hidden], [aria-hidden=true]"), null);
    const text = notice.textContent.trim().replace(/\s+/g, " ");
    assert.match(text, /Mainnet rooms are not open yet\./);
    assert.match(text, /You can measure your device now\./);
    const readme = await readFile(
      new URL("../README.md", import.meta.url),
      "utf8",
    );
    assert.ok(readme.replace(/\s+/g, " ").includes(text));
  } finally {
    dom.window.close();
  }
}

function validation_status_lies_inside_the_join_step() {
  const dom = new JSDOM(html);
  try {
    const document = dom.window.document;
    const join = document.querySelector('section[data-step="join"]');
    const status = document.getElementById("validation-status");
    assert.equal(join.lastElementChild, status);
    assert.equal(status.parentElement, join);
    const children = [...document.querySelector("main").children];
    const first = children.findIndex((child) => child.matches("section"));
    assert.deepEqual(
      children.slice(first).map((child) => child.tagName),
      ["SECTION", "SECTION", "SECTION"],
    );
    assert.equal(document.querySelectorAll("main > section + p").length, 0);
  } finally {
    dom.window.close();
  }
}

function page_draws_the_brand_header_and_three_steps_in_order() {
  const dom = new JSDOM(html);
  try {
    const document = dom.window.document;
    assert.equal(document.querySelectorAll("header").length, 1);
    assert.equal(
      document.querySelector("main").firstElementChild.tagName,
      "HEADER",
    );
    const mark = document.querySelector('header svg[role="img"]');
    assert.ok(mark);
    assert.equal(mark.getAttribute("aria-label"), "Paxeer X");
    assert.equal(mark.querySelector("title").textContent, "Paxeer X");
    assert.equal(mark.getAttribute("viewBox"), "0 0 32 32");
    assert.equal(mark.querySelector("rect").getAttribute("rx"), "8");
    assert.deepEqual(
      [...mark.querySelectorAll("path")].map((path) => path.getAttribute("d")),
      ["M10.5 10.5 L21.5 21.5", "M21.5 10.5 L10.5 21.5"],
    );
    assert.equal(document.querySelectorAll("h1").length, 1);
    assert.equal(
      document.querySelector("header h1").textContent,
      "Inference peer",
    );
    const steps = [...document.querySelectorAll("[data-step]")];
    assert.deepEqual(
      steps.map((step) => step.dataset.step),
      ["measure", "join", "work"],
    );
    steps.forEach((step, index) => {
      assert.ok(step.matches("section"));
      assert.equal(
        step.querySelector(".step-number").textContent,
        String(index + 1),
      );
      assert.ok(step.querySelector("h2").textContent.trim());
      assert.equal(
        step.getAttribute("aria-labelledby"),
        step.querySelector("h2").id,
      );
      assert.equal(step.dataset.stepState, "waiting");
      assert.equal(
        step.querySelector("[data-step-badge]").textContent,
        "Waiting",
      );
    });
    const buttons = [...document.querySelectorAll("button[data-copy]")];
    assert.deepEqual(
      buttons.map((button) => button.dataset.copy),
      ["peer-key", "manifest", "offer", "deal-details"],
    );
    for (const button of buttons) {
      assert.equal(button.textContent, "Copy");
      assert.equal(button.type, "button");
      assert.match(
        button.getAttribute("aria-label"),
        /^Copy (peer key|measured manifest|host offer|host deal)$/,
      );
      assert.ok(document.getElementById(button.dataset.copy));
      assert.equal(button.disabled, true);
    }
    assert.equal(
      document.getElementById("copy-status").getAttribute("role"),
      "status",
    );
  } finally {
    dom.window.close();
  }
}

function assertStepStates(document, expected) {
  const steps = [...document.querySelectorAll("[data-step]")];
  assert.deepEqual(
    steps.map((step) => step.dataset.stepState),
    expected,
  );
  assert.deepEqual(
    steps.map((step) => step.querySelector("[data-step-badge]").textContent),
    expected.map((state, i) => i === 1 && state === "open"
      ? "Next" : state[0].toUpperCase() + state.slice(1)),
  );
}

async function step_states_follow_identity_manifest_and_room(t) {
  const env = await environment(t);
  const { page, document } = await env.page({
    measure: false,
    onStarting({ document }) {
      assertStepStates(document, ["waiting", "waiting", "waiting"]);
      assert.equal(
        document.getElementById("peer-key").textContent,
        "Opening identity…",
      );
    },
  });
  assertStepStates(document, ["open", "waiting", "waiting"]);
  const measuring = page.measure();
  assertStepStates(document, ["open", "waiting", "waiting"]);
  await measuring;
  assertStepStates(document, ["done", "open", "waiting"]);
  await page.join();
  assertStepStates(document, ["done", "done", "open"]);
  const closed = once(env.connections[0].socket, "close");
  page.leave();
  assertStepStates(document, ["done", "open", "waiting"]);
  await closed;
  document.getElementById("manifest-v1").value = "bad";
  await page.measure();
  assertStepStates(document, ["done", "open", "waiting"]);
  assert.equal(document.getElementById("join").disabled, true);
}

async function copy_control_writes_a_raw_value_and_announces_it(t) {
  const env = await environment(t);
  const { page, dom, document } = await env.page({ measure: false });
  const writes = [];
  Object.defineProperty(dom.window.navigator, "clipboard", {
    configurable: true,
    value: {
      async writeText(value) {
        writes.push(value);
      },
    },
  });
  async function copy(id, name) {
    const button = document.querySelector(`button[data-copy="${id}"]`);
    assert.equal(button.disabled, false);
    const value = document.getElementById(id).textContent;
    const count = writes.length;
    button.click();
    await eventually(
      () =>
        document.getElementById("copy-status").textContent ===
        `${name} copied.`,
    );
    assert.equal(writes.length, count + 1);
    assert.equal(writes.at(-1), value);
    assert.equal(document.getElementById(id).textContent, value);
  }
  await copy("peer-key", "Peer key");
  assert.equal(document.querySelector('[data-copy="manifest"]').disabled, true);
  const measuring = page.measure();
  assert.equal(document.querySelector('[data-copy="manifest"]').disabled, true);
  await measuring;
  await copy("manifest", "Measured manifest");
  assert.equal(document.querySelector('[data-copy="offer"]').disabled, true);
  assert.equal(
    document.querySelector('[data-copy="deal-details"]').disabled,
    true,
  );
  await page.join();
  await copy("offer", "Host offer");
  env.connections[0].send(vector("deal"));
  await eventually(
    () => !document.querySelector('[data-copy="deal-details"]').disabled,
  );
  await copy("deal-details", "Host deal");
  page.leave();
  document.getElementById("region").value = "";
  document
    .getElementById("region")
    .dispatchEvent(new dom.window.Event("input"));
  assert.equal(document.querySelector('[data-copy="manifest"]').disabled, true);
  const count = writes.length;
  document.querySelector('[data-copy="manifest"]').click();
  assert.equal(writes.length, count);
  page.dispose();
  document
    .querySelector('[data-copy="peer-key"]')
    .dispatchEvent(new dom.window.Event("click"));
  await delay(0);
  assert.equal(writes.length, count);
}

async function copy_control_is_disabled_for_a_waiting_text_and_outlives_a_refusal(
  t,
) {
  const env = await environment(t);
  const errors = [];
  const { dom, document, page } = await env.page({
    measure: false,
    onStarting({ dom, document }) {
      for (const button of document.querySelectorAll("button[data-copy]"))
        assert.equal(button.disabled, true);
      dom.window.addEventListener("error", (event) => errors.push(event.error));
      dom.window.addEventListener("unhandledrejection", (event) =>
        errors.push(event.reason),
      );
    },
  });
  const button = document.querySelector('[data-copy="peer-key"]');
  const value = document.getElementById("peer-key").textContent;
  let refusedValue;
  Object.defineProperty(dom.window.navigator, "clipboard", {
    configurable: true,
    value: {
      async writeText(text) {
        refusedValue = text;
        throw new Error("Clipboard write refused");
      },
    },
  });
  for (const available of [true, false]) {
    if (!available) delete dom.window.navigator.clipboard;
    document.getElementById("copy-status").textContent = "";
    assert.doesNotThrow(() => button.click());
    await eventually(
      () =>
        document.getElementById("copy-status").textContent ===
        "Peer key was not copied. Select and copy the value.",
    );
    assert.equal(document.getElementById("peer-key").textContent, value);
    assert.equal(button.disabled, false);
    await delay(0);
    assert.deepEqual(errors, []);
    assert.equal(document.getElementById("error").textContent, "");
  }
  assert.equal(refusedValue, value);
  await page.measure();
  assertStepStates(document, ["done", "open", "waiting"]);
  assert.deepEqual(errors, []);
}

test(page_declares_the_brand_roles_for_both_schemes);
test(page_names_the_families_and_radii_of_the_explorer);
test(page_and_sources_name_no_file_of_the_launchpad);
test(empty_status_lines_take_no_room);
test(mainnet_availability_precedes_the_join_form);
test(validation_status_lies_inside_the_join_step);
test(page_draws_the_brand_header_and_three_steps_in_order);
test(step_states_follow_identity_manifest_and_room);
test(copy_control_writes_a_raw_value_and_announces_it);
test(copy_control_is_disabled_for_a_waiting_text_and_outlives_a_refusal);
