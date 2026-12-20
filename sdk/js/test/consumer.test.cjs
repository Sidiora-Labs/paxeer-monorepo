const assert = require("node:assert/strict");
const test = require("node:test");
const { Registry } = require("@cosmjs/proto-signing");
const { Encoder, paxProtoRegistry } = require("@sidioralabs/pax-cosmos/encoding");
const { Querier } = require("@sidioralabs/pax-cosmos/rest");

test("CosmJS registry encodes the same bank send as the public codec", () => {
  const registry = new Registry(paxProtoRegistry);
  const send = Encoder.cosmos.bank.v1beta1.MsgSend;
  const value = send.create({ amount: [{ denom: "upax", amount: "1" }] });
  const bytes = registry.encode({ typeUrl: "/" + send.$type, value });
  assert.deepEqual(bytes, send.encode(value).finish());
  assert.deepEqual(send.decode(bytes), value);
});

test("bank queries reject invalid path inputs and HTTP failures", async (t) => {
  const options = { pathPrefix: "https://rest.example" };
  const balances = Querier.cosmos.bank.v1beta1.AllBalances;
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 503 }));
  await assert.rejects(balances({ address: ".." }, options), TypeError);
  await assert.rejects(balances({ address: "pax1example" }, options), /503/);
  assert.equal(fetch.mock.callCount(), 1);
});
