#!/usr/bin/env node
// Reads the records of the retired custody (0x1013) and exchange (0x1015) from a node's public store query.
// The answer comes from one node and is not proved.
import { pathToFileURL } from "node:url";

const CHAIN_ID = "hyperpax_125-1";
const BASE_DENOM = "uhpx";
const MAX_RESPONSE_BYTES = 32 * 1024 * 1024;
const TIMEOUT_MS = 30_000;

const CLAIM_KIND = ["unspecified", "withdrawal", "forced exit"];
const CLAIM_STATUS = ["none", "pending", "paid", "cancelled"];
const NULLIFIER_STATUS = ["none", "reserved", "consumed", "cancelled"];
const INTENT_KIND = ["unspecified", "deposit", "withdraw", "place", "cancel", "settle"];
const INTENT_STATUS = ["none", "pending"];

// Field order is the protobuf field number, from 1. "s" is text, "u" an unsigned and "i" a signed number, "b" a flag.
const ASSET = { assetId: "s", denom: "s", pointer: "s", enabled: "b", paused: "b", minimumDeposit: "s", custodyCap: "s" };
const TOTALS = { assetId: "s", custodied: "s", released: "s", pending: "s" };
const DEPOSIT = { depositId: "s", index: "u", depositor: "s", beneficiary: "s", assetId: "s", denom: "s", amount: "s",
  nonce: "u", height: "i" };
const CLAIM = { claimId: "s", kind: CLAIM_KIND, status: CLAIM_STATUS, nullifier: "s", withdrawalId: "s", account: "s",
  assetId: "s", denom: "s", recipient: "s", amount: "s", batchNumber: "u", anchor: "s", availableAt: "i" };
const NULLIFIER = { nullifier: "s", status: NULLIFIER_STATUS, claimId: "s", withdrawalId: "s" };
const DEPOSIT_ROOT = { checkpointId: "s", depositRoot: "s", commitment: "s" };
const PARAMS = { authority: "s", networkId: "u", withdrawalDelaySeconds: "u", forcedExitDelaySeconds: "u",
  livenessBoundSeconds: "u", sequencerAuthorizations: "skip", depositRootAuthority: "s" };
const INTENT = { intentId: "s", kind: INTENT_KIND, status: INTENT_STATUS, owner: "s", nonce: "u", height: "i",
  account: "s", assetId: "s", denom: "s", amount: "s", depositId: "s", marketId: "s", side: "u", price: "s",
  quantity: "s", timeInForce: "u", orderId: "s", positionId: "s" };

// A denomination or a decimal amount can also be 64 characters of lowercase hex.
const HEX32_FIELDS = new Set([
  "assetId", "depositId", "beneficiary", "claimId", "nullifier", "withdrawalId", "account", "anchor",
  "checkpointId", "depositRoot", "commitment", "depositRootAuthority", "intentId", "marketId", "orderId", "positionId",
]);

const CUSTODY = "layerxcustody";
const EXCHANGE = "layerxexchange";
const ANCHOR = "layerxanchor";
const FINAL = 2;
// A node answers "empty" for a store it does not have and for a height it no longer keeps.
// Each store holds one record from its first block on, so that record tells the two apart from a real "not found".
// It is a counter in custody and exchange, and the settings in the anchor store.
const CONTROL = { [CUSTODY]: Buffer.from([0x03]), [EXCHANGE]: Buffer.from([0x02]), [ANCHOR]: Buffer.from([0x01]) };

export class Unknown extends Error {}
export class Usage extends Error {}

const text = new TextDecoder("utf-8", { fatal: true });

function fields(bytes) {
  const out = [];
  let at = 0;
  function varint() {
    let value = 0n;
    for (let shift = 0n; shift < 70n; shift += 7n) {
      if (at >= bytes.length) throw new Unknown("a stored record is cut off");
      const byte = bytes[at++];
      value |= BigInt(byte & 0x7f) << shift;
      if (byte < 0x80) {
        if (value >= 1n << 64n) break;
        return value;
      }
    }
    throw new Unknown("a stored record holds a number that is too large");
  }
  while (at < bytes.length) {
    const tag = varint();
    const wire = tag & 7n;
    if (wire === 0n) out.push([Number(tag >> 3n), varint()]);
    else if (wire === 2n) {
      const length = Number(varint());
      if (length > bytes.length - at) throw new Unknown("a stored record is cut off");
      out.push([Number(tag >> 3n), bytes.subarray(at, at + length)]);
      at += length;
    } else throw new Unknown("a stored record has an unknown form");
  }
  return out;
}

