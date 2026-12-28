import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import { manifestDigest } from "../src/identity.mjs";
import { signalHex as hex } from "../src/signal.mjs";
import { scriptedModelSource } from "../tests/scripted_model.mjs";
import { roomId, vector } from "./host-signal.mjs";

const id = (n) => Array(32).fill(n);
const bytes = (...parts) => Buffer.concat(parts.map((p) => Buffer.from(p)));
const hash = (...parts) => createHash("sha256").update(bytes(...parts)).digest();
const uint = (n, size) =>
  Buffer.from(BigInt(n).toString(16).padStart(size * 2, "0"), "hex");
const zero = (n) => Buffer.alloc(n);
const chain = hash("PAXAI/chain-domain/v1", uint(125, 8));
const program = id(19);
const market = hash("PAXAI/market/v1\0", chain, program);
const room = vector("hello").room_id;
const host = id(13);
const price = "9007199254741000";

function dealId(deal) {
  return [...hash("PAXAI/inference-deal-id/v1\0", market, room, deal.ask_id,
    uint(deal.round, 8), ...deal.plan.layers.map((s) => s.bid_id))];
}

// Encode the F11 tables independently from the reader, including the namespace
// and content-addressed manifest read by layerx-client's poll_finalized_market.
function marketState(deal, recorded) {
  const bids = deal.plan.layers.map((s) =>
    bytes(room, s.bid_id, s.owner, s.manifest_digest, uint(price, 16),
      uint(10, 16), uint(2, 2)));
  const record = recorded ? bytes(
    room, recorded.deal_id, recorded.ask_id, uint(recorded.price, 16),
    recorded.roster_digest, [2, 0],
    ...recorded.plan.layers.map((s) =>
      bytes(s.bid_id, uint(s.first_layer, 2), uint(s.end_layer, 2))),
    zero(30 * 36),
  ) : zero(0);
  const book = bytes(
    "F11B", [0, 3], ...[1, 1, 2, +!!recorded, 0, 0, 0].map((n) => uint(n, 2)),
    room, host, deal.model_digest, deal.runtime_digest, zero(119),
    room, deal.ask_id, id(16), deal.model_digest, uint(BigInt(price) * 2n, 16),
    uint(42, 16), [+!!recorded], id(17), ...bids, record,
  );
  const claims = bytes(book, uint(book.length, 4), "PAXAI/F11");
  const policy = bytes([0, 1], market, chain, program, zero(128), [0],
    uint(1, 8), [1], uint(1, 8), uint(1, 8), uint(1, 8), zero(124));
  const state = bytes("PAXAS1", [0, 1], uint(1, 8),
    ...[policy, [], [], claims, [], []].map((part, i) =>
      bytes([0, i + 1, 0, 0], uint(part.length, 4), part)));
  return state;
}

function artifacts(deal, recorded) {
  const state = marketState(deal, recorded);
  const name = "paxai/state/v1";
  const header = bytes([0, 1], uint(1, 4));
  const index = bytes(header, uint(name.length, 2), name, hash(state), uint(state.length, 4));
  return new Map([
    [bytes([1, 0, 9], "progstor", program, [1]).toString("hex"), bytes(header, hash(index))],
    ...[index, state].map((data) => [bytes([5, 0, 9], hash(data)).toString("hex"), data]),
  ]);
}

