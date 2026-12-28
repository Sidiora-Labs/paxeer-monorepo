import assert from "node:assert/strict";
import { sign } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { JSDOM } from "jsdom";
import { dealDigest, decodeActivation, encodeActivation } from "../src/deal.mjs";
import { PeerIdentity } from "../src/identity.mjs";
import { LapTracker, lapCountersignDigest, lapSigningDigest } from "../src/laps.mjs";
import { PeerPage } from "../src/page.mjs";
import { signalHex as hex } from "../src/signal.mjs";
import { ScriptedRuntime } from "../tests/scripted_model.mjs";
import { fixedIdentity, manifest, RoomHost, roomId } from "./host-signal.mjs";
import { hash, host, id, market, marketFixture, offerFor } from "./market-fixture.mjs";

// Some WebKit versions cannot iterate a response body.
delete ReadableStream.prototype[Symbol.asyncIterator];
delete ReadableStream.prototype.values;

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");

async function until(done, reason) {
  const end = Date.now() + 3000;
  while (!done()) {
    if (Date.now() >= end) assert.fail(reason());
    await delay(5);
  }
}

async function setup(t, { missingGPU = false } = {}) {
  const dom = new JSDOM(html, { url: "https://peer.example/" });
  const { document, navigator } = dom.window;
  const node = (id) => document.getElementById(id);
  const identity = await fixedIdentity();
  t.mock.method(PeerIdentity, "open", async () => identity);
  const signatures = t.mock.method(identity, "sign");
  const loss = Promise.withResolvers();
  const device = { destroy: t.mock.fn(), lost: loss.promise };
  const requestDevice = t.mock.fn(async () => device);
  const gpu = {
    async requestAdapter() {
      return {
        features: new Set(["shader-f16"]),
        limits: { maxBufferSize: 1 << 28, maxStorageBufferBindingSize: 1 << 27 },
        requestDevice,
      };
    },
  };
  Object.defineProperties(navigator, {
    deviceMemory: { value: 8 },
    gpu: { value: missingGPU ? undefined : gpu },
  });
  const saved = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  Object.defineProperty(globalThis, "navigator", { value: navigator, configurable: true });
  t.after(() => Object.defineProperty(globalThis, "navigator", saved));
  const runtime = new ScriptedRuntime();
  let fixture, channel;
  const page = new PeerPage(document, {
    createRuntime({ device: actual }) {
      assert.equal(actual, device);
      return runtime;
    },
    async createMesh(signal, { mode }) {
      assert.equal(mode, "browser");
      assert.equal(signal.identity.peerKey, identity.peerKey);
      return fixture.mesh;
    },
  });
  t.after(() => {
    page.dispose();
    dom.window.close();
  });
  await page.start();
  const v1 = Buffer.from(manifest.subarray(0, -13));
  v1.writeUInt16BE(1);
  v1.set(market, 2);
  node("manifest-v1").value = v1.toString("hex");
  node("region").value = "US";
  const probe = t.mock.method(globalThis, "fetch", async () =>
    new Response(new Uint8Array(65536), { headers: { "content-length": "65536" } }));
  const measured = await page.measure();
  probe.mock.restore();
  assert.equal(measured.at(-1), 0);
  fixture = await marketFixture(t, identity, measured);
  const closeMesh = t.mock.method(fixture.mesh, "close");
  const socket = new RoomHost();
  node("host").value = await socket.listen(t, (connection, frame) => {
    if (frame.type !== "hello") return;
    channel = connection;
    connection.send(offerFor(fixture.deal));
  });
  node("room").value = roomId;
  // Also run on the signalling-only page, before these fields exist.
  for (const [key, path] of [
    ["rpc", "node"], ["consensus", "consensus"], ["model-manifest-url", "manifest.json"],
  ]) {
    if (node(key)) node(key).value = "https://peer.example/" + path;
  }
  const error = () => node("error").textContent;
  const propose = () => channel.send({ type: "deal", deal: fixture.deal });
  const has = (type) => channel.frames.some((frame) => frame.type === type);
  const acknowledge = async () => {
    propose();
    await until(() => has("deal_ack") || error(), () => "Missing page deal_ack");
    assert.equal(error(), "");
    assert.deepEqual(runtime.models[0].layers.map((layer) => layer.index), [0, 1]);
  };
  const commit = (record) => {
    fixture.ledger.recorded = record;
    fixture.ledger.height++;
    channel.send({ type: "deal_live", deal_id: fixture.deal.deal_id });
  };
  const activate = async () => {
    await acknowledge();
    commit(fixture.deal);
    await until(() => node("connection").textContent === "Serving layers" || error(),
      () => "Page did not reach committed deal");
    assert.equal(error(), "");
    const digest = await dealDigest(fixture.deal);
    const values = Float32Array.of(1, 2, 3, 4);
    const payload = encodeActivation({ requestId: "one", digest, position: 0, layer: 0, values });
    fixture.mesh.dispatchEvent(new CustomEvent("frame", { detail: {
      peerKey: hex(host), frame: { roomId, kind: "activation", payload },
    } }));
    await until(() => fixture.output.length || error(), () => "No forwarded activation");
    assert.equal(error(), "");
    const output = decodeActivation(fixture.output[0]);
    assert.equal(output.layer, 2);
    assert.equal(output.requestId, "one");
    assert.notDeepEqual(output.values, values);
    const receipt = {
      deal_id: fixture.deal.deal_id, lap_index: 0, prompt_tokens: 0, generated_tokens: 1,
      cumulative_tokens: 1, layer_range_digests: [[...hash(fixture.output[0])], id(22)],
      peer_countersignatures: 0, host_signature: Array(64).fill(1),
    };
    receipt.host_signature = [...sign(null, await lapSigningDigest(receipt), fixture.meter.privateKey)];
    return { receipt, host_meter_key: fixture.meterKey, deal_digest: [...digest],
      deadline_ms: Date.now() + 30000 };
  };
  return { ...fixture, page, node, error, signatures, identity, socket, device,
    requestDevice, closeMesh, runtime, loss, window: dom.window, activate, propose,
    has, acknowledge, commit, get channel() { return channel; } };
}

