import { signalHex as hex } from "./signal.mjs";

const encoder = new TextEncoder();
const maximum = 245760;
const view = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const read16 = (bytes, offset = 0) => view(bytes).getUint16(offset);
const read32 = (bytes, offset) => view(bytes).getUint32(offset);
const read64 = (bytes, offset) => view(bytes).getBigUint64(offset);

function join(parts) {
  const arrays = parts.map((p) => typeof p === "string" ? encoder.encode(p) : p);
  const out = new Uint8Array(arrays.reduce((n, a) => n + a.length, 0));
  let at = 0;
  for (const a of arrays) {
    out.set(a, at);
    at += a.length;
  }
  return out;
}

function compare(a, b) {
  for (let i = 0; i < Math.min(a.length, b.length); i++)
    if (a[i] !== b[i]) return a[i] - b[i];
  return a.length - b.length;
}

const same = (bytes, expected) =>
  compare(bytes, typeof expected === "string" ? encoder.encode(expected) : expected) === 0;

async function sha(...parts) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", join(parts)));
}

function u64(n) {
  const value = BigInt(n);
  if (value < 0n || value >= 1n << 64n) throw new RangeError("Invalid u64");
  const result = new Uint8Array(8);
  view(result).setBigUint64(0, value);
  return result;
}

function base64(bytes) {
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192)
    text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}

function waitForPoll(signal) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", cancel);
      resolve();
    }, 250);
    function cancel() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener("abort", cancel, { once: true });
  });
}

function decimal(value) {
  if (typeof value !== "string" || !/^(0|[1-9]\d{0,38})$/.test(value))
    throw new Error("Invalid chain integer");
  return BigInt(value);
}

async function rpc(url, method, params, signal) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    redirect: "error",
    credentials: "omit",
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new Error("Chain read refused");
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 2 * maximum) throw new Error("Oversized chain read");
      chunks.push(value);
    }
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
  const reply = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(join(chunks)));
  if (reply.jsonrpc !== "2.0" || reply.id !== 1 || reply.error || reply.result == null)
    throw new Error("Invalid chain response for " + method);
  return reply.result;
}

// Trust the operator's consensus RPC for canonical commits. Comet's tip can
// still have a local last commit. Header H commits application state H-1.
async function committedHeight(consensus) {
  const { sync_info: sync } = await consensus("status", {});
  const height = decimal(sync.latest_block_height) - 1n;
  if (sync.catching_up !== false || height < 2n)
    throw new Error("Consensus endpoint is not current");
  const { canonical, signed_header: signed } = await consensus("commit", {
    height: String(height),
  });
  if (canonical !== true || signed.header.height !== String(height) ||
      signed.commit.height !== String(height))
    throw new Error("Expected a canonical commit");
  return height - 1n;
}

// The local state and consensus heads can advance at different rates.
// Both must have passed H+1 before asking for a canonical read of H.
function nodeHeights(network) {
  const { network_id: id, paxeer, consensus } = network;
  if (typeof id !== "string" || !id || paxeer?.chain_id !== "0x7d" ||
      typeof paxeer.latest_block !== "string" ||
      !/^0x[1-9a-f][0-9a-f]{0,15}$/.test(paxeer.latest_block) ||
      consensus?.catching_up !== false)
    throw new Error("Expected a synced node on chain 125");
  const local = BigInt(paxeer.latest_block);
  const tip = decimal(consensus.latest_height);
  if (local < 3n || tip < 3n || local >= 1n << 63n || tip >= 1n << 63n)
    throw new Error("Invalid node height");
  return { id, local, tip, height: (local < tip ? local : tip) - 2n };
}