export function decode(shape, bytes) {
  const names = Object.keys(shape);
  const record = {};
  for (const [name, type] of Object.entries(shape)) {
    if (type !== "skip") record[name] = type === "s" ? "" : type === "b" ? false : Array.isArray(type) ? type[0] : "0";
  }
  for (const [number, value] of fields(bytes)) {
    const name = names[number - 1];
    const type = shape[name];
    if (type === undefined) throw new Unknown("a stored record has a field this reader does not know");
    if (type === "skip") continue;
    if ((type === "s") !== (typeof value !== "bigint")) throw new Unknown("a stored record has an unknown form");
    if (type === "s") {
      try { record[name] = text.decode(value); } catch { throw new Unknown("a stored record holds unreadable text"); }
      // The modules store a 32-byte id without 0x. The old functions and this command take and give it with 0x.
      if (HEX32_FIELDS.has(name) && /^[0-9a-f]{64}$/u.test(record[name])) record[name] = `0x${record[name]}`;
    } else if (type === "b") record[name] = value !== 0n;
    else if (type === "u") record[name] = value.toString();
    else if (type === "i") record[name] = BigInt.asIntN(64, value).toString();
    else record[name] = type[Number(value)] ?? `unknown (${value})`;
  }
  return record;
}

const counter = (bytes) => {
  if (bytes === undefined) return "0";
  if (bytes.length !== 8) throw new Unknown("a stored counter has an unknown form");
  return Buffer.from(bytes).readBigUInt64BE().toString();
};

const uint64 = (value) => {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64BE(BigInt(value));
  return bytes;
};

const json = (bytes) => {
  try { return JSON.parse(text.decode(bytes)); } catch { throw new Unknown("a stored record has an unknown form"); }
};

const whole = (value) => {
  if (!Number.isSafeInteger(value) || value < 0) throw new Unknown("a stored record holds a number this reader cannot use");
  return value;
};

const hash = (bytes) => {
  if (bytes.length !== 32) throw new Unknown("a stored reference has an unknown form");
  return `0x${Buffer.from(bytes).toString("hex")}`;
};

const sameHex = (left, right) => left.replace(/^0x/iu, "").toLowerCase() === right.replace(/^0x/iu, "").toLowerCase();

