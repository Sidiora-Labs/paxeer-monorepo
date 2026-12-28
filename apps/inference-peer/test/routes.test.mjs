import assert from "node:assert/strict";
import { sign, verify, createPublicKey } from "node:crypto";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { dealDigest, decodeActivation, encodeActivation } from "../src/deal.mjs";
import { manifestDigest, PeerIdentity } from "../src/identity.mjs";
import { createPeerSession } from "../src/join.mjs";
import { lapCountersignDigest, lapSigningDigest } from "../src/laps.mjs";
import { signalHex as hex } from "../src/signal.mjs";
import { PeerMesh } from "../src/transport.mjs";
import { decodeFrame, encodeFrame } from "../src/wire.mjs";
import { ScriptedRuntime, scriptedEmbedding } from "../tests/scripted_model.mjs";
import { fixedIdentity, manifest, RoomHost, roomId } from "./host-signal.mjs";
import { hash, host, market, marketFixture, offerFor } from "./market-fixture.mjs";

// Negotiation completes but no channel opens, as when ICE cannot find a path.
class BlockedRTC extends EventTarget {
  static attempts = [];
  constructor() {
    super();
    BlockedRTC.attempts.push(this);
  }
  createDataChannel(label, config) {
    return Object.assign(new EventTarget(), config, {
      label, readyState: "connecting", maxRetransmits: null, maxPacketLifeTime: null,
      close() { this.dispatchEvent(new Event("close")); },
    });
  }
  async createOffer() { return { type: "offer", sdp: "offer" }; }
  async createAnswer() { return { type: "answer", sdp: "answer" }; }
  async setLocalDescription(d) { this.localDescription = { toJSON: () => d }; }
  async setRemoteDescription() {}
  close() {
    this.connectionState = "closed";
    this.dispatchEvent(new Event("connectionstatechange"));
  }
}

function rtc(t, ctor) {
  const saved = globalThis.RTCPeerConnection;
  BlockedRTC.attempts = [];
  globalThis.RTCPeerConnection = ctor;
  t.after(() => { globalThis.RTCPeerConnection = saved; });
}

async function participants() {
  const key = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
  const other = new PeerIdentity(key.privateKey,
    Buffer.from(await crypto.subtle.exportKey("raw", key.publicKey)).toString("hex"));
  return [await fixedIdentity(), other].map((identity, i) => {
    const measured = Buffer.from(manifest);
    measured.set(market, 2);
    measured.fill(10 + i, 66, 98);
    return { identity, manifest: measured };
  });
}

