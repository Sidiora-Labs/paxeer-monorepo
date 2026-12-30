import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { NAMES, Usage, lookUp, main } from "../old-records.mjs";

// Written with the Go record types and key functions of modules/layerxcustody, modules/layerxexchange and modules/layerxanchor.
const records = JSON.parse(readFileSync(new URL("records.json", import.meta.url), "utf8"));
const HEAD = 45_000_001;
const b32 = (byte) => `0x${byte.repeat(32)}`;
const b20 = (byte) => `0x${byte.repeat(20)}`;

let url;
let server;
let node;
let requests;

const fresh = () => ({ stores: structuredClone(records), chainId: "hyperpax_125-1", time: "2026-06-21T00:00:00.5Z" });

const bytesField = (number, value) => {
  const length = [];
  for (let left = value.length; ; left >>>= 7) {
    length.push(left > 127 ? (left & 127) | 128 : left);
    if (left <= 127) break;
  }
  return Buffer.concat([Buffer.from([(number << 3) | 2, ...length]), value]);
};

function answer({ method, params }) {
  if (method === "commit") {
    const height = params.height ?? String(HEAD);
    const header = { chain_id: node.chainId, height, time: node.time };
    node.header?.(header, params);
    return { result: { signed_header: { header }, canonical: params.height !== undefined } };
  }
  const [, , store, kind] = params.path.split("/");
  const held = params.height === node.dropped ? undefined : node.stores[store];
  let value = null;
  if (kind === "key" && held?.[params.data] !== undefined) value = Buffer.from(held[params.data], "hex").toString("base64");
  if (kind === "subspace") {
    const pairs = Object.entries(held ?? {}).filter(([key]) => key.startsWith(params.data))
      .map(([key, entry]) => bytesField(1, Buffer.concat([bytesField(1, Buffer.from(key, "hex")), bytesField(2, Buffer.from(entry, "hex"))])));
    value = pairs.length === 0 ? null : Buffer.concat(pairs).toString("base64");
  }
  const response = { code: node.code ?? 0, key: Buffer.from(params.data, "hex").toString("base64"), value, height: node.answersAt ?? params.height };
  node.alter?.(response, params);
  return { result: { response } };
}