for (const nodeOnly of [true, false]) {
  test("browser page serves layers and signs a lap " + (nodeOnly ? "with one node" : "with consensus"), async (t) => {
    const p = await setup(t);
    if (nodeOnly) p.node("consensus").value = "";
    await p.page.join();
    const lap = await p.activate();
    p.channel.send({ type: "lap_receipt", lap });
    await until(() => p.has("lap_countersign"), () => p.error() || "Missing lap signature");
    assert.equal(p.node("consensus").required, false);
    assert.equal(p.ledger.reads.includes("abci_query"), !nodeOnly);
    assert.equal(p.ledger.reads.filter((m) => m === "px_getInferenceMarketAt").length, nodeOnly ? 2 : 0);
    const ack = p.channel.frames.at(-1);
    const digest = await lapCountersignDigest(lap);
    assert.deepEqual(ack.digest, [...digest]);
    const key = await crypto.subtle.importKey("raw", Buffer.from(p.identity.peerKey, "hex"),
      "Ed25519", false, ["verify"]);
    assert.ok(await crypto.subtle.verify("Ed25519", key, Uint8Array.from(ack.signature), digest));
    assert.equal(p.node("layers").textContent, "[0, 2)");
    assert.equal(p.node("laps").textContent, "1");
    for (const key of ["receipts", "earnings"]) assert.match(p.node(key).textContent, /^Unavailable/);
    p.channel.send({ type: "lap_receipt", lap });
    await until(() => p.channel.frames.filter((f) => f.type === "lap_countersign").length === 2,
      () => "Missing replay response");
    assert.equal(p.node("laps").textContent, "1");
    assert.equal(p.requestDevice.mock.callCount(), 1);
  });
}

test("browser page refuses a bid price different from the book", async (t) => {
  const p = await setup(t);
  await p.page.join();
  p.deal.price = String(BigInt(p.deal.price) + 1n);
  p.propose();
  await until(p.error, () => "Missing proposal refusal");
  assert.match(p.error(), /price/i);
  assert.ok(p.ledger.reads.includes("abci_query"));
  assert.equal(p.has("deal_ack"), false);
  assert.equal(p.runtime.models.length, 0);
  assert.equal(p.device.destroy.mock.callCount(), 1);
});