test("two peers without a direct path finish and countersign one lap on their signed sockets", async (t) => {
  rtc(t, BlockedRTC);
  const peers = await participants();
  const { deal, ledger, source, meter, meterKey } = await marketFixture(t,
    peers[0].identity, peers[0].manifest, undefined, peers[1]);
  const digest = await dealDigest(deal);
  const server = new RoomHost();
  const channels = [], sessions = [], outputs = [];
  const binary = (index, body) => server.sendText(channels[index].socket, body, 2);
  const index = (key) => peers.findIndex((p) => p.identity.peerKey === hex(key));
  const url = new URL(await server.listen(t, (channel, frame) => {
    if (frame.type === "hello") {
      channels[index(frame.peer_key)] = channel;
      channel.send(offerFor(deal));
    } else if (frame.type === "description") {
      const to = index(frame.to);
      if (to >= 0) channels[to].send({ type: "description",
        from: channel.frames[0].peer_key, description: frame.description });
    }
  }, {
    onBinary(channel, bytes) {
      assert.equal(channel, channels[outputs.length]);
      const frame = decodeFrame(bytes);
      assert.equal(frame.kind, "activation");
      assert.equal(frame.sequence, 0);
      assert.equal(frame.roomId, roomId);
      outputs.push(frame.payload);
      if (outputs.length === 1) binary(1, bytes);
    },
  }));
  for (const peer of peers) {
    const session = createPeerSession({
      ...peer, signalURL: url, host: url, room: roomId, mode: "browser",
      nodeURL: new URL("/node", url), consensusURL: new URL("/consensus", url),
      modelURL: "https://peer.example/manifest.json",
      manifestHash: await manifestDigest(peer.manifest),
      createRuntime: () => new ScriptedRuntime(),
      createMesh: (signal, options) => PeerMesh.create(signal, { ...options, directTimeoutMs: 40 }),
    });
    sessions.push(session);
    t.after(() => session.close());
    await session.connect();
  }
  async function until(predicate, message, failing = false) {
    for (let i = 0; i < 400; i++) {
      if (!failing) for (const s of sessions) assert.equal(s.status().error, null);
      if (predicate()) return;
      await delay(5);
    }
    assert.fail(message);
  }
  const both = (type) => channels.every((c) => c.frames.some((f) => f.type === type));
  const send = (frame) => channels.forEach((c) => c.send(frame));
  send({ type: "deal", deal });
  await until(() => both("deal_ack"), "missing deal acknowledgement");
  ledger.recorded = deal;
  ledger.height++;
  send({ type: "deal_live", deal_id: deal.deal_id });
  await until(() => both("route_probe"), "no route fallback after ICE timeout");
  assert.equal(BlockedRTC.attempts.length, 2, "one neighbour per peer");
  for (const c of channels) {
    assert.deepEqual(c.frames.find((f) => f.type === "route_probe"),
      { type: "route_probe", deal_id: deal.deal_id, incoming: false, outgoing: false });
  }
  assert.ok(sessions.every((s) => s.status().state !== "ready"));
  send({ type: "route_plan", deal_id: deal.deal_id, incoming: false, outgoing: false });
  await until(() => both("route_ready"), "host never received route confirmation");
  for (const s of sessions) {
    assert.equal(s.status().state, "ready");
    assert.deepEqual(s.status().routes, { incoming: "host", outgoing: "host" });
  }
  const values = scriptedEmbedding(2);
  const requestId = "one";
  binary(0, encodeFrame({ roomId, kind: "activation", sequence: 0,
    payload: encodeActivation({ requestId, digest, layer: 0, position: 0, values }) }));
  await until(() => outputs.length === 2, "last split never returned activation");
  const result = decodeActivation(outputs[1]);
  assert.equal(result.layer, 4);
  assert.deepEqual(result.values, await source.model.runActivation(values, 0,
    source.model.createCache(requestId)));
  send({ type: "range_request", deal_id: deal.deal_id, lap_index: 0, count: 1 });
  await until(() => both("range_digest"), "missing relay-independent range digest");
  for (const [i, c] of channels.entries()) {
    const reply = c.frames.find((f) => f.type === "range_digest");
    assert.deepEqual(reply, { type: "range_digest", deal_id: deal.deal_id,
      lap_index: 0, digest: [...hash(outputs[i])] });
  }
  const receipt = {
    deal_id: deal.deal_id, lap_index: 0, prompt_tokens: 0, generated_tokens: 1,
    cumulative_tokens: 1, layer_range_digests: outputs.map((p) => [...hash(p)]),
    peer_countersignatures: 0, host_signature: Array(64).fill(1),
  };
  receipt.host_signature = [...sign(null, await lapSigningDigest(receipt), meter.privateKey)];
  const lap = { receipt, host_meter_key: meterKey, deal_digest: [...digest],
    deadline_ms: Date.now() + 10000 };
  send({ type: "lap_receipt", lap });
  await until(() => both("lap_countersign"), "missing lap signatures");
  const signed = await lapCountersignDigest(lap);
  for (const [i, c] of channels.entries()) {
    const ack = c.frames.find((f) => f.type === "lap_countersign");
    const key = createPublicKey({ format: "der", type: "spki", key: Buffer.from(
      "302a300506032b6570032100" + peers[i].identity.peerKey, "hex") });
    assert.ok(verify(null, signed, key, Buffer.from(ack.signature)));
    assert.equal(sessions[i].status().laps, "1");
  }
  send({ type: "route_plan", deal_id: deal.deal_id, incoming: false, outgoing: false });
  await until(() => sessions.every((s) => s.status().state === "closed"), "second plan accepted", true);
  for (const s of sessions) assert.match(s.status().error, /route/i);
});

