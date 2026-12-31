import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { createServer } from "node:http";
import test from "node:test";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { decodeRawEip1559, encodeSequencerReceipt, encodeUnsignedEip1559, keccak256, recoverEip1559Sender } from "@sidioralabs/layerx-sdk";
import { KeptOffer, MiddlewareError, PAX_ASSET, PaymentRpc, ReceiptPayloadAuthority, SellerMiddleware, ShopWallet, encodePaymentRequiredHeader, walletPayTo } from "@sidioralabs/layerx-seller-middleware";
import { BuyerMiddleware, WalletBuyer } from "../dist/index.js";

const hex = (value) => `0x${Buffer.from(value).toString("hex")}`;
const sha256 = (...values) => createHash("sha256").update(Buffer.concat(values.map((value) => Buffer.from(value)))).digest();
const zero = new Uint8Array(32);
const pair = generateKeyPairSync("ed25519");
const pin = { keyId: new Uint8Array(32).fill(0x55), first_height: 1n, last_height: 1000n,
  publicKey: new Uint8Array(pair.publicKey.export({ type: "spki", format: "der" }).subarray(-32)) };
const shop = `0x${"a1".repeat(20)}`;
const url = "https://shop.example/report";
const expiresAt = "2000000000";
const price = 1_250_000_000_000_000_000n;
const refuses = (code) => (error) => error instanceof MiddlewareError && error.code === code;

function rlp(value) {
  if (Array.isArray(value)) return prefix(Buffer.concat(value.map(rlp)), 192);
  return value.length === 1 && value[0] < 128 ? Buffer.from(value) : prefix(Buffer.from(value), 128);
}
function prefix(payload, base) {
  if (payload.length < 56) return Buffer.concat([Buffer.of(base + payload.length), payload]);
  const length = integer(BigInt(payload.length));
  return Buffer.concat([Buffer.of(base + 55 + length.length), length, payload]);
}
function integer(value) {
  const digits = value === 0n ? "" : value.toString(16);
  return Buffer.from(digits.padStart(digits.length + digits.length % 2, "0"), "hex");
}

const key = new Uint8Array(32).fill(1);
const address = `0x${Buffer.from(keccak256(secp256k1.getPublicKey(key, false).slice(1)).slice(12)).toString("hex")}`;

function signer(change = (transaction) => transaction) {
  const signed = [];
  return { signed, address, signTransaction: async (asked) => {
    const t = change(asked);
    const signature = secp256k1.sign(keccak256(encodeUnsignedEip1559(t)), key, { prehash: false, format: "recovered" });
    const { r, s } = secp256k1.Signature.fromBytes(signature, "recovered");
    signed.push(t);
    return hex(Buffer.concat([Buffer.of(2), rlp([integer(t.chainId), integer(t.nonce), integer(t.maxPriorityFeePerGas),
      integer(t.maxFeePerGas), integer(t.gasLimit), t.to, integer(t.value), t.data, [], integer(BigInt(signature[0])), integer(r), integer(s)])]));
  } };
}

function signedReceipt(raw, resultCode = 0) {
  const transaction = decodeRawEip1559(raw);
  const word = (value) => new Uint8Array(Buffer.concat([Buffer.alloc(12), Buffer.from(value)]));
  const batchId = new Uint8Array(32); batchId[31] = 7;
  const body = Buffer.alloc(113); body[108] = 4; body.write("uhpx", 109); sha256(Buffer.alloc(0)).copy(body, 68);
  const receipt = {
    protocolVersion: 2, activityId: keccak256(raw), globalSequence: 1n, previousStateRoot: zero, resultingStateRoot: new Uint8Array(32).fill(1),
    activityRoot: new Uint8Array(sha256(Buffer.alloc(0))), resultCode,
    effects: [{ moduleId: 12, ordinal: 0, eventType: 0, kind: 1, monetary: false, transferSetRoot: zero, body: new Uint8Array(body) }],
    feeCharged: 42000n, batchId, moduleId: 12, moduleVersion: 1, parameterVersion: 0, operation: 2,
    asset: new Uint8Array(sha256(Buffer.from("uhpx"))), amount: transaction.value,
    from: word(Buffer.from(recoverEip1559Sender(raw).slice(2), "hex")), fromBalanceBefore: 0n, fromBalanceAfter: 0n,
    fromSequence: transaction.nonce, to: word(transaction.to), toBalanceBefore: 0n, toBalanceAfter: 0n,
    transferSetRoot: zero, authorizationHash: zero, contextHash: pin.keyId, timestamp: 1n, sequencerSignature: new Uint8Array(64),
  };
  receipt.sequencerSignature = new Uint8Array(sign(null, sha256(Buffer.from("LXP/v1/receipt\0"), encodeSequencerReceipt(receipt, false)), pair.privateKey));
  return encodeSequencerReceipt(receipt);
}