export class StoreReader {
  constructor(url, { height, chainId = CHAIN_ID, fetch: request = fetch } = {}) {
    let parsed;
    try { parsed = new URL(url); } catch { throw new Usage("--rpc must be a URL"); }
    if (parsed.protocol !== "https:"
      && !(parsed.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname))) {
      throw new Usage("--rpc must use https, or http on this machine");
    }
    this.url = parsed;
    this.wanted = height;
    this.chainId = chainId;
    this.request = request;
    this.controls = new Map();
  }

  async call(method, params) {
    let body;
    try {
      const response = await this.request(this.url, { method: "POST", redirect: "error",
        headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS),
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
      const chunks = [];
      let size = 0;
      for await (const chunk of response.body) {
        size += chunk.length;
        if (size > MAX_RESPONSE_BYTES) throw new Error("too large");
        chunks.push(chunk);
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch (error) {
      throw new Unknown(`the node gave no usable answer to ${method} (${error.name === "TimeoutError" ? "timeout" : error.message})`);
    }
    if (body?.error || !body?.result) throw new Unknown(`the node refused ${method}`);
    return body.result;
  }

  // The newest block has no stored state yet on every node, so the default is the block before it.
  async open() {
    const header = async (params) => (await this.call("commit", params)).signed_header?.header;
    const check = (found) => {
      if (found?.chain_id !== this.chainId) throw new Unknown(`the node does not serve ${this.chainId}`);
      return found;
    };
    let height = this.wanted;
    if (height === undefined) {
      const newest = check(await header({}));
      if (!/^[1-9][0-9]{0,18}$/u.test(newest.height)) throw new Unknown("the node gave no block number");
      height = BigInt(newest.height) - 1n;
    }
    const found = check(await header({ height: String(height) }));
    if (found.height !== String(height)) throw new Unknown("the node answered for another block");
    if (typeof found.time !== "string" || !(Date.parse(found.time) > 0)) {
      throw new Unknown("the node gave no usable block time");
    }
    this.height = found.height;
    this.time = found.time;
  }

  async query(store, kind, key) {
    const { response } = await this.call("abci_query", { path: `/store/${store}/${kind}`,
      data: Buffer.from(key).toString("hex"), height: this.height, prove: false });
    if (!response || response.code !== 0) throw new Unknown(`the node could not read ${store} at block ${this.height}`);
    if (response.height !== this.height) throw new Unknown("the node answered for another block");
    if (response.key !== Buffer.from(key).toString("base64")) throw new Unknown("the node answered for another record");
    // An absent record is null. An empty text is only an empty list.
    if (response.value === null || (kind === "subspace" && response.value === "")) return undefined;
    if (typeof response.value !== "string" || response.value === "") throw new Unknown("the node left the value out of its answer");
    const value = Buffer.from(response.value, "base64");
    if (value.toString("base64") !== response.value) throw new Unknown("the node sent a value that is not base64");
    return value;
  }

  async read(store, kind, ...parts) {
    if (!this.controls.has(store)) this.controls.set(store, await this.query(store, "key", CONTROL[store]));
    const control = this.controls.get(store);
    if (control === undefined) throw new Unknown(`this node holds no ${store} records at block ${this.height}`);
    if (store === ANCHOR) {
      // layerxanchor/types.Params always writes network_id, even when it is zero.
      if (whole(json(control)?.network_id) > 0xffffffff) throw new Unknown("the anchor settings have an invalid network id");
    } else counter(control);
    const key = Buffer.concat(parts.map((part) => Buffer.from(part)));
    return kind === "key" && key.equals(CONTROL[store]) ? control : this.query(store, kind, key);
  }

  key(store, ...parts) { return this.read(store, "key", ...parts); }

  async all(store, prefix) {
    const value = await this.read(store, "subspace", [prefix]);
    return value === undefined ? [] : fields(value).map(([, pair]) => {
      const parts = fields(pair);
      const key = parts.find(([number]) => number === 1)?.[1];
      const entry = parts.find(([number]) => number === 2)?.[1];
      if (key?.length !== 33 || key[0] !== prefix || !Buffer.isBuffer(entry)) {
        throw new Unknown("the node sent a list this reader does not know");
      }
      return { id: hash(key.subarray(1)), bytes: entry };
    });
  }
}

const found = (value) => ({ state: "found", value });
const missing = { state: "not found" };
const none = { state: "none set" };

async function record(reader, store, prefix, shape, id, field) {
  const bytes = await reader.key(store, [prefix], id);
  if (bytes === undefined) return undefined;
  const value = decode(shape, bytes);
  if (!sameHex(value[field], Buffer.from(id).toString("hex"))) throw new Unknown("the stored record names another id");
  return value;
}

const params = async (reader) => {
  const bytes = await reader.key(CUSTODY, [0x01]);
  return bytes === undefined ? undefined : decode(PARAMS, bytes);
};

const deposit = async (reader, id) => {
  const value = await record(reader, CUSTODY, 0x20, DEPOSIT, id, "depositId");
  if (value === undefined) return missing;
  if (!PARSERS.index(value.index) || !PARSERS.address(value.depositor) || !PARSERS.bytes32(value.beneficiary)
      || !PARSERS.bytes32(value.assetId) || !value.denom || !/^[1-9][0-9]*$/u.test(value.amount)
      || !PARSERS.index(value.nonce) || !PARSERS.index(value.height)) {
    throw new Unknown("the stored deposit is incomplete");
  }
  return found(value);
};

export const NAMES = {
  assetByPointer: { args: ["address"], async run(reader, pointer) {
    const id = await reader.key(CUSTODY, [0x11], pointer);
    if (id === undefined) return none;
    hash(id);
    return await record(reader, CUSTODY, 0x10, ASSET, id, "assetId") === undefined ? none : found(hash(id));
  } },
  getAsset: { args: ["bytes32"], async run(reader, id) {
    const asset = await record(reader, CUSTODY, 0x10, ASSET, id, "assetId");
    if (asset === undefined) return missing;
    const { custodied, released, pending } = await record(reader, CUSTODY, 0x12, TOTALS, id, "assetId")
      ?? { custodied: "0", released: "0", pending: "0" };
    return found({ ...asset, custodied, released, pending });
  } },
  nativeAssetId: { args: [], async run(reader) {
    for (const { id, bytes } of await reader.all(CUSTODY, 0x10)) {
      const asset = decode(ASSET, bytes);
      if (asset.denom !== BASE_DENOM) continue;
      if (!sameHex(asset.assetId, id)) throw new Unknown("the native asset does not match its stored id");
      return found(id);
    }
    return none;
  } },
  depositCount: { args: [], run: async (reader) => found(counter(await reader.key(CUSTODY, [0x03]))) },
  depositNonce: { args: ["address", "bytes32"],
    run: async (reader, depositor, asset) => found(counter(await reader.key(CUSTODY, [0x22], depositor, asset))) },
  getDeposit: { args: ["bytes32"], run: deposit },
  getDepositByIndex: { args: ["index"], async run(reader, index) {
    const id = await reader.key(CUSTODY, [0x21], uint64(index));
    if (id === undefined) return missing;
    hash(id);
    const answer = await deposit(reader, id);
    if (answer.state === "found" && answer.value.index !== String(index)) throw new Unknown("the stored record names another index");
    return answer;
  } },
  depositRootAuthority: { args: [], async run(reader) {
    const key = (await params(reader))?.depositRootAuthority;
    return key ? found(key) : none;
  } },
  depositRootRegistered: { args: ["bytes32"],
    run: async (reader, id) => found(await record(reader, CUSTODY, 0x60, DEPOSIT_ROOT, id, "checkpointId") !== undefined) },
  depositRegistrationDigest: { args: ["bytes32"], async run(reader, id) {
    const root = await record(reader, CUSTODY, 0x60, DEPOSIT_ROOT, id, "checkpointId");
    return root === undefined ? missing : found(root.commitment);
  } },
  getClaim: { args: ["bytes32"], async run(reader, id) {
    const claim = await record(reader, CUSTODY, 0x30, CLAIM, id, "claimId");
    return claim === undefined ? missing : found(claim);
  } },
  nullifierStatus: { args: ["bytes32"],
    run: async (reader, id) => found((await record(reader, CUSTODY, 0x40, NULLIFIER, id, "nullifier"))?.status ?? "none") },
  // The rule of the last version before the merge: a final checkpoint exists, and an exit is under way, an emergency
  // was declared, or no checkpoint became final for the set time. That version took its checkpoints from the anchor
  // store. An earlier one kept them in the custody store, so checkpoints found there leave the rule in doubt.
  exitEligible: { args: [], async run(reader) {
    // An omitted protobuf field decodes as zero. Custody requires at least one hour.
    const bound = (await params(reader))?.livenessBoundSeconds;
    if (bound === undefined || BigInt(bound) < 3600n) throw new Unknown("the node does not hold what the rule needs");
    if (await reader.key(CUSTODY, [0x51]) !== undefined) throw new Unknown("this block holds checkpoints of an earlier rule");
    const latest = await reader.key(ANCHOR, [0x06]);
    if (latest === undefined) return found(false);
    const batch = whole(json(latest));
    const bytes = await reader.key(ANCHOR, [0x05], uint64(batch));
    if (bytes === undefined) return found(false);
    const checkpoint = json(bytes);
    if (whole(checkpoint?.batch_number) !== batch) throw new Unknown("the stored record names another checkpoint");
    if (checkpoint.status !== FINAL) throw new Unknown("the newest final checkpoint is not marked final");
    const finalizedAt = whole(checkpoint.finalized_time);
    const exit = await reader.key(CUSTODY, [0x52]);
    if (exit !== undefined) counter(exit);
    const emergency = await reader.key(CUSTODY, [0x02]);
    if (emergency !== undefined && !(emergency.length === 1 && emergency[0] === 1)) throw new Unknown("a stored flag has an unknown form");
    if (exit !== undefined || emergency !== undefined) return found(true);
    const now = Math.floor(Date.parse(reader.time) / 1000);
    // ExitEligible in keeper/claims.go adds the time and bound as signed int64.
    const deadline = BigInt.asIntN(64, BigInt(finalizedAt) + BigInt(bound));
    return found(BigInt(now) >= deadline);
  } },
  getIntent: { args: ["bytes32"], async run(reader, id) {
    const intent = await record(reader, EXCHANGE, 0x10, INTENT, id, "intentId");
    return intent === undefined ? missing : found(intent);
  } },
  intentNonce: { args: ["address"], run: async (reader, owner) => found(counter(await reader.key(EXCHANGE, [0x20], owner))) },
};

const PARSERS = {
  address: (value) => /^0x[0-9a-f]{40}$/iu.test(value) ? Buffer.from(value.slice(2), "hex") : undefined,
  bytes32: (value) => /^0x[0-9a-f]{64}$/iu.test(value) ? Buffer.from(value.slice(2), "hex") : undefined,
  index: (value) => /^[1-9][0-9]{0,19}$/u.test(value) && BigInt(value) < 1n << 64n ? BigInt(value) : undefined,
};

export async function lookUp(name, values, url, options) {
  if (!Object.hasOwn(NAMES, name)) throw new Usage(`unknown name: ${name}`);
  const { args, run } = NAMES[name];
  if (values.length !== args.length) throw new Usage(`${name} takes ${args.length === 0 ? "no value" : args.join(" and ")}`);
  const parsed = values.map((value, index) => {
    const result = PARSERS[args[index]](value);
    if (result === undefined) throw new Usage(`${value} is not a valid ${args[index]}`);
    return result;
  });
  const reader = new StoreReader(url, options);
  let answer;
  try {
    await reader.open();
    answer = await run(reader, ...parsed);
  } catch (error) {
    if (!(error instanceof Unknown)) throw error;
    answer = { state: "unknown", reason: error.message };
  }
  return { name, arguments: values, ...answer, block: reader.height ?? null, blockTime: reader.time ?? null, proved: false };
}

const usage = () => `usage: node old-records.mjs NAME [VALUE ...] --rpc URL [--height BLOCK]

${Object.entries(NAMES).map(([name, { args }]) => `  ${[name, ...args.map((arg) => arg.toUpperCase())].join(" ")}`).join("\n")}
`;

export async function main(argv) {
  const values = [];
  let url = process.env.OLD_RECORDS_RPC;
  let height;
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === "--help") return { code: 0, out: usage() };
    if (argv[index] === "--rpc") url = argv[index += 1];
    else if (argv[index] === "--height") {
      height = PARSERS.index(argv[index += 1] ?? "");
      if (height === undefined) throw new Usage("--height must be a block number");
    } else if (argv[index].startsWith("--")) throw new Usage(`unknown option: ${argv[index]}`);
    else values.push(argv[index]);
  }
  if (values.length === 0) throw new Usage("name one of the old functions");
  if (!url) throw new Usage("give the consensus RPC of a node with --rpc or OLD_RECORDS_RPC");
  const answer = await lookUp(values[0], values.slice(1), url, { height });
  return { code: answer.state === "unknown" ? 3 : 0, out: `${JSON.stringify(answer, null, 2)}\n` };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { code, out } = await main(process.argv.slice(2));
    process.stdout.write(out);
    process.exitCode = code;
  } catch (error) {
    if (!(error instanceof Usage)) throw error;
    process.stderr.write(`${error.message}\n\n${usage()}`);
    process.exitCode = 2;
  }
}