function chainStub(t, deal, meter, resources) {
  const ledger = {
    height: 400, canonical: true, recorded: null, polls: 0, reads: [],
    room: {
      room_id: roomId, host_key: hex(host), state: 0,
      model_digest: hex(deal.model_digest), runtime_digest: hex(deal.runtime_digest),
      profile: { minimum_bond: "10" },
      open_asks: [hex(deal.ask_id)],
      open_bids: deal.plan.layers.map((s) => hex(s.bid_id)),
      ask_streams: [{
        ask_id: hex(deal.ask_id), stream_id: hex(uint(42, 32)),
        stream: {
          mode: 2, meter_authorities: [hex(meter)], rate: String(BigInt(price) / 1000n),
          rate_unit: "1", closed: false, paused: false, underfunded: false,
        },
      }],
    },
  };
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const path = new URL(url).pathname;
    if (resources.has(path)) return new Response(resources.get(path));
    const { method, params, id } = JSON.parse(init.body);
    assert.equal(path, ["commit", "status", "abci_query"].includes(method)
      ? "/consensus" : "/node");
    const reply = (result) => Response.json({ jsonrpc: "2.0", id, result });
    ledger.reads.push(method);
    switch (method) {
      case "eth_chainId": return reply("0x7d");
      case "px_getNetwork": {
        assert.deepEqual(params, []);
        ledger.polls++;
        const tip = ledger.height + 2;
        const network = {
          network_id: "hyperpax_125-1",
          paxeer: { chain_id: "0x7d", latest_block: "0x" + tip.toString(16) },
          consensus: { latest_height: String(tip), catching_up: false },
        };
        ledger.changeNetwork?.(network);
        return reply(network);
      }
      case "px_getInferenceMarketAt": {
        assert.deepEqual(params, [String(ledger.height)]);
        if (!ledger.canonical) return reply(null);
        const data = marketState(deal, ledger.recorded);
        const snapshot = {
          height: params[0], program_id: hex(program),
          state: data.toString("base64"), sha256: hash(data).toString("hex"),
        };
        ledger.changeMarket?.(snapshot);
        return reply(snapshot);
      }
      case "status":
        ledger.polls++;
        return reply({ sync_info: { latest_block_height: String(ledger.height + 2), catching_up: false } });
      case "commit":
        assert.equal(params.height, String(ledger.height + 1));
        return reply({ canonical: ledger.canonical,
          signed_header: { header: { height: params.height }, commit: { height: params.height } } });
      case "abci_query": {
        assert.equal(params.path, "/store/lxphost/key");
        assert.equal(params.height, String(ledger.height));
        const data = artifacts(deal, ledger.recorded).get(params.data);
        assert.ok(data);
        return reply({ response: {
          code: 0, height: params.height, key: Buffer.from(params.data, "hex").toString("base64"),
          value: data.toString("base64"),
        } });
      }
      case "px_getInferenceRoomAt":
        assert.deepEqual(params, [roomId, String(ledger.height)]);
        return reply(ledger.room);
      case "px_getInferencePeerAt": {
        assert.equal(params[1], String(ledger.height));
        const split = deal.plan.layers.find((s) => hex(s.owner) === params[0]);
        return reply({ peer_key: params[0], delegate: hex(split.peer_key),
          metadata: hex(split.manifest_digest), enrolled: true });
      }
      default: throw new Error("Unexpected chain method " + method);
    }
  });
  return ledger;
}

export { dealId, hash, host, id, market };

export function offerFor(deal) {
  return { type: "offer", offer: {
      room_id: room, model_digest: deal.model_digest, runtime_digest: deal.runtime_digest,
      price, layer_plan: deal.plan.layers.map(({ peer_key, first_layer, end_layer }) =>
        ({ peer_key, first_layer, end_layer })),
    } };
}

export async function marketFixture(t, identity, measured, source, second) {
  source ??= await scriptedModelSource();
  const meter = generateKeyPairSync("ed25519");
  const meterKey = [...meter.publicKey.export({ format: "der", type: "spki" }).subarray(-32)];
  const deal = {
    chain: [...chain], program, market: [...market], room_id: room,
    model_digest: [...source.digest], runtime_digest: id(3),
    ask_id: id(4), roster_digest: id(5), price, epoch: 1, config: 1, round: 2,
    plan: {
      embedding_host: host, head_host: host, layer_count: 4,
      layers: [
        { first_layer: 0, end_layer: 2, peer_key: [...Buffer.from(identity.peerKey, "hex")],
          owner: [...measured.subarray(66, 98)], manifest_digest: [...await manifestDigest(measured)], bid_id: id(8) },
        { first_layer: 2, end_layer: 4, peer_key: id(9), owner: id(10),
          manifest_digest: id(11), bid_id: id(12) },
      ],
    },
  };
  if (second) {
    const split = deal.plan.layers[1];
    split.peer_key = [...Buffer.from(second.identity.peerKey, "hex")];
    split.owner = [...second.manifest.subarray(66, 98)];
    split.manifest_digest = [...await manifestDigest(second.manifest)];
  }
  deal.deal_id = dealId(deal);
  const ledger = chainStub(t, structuredClone(deal), meterKey, source.resources);
  const output = [];
  const mesh = Object.assign(new EventTarget(), {
    async join() {}, close() {},
    async send(to, kind, payload) {
      assert.equal(to, hex(deal.plan.layers[1].peer_key));
      assert.equal(kind, "activation");
      output.push(payload);
    },
  });
  return { deal, ledger, mesh, output, meter, meterKey, source };
}