async function nodeState(node, program, height) {
  const result = await node("px_getInferenceMarketAt", [String(height)]);
  if (result.height !== String(height)) throw new Error("Wrong market height");
  if (result.program_id !== hex(program)) throw new Error("Wrong market program");
  if (typeof result.state !== "string" || !result.state)
    throw new Error("Missing market state");
  if (result.state.length > 4 * Math.ceil(maximum / 3))
    throw new Error("Oversized market state");
  let bytes;
  try {
    bytes = Uint8Array.from(atob(result.state), (c) => c.charCodeAt(0));
  } catch {
    throw new Error("Invalid market encoding");
  }
  if (bytes.length > maximum || base64(bytes) !== result.state)
    throw new Error("Invalid market encoding");
  if (hex(await sha(bytes)) !== result.sha256)
    throw new Error("Market state digest mismatch");
  return bytes;
}

// Fix the read path for the whole deal, including the wait after deal_live.
function marketReader(nodeURL, consensusURL, program) {
  const call = (url, signal) => (method, params) => rpc(url, method, params, signal);
  if (consensusURL) return {
    height: (signal) => committedHeight(call(consensusURL, signal)),
    state: (height, signal) => programState(call(consensusURL, signal), program, height),
  };
  let previous;
  return {
    async height(signal) {
      const next = nodeHeights(await rpc(nodeURL, "px_getNetwork", [], signal));
      if (previous && next.id !== previous.id) throw new Error("Node network changed");
      if (previous && (next.local < previous.local || next.tip < previous.tip))
        throw new Error("Regressing market height");
      previous = next;
      return next.height;
    },
    state: (height, signal) => nodeState(call(nodeURL, signal), program, height),
  };
}

// The room RPC lists bid IDs only. Resolve the owner, capability, bond,
// capacity and price from the corresponding program namespace at that height.
// See layerx-client/src/ai_market.rs, poll_finalized_market_with_consensus.
async function programState(consensus, program, height) {
  async function read(key) {
    const { response } = await consensus("abci_query", {
      path: "/store/lxphost/key",
      data: Array.from(key, (b) => b.toString(16).padStart(2, "0")).join(""),
      height: String(height), prove: false,
    });
    if (response.code !== 0 || response.height !== String(height) ||
        response.key !== base64(key) || typeof response.value !== "string")
      throw new Error("Wrong program state response");
    const data = Uint8Array.from(atob(response.value), (c) => c.charCodeAt(0));
    if (!data.length || data.length > maximum || base64(data) !== response.value)
      throw new Error("Invalid program state data");
    return data;
  }
  async function blob(digest) {
    const data = await read(join([[5, 0, 9], digest]));
    if (!same(await sha(data), digest)) throw new Error("Program blob digest mismatch");
    return data;
  }
  const head = await read(join([
    "\x01\x00\x09progstor", program, [1],
  ]));
  if (head.length !== 38 || read16(head) !== 1)
    throw new Error("Invalid program namespace");
  const manifest = await blob(head.subarray(6));
  if (!same(manifest.subarray(0, 6), head.subarray(0, 6)))
    throw new Error("Invalid program manifest header");
  let offset = 6, digest, length, previous = new Uint8Array();
  for (let i = 0; i < read32(head, 2); i++) {
    const size = read16(manifest, offset);
    offset += 2;
    const name = manifest.subarray(offset, offset + size);
    offset += size;
    if (size > 1024 || compare(name, previous) <= 0 || offset + 36 > manifest.length)
      throw new Error("Invalid program manifest entry");
    previous = name;
    if (same(name, "paxai/state/v1")) {
      digest = manifest.subarray(offset, offset + 32);
      length = read32(manifest, offset + 32);
    }
    offset += 36;
  }
  if (!digest || offset !== manifest.length) throw new Error("Missing market state");
  const state = await blob(digest);
  if (state.length !== length) throw new Error("Wrong market state length");
  return state;
}

