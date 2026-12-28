import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import { joinCommand, parseCLI } from "../src/cli.mjs";
import { dealDigest, encodeActivation } from "../src/deal.mjs";
import { PeerIdentity } from "../src/identity.mjs";
import { lapCountersignDigest, lapSigningDigest } from "../src/laps.mjs";
import { signalHex as hex } from "../src/signal.mjs";
import { PeerMesh } from "../src/transport.mjs";
import { ScriptedRuntime } from "../tests/scripted_model.mjs";
import { manifest, RoomHost, roomId } from "./host-signal.mjs";

import { dealId, hash, host, id, market, marketFixture, offerFor } from "./market-fixture.mjs";

async function setup(t, { cpu = false, nodeOnly = false } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "peer-market-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "identity");
  const identity = await PeerIdentity.open({ mode: "native", path: file });
  const native = Buffer.from(manifest);
  native.set(market, 2);
  if (cpu) native[native.length - 1] = 2;
  await writeFile(join(dir, "manifest"), native);
  const { deal, ledger, mesh, output, meter, meterKey } =
    await marketFixture(t, identity, native);
  if (!cpu) t.mock.method(PeerMesh, "create", async () => mesh);
  let channel;
  const socket = new RoomHost();
  const url = await socket.listen(t, (connection, frame) => {
    if (frame.type !== "hello") return;
    channel = connection;
    connection.send(offerFor(deal));
  });
  const origin = url.replace(/^ws:/, "http:");
  const args = ["join", origin, roomId, "--manifest", join(dir, "manifest"),
    "--identity", file, "--status-port", "0", "--model-manifest-url",
    new URL("/manifest.json", origin).href];
  const rpc = new URL("/node", origin).href;
  const consensus = new URL("/consensus", origin).href;
  const options = parseCLI([...args, "--rpc", rpc, ...(nodeOnly ? [] : ["--consensus", consensus])]);
  const session = await joinCommand(options, {
    createRuntime: (settings) => {
      if (cpu) assert.equal(settings.backend, "cpu");
      return new ScriptedRuntime();
    },
    ...(cpu && { createMesh: async () => mesh }),
  });
  t.after(() => session.close());
  const until = async (predicate) => {
    for (let i = 0; i < 300; i++) {
      if (predicate()) return;
      assert.equal(session.status().error, null);
      await delay(10);
    }
    assert.fail("Timed out in " + session.status().state);
  };
  const propose = () => channel.send({ type: "deal", deal });
  const live = () => channel.send({ type: "deal_live", deal_id: deal.deal_id });
  const acknowledge = async () => {
    propose();
    await until(() => channel.frames.some((f) => f.type === "deal_ack"));
    assert.equal(ledger.recorded, null);
    assert.equal(session.status().state, "acknowledged");
  };
  return { deal, ledger, meter, meterKey, channel, session, mesh, output, until,
    propose, acknowledge, live, identity };
}

test("join accepts the proof's CPU manifest and loopback mesh", async (t) => {
  const { acknowledge } = await setup(t, { cpu: true });
  await acknowledge();
});

test("join acknowledges open bids and waits past deal_live for the committed deal", async (t) => {
  const { deal, ledger, session, acknowledge, live, until } = await setup(t);
  await acknowledge();
  assert.equal(ledger.reads.filter((m) => m === "px_getInferencePeerAt").length, 2);
  const before = ledger.polls;
  live();
  await until(() => ledger.polls > before);
  assert.equal(session.status().state, "acknowledged");
  ledger.recorded = deal;
  ledger.height++;
  await until(() => session.status().state === "ready");
});