test("browser page refuses a different final record", async (t) => {
  const p = await setup(t);
  await p.page.join();
  await p.acknowledge();
  const changed = structuredClone(p.deal);
  changed.plan.layers[1].first_layer = 3;
  p.commit(changed);
  await until(p.error, () => "Missing finality refusal");
  assert.match(p.error(), /committed deal/i);
  assert.equal(p.has("lap_countersign"), false);
  assert.equal(p.closeMesh.mock.callCount(), 1);
});

for (const stop of ["leave", "pagehide", "device loss"]) {
  test("browser page cancels an in-flight lap on " + stop, async (t) => {
    const p = await setup(t);
    await p.page.join();
    const lap = await p.activate();
    const gate = Promise.withResolvers();
    const sign = LapTracker.prototype.countersign;
    let pending;
    t.mock.method(LapTracker.prototype, "countersign", function (frame) {
      pending = gate.promise.then(() => sign.call(this, frame));
      return pending;
    });
    const before = p.signatures.mock.callCount();
    p.channel.send({ type: "lap_receipt", lap });
    await until(() => pending, () => p.error() || "No lap in flight");
    if (stop === "leave") p.page.leave();
    if (stop === "pagehide") p.window.dispatchEvent(new p.window.PageTransitionEvent("pagehide"));
    if (stop === "device loss") p.loss.resolve({ reason: "unknown" });
    await until(() => p.node("leave").disabled, () => "Did not stop");
    gate.resolve();
    await pending.catch(() => {});
    await until(() => p.socket.connections.size === 0, () => "Socket still connected");
    assert.equal(p.signatures.mock.callCount(), before);
    assert.equal(p.has("lap_countersign"), false);
    assert.equal(p.device.destroy.mock.callCount(), 1);
    assert.equal(p.closeMesh.mock.callCount(), 1);
    assert.equal(p.runtime.models[0].liveCaches.size, 0);
    if (stop === "device loss") assert.match(p.error(), /WebGPU/i);
  });
}

test("browser page cannot join without WebGPU", async (t) => {
  const p = await setup(t, { missingGPU: true });
  await assert.rejects(p.page.join(), /WebGPU/);
  assert.equal(p.node("join").disabled, true);
  assert.equal(p.signatures.mock.callCount(), 0);
  assert.equal(p.channel, undefined);
});

test("a missing adapter replaces Checking and keeps joining disabled", async (t) => {
  const dom = new JSDOM(html, { url: "https://peer.example/" });
  t.mock.method(PeerIdentity, "open", fixedIdentity);
  Object.defineProperty(dom.window.navigator, "gpu", {
    value: { async requestAdapter() { return null; } },
  });
  const page = new PeerPage(dom.window.document);
  t.after(() => { page.dispose(); dom.window.close(); });
  await page.start();
  assert.match(dom.window.document.getElementById("adapter").textContent, /not told by this browser/);
  assert.equal(dom.window.document.getElementById("join").disabled, true);
});

for (const [field, label] of [["rpc", /Node RPC/], ["consensus", /Consensus RPC/]]) {
  test("invalid " + field + " URL identifies the correct field before opening WebGPU", async (t) => {
    const p = await setup(t);
    for (const input of ["http://peer.example/", "bad"]) {
      p.node(field).value = input;
      await assert.rejects(p.page.join(), label);
    }
    assert.equal(p.requestDevice.mock.callCount(), 0);
    assert.equal(p.channel, undefined);
  });
}

test("page shows each link after the route is agreed", async (t) => {
  const p = await setup(t);
  p.mesh.confirmRoutes = async () => ({ incoming: "host", outgoing: "direct" });
  await p.page.join();
  await p.acknowledge();
  p.commit(p.deal);
  await until(() => p.node("connection").textContent.startsWith("Serving layers") || p.error(),
    () => "Missing route status");
  assert.equal(p.node("connection").textContent, "Serving layers · In via host · Out direct");
});