class OpenRTC extends BlockedRTC {
  createDataChannel(label, config) {
    const channel = super.createDataChannel(label, config);
    channel.bufferedAmount = 0;
    channel.send = (data) => { this.sent = decodeFrame(data); };
    if (label === "activations") this.data = channel;
    queueMicrotask(() => {
      channel.readyState = "open";
      channel.dispatchEvent(new Event("open"));
    });
    return channel;
  }
}

const key = (n) => n.toString(16).padStart(2, "0").repeat(32);
const dealId = key(13);

async function beforeLive(t) {
  class AnswerRTC extends BlockedRTC {
    candidates = [];
    async setRemoteDescription(d) { this.remote = d.sdp; }
    async addIceCandidate(c) { this.candidates.push(c.candidate); }
    async createAnswer() {
      for (const label of ["control", "activations"]) {
        const channel = this.createDataChannel(label, {
          protocol: "paxeer-room-v1", ordered: label === "control",
        });
        this.dispatchEvent(Object.assign(new Event("datachannel"), { channel }));
        channel.readyState = "open";
        channel.dispatchEvent(new Event("open"));
      }
      return super.createAnswer();
    }
  }
  rtc(t, AnswerRTC);
  const answers = [], probes = [];
  const signal = Object.assign(new EventTarget(), {
    identity: { peerKey: key(6) }, roomId, state: "acknowledged",
    relay(to, { description }) { answers.push([to, description.type]); },
    probeRoutes(incoming, outgoing) { probes.push({ incoming, outgoing }); },
    confirmRoutes() {},
  });
  const mesh = await PeerMesh.create(signal, { mode: "browser", routed: true });
  t.after(() => mesh.close());
  await mesh.join({ dealId, hostPeerKey: hex(host),
    peers: [hex(host), key(1), key(2), key(6), key(3)] });
  const send = (detail) => signal.dispatchEvent(new CustomEvent("frame", { detail }));
  const deal_id = [...Buffer.from(dealId, "hex")];
  return {
    mesh, answers, probes,
    offer: (n, sdp) => send({ type: "description", from: Array(32).fill(n),
      description: { type: "offer", sdp } }),
    ice: (n, candidate) => send({ type: "candidate", from: Array(32).fill(n),
      candidate: { candidate, sdp_mid: "0", sdp_m_line_index: 0 } }),
    live() {
      signal.state = "ready";
      send({ type: "deal_live", deal_id });
    },
    direct: () => send({ type: "route_plan", deal_id, incoming: true, outgoing: true }),
  };
}

test("early neighbour offers open both direct routes and ICE stays in order across deal_live", async (t) => {
  const { mesh, answers, probes, offer, ice, live, direct } = await beforeLive(t);
  offer(1, "outside");
  ice(2, "first");
  offer(3, "next");
  offer(2, "previous");
  ice(3, "other");
  assert.equal(BlockedRTC.attempts.length, 0);
  live();
  ice(2, "last");
  await delay(0);
  assert.deepEqual(BlockedRTC.attempts.map(pc => [pc.remote, pc.candidates]),
    [["previous", ["first", "last"]], ["next", ["other"]]]);
  assert.deepEqual(answers.sort(), [[key(2), "answer"], [key(3), "answer"]]);
  const routes = mesh.confirmRoutes();
  assert.deepEqual(probes, [{ incoming: true, outgoing: true }]);
  direct();
  assert.deepEqual(await routes, { incoming: "direct", outgoing: "direct" });
});