// codec::decode_state, state::room_market_parts and rooms::RoomBook v3.
// Follow section lengths and the footer, never scan for a magic substring.
function roomBook(state, deal) {
  if (!same(state.subarray(0, 8), "PAXAS1\x00\x01"))
    throw new Error("Invalid market state header");
  let offset = 16, claims, policy;
  for (let i = 1; i <= 6; i++) {
    const length = read32(state, offset + 4);
    if (read32(state, offset) !== i << 16 || offset + 8 + length > state.length)
      throw new Error("Invalid market state section");
    offset += 8;
    if (i === 1) policy = state.subarray(offset, offset + length);
    if (i === 4) claims = state.subarray(offset, offset + length);
    offset += length;
  }
  // MarketHeader has a variable-width optional treasury principal.
  if (policy.length < 384 || policy[226] > 1 ||
      field(policy, 2) !== hex(deal.market) || field(policy, 34) !== hex(deal.chain) ||
      field(policy, 66) !== hex(deal.program))
    throw new Error("Wrong market header");
  const config = read64(policy, 252 + 32 * policy[226]);
  if (offset !== state.length || claims.length < 13 ||
      !same(claims.subarray(-9), "PAXAI/F11"))
    throw new Error("Missing room book");
  const end = claims.length - 13, start = end - read32(claims, end);
  const book = claims.subarray(start, end);
  if (start < 0 || !same(book.subarray(0, 6), "F11B\x00\x03"))
    throw new Error("Invalid room book header");
  offset = 20;
  const widths = [247, 193, 162, 1298, 169, 72, 57];
  const caps = [16, 64, 128, 16, 128, 128, 128];
  const tables = widths.map((width, index) => {
    const count = read16(book, 6 + 2 * index);
    const rows = new Map();
    if (count > caps[index] || offset + width * count > book.length)
      throw new Error("Invalid room book table");
    for (let i = 0; i < count; i++, offset += width) {
      if (index > 3) continue;
      const row = book.subarray(offset, offset + width);
      const key = field(row, index === 0 ? 0 : 32);
      if (rows.has(key)) throw new Error("Duplicate room book entry");
      rows.set(key, row);
    }
    return rows;
  });
  if (offset !== book.length) throw new Error("Trailing room book data");
  const [rooms, asks, bids, deals] = tables;
  return { rooms, asks, bids, deals, config };
}

const field = (row, at) => hex(row.subarray(at, at + 32));
const amount = (row, at) =>
  (read64(row, at) << 64n) | read64(row, at + 8);

function meterKey(room, ask, deal) {
  const streams = room.ask_streams.filter((s) => s.ask_id === hex(deal.ask_id));
  const stream = streams[0]?.stream;
  if (streams.length !== 1 || !stream || amount(ask, 144) === 0n ||
      streams[0].stream_id !== amount(ask, 144).toString(16).padStart(64, "0") ||
      stream.mode !== 2 || stream.closed !== false || stream.paused !== false ||
      stream.underfunded !== false || !Array.isArray(stream.meter_authorities) ||
      stream.meter_authorities.length !== 1 ||
      !/^[0-9a-f]{64}$/.test(stream.meter_authorities[0]) ||
      stream.meter_authorities[0] === "0".repeat(64))
    throw new Error("Invalid ask stream or meter authority");
  if (!decimal(stream.rate_unit) ||
      decimal(stream.rate) * 1000n !== BigInt(deal.price) * decimal(stream.rate_unit))
    throw new Error("Stream rate differs from deal price");
  return stream.meter_authorities[0];
}

function checkRecord(record, deal) {
  const splits = deal.plan.layers;
  if (field(record, 0) !== hex(deal.room_id) || field(record, 64) !== hex(deal.ask_id) ||
      amount(record, 96) !== BigInt(deal.price) || field(record, 112) !== hex(deal.roster_digest) ||
      record[144] !== splits.length || record[145] !== 0 ||
      splits.some((split, i) => {
        const offset = 146 + 36 * i;
        return field(record, offset) !== hex(split.bid_id) ||
          read16(record, offset + 32) !== split.first_layer ||
          read16(record, offset + 34) !== split.end_layer;
      }))
    throw new Error("Committed deal differs from acknowledgement");
}