function nodeReceipt(raw, txHash, resultCode = 0) {
  const bytes = Buffer.from(raw.slice(2), "hex");
  const { nonce, to } = decodeRawEip1559(bytes);
  const none = `0x${"0".repeat(40)}`;
  return { rung: "receipted", txHash, nonce: `0x${nonce.toString(16)}`, seq: "0x1", height: "0x7", index: "0x0", timestamp: "0x1", status: "0x1",
    returnData: "0x", logs: [], gasUsed: "0x0", cumulativeGasUsed: "0x0", effectiveGasPrice: "0x0", paymentDenom: "uhpx", feeDenom: "uhpx",
    feeAmount: "0xa410", sponsor: none, from: address, to: hex(to), contractAddress: none, vmError: "", keyId: hex(pin.keyId),
    signingKey: hex(pin.publicKey), receipt: hex(signedReceipt(bytes, resultCode)) };
}

const count = (value) => `0x${value.toString(16)}`;
function described(raw, hash) {
  const t = decodeRawEip1559(Buffer.from(raw.slice(2), "hex"));
  return { type: "0x2", hash, chainId: count(t.chainId), nonce: count(t.nonce), maxPriorityFeePerGas: count(t.maxPriorityFeePerGas),
    maxFeePerGas: count(t.maxFeePerGas), gas: count(t.gasLimit), to: hex(t.to), value: count(t.value), input: hex(t.data), accessList: [],
    yParity: count(BigInt(t.yParity)), r: count(BigInt(typeof t.r === "bigint" ? t.r : hex(t.r))), s: count(BigInt(typeof t.s === "bigint" ? t.s : hex(t.s))) };
}