test("each neighbour keeps one early description and up to 16 candidates independently", async (t) => {
  const { answers, offer, ice, live } = await beforeLive(t);
  for (let i = 0; i < 40; i++) {
    ice(1, "outside");
    ice(2, String(i));
  }
  offer(2, "first");
  offer(2, "duplicate");
  offer(3, "next");
  ice(3, "other");
  live();
  await delay(0);
  assert.deepEqual(BlockedRTC.attempts.map(pc => [pc.remote, pc.candidates]),
    [["first", Array.from({ length: 16 }, (_, i) => String(i))], ["next", ["other"]]]);
  assert.equal(answers.length, 2);
});

async function middle(t, ctor = OpenRTC) {
  rtc(t, ctor);
  const probes = [], ready = [], sent = [], offers = [];
  const signal = Object.assign(new EventTarget(), {
    identity: { peerKey: key(1) }, roomId, state: "ready",
    relay(to) { offers.push(to); },
    probeRoutes(incoming, outgoing) { probes.push({ incoming, outgoing }); },
    confirmRoutes() { ready.push(true); },
    sendActivation(bytes) { sent.push(bytes); },
  });
  const mesh = await PeerMesh.create(signal, { mode: "browser", routed: true, directTimeoutMs: 30 });
  t.after(() => mesh.close());
  await mesh.join({ dealId, hostPeerKey: hex(host),
    peers: [hex(host), key(4), key(2), key(1), key(3), key(5)] });
  const plan = (incoming, outgoing) => signal.dispatchEvent(new CustomEvent("frame", { detail: {
    type: "route_plan", deal_id: [...Buffer.from(dealId, "hex")], incoming, outgoing,
  } }));
  return { mesh, signal, probes, ready, sent, offers, plan };
}

test("only immediate neighbours negotiate, losing an unused pair leaves the direct hop intact", async (t) => {
  const { mesh, probes, ready, sent, offers, plan, signal } = await middle(t);
  const routes = mesh.confirmRoutes();
  await delay(10);
  assert.deepEqual(offers, [key(2), key(3)]);
  assert.deepEqual(probes, [{ incoming: true, outgoing: true }]);
  plan(false, true);
  assert.deepEqual(await routes, { incoming: "host", outgoing: "direct" });
  assert.equal(ready.length, 1);
  signal.dispatchEvent(new CustomEvent("frame", { detail: {
    type: "description", from: Array(32).fill(5), description: { type: "offer", sdp: "unused" },
  } }));
  BlockedRTC.attempts[0].close();
  const payload = Uint8Array.of(1);
  assert.throws(() => mesh.send(key(2), "activation", payload), /route/i);
  mesh.send(key(3), "activation", payload);
  assert.deepEqual(BlockedRTC.attempts[1].sent.payload, payload);
  assert.equal(sent.length, 0);
  let error;
  mesh.addEventListener("error", (e) => { error = e.detail; });
  BlockedRTC.attempts[1].close();
  assert.ok(error, "failure of the agreed link must stop the deal");
  assert.equal(sent.length, 0, "no unilateral fallback after agreement");
});

test("a host cannot force a missing direct link or release an activation before agreement", async (t) => {
  const { mesh, plan, probes, ready } = await middle(t, BlockedRTC);
  const routes = mesh.confirmRoutes();
  assert.throws(() => mesh.send(key(3), "activation", new Uint8Array()), /route/i);
  await delay(55);
  assert.deepEqual(probes, [{ incoming: false, outgoing: false }]);
  plan(true, false);
  await assert.rejects(routes, /route/i);
  assert.equal(ready.length, 0);
});

test("a peer without WebRTC still negotiates host routing", async (t) => {
  const { mesh, probes, plan, sent } = await middle(t, null);
  const routes = mesh.confirmRoutes();
  await delay(5);
  assert.deepEqual(probes, [{ incoming: false, outgoing: false }]);
  plan(false, false);
  await routes;
  assert.throws(() => mesh.send(key(3), "bye", {}), /route/i);
  mesh.send(key(3), "activation", Uint8Array.of(42));
  assert.equal(decodeFrame(sent[0]).sequence, 0);
});