for (const nodeOnly of [true, false]) {
  test("join countersigns a host lap " + (nodeOnly ? "with one node" : "with consensus"), async (t) => {
    const { deal, ledger, channel, session, mesh, output, meter, meterKey, identity,
      acknowledge, live, until } = await setup(t, { nodeOnly });
    await acknowledge();
    ledger.recorded = deal;
    ledger.height++;
    live();
    await until(() => session.status().state === "ready");
    assert.equal(ledger.reads.includes("abci_query"), !nodeOnly);
    assert.equal(ledger.reads.filter((m) => m === "px_getInferenceMarketAt").length, nodeOnly ? 2 : 0);
    const digest = await dealDigest(deal);
    const payload = encodeActivation({ requestId: "one", digest, position: 0,
      layer: 0, values: Float32Array.of(1, 2, 3, 4) });
    mesh.dispatchEvent(new CustomEvent("frame", { detail: {
      peerKey: hex(host), frame: { roomId, kind: "activation", payload },
    } }));
    await until(() => output.length === 1);
    const receipt = {
      deal_id: deal.deal_id, lap_index: 0, prompt_tokens: 0, generated_tokens: 1,
      cumulative_tokens: 1, layer_range_digests: [[...hash(output[0])], id(22)],
      peer_countersignatures: 0, host_signature: Array(64).fill(1),
    };
    receipt.host_signature = [...sign(null, await lapSigningDigest(receipt), meter.privateKey)];
    const lap = { receipt, host_meter_key: meterKey, deal_digest: [...digest],
      deadline_ms: Date.now() + 10000 };
    channel.send({ type: "lap_receipt", lap });
    await until(() => channel.frames.some((f) => f.type === "lap_countersign"));
    const ack = channel.frames.at(-1);
    assert.deepEqual(ack.deal_id, deal.deal_id);
    assert.equal(ack.lap_index, 0);
    assert.deepEqual(ack.digest, [...await lapCountersignDigest(lap)]);
    const key = await crypto.subtle.importKey("raw", Buffer.from(identity.peerKey, "hex"),
      "Ed25519", false, ["verify"]);
    assert.ok(await crypto.subtle.verify("Ed25519", key, Uint8Array.from(ack.signature),
      Uint8Array.from(ack.digest)));

    // A valid signature from another meter must never get a peer signature.
    const other = generateKeyPairSync("ed25519");
    lap.host_meter_key = [...other.publicKey.export({ format: "der", type: "spki" }).subarray(-32)];
    receipt.host_signature = [...sign(null, await lapSigningDigest(receipt), other.privateKey)];
    channel.send({ type: "lap_receipt", lap });
    await until(() => session.status().error);
    assert.match(session.status().error, /host_meter_key_mismatch/);
    assert.equal(channel.frames.filter((f) => f.type === "lap_countersign").length, 1);
  });
}

for (const [name, mutate, reason] of [
  ["bid", (d) => { d.plan.layers[1].bid_id = id(30); d.deal_id = dealId(d); }, /bid/i],
  ["owner", (d) => { d.plan.layers[1].owner = id(31); }, /owner/i],
  ["range", (d) => { d.plan.layers[0].end_layer = d.plan.layers[1].first_layer = 3; }, /capacity/i],
  ["price", (d) => { d.price = String(BigInt(d.price) + 1n); }, /price/i],
  ["stream", (_, l) => { l.room.ask_streams[0].stream = null; }, /stream/i],
  ["stream rate", (_, l) => { l.room.ask_streams[0].stream.rate = "1"; }, /rate/i],
  ["room host", (_, l) => { l.room.host_key = hex(id(40)); }, /room/i],
  ["delegate", (d) => { d.plan.layers[1].peer_key = id(41); }, /enrolled/i],
  ["manifest", (d) => { d.plan.layers[1].manifest_digest = id(42); }, /manifest/i],
  ["configuration", (d) => { d.config++; }, /configuration/i],
]) {
  test("join refuses a mismatching " + name + " before acknowledgement", async (t) => {
    const { deal, ledger, propose, session, until, channel } = await setup(t);
    mutate(deal, ledger);
    propose();
    await until(() => session.status().error);
    assert.match(session.status().error, reason);
    assert.deepEqual(channel.frames.map((f) => f.type), ["hello"]);
  });
}

test("join refuses a different committed layer plan after acknowledgement", async (t) => {
  const { deal, ledger, acknowledge, live, session, until } = await setup(t);
  await acknowledge();
  ledger.recorded = structuredClone(deal);
  ledger.recorded.plan.layers[1].first_layer = 3;
  ledger.height++;
  live();
  await until(() => session.status().error);
  assert.match(session.status().error, /committed deal/i);
  assert.equal(session.status().state, "closed");
});