export async function checkProposal({ nodeURL, consensusURL, deal, manifest,
  manifestHash, peerKey, signal }) {
  const roomId = hex(deal.room_id), askId = hex(deal.ask_id), id = hex(deal.deal_id);
  const splits = deal.plan.layers;
  const domain = await sha("PAXAI/chain-domain/v1", u64(125));
  const market = await sha("PAXAI/market/v1\0", domain, deal.program);
  const local = splits.find((s) => hex(s.peer_key) === peerKey);
  if (!same(domain, deal.chain) || !same(market, deal.market) ||
      !same(market, manifest.subarray(2, 34)) || !local || splits.length > 32 ||
      hex(local.owner) !== field(manifest, 66) || hex(local.manifest_digest) !== hex(manifestHash))
    throw new Error("Deal differs from local peer or market");
  if (id !== hex(await sha("PAXAI/inference-deal-id/v1\0", market, deal.room_id,
      deal.ask_id, u64(deal.round), ...splits.map((s) => s.bid_id))))
    throw new Error("Deal ID differs from bid plan");

  const node = (method, params) => rpc(nodeURL, method, params, signal);
  const reader = marketReader(nodeURL, consensusURL, deal.program);
  if (await node("eth_chainId", []) !== "0x7d") throw new Error("Expected chain 125");
  const height = await reader.height(signal);
  const [room, state] = await Promise.all([
    node("px_getInferenceRoomAt", [roomId, String(height)]),
    reader.state(height, signal),
  ]);
  const book = roomBook(state, deal);
  if (book.config !== BigInt(deal.config))
    throw new Error("Market configuration differs");
  const row = book.rooms.get(roomId), ask = book.asks.get(askId);
  if (!row || row[230] !== 0 || room.room_id !== roomId || room.state !== 0 ||
      room.host_key !== field(row, 32) || room.host_key !== hex(deal.plan.embedding_host) ||
      room.model_digest !== field(row, 64) || room.model_digest !== hex(deal.model_digest) ||
      room.runtime_digest !== field(row, 96) || room.runtime_digest !== hex(deal.runtime_digest))
    throw new Error("Deal differs from open room");
  if (!ask || field(ask, 0) !== roomId || field(ask, 96) !== room.model_digest ||
      ask[160] !== 0 || !room.open_asks.includes(askId) || book.deals.has(id))
    throw new Error("Expected an open ask and new deal");

  let price = 0n;
  for (const split of splits) {
    const bidId = hex(split.bid_id), bid = book.bids.get(bidId);
    if (!bid || field(bid, 0) !== roomId || !room.open_bids.includes(bidId))
      throw new Error("Expected an open room bid");
    if (field(bid, 64) !== hex(split.owner) || field(bid, 96) !== hex(split.manifest_digest))
      throw new Error("Bid owner or manifest differs");
    if (split.end_layer - split.first_layer > read16(bid, 160))
      throw new Error("Layer range exceeds bid capacity");
    if (amount(bid, 144) < decimal(room.profile.minimum_bond))
      throw new Error("Insufficient bid bond");
    if (amount(bid, 128) > price) price = amount(bid, 128);
  }
  // DealEngine::negotiate sets the exact price to the largest selected floor.
  if (price !== BigInt(deal.price) || price > amount(ask, 128))
    throw new Error("Deal price differs from book");
  const hostMeterKey = meterKey(room, ask, deal);
  await Promise.all(splits.map(async (split) => {
    const owner = hex(split.owner);
    const peer = await node("px_getInferencePeerAt", [owner, String(height)]);
    if (peer.peer_key !== owner || peer.enrolled !== true ||
        peer.delegate !== hex(split.peer_key) || peer.metadata !== hex(split.manifest_digest))
      throw new Error("Peer differs from enrolled bid owner");
  }));

  return {
    hostPeerKey: room.host_key,
    hostMeterKey,
    async waitForFinality(abort) {
      let seen = height;
      for (;;) {
        const current = await reader.height(abort);
        if (current < seen) throw new Error("Regressing market height");
        if (current > seen) {
          seen = current;
          const latest = roomBook(await reader.state(current, abort), deal);
          const record = latest.deals.get(id);
          if (record) {
            checkRecord(record, deal);
            return;
          }
        }
        await waitForPoll(abort);
      }
    },
  };
}