before(async () => {
  server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const call = JSON.parse(body);
    requests.push(call);
    if (node.broken) { response.statusCode = 502; response.end("bad gateway"); return; }
    response.end(JSON.stringify({ jsonrpc: "2.0", id: call.id, ...answer(call) }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${server.address().port}/`;
});
after(() => server.close());

const ask = async (name, ...values) => {
  requests = [];
  return lookUp(name, values, url);
};
const value = async (name, ...values) => {
  const result = await ask(name, ...values);
  assert.equal(result.state, "found", JSON.stringify(result));
  return result.value;
};

test("every name returns the whole record the Go types wrote", async () => {
  node = fresh();
  assert.equal(await value("assetByPointer", b20("b1")), b32("a1"));
  assert.deepEqual(await value("getAsset", b32("a1")), { assetId: b32("a1"), denom: "erc20/one", pointer: b20("b1"), enabled: true,
    paused: false, minimumDeposit: "1000", custodyCap: "340282366920938463463374607431768211455", custodied: "5000", released: "20", pending: "7" });
  const second = await value("getAsset", b32("a2"));
  assert.deepEqual([second.enabled, second.paused, second.custodied, second.released, second.pending], [false, true, "0", "0", "0"]);
  assert.equal(await value("nativeAssetId"), b32("a2"));
  assert.equal(await value("depositCount"), "2");
  assert.equal(await value("depositNonce", b20("c1"), b32("a1")), "2");
  const deposit = { depositId: b32("d2"), index: "2", depositor: b20("c1"), beneficiary: b32("c2"), assetId: b32("a1"), denom: "erc20/one",
    amount: "2500", nonce: "1", height: "31000000" };
  assert.deepEqual(await value("getDeposit", b32("d2")), deposit);
  assert.deepEqual(await value("getDepositByIndex", "2"), deposit);
  assert.equal(await value("depositRootAuthority"), b32("72"));
  assert.equal(await value("depositRootRegistered", b32("f1")), true);
  assert.equal(await value("depositRegistrationDigest", b32("f1")), b32("f3"));
  assert.deepEqual(await value("getClaim", b32("e1")), { claimId: b32("e1"), kind: "forced exit", status: "pending", nullifier: b32("e2"),
    withdrawalId: b32("e3"), account: b32("e4"), assetId: b32("a1"), denom: "erc20/one", recipient: b20("e5"), amount: "7",
    batchNumber: "18446744073709551615", anchor: b32("e6"), availableAt: "1790000000" });
  assert.equal(await value("nullifierStatus", b32("e2")), "reserved");
  assert.deepEqual(await value("getIntent", b32("81")), { intentId: b32("81"), kind: "place", status: "pending", owner: b20("82"), nonce: "4",
    height: "32000000", account: b32("83"), assetId: b32("a1"), denom: "erc20/one", amount: "11", depositId: b32("d1"), marketId: b32("84"),
    side: "1", price: "12", quantity: "13", timeInForce: "2", orderId: b32("85"), positionId: b32("86") });
  assert.equal(await value("intentNonce", b20("82")), "5");
});

test("only the id gets 0x when the cap and denomination also look like ids", async () => {
  node = fresh();
  const id = "a3".repeat(32);
  const denom = "ab".repeat(32);
  const cap = "1" + "0".repeat(63);
  node.stores.layerxcustody["10" + id] = Buffer.concat([
    bytesField(1, Buffer.from(id)), bytesField(2, Buffer.from(denom)), bytesField(7, Buffer.from(cap)),
  ]).toString("hex");
  const asset = await value("getAsset", b32("a3"));
  assert.deepEqual([asset.assetId, asset.custodyCap, asset.denom], [b32("a3"), cap, denom]);
  assert.deepEqual(await value("getAsset", asset.assetId), asset);
});

test("an id without a record is not found, and says so only after the store answered", async () => {
  node = fresh();
  for (const name of ["getAsset", "getDeposit", "getClaim", "depositRegistrationDigest", "getIntent"]) {
    assert.equal((await ask(name, b32("99"))).state, "not found", name);
    assert.equal(requests.filter(({ method }) => method === "abci_query").length, 2, name);
  }
  assert.equal((await ask("getDepositByIndex", "3")).state, "not found");
  assert.equal((await ask("assetByPointer", b20("99"))).state, "none set");
  assert.equal(await value("depositRootRegistered", b32("99")), false);
  assert.equal(await value("nullifierStatus", b32("99")), "none");
  assert.equal(await value("depositNonce", b20("99"), b32("a1")), "0");
  assert.equal(await value("intentNonce", b20("99")), "0");
});

const example = (name) => NAMES[name].args.map((kind) => ({ address: b20("99"), bytes32: b32("99"), index: "7" })[kind]);

test("every name is unknown when the node cannot say", async () => {
  const cases = {
    "a store the node does not have": () => { node.stores = {}; },
    "a height the node dropped": () => { node.dropped = String(HEAD - 1); },
    "a refused query": () => { node.code = 26; },
    "an answer for another block": () => { node.answersAt = "5"; },
    "another chain": () => { node.chainId = "other_1-1"; },
    "a node that is down": () => { node.broken = true; },
  };
  for (const [label, change] of Object.entries(cases)) {
    for (const name of Object.keys(NAMES)) {
      node = fresh();
      change();
      const result = await ask(name, ...example(name));
      assert.equal(result.state, "unknown", `${name}: ${label}`);
      assert.ok(result.reason && !("value" in result), `${name}: ${label}`);
      assert.ok(!result.reason.includes("127.0.0.1"), "the node's address is not printed");
    }
  }
});

test("an answer that leaves something out is unknown, also after the store answered", async () => {
  const cases = {
    "no value": (response) => { delete response.value; },
    "an empty value": (response) => { response.value = ""; },
    "a value that is not base64": (response) => { response.value = "%%"; },
    "no key": (response) => { delete response.key; },
    "another key": (response) => { response.key = "/w=="; },
  };
  for (const [label, change] of Object.entries(cases)) {
    for (const first of [true, false]) {
      for (const name of Object.keys(NAMES)) {
        // depositCount is the control counter itself, and an empty list is a real answer.
        if (!first && (name === "depositCount" || (name === "nativeAssetId" && label === "an empty value"))) continue;
        node = fresh();
        let seen = 0;
        node.alter = (response) => { seen += 1; if (first || seen > 1) change(response); };
        assert.equal((await ask(name, ...example(name))).state, "unknown", `${name}: ${label}, ${first ? "first" : "later"} answer`);
      }
    }
  }
  node = fresh();
  node.alter = (response, { path }) => { if (path.endsWith("/subspace")) response.value = ""; };
  assert.equal((await ask("nativeAssetId")).state, "none set");
});

test("the number of deposits is read once, so a second answer cannot turn it into zero", async () => {
  node = fresh();
  let seen = 0;
  node.alter = (response) => { seen += 1; if (seen > 1) response.value = null; };
  assert.equal(await value("depositCount"), "2");
  assert.equal(seen, 1);
});

test("a damaged or foreign record is unknown, never a value", async () => {
  const key = `20${"d1".repeat(32)}`;
  const good = records.layerxcustody[key];
  for (const bad of [good.slice(0, -2), `${good}9a0101`, `${good}ff`, records.layerxcustody[`20${"d2".repeat(32)}`],
    records.layerxcustody[`30${"e1".repeat(32)}`]]) {
    node = fresh();
    node.stores.layerxcustody[key] = bad;
    assert.equal((await ask("getDeposit", b32("d1"))).state, "unknown", bad.slice(-12));
  }
  node = fresh();
  node.stores.layerxcustody["03"] = "02";
  assert.equal((await ask("depositCount")).state, "unknown");
  node = fresh();
  node.stores.layerxcustody["210000000000000001"] = "d2".repeat(32);
  assert.equal((await ask("getDepositByIndex", "1")).state, "unknown");
});

test("exitEligible follows the last rule before the merge", async () => {
  const finalized = 1_782_000_000;
  const at = (seconds) => new Date(seconds * 1000).toISOString();
  node = fresh();
  node.time = at(finalized + 3599);
  assert.equal(await value("exitEligible"), false);
  node.time = at(finalized + 3600);
  assert.equal(await value("exitEligible"), true);
  for (const [key, set] of [["02", "01"], ["52", "0000000000000009"]]) {
    node = fresh();
    node.time = at(finalized);
    node.stores.layerxcustody[key] = set;
    assert.equal(await value("exitEligible"), true, key);
    delete node.stores.layerxanchor["06"];
    assert.equal(await value("exitEligible"), false, "no final checkpoint");
  }
  node = fresh();
  delete node.stores.layerxanchor["050000000000000009"];
  assert.equal(await value("exitEligible"), false, "the checkpoint itself is absent");
});

test("exitEligible requires at least the one-hour minimum in custody settings", async () => {
  for (const settings of ["107d", "107d2800", "107d288f1c"]) {
    node = fresh();
    node.stores.layerxcustody["01"] = settings;
    assert.equal((await ask("exitEligible")).state, "unknown", settings);
  }
});

test("exitEligible compares the signed 64-bit deadline used by the keeper", async () => {
  node = fresh();
  node.time = new Date(1_782_000_000_000).toISOString();
  for (const bound of ["ff".repeat(8) + "7f", "ff".repeat(9) + "01"]) {
    node.stores.layerxcustody["01"] = "107d28" + bound;
    assert.equal(await value("exitEligible"), true, bound);
  }
});

test("exitEligible needs anchor settings before it can report no final checkpoint", async () => {
  for (const invalid of ["null", "9", "[]", "{}"]) {
    node = fresh();
    delete node.stores.layerxanchor["06"];
    node.stores.layerxanchor["01"] = Buffer.from(invalid).toString("hex");
    assert.equal((await ask("exitEligible")).state, "unknown", invalid);
  }
});

test("exitEligible is unknown when the rule or a record is in doubt", async () => {
  const checkpoint = "050000000000000009";
  const altered = (change) => Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(records.layerxanchor[checkpoint], "hex")), ...change })).toString("hex");
  const cases = [
    ["layerxcustody", "51", "0000000000000009"],
    ["layerxcustody", "52", "01"], ["layerxcustody", "52", "000000000000000009"],
    ["layerxcustody", "02", "00"], ["layerxcustody", "02", "0101"], ["layerxcustody", "02", "0000000000000001"],
    ["layerxanchor", "01", "ff"],
    ["layerxanchor", "06", "0000000000000009"], ["layerxanchor", "06", Buffer.from("18446744073709551615").toString("hex")],
    ["layerxanchor", "06", Buffer.from('"9"').toString("hex")],
    ["layerxanchor", checkpoint, "ff"], ["layerxanchor", checkpoint, Buffer.from("null").toString("hex")],
    ["layerxanchor", checkpoint, altered({ batch_number: 8 })], ["layerxanchor", checkpoint, altered({ status: 1 })],
    ["layerxanchor", checkpoint, altered({ finalized_time: undefined })], ["layerxanchor", checkpoint, altered({ finalized_time: -1 })],
  ];
  for (const [store, key, bad] of cases) {
    node = fresh();
    node.stores[store][key] = bad;
    assert.equal((await ask("exitEligible")).state, "unknown", `${store} ${key}: ${bad.slice(0, 40)}`);
  }
  node = fresh();
  delete node.stores.layerxanchor;
  const result = await ask("exitEligible");
  assert.equal(result.state, "unknown");
  assert.match(result.reason, /layerxanchor/u);
});

test("a node that answers with another block or chain than asked is unknown", async () => {
  const other = [["another block", { height: "42000000" }], ["the newest block again", { height: String(HEAD) }], ["no height", { height: undefined }],
    ["another chain", { chain_id: "other_1-1" }]];
  for (const height of [undefined, 45_000_000n]) {
    for (const [label, change] of other) {
      node = fresh();
      node.header = (header, params) => { if (params.height !== undefined) Object.assign(header, change); };
      const result = await lookUp("depositCount", [], url, { height });
      assert.equal(result.state, "unknown", label);
      assert.equal(result.block, null, label);
    }
  }
  for (const height of [undefined, "", "0", "x"]) {
    node = fresh();
    node.header = (header, params) => { if (params.height === undefined) header.height = height; };
    assert.equal((await ask("depositCount")).state, "unknown", `newest block ${height}`);
  }
});

test("all reads of one answer use one block, the newest but one unless a block is named", async () => {
  node = fresh();
  const latest = await ask("getAsset", b32("a1"));
  assert.equal(latest.block, String(HEAD - 1));
  assert.equal(latest.blockTime, node.time);
  assert.equal(latest.proved, false);
  assert.deepEqual([...new Set(requests.filter(({ method }) => method === "abci_query").map(({ params }) => params.height))], [String(HEAD - 1)]);
  assert.equal((await lookUp("depositCount", [], url, { height: 45_000_000n })).block, "45000000");
});

test("wrong input is refused before any request", async () => {
  requests = [];
  for (const args of [[], ["nothing"], ["toString"], ["getAsset"], ["getAsset", "0x12"], ["depositCount", "1"], ["getDepositByIndex", "0"],
    ["getDepositByIndex", "18446744073709551616"], ["depositNonce", b32("a1"), b20("c1")], ["depositCount", "--height", "x"], ["depositCount", "--other"]]) {
    await assert.rejects(main([...args, "--rpc", url]), Usage, args.join(" "));
  }
  for (const bad of ["http://example.com/", "file:///tmp/x", "nonsense"]) await assert.rejects(main(["depositCount", "--rpc", bad]), Usage, bad);
  assert.equal(requests.length, 0);
});

const command = (args, env = {}) => new Promise((resolve) => {
  const child = spawn(process.execPath, [fileURLToPath(new URL("../old-records.mjs", import.meta.url)), ...args], { env });
  let out = "";
  let err = "";
  child.stdout.on("data", (data) => { out += data; });
  child.stderr.on("data", (data) => { err += data; });
  child.on("close", (code) => resolve({ code, out, err }));
});

test("the command prints JSON and tells found, unknown and wrong use apart by exit code", async () => {
  node = fresh();
  requests = [];
  const good = await command(["depositCount"], { OLD_RECORDS_RPC: url });
  assert.equal(good.code, 0, good.err);
  assert.deepEqual(JSON.parse(good.out), { name: "depositCount", arguments: [], state: "found", value: "2", block: String(HEAD - 1),
    blockTime: node.time, proved: false });
  node.broken = true;
  const down = await command(["depositCount", "--rpc", url]);
  assert.equal(down.code, 3);
  assert.equal(JSON.parse(down.out).state, "unknown");
  const wrong = await command(["depositCount"]);
  assert.equal(wrong.code, 2);
  assert.match(wrong.err, /--rpc/u);
  assert.equal((await command(["--help"])).code, 0);
});

async function unknownCommand(...args) {
  requests = [];
  const result = await command([...args, "--rpc", url]);
  assert.equal(result.code, 3, result.out);
  const answer = JSON.parse(result.out);
  assert.equal(answer.state, "unknown");
  assert.equal(Object.hasOwn(answer, "value"), false);
}

for (const [scenario, arrange] of [
  ["no final checkpoint", () => { delete node.stores.layerxanchor["06"]; }],
  ["a missing checkpoint record", () => { delete node.stores.layerxanchor["050000000000000009"]; }],
  ["an exit under way", () => { node.stores.layerxcustody["52"] = "0000000000000009"; }],
  ["an emergency", () => { node.stores.layerxcustody["02"] = "01"; }],
]) {
  for (const [label, settings] of [["missing settings", undefined], ["no bound", "107d"], ["3599 seconds", "107d288f1c"]]) {
    test(`exitEligible is unknown with ${scenario} and ${label}`, async () => {
      node = fresh();
      node.stores.layerxcustody["01"] = settings;
      arrange();
      await unknownCommand("exitEligible");
    });
  }
}

test("an exit in an emergency is unknown when the selected block has no time", async () => {
  node = fresh();
  node.stores.layerxcustody["02"] = "01";
  node.header = (header, params) => { if (params.height !== undefined) delete header.time; };
  await unknownCommand("exitEligible");
});

test("depositCount needs a time on the selected header", async () => {
  node = fresh();
  node.header = (header, params) => { if (params.height !== undefined) delete header.time; };
  await unknownCommand("depositCount");
});

test("getDeposit is unknown when the record holds only its matching ID", async () => {
  node = fresh();
  const id = "d2".repeat(32);
  node.stores.layerxcustody["20" + id] = bytesField(1, Buffer.from(id)).toString("hex");
  await unknownCommand("getDeposit", b32("d2"));
});

test("nativeAssetId is unknown when the native asset lacks its ID", async () => {
  node = fresh();
  node.stores.layerxcustody["10" + "a2".repeat(32)] = bytesField(2, Buffer.from("uhpx")).toString("hex");
  await unknownCommand("nativeAssetId");
});

test("a zero block time cannot date a count", async () => {
  node = fresh();
  node.time = "0001-01-01T00:00:00Z";
  await unknownCommand("depositCount");
});

test("nativeAssetId must match the native asset's store key", async () => {
  node = fresh();
  const assets = node.stores.layerxcustody;
  assets["10" + "a3".repeat(32)] = assets["10" + "a2".repeat(32)];
  delete assets["10" + "a2".repeat(32)];
  await unknownCommand("nativeAssetId");
});