/** A loopback node that keeps what it is sent; `behave` may change any answer. */
async function node(t, behave = () => undefined) {
  const landed = new Map(); const sends = []; const calls = [];
  const server = createServer((request, response) => {
    let text = "";
    request.on("data", (part) => { text += part; });
    request.on("end", () => {
      const { id, method, params } = JSON.parse(text);
      calls.push(method);
      const answer = behave({ method, params, calls, landed, sends }) ?? (() => {
        switch (method) {
          case "eth_chainId": return { result: "0x7d" };
          case "eth_getCode": return { result: "0x" };
          case "eth_estimateGas": return { result: "0x5700" };
          case "eth_gasPrice": return { result: "0x3b9aca00" };
          case "eth_maxPriorityFeePerGas": return { result: "0x1" };
          case "eth_getTransactionCount": return { result: `0x${landed.size.toString(16)}` };
          case "eth_sendRawTransaction": {
            sends.push(params[0]);
            const hash = hex(keccak256(Buffer.from(params[0].slice(2), "hex")));
            landed.set(hash, params[0]);
            return { result: hash };
          }
          case "eth_getTransactionReceipt": return { result: landed.has(params[0])
            ? { transactionHash: params[0], blockNumber: "0x7", status: "0x1" } : null };
          case "eth_getTransactionByHash": return { result: landed.has(params[0]) ? described(landed.get(params[0]), params[0]) : null };
          case "pax_sequencerReceipt": {
            const raw = landed.get(params[0]);
            return { result: raw === undefined ? null : nodeReceipt(raw, params[0]) };
          }
          default: return { error: { code: -32601, message: "no such method" } };
        }
      })();
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ jsonrpc: "2.0", id, ...answer }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { rpc: new PaymentRpc(`http://127.0.0.1:${server.address().port}`), landed, sends, calls };
}

function memory() {
  const kept = new Map();
  return { kept, get: async (id) => kept.get(id),
    putIfAbsent: async (id, payment) => { if (!kept.has(id)) kept.set(id, payment); return kept.get(id); },
    remove: async (id, payment) => { if (kept.get(id)?.rawTransaction === payment.rawTransaction) kept.delete(id); } };
}

function offers() {
  const kept = new Map();
  return { kept, get: async (resource) => structuredClone(kept.get(resource)),
    keep: async (made) => { if (!kept.has(made.resource.url)) kept.set(made.resource.url, structuredClone(made)); return structuredClone(kept.get(made.resource.url)); } };
}

function offer(changes = {}) {
  return { scheme: "exact", network: "eip155:125", amount: price.toString(), asset: PAX_ASSET, payTo: walletPayTo(shop),
    maxTimeoutSeconds: 120, extra: { paxeer: { commitment: "receipted", method: "transfer", expiresAt } }, ...changes };
}
const listed = { x402Version: 2, resource: { url }, accepts: [offer()] };
const required = (changes, resource = url) => encodePaymentRequiredHeader({ x402Version: 2, resource: { url: resource }, accepts: [offer(changes)] });

function buyer(rpc, changes = {}) {
  return new WalletBuyer({ wallet: signer(), rpc, network: "eip155:125", receiptKeys: [pin], store: memory(),
    maximumAmount: 2n * price, maximumFee: 10n ** 15n, maximumPolls: 3, wait: async () => {}, ...changes });
}

test("a wallet pays a real shop kit with one ordinary transfer", async (t) => {
  const { rpc, sends } = await node(t);
  const kept = new Map(); let released = 0;
  const seller = new SellerMiddleware({
    paymentRequired: listed, offer: await KeptOffer.open(offers(), listed), receiptKeys: [pin], authority: new ReceiptPayloadAuthority([pin]),
    wallets: [await ShopWallet.open(rpc, "eip155:125", shop)],
    fulfillments: { get: async (id) => structuredClone(kept.get(id)), fulfill: async (proposed, release) => {
      const stored = { ...proposed, resource: await release() }; kept.set(proposed.idempotencyKey, structuredClone(stored)); return stored; } },
  });
  const fetch = async (_input, init) => {
    const signature = new Headers(init.headers).get("PAYMENT-SIGNATURE");
    const result = await seller.handle("buyer", signature ?? undefined, async () => { released += 1; return "report"; });
    return new Response(result.kind === "released" ? result.resource : null, { status: result.status, headers: result.headers });
  };
  const wallet = signer(); const store = memory();
  const middleware = buyer(rpc, { wallet, store, fetch });
  const paid = await middleware.fetch(url, {}, "order-1");
  assert.equal(paid.kind, "paid");
  assert.equal(await paid.response.text(), "report");
  assert.equal(paid.payment.verification.payment.amount, price);
  assert.equal(wallet.signed.length, 1);
  assert.equal(hex(wallet.signed[0].to), shop);
  assert.equal(wallet.signed[0].value, price);
  assert.equal(wallet.signed[0].data.length, 32);
  assert.equal(JSON.stringify(paid.settlement).includes(store.kept.get("order-1").orderSecret), false);
  assert.equal((await middleware.fetch(url, {}, "order-1")).kind, "paid");
  assert.equal(sends.length, 1);
  assert.equal(released, 1);
});

test("a payment that the network has already committed is ready for an offer that asks for a signed receipt", async (t) => {
  const { rpc } = await node(t, ({ method, params, landed }) => {
    const raw = method === "pax_sequencerReceipt" ? landed.get(params[0]) : undefined;
    return raw === undefined ? undefined
      : { result: { ...nodeReceipt(raw, params[0]), rung: "committed", blockNumber: "0x7", blockHash: hex(new Uint8Array(32).fill(9)) } };
  });
  const paid = await buyer(rpc).prepare(url, required(), "order-1");
  assert.equal(paid.kind, "ready");
  assert.equal(paid.payment.verificationLevel, "receipted");
  assert.equal(paid.payment.verification.rung, "receipted");
  const { paxeer } = offer().extra;
  await assert.rejects(buyer(rpc).prepare(url, required({ extra: { paxeer: { ...paxeer, commitment: "committed" } } }), "order-2"));
});

test("only a word the network uses for a signed receipt makes a payment ready", async (t) => {
  let word;
  const { rpc, sends } = await node(t, ({ method, params, landed }) => {
    const raw = method === "pax_sequencerReceipt" ? landed.get(params[0]) : undefined;
    if (raw === undefined) return undefined;
    const { rung: _rung, ...rest } = nodeReceipt(raw, params[0]);
    return { result: word === undefined ? rest : { ...rest, rung: word } };
  });
  const store = memory();
  const ask = () => buyer(rpc, { store }).prepare(url, required(), "order-1");
  word = "submitted";
  assert.equal((await ask()).kind, "pending");
  for (word of [undefined, "", "unknown", "sequenced", "failed", "Receipted", 1, null]) await assert.rejects(ask());
  word = "receipted";
  assert.equal((await ask()).kind, "ready");
  word = "committed";
  assert.equal((await ask()).kind, "ready");
  assert.equal(sends.length, 1);
});

test("a wallet offer that asks for more than a signed receipt is refused before anything is paid", async (t) => {
  const { rpc, sends } = await node(t);
  const more = { extra: { paxeer: { ...offer().extra.paxeer, commitment: "committed" } } };
  await assert.rejects(buyer(rpc).prepare(url, required(more), "order-1"), refuses("unsupported-payment"));
  const terms = { ...listed, accepts: [offer(more)] };
  const [kept, wallet] = [await KeptOffer.open(offers(), terms), await ShopWallet.open(rpc, "eip155:125", shop)];
  assert.throws(() => new SellerMiddleware({ paymentRequired: terms, offer: kept, receiptKeys: [pin],
    authority: new ReceiptPayloadAuthority([pin]), wallets: [wallet], fulfillments: { get: async () => undefined, fulfill: async () => undefined } }),
  refuses("unsupported-payment"));
  assert.equal(sends.length, 0);
});

test("the paid request carries the same method, headers and body as the first one", async (t) => {
  const { rpc, sends } = await node(t);
  const seen = [];
  const server = createServer(async (request, response) => {
    const parts = []; for await (const part of request) parts.push(part);
    const paid = request.headers["payment-signature"] !== undefined;
    seen.push([paid, request.method, request.headers.authorization, request.headers["content-type"], Buffer.concat(parts).toString()]);
    response.writeHead(paid ? 500 : 402, paid ? {} : { "PAYMENT-REQUIRED": required({}, `http://127.0.0.1:${server.address().port}/order`) }).end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const shopUrl = `http://127.0.0.1:${server.address().port}/order`;
  const own = { authorization: "Bearer mine", "content-type": "application/json" };
  const stream = () => new Blob(['{"size":2}']).stream();
  const whole = new Request(shopUrl, { method: "POST", headers: own, body: '{"size":2}' });
  const ways = [[whole, {}], [whole, {}], [new Request(shopUrl, { method: "POST", headers: own, body: stream(), duplex: "half" }), {}],
    [shopUrl, { method: "POST", headers: own, body: stream(), duplex: "half" }], [new URL(shopUrl), { method: "POST", headers: own, body: '{"size":2}' }]];
  const store = memory();
  for (const [input, init] of ways) {
    seen.length = 0;
    const answer = await buyer(rpc, { store }).fetch(input, init, "order-1");
    assert.deepEqual([answer.kind, answer.status], ["not-opened", 500]);
    assert.deepEqual(seen, [false, true].map((paid) => [paid, "POST", "Bearer mine", "application/json", '{"size":2}']));
  }
  // A body that sets its own form keeps it beside the caller's headers, also through a wrapper that hands both values on.
  const form = () => { const made = new FormData(); made.set("size", "2"); return made; };
  const wrapper = (address, options) => globalThis.fetch(address, options);
  for (const [body, type, sent] of [[form, /^multipart\/form-data; boundary=/u, /name="size"\r\n\r\n2\r\n/u],
    [() => new URLSearchParams({ size: "2" }), /^application\/x-www-form-urlencoded;charset=UTF-8$/u, /^size=2$/u],
    [() => "size 2", /^text\/plain;charset=UTF-8$/u, /^size 2$/u]]) {
    for (const changes of [{}, { fetch: wrapper }]) {
      seen.length = 0;
      const answer = await buyer(rpc, { store, ...changes }).fetch(shopUrl, { method: "POST", headers: { authorization: "Bearer mine" }, body: body() }, "order-1");
      assert.deepEqual([answer.kind, answer.status], ["not-opened", 500]);
      assert.deepEqual(seen.map(([paid, method, name]) => [paid, method, name]), [[false, "POST", "Bearer mine"], [true, "POST", "Bearer mine"]]);
      assert.match(seen[0][3], type);
      assert.match(seen[0][4], sent);
      assert.deepEqual(seen[1].slice(3), seen[0].slice(3));
    }
  }
  const used = new Request(shopUrl, { method: "POST", body: "x" }); await used.text();
  await assert.rejects(buyer(rpc).fetch(used, {}, "order-2"), TypeError);
  assert.equal(sends.length, 1);
});

test("without keys of its own a buyer believes only the keys that come with the kit", async (t) => {
  const { rpc, sends } = await node(t);
  const store = memory();
  const { receiptKeys: _keys, ...rest } = { wallet: signer(), rpc, network: "eip155:125", receiptKeys: [pin], store,
    maximumAmount: price, maximumFee: 10n ** 16n, maximumPolls: 0, wait: async () => {} };
  assert.equal((await new WalletBuyer(rest).prepare(url, required(), "order-1")).kind, "pending");
  assert.equal((await buyer(rpc, { store }).prepare(url, required(), "order-1")).kind, "ready");
  assert.equal(sends.length, 1);
  assert.throws(() => new WalletBuyer({ ...rest, network: "eip155:1" }), refuses("unsupported-payment"));
  assert.throws(() => new WalletBuyer({ ...rest, receiptKeys: [] }), refuses("unsupported-payment"));
});

test("the payment is kept before it is sent and a lost answer never pays twice", async (t) => {
  const store = memory(); let kept;
  const { rpc, sends, landed } = await node(t, ({ method, params, landed: all, sends: out }) => {
    if (method !== "eth_sendRawTransaction") return undefined;
    kept = store.kept.get("order-1")?.rawTransaction === params[0];
    out.push(params[0]);
    if (out.length === 1) return { error: { code: -32000, message: "lost" } };
    all.set(hex(keccak256(Buffer.from(params[0].slice(2), "hex"))), params[0]);
    return { error: { code: -32000, message: "already known" } };
  });
  const first = await buyer(rpc, { store }).prepare(url, required(), "order-1");
  assert.equal(kept, true);
  assert.equal(first.kind, "pending");
  assert.equal(first.nonceUsed, false);
  assert.equal(first.sendError.code, -32000);
  const wallet = signer();
  const second = await buyer(rpc, { store, wallet }).prepare(url, required(), "order-1");
  assert.equal(second.kind, "ready");
  assert.equal(second.payment.txHash, first.txHash);
  assert.equal(wallet.signed.length, 0);
  assert.equal(new Set(sends).size, 1);
  assert.equal(landed.size, 1);
});

test("a machine that does not hold the receipt is asked again", async (t) => {
  const { rpc } = await node(t, ({ method, calls }) => method === "pax_sequencerReceipt"
    && calls.filter((name) => name === method).length < 3 ? { error: { code: -32000, message: "served by sequencer" } } : undefined);
  assert.equal((await buyer(rpc).prepare(url, required(), "order-1")).kind, "ready");
});

test("orders placed together take one place each", async (t) => {
  const { rpc, landed } = await node(t);
  const wallet = signer(); const middleware = buyer(rpc, { wallet });
  const results = await Promise.all(["a", "b", "c", "a"].map((id) => middleware.prepare(url, required(), id)));
  assert.deepEqual(results.map(({ kind }) => kind), ["ready", "ready", "ready", "ready"]);
  assert.deepEqual(wallet.signed.map(({ nonce }) => nonce), [0n, 1n, 2n]);
  assert.equal(landed.size, 3);
  assert.equal(results[0].payment.txHash, results[3].payment.txHash);
});

test("nothing is signed for an offer outside the buyer's limits", async (t) => {
  const { rpc, sends } = await node(t);
  const wallet = signer();
  const other = await node(t, ({ method }) => method === "eth_chainId" ? { result: "0x7e" } : undefined);
  const contract = await node(t, ({ method }) => method === "eth_getCode" ? { result: "0x60" } : undefined);
  const heavy = await node(t, ({ method }) => method === "eth_estimateGas" ? { result: "0xfffff" } : undefined);
  for (const [endpoint, changes, header] of [
    [rpc, { maximumAmount: price - 1n }, required()], [rpc, { maximumFee: 1n }, required()],
    [rpc, {}, required({ network: "eip155:126" })], [rpc, {}, required({ extra: { paxeer: { commitment: "committed", method: "transfer", expiresAt } } })],
    [rpc, {}, required({ extra: { paxeer: { commitment: "receipted", method: "transfer", expiresAt, payer: "33".repeat(32) } } })],
    [rpc, {}, required({ extra: { paxeer: { commitment: "receipted" } } })], [rpc, {}, required({ extra: { paxeer: { commitment: "receipted", method: "draw" } } })],
    [rpc, {}, required({ payTo: walletPayTo(address) })], [other.rpc, {}, required()], [contract.rpc, {}, required()], [heavy.rpc, {}, required()],
  ]) await assert.rejects(buyer(endpoint, { wallet, ...changes }).prepare(url, header, "order-1"), refuses("unsupported-payment"));
  assert.equal(wallet.signed.length, 0);
  assert.equal(sends.length, 0);
});

test("a wallet that signs something else is not sent", async (t) => {
  const { rpc, sends } = await node(t);
  for (const change of [{ value: price * 2n }, { to: new Uint8Array(20).fill(7) }, { data: new Uint8Array(32) }, { chainId: 126n }]) {
    await assert.rejects(buyer(rpc, { wallet: signer((asked) => ({ ...asked, ...change })) }).prepare(url, required(), "order-1"), refuses("requirements-mismatch"));
  }
  await assert.rejects(buyer(rpc, { wallet: signer((asked) => ({ ...asked, maxFeePerGas: asked.maxFeePerGas * 50n })) })
    .prepare(url, required(), "order-1"), refuses("invalid-payment-payload"));
  assert.equal(sends.length, 0);
});

test("one key belongs to one order", async (t) => {
  const { rpc, sends } = await node(t);
  const middleware = buyer(rpc);
  assert.equal((await middleware.prepare(url, required(), "order-1")).kind, "ready");
  await assert.rejects(middleware.prepare("https://shop.example/other", required({}, "https://shop.example/other"), "order-1"), refuses("requirements-mismatch"));
  assert.equal(sends.length, 1);
});

test("only a signed receipt says that a payment failed", async (t) => {
  const receipts = (change) => ({ method, params, landed }) => method === "pax_sequencerReceipt" && landed.has(params[0])
    ? { result: change(landed.get(params[0]), params[0]) } : method === "eth_getTransactionReceipt"
      ? { result: { transactionHash: params[0], blockNumber: "0x7", status: "0x0" } } : undefined;
  const failed = await node(t, receipts((raw, hash) => nodeReceipt(raw, hash, 1)));
  assert.equal((await buyer(failed.rpc).prepare(url, required(), "order-1")).kind, "refused");
  // One machine says "failed" without a signature while the signed receipt says paid.
  const paid = await node(t, receipts((raw, hash) => nodeReceipt(raw, hash)));
  assert.equal((await buyer(paid.rpc).prepare(url, required(), "order-1")).kind, "ready");
  const other = await signer().signTransaction({ ...plain, nonce: 9n });
  for (const change of [() => null, (raw, hash) => ({ ...nodeReceipt(raw, hash, 1), receipt: "0x" }),
    (raw, hash) => ({ ...nodeReceipt(raw, hash, 1), receipt: `${nodeReceipt(raw, hash, 1).receipt.slice(0, -2)}ff` }),
    (_raw, hash) => ({ ...nodeReceipt(other, hash, 1) })]) {
    const unsure = await node(t, receipts(change));
    const pending = await buyer(unsure.rpc).prepare(url, required(), "order-1");
    assert.equal(pending.kind, "pending");
    assert.equal(pending.nonceUsed, true);
  }
});

test("a shop can offer both ways and each buyer takes its own", async (t) => {
  const { rpc } = await node(t);
  const ledgerOffer = { ...offer({ asset: "11".repeat(32), payTo: "22".repeat(32) }), extra: { layerx: { commitment: "receipted" } } };
  const header = encodePaymentRequiredHeader({ x402Version: 2, resource: { url }, accepts: [offer(), ledgerOffer] });
  const never = async () => assert.fail("not asked");
  const ledger = new BuyerMiddleware({ client: { admit: never, quoteTyped: never, commitMutation: never },
    source: { did: "did:example:buyer", account: "buyer", limitUnits: 100n, limitCurrency: "USD" },
    supported: [{ scheme: "exact", network: "eip155:125" }], receiptKeys: [pin] });
  assert.deepEqual(ledger.parseOffer(header).accepted, ledgerOffer);
  assert.throws(() => ledger.parseOffer(required()), refuses("unsupported-payment"));
  assert.deepEqual(buyer(rpc).parseOffer(header).accepted, offer());
});

test("a payment stays with the offer it was made for", async (t) => {
  let quiet = true;
  const { rpc, sends } = await node(t, ({ method }) => method === "pax_sequencerReceipt" && quiet ? { result: null } : undefined);
  const store = memory();
  const first = await buyer(rpc, { store }).prepare(url, required(), "order-1");
  assert.equal(first.kind, "pending");
  quiet = false;
  for (const now of [required({ amount: "5" }), required({ amount: (price * 100n).toString() }), required({ payTo: walletPayTo(`0x${"b2".repeat(20)}`) }), ""]) {
    const later = await buyer(rpc, { store, maximumAmount: price / 2n }).prepare(url, now, "order-1");
    assert.equal(later.kind, "ready");
    assert.equal(later.offerChanged, true);
    assert.equal(later.payment.txHash, first.txHash);
    assert.equal(later.payment.accepted.amount, price.toString());
  }
  assert.equal((await buyer(rpc, { store }).prepare(url, required(), "order-1")).offerChanged, false);
  const shopFetch = (answer) => async (_input, init) => new Headers(init.headers).has("PAYMENT-SIGNATURE") ? answer()
    : new Response(null, { status: 402, headers: { "PAYMENT-REQUIRED": required({ amount: "5" }) } });
  const refused = await buyer(rpc, { store, fetch: shopFetch(() => new Response(null, { status: 402 })) }).fetch(url, {}, "order-1");
  assert.deepEqual([refused.kind, refused.offerChanged, refused.status, refused.payment.txHash], ["not-opened", true, 402, first.txHash]);
  const gone = await buyer(rpc, { store, fetch: shopFetch(() => { throw new TypeError("connection lost"); }) }).fetch(url, {}, "order-1");
  assert.deepEqual([gone.kind, gone.reason, gone.payment.txHash], ["not-opened", "no-answer", first.txHash]);
  assert.equal(new Set(sends).size, 1);
});

const plain = { chainId: 125n, nonce: 0n, maxPriorityFeePerGas: 1n, maxFeePerGas: 2_000_000_000n, gasLimit: 21_000n,
  to: new Uint8Array(20).fill(7), value: 5n, data: new Uint8Array(), accessList: [] };
const numberOf = (raw) => hex(keccak256(Buffer.from(raw.slice(2), "hex")));

test("a payment whose place was taken is freed on the network's signed word alone", async (t) => {
  // The owner's wallet app used the same place first, so the network never takes the kit's payment.
  let dropped = 0; let unsigned = false;
  const { rpc, landed } = await node(t, ({ method, params }) => method === "eth_sendRawTransaction" && dropped++ < 1
    ? { error: { code: -32000, message: "nonce too low" } } : method === "pax_sequencerReceipt" && unsigned && landed.has(params[0])
      ? { result: { ...nodeReceipt(landed.get(params[0]), params[0]), receipt: `${nodeReceipt(landed.get(params[0]), params[0]).receipt.slice(0, -2)}ff` } } : undefined);
  const store = memory(); const wallet = signer(); const middleware = buyer(rpc, { store, wallet });
  const stuck = await middleware.prepare(url, required(), "order-1");
  assert.equal(stuck.kind, "pending");
  const [taken, elsewhere, contractCall] = await Promise.all([signer().signTransaction(plain), signer().signTransaction({ ...plain, nonce: 1n }),
    signer().signTransaction({ ...plain, value: 6n, data: new Uint8Array(100).fill(5), maxFeePerGas: 3n })]);
  const kept = { kind: "kept", idempotencyKey: "order-1", txHash: stuck.txHash };
  assert.deepEqual(await middleware.release("order-1", numberOf(taken)), kept);
  landed.set(numberOf(elsewhere), elsewhere);
  assert.deepEqual(await middleware.release("order-1", numberOf(elsewhere)), kept);
  assert.deepEqual(await middleware.release("order-1", stuck.txHash), kept);
  assert.equal(store.kept.size, 1);
  landed.delete(numberOf(elsewhere));
  landed.set(numberOf(contractCall), contractCall);
  unsigned = true;
  assert.deepEqual(await middleware.release("order-1", numberOf(contractCall)), kept);
  unsigned = false;
  assert.deepEqual(await middleware.release("order-1", numberOf(contractCall)), { ...kept, kind: "released" });
  const again = await middleware.prepare(url, required(), "order-1");
  assert.equal(again.kind, "ready");
  assert.notEqual(again.payment.txHash, stuck.txHash);
  assert.deepEqual(wallet.signed.map(({ nonce }) => nonce), [0n, 1n]);
  assert.notDeepEqual(wallet.signed[0].data, wallet.signed[1].data);
  await assert.rejects(middleware.release("order-2", numberOf(taken)), refuses("invalid-payment-payload"));
});

test("a payment whose receipt comes late is never freed", async (t) => {
  let answers = {};
  const { rpc, landed, sends } = await node(t, ({ method, params }) => method === "pax_sequencerReceipt" && !(params[0] in answers)
    ? { result: null } : undefined);
  const store = memory(); const middleware = buyer(rpc, { store });
  const late = await middleware.prepare(url, required(), "order-1");
  assert.equal(late.kind, "pending");
  const other = await signer().signTransaction({ ...plain, nonce: 1n });
  landed.set(numberOf(other), other);
  // Silence about the payment, an unsigned word and a transaction in another place are no proof.
  assert.equal((await middleware.release("order-1", numberOf(other))).kind, "kept");
  answers = { [numberOf(other)]: true };
  assert.equal((await middleware.release("order-1", numberOf(other))).kind, "kept");
  answers = { [late.txHash]: true };
  assert.equal((await middleware.release("order-1", numberOf(other))).kind, "kept");
  const ready = await middleware.prepare(url, required(), "order-1");
  assert.equal(ready.kind, "ready");
  assert.equal(ready.payment.txHash, late.txHash);
  assert.equal(new Set(sends).size, 1);
});

test("an offer for another shop or page than the one asked is not paid", async (t) => {
  const { rpc, sends } = await node(t);
  const wallet = signer(); const middleware = buyer(rpc, { wallet });
  for (const asked of ["https://other.example/report", "http://shop.example/report", "https://shop.example:444/report",
    "https://shop.example/other", "https://shop.example/", `${url}/`, `${url}?item=2`, "not an address", ""]) {
    await assert.rejects(middleware.prepare(asked, required(), "order-1"), refuses("requirements-mismatch"), asked);
  }
  await assert.rejects(middleware.prepare(`${url}?item=2`, required({}, `${url}?item=1`), "order-1"), refuses("requirements-mismatch"));
  assert.equal(wallet.signed.length, 0);
  assert.equal(sends.length, 0);
  assert.equal((await middleware.prepare(url, required(), "order-1")).kind, "ready");
});

test("the payment is shown to the shop alone, never to where it redirects", async (t) => {
  const { rpc } = await node(t);
  const seen = []; let shopUrl;
  const other = createServer((request, response) => { seen.push(request.headers); response.end("other"); });
  const front = createServer((request, response) => {
    if (request.headers["payment-signature"] === undefined) {
      response.writeHead(402, { "PAYMENT-REQUIRED": required({}, shopUrl) }).end();
    } else response.writeHead(307, { location: `http://127.0.0.1:${other.address().port}/report` }).end();
  });
  for (const server of [other, front]) {
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    t.after(() => { server.closeAllConnections(); server.close(); });
  }
  shopUrl = `http://127.0.0.1:${front.address().port}/report`;
  const answer = await buyer(rpc).fetch(shopUrl, {}, "order-1");
  assert.deepEqual([answer.kind, answer.reason, answer.status], ["not-opened", "verification-failure", 307]);
  assert.equal(seen.length, 0);
});

test("a program of the network is not a shop", async (t) => {
  const { rpc, sends } = await node(t);
  const wallet = signer();
  for (const address of ["01", "1015", "1018"]) {
    const header = Buffer.from(JSON.stringify({ x402Version: 2, resource: { url }, accepts: [offer({ payTo: address.padStart(64, "0") })] })).toString("base64");
    await assert.rejects(buyer(rpc, { wallet }).prepare(url, header, "order-1"), refuses("invalid-payment-required"));
  }
  assert.equal(wallet.signed.length, 0);
  assert.equal(sends.length, 0);
});

test("an offer that has run out, or is about to, is not paid", async (t) => {
  const { rpc, sends } = await node(t);
  const end = 2_000_000_000_000;
  const wallet = signer(); const store = memory();
  for (const now of [end + 1, end, end - 59_999]) {
    await assert.rejects(buyer(rpc, { wallet, store, now: () => now }).prepare(url, required(), "order-1"), refuses("offer-expired"));
  }
  assert.equal(wallet.signed.length, 0);
  let now = end - 60_000;
  const slow = { address, signTransaction: async (asked) => { now = end; return wallet.signTransaction(asked); } };
  await assert.rejects(buyer(rpc, { wallet: slow, store, now: () => now }).prepare(url, required(), "order-1"), refuses("offer-expired"));
  assert.equal(store.kept.size, 0);
  assert.equal(sends.length, 0);
  assert.equal((await buyer(rpc, { wallet, store, now: () => end - 60_000 }).prepare(url, required(), "order-1")).kind, "ready");
});

test("a store that takes its time past the end sends nothing, and the payment stays kept", async (t) => {
  const { rpc, sends } = await node(t); const end = 2_000_000_000_000;
  for (const [left, count] of [[59_999, 0], [60_000, 1]]) {
    sends.length = 0;
    let now = end - 120_000; const store = memory();
    const slow = { ...store, putIfAbsent: async (id, payment) => { const kept = await store.putIfAbsent(id, payment); now = end - left; return kept; } };
    const middleware = buyer(rpc, { store: slow, now: () => now });
    const first = await middleware.prepare(url, required(), "order-1");
    assert.deepEqual([first.kind, first.expired, sends.length], count === 0 ? ["pending", true, 0] : ["ready", undefined, 1]);
    assert.equal(store.kept.size, 1);
    assert.equal((await middleware.prepare(url, required(), "order-1")).kind, first.kind);
    assert.equal(sends.length, count);
  }
});

test("a receipt that takes its time past the end sends nothing", async (t) => {
  const end = 2_000_000_000_000; const store = memory(); let now = end - 120_000; let lose = true; let left;
  const { rpc, sends } = await node(t, ({ method, params, sends: out }) => {
    if (method === "pax_sequencerReceipt" && left !== undefined) now = end - left;
    if (method !== "eth_sendRawTransaction" || !lose) return undefined;
    out.push(params[0]);
    return { error: { code: -32000, message: "lost" } };
  });
  const middleware = buyer(rpc, { store, now: () => now });
  const ask = async () => { const { kind, expired } = await middleware.prepare(url, required(), "order-1"); return [kind, expired, sends.length]; };
  assert.deepEqual(await ask(), ["pending", false, 1]);
  lose = false; left = 59_999;
  assert.deepEqual(await ask(), ["pending", true, 1]);
  now = end - 120_000; left = 60_000;
  assert.deepEqual(await ask(), ["ready", undefined, 2]);
});

test("a kept payment for another page is never sent", async (t) => {
  const { rpc, sends } = await node(t); const store = memory();
  const elsewhere = "https://shop.example/other";
  await buyer(rpc, { store }).prepare(elsewhere, required({}, elsewhere), "order-2");
  const other = store.kept.get("order-2"); sends.length = 0;
  const raced = { ...store, get: async () => undefined, putIfAbsent: async () => other };
  await assert.rejects(buyer(rpc, { store: raced }).prepare(url, required(), "order-3"), refuses("requirements-mismatch"));
  assert.equal(sends.length, 0);
});

test("a payment that was lost is not sent again once its offer has run out, and a paid one is still shown", async (t) => {
  const end = 2_000_000_000_000; const store = memory(); let lose = true;
  const { rpc, sends } = await node(t, ({ method, params, sends: out }) => {
    if (method !== "eth_sendRawTransaction" || !lose) return undefined;
    out.push(params[0]);
    return { error: { code: -32000, message: "lost" } };
  });
  const first = await buyer(rpc, { store }).prepare(url, required(), "order-1");
  assert.deepEqual([first.kind, first.expired], ["pending", false]);
  lose = false;
  const late = await buyer(rpc, { store, now: () => end }).prepare(url, required(), "order-1");
  assert.deepEqual([late.kind, late.expired, sends.length], ["pending", true, 1]);
  assert.equal((await buyer(rpc, { store }).prepare(url, required(), "order-1")).kind, "ready");
  assert.equal((await buyer(rpc, { store, now: () => end * 2 }).prepare(url, required(), "order-1")).kind, "ready");
  assert.equal(sends.length, 2);
});