test("join never activates a noncanonical commit", async (t) => {
  const { deal, ledger, acknowledge, live, session, until } = await setup(t);
  await acknowledge();
  ledger.recorded = deal;
  ledger.height++;
  ledger.canonical = false;
  live();
  await until(() => session.status().error);
  assert.match(session.status().error, /canonical commit/);
  assert.equal(session.status().state, "closed");
});

test("closing join cancels the wait for the record", async (t) => {
  const { ledger, acknowledge, live, session, until } = await setup(t);
  await acknowledge();
  const before = ledger.polls;
  live();
  await until(() => ledger.polls > before);
  await session.close();
  const after = ledger.polls;
  await delay(300);
  assert.equal(ledger.polls, after);
  assert.equal(session.status().state, "closed");
  assert.equal(session.status().error, null);
});

for (const [name, change, reason] of [
  ["height", (m) => { m.height = "401"; }, /market height/i],
  ["program", (m) => { m.program_id = hex(id(20)); }, /market program/i],
  ["digest", (m) => { m.sha256 = "0".repeat(64); }, /digest/i],
  ["noncanonical encoding", (m) => { m.state += "\n"; }, /encoding/i],
  ["size", (m) => { m.state = Buffer.alloc(245761).toString("base64"); }, /oversized/i],
]) {
  test("one node refuses wrong " + name + " before acknowledgement", async (t) => {
    const { ledger, propose, session, until, channel } = await setup(t, { nodeOnly: true });
    ledger.changeMarket = change;
    propose();
    await until(() => session.status().error);
    assert.match(session.status().error, reason);
    assert.deepEqual(channel.frames.map((f) => f.type), ["hello"]);
    assert.equal(ledger.reads.includes("abci_query"), false);
  });
}

for (const [name, change] of [
  ["syncing", (n) => { n.consensus.catching_up = true; }],
  ["missing consensus", (n) => { n.consensus = null; }],
  ["different chain", (n) => { n.paxeer.chain_id = "0x1"; }],
  ["malformed head", (n) => { n.paxeer.latest_block = "402"; }],
  ["uncommitted head", (n) => { n.consensus.latest_height = "2"; }],
]) {
  test("one node stops at " + name + " before reading the market", async (t) => {
    const { ledger, propose, session, until, channel } = await setup(t, { nodeOnly: true });
    ledger.changeNetwork = change;
    propose();
    await until(() => session.status().error);
    assert.ok(ledger.reads.includes("px_getNetwork"));
    assert.equal(ledger.reads.includes("px_getInferenceMarketAt"), false);
    assert.deepEqual(channel.frames.map((f) => f.type), ["hello"]);
  });
}

test("one node polls the lower head and refuses a regression without rereading the book", async (t) => {
  const { ledger, acknowledge, live, session, until } = await setup(t, { nodeOnly: true });
  ledger.changeNetwork = (n) => { n.consensus.latest_height = "407"; };
  await acknowledge();
  live();
  await until(() => ledger.polls >= 2);
  ledger.height--;
  await until(() => session.status().error);
  assert.match(session.status().error, /regress/i);
  assert.equal(ledger.reads.filter((m) => m === "px_getInferenceMarketAt").length, 1);
});

test("one node refuses a missing canonical snapshot without switching endpoints", async (t) => {
  const { ledger, acknowledge, live, session, until } = await setup(t, { nodeOnly: true });
  ledger.changeNetwork = (n) => { n.paxeer.latest_block = "0x199"; };
  await acknowledge();
  ledger.canonical = false;
  ledger.height++;
  live();
  await until(() => session.status().error);
  assert.match(session.status().error, /px_getInferenceMarketAt/);
  assert.equal(ledger.reads.includes("status"), false);
  assert.equal(session.status().state, "closed");
});

test("CLI status reports the selected path for both links", async (t) => {
  const { mesh, ledger, session, deal, acknowledge, live, until } = await setup(t);
  mesh.confirmRoutes = async () => ({ incoming: "host", outgoing: "direct" });
  await acknowledge();
  ledger.recorded = deal;
  ledger.height++;
  live();
  await until(() => session.status().state === "ready");
  assert.deepEqual(session.status().routes, { incoming: "host", outgoing: "direct" });
});
