import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { decodeRawEip1559, encodeSequencerReceipt, encodeUnsignedEip1559, keccak256, recoverEip1559Sender } from "@sidioralabs/layerx-sdk";
import {
  DurableFulfillmentRepository, DurableOfferRepository, KeptOffer, MiddlewareError, PAX_ASSET, PaymentRpcError, ReceiptPayloadAuthority, SellerMiddleware, ShopWallet, decodePaymentRequiredHeader,
  encodePaymentPayloadHeader, encodePaymentRequiredHeader, listWalletPayments, networkReceiptKeys, verifyPaymentReceipt, walletPayTo, walletPaymentReference,
} from "../dist/index.js";

const hex = (value) => `0x${Buffer.from(value).toString("hex")}`;
const sha256 = (...values) => createHash("sha256").update(Buffer.concat(values.map((value) => Buffer.from(value)))).digest();
const zero = new Uint8Array(32);
const pair = generateKeyPairSync("ed25519");
const rawKey = (own) => new Uint8Array(own.publicKey.export({ type: "spki", format: "der" }).subarray(-32));
const publicKey = rawKey(pair);
const pin = { keyId: new Uint8Array(32).fill(0x55), publicKey, first_height: 1n, last_height: 1000n };
const shop = `0x${"a1".repeat(20)}`;
const url = "https://shop.example/report";
const expiresAt = "2000000000";
const price = 1_250_000_000_000_000_000n;
const secret = new Uint8Array(32).fill(9);

function offer(changes = {}) {
  return { scheme: "exact", network: "eip155:125", amount: price.toString(), asset: PAX_ASSET, payTo: walletPayTo(shop),
    maxTimeoutSeconds: 120, extra: { paxeer: { commitment: "receipted", method: "transfer", expiresAt } }, ...changes };
}

const chain = (answers = {}) => ({ call: async (method) => ({ eth_chainId: "0x7d", eth_getCode: "0x", ...answers })[method] });
const wallets = [await ShopWallet.open(chain(), "eip155:125", shop)];

function offers() {
  const kept = new Map();
  return { kept, get: async (resource) => structuredClone(kept.get(resource)),
    keep: async (made) => { if (!kept.has(made.resource.url)) kept.set(made.resource.url, structuredClone(made)); return structuredClone(kept.get(made.resource.url)); } };
}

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

function pay({ to = shop, value = price, data, chainId = 125n, key = 1, nonce = 4n } = {}) {
  const transaction = { chainId, nonce, maxPriorityFeePerGas: 1n, maxFeePerGas: 2n, gasLimit: 30000n,
    to: Buffer.from(to.slice(2), "hex"), value, data, accessList: [] };
  const signature = secp256k1.sign(keccak256(encodeUnsignedEip1559(transaction)), new Uint8Array(32).fill(key),
    { prehash: false, format: "recovered" });
  const { r, s } = secp256k1.Signature.fromBytes(signature, "recovered");
  return Buffer.concat([Buffer.of(2), rlp([integer(chainId), integer(nonce), integer(1n), integer(2n), integer(30000n),
    transaction.to, integer(value), data, [], integer(BigInt(signature[0])), integer(r), integer(s)])]);
}

function receipted(raw, { to = shop, value = price, resultCode = 0, asset = sha256(Buffer.from("uhpx")), timestamp = 1n,
  from = recoverEip1559Sender(raw), nonce = decodeRawEip1559(raw).nonce, keyId = pin.keyId, signer = pair } = {}) {
  const word = (address) => new Uint8Array(Buffer.concat([Buffer.alloc(12), Buffer.from(address.slice(2), "hex")]));
  const batchId = new Uint8Array(32); batchId[31] = 7;
  const body = Buffer.alloc(113); body[108] = 4; body.write("uhpx", 109); sha256(Buffer.alloc(0)).copy(body, 68);
  const activityId = keccak256(raw);
  const receipt = {
    protocolVersion: 2, activityId, globalSequence: 1n, previousStateRoot: zero, resultingStateRoot: new Uint8Array(32).fill(1),
    activityRoot: new Uint8Array(sha256(Buffer.alloc(0))), resultCode,
    effects: [{ moduleId: 12, ordinal: 0, eventType: 0, kind: 1, monetary: false, transferSetRoot: zero, body: new Uint8Array(body) }],
    feeCharged: 42000n, batchId, moduleId: 12, moduleVersion: 1, parameterVersion: 0, operation: 2,
    asset: new Uint8Array(asset), amount: value, from: word(from), fromBalanceBefore: 0n,
    fromBalanceAfter: 0n, fromSequence: nonce, to: word(to), toBalanceBefore: 0n, toBalanceAfter: 0n,
    transferSetRoot: zero, authorizationHash: zero, contextHash: keyId, timestamp, sequencerSignature: new Uint8Array(64),
  };
  const digest = sha256(Buffer.from("LXP/v1/receipt\0"), encodeSequencerReceipt(receipt, false));
  receipt.sequencerSignature = new Uint8Array(sign(null, digest, signer.privateKey));
  return { format: "layerx-receipt-proof-v2", verificationLevel: "receipted", rawTransaction: hex(raw),
    signedReceipt: hex(encodeSequencerReceipt(receipt)), receiptDigest: hex(digest),
    receiptKey: { keyId: hex(keyId), publicKey: hex(rawKey(signer)), firstHeight: "0x1", lastHeight: "0x3e8" } };
}

async function shopFor(accepted = offer(), resource = url, authority = undefined, fulfillments = undefined, made = offers(), about = {}, keys = [pin]) {
  const kept = new Map();
  const paymentRequired = { x402Version: 2, resource: { url: resource, description: "Report", ...about }, accepts: [accepted] };
  let released = 0;
  const middleware = new SellerMiddleware({
    paymentRequired, receiptKeys: keys, authority: authority ?? new ReceiptPayloadAuthority(keys), wallets, offer: await KeptOffer.open(made, paymentRequired),
    fulfillments: fulfillments ?? {
      get: async (key) => structuredClone(kept.get(key)),
      fulfill: async (proposed, release) => {
        const stored = { ...proposed, resource: await release() };
        kept.set(proposed.idempotencyKey, structuredClone(stored));
        return stored;
      },
    },
  });
  return { kept, made, ask: (proof, orderSecret = hex(secret), principal = "buyer", terms = accepted, named = paymentRequired.resource) => middleware.handle(principal,
    encodePaymentPayloadHeader({ x402Version: 2, ...(named === null ? {} : { resource: named }), accepted: terms, extensions: {},
      payload: { ...proof, ...(orderSecret === null ? {} : { orderSecret }) } }),
    async () => { released += 1; return "report"; }), released: () => released };
}

const buyer = `0x${Buffer.from(keccak256(secp256k1.getPublicKey(new Uint8Array(32).fill(1), false).slice(1)).slice(12)).toString("hex")}`;
const reference = (requirements = offer(), resource = url, orderSecret = secret, payer = buyer) =>
  walletPaymentReference(requirements, resource, payer, orderSecret);
const refuses = (code) => (error) => error instanceof MiddlewareError && error.code === code;

test("an ordinary PAX transfer opens the order once and can be asked for again", async () => {
  assert.equal(PAX_ASSET, sha256(Buffer.from("uhpx")).toString("hex"));
  const { ask, released } = await shopFor();
  const raw = pay({ data: reference() });
  const first = await ask(receipted(raw));
  assert.equal(first.kind, "released");
  assert.equal(first.resource, "report");
  assert.equal(first.settlement.transaction, hex(keccak256(raw)));
  assert.equal(first.settlement.payer, recoverEip1559Sender(raw).slice(2).toLowerCase().padStart(64, "0"));
  assert.equal(first.verification.payment.amount, price);
  assert.equal(JSON.stringify(first.settlement).includes("orderSecret"), false);
  assert.equal((await ask(receipted(raw))).kind, "released");
  assert.equal(released(), 1);
  const other = await ask(receipted(raw), hex(secret), "somebody else");
  assert.equal(other.kind, "refused");
  assert.equal(other.status, 409);
  assert.equal(released(), 1);
});

test("a payment seen on the network is worth nothing without the buyer's secret", async () => {
  const { ask, released } = await shopFor();
  const proof = receipted(pay({ data: reference() }));
  await assert.rejects(ask(proof, null), refuses("invalid-payment-payload"));
  await assert.rejects(ask(proof, hex(new Uint8Array(32).fill(8))), refuses("verification-failure"));
  await assert.rejects(ask(proof, hex(zero)), refuses("invalid-payment-payload"));
  await assert.rejects(ask(proof, `0x${"9".repeat(62)}`), refuses("invalid-payment-payload"));
  await assert.rejects(ask(receipted(pay({ data: reference(), key: 2 }))), refuses("verification-failure"));
  assert.equal(released(), 0);
});

test("the reference has one written form in every language", () => {
  const word = (value, size) => Buffer.from(value.toString(16).padStart(size * 2, "0"), "hex");
  const { cases } = JSON.parse(readFileSync(new URL("../../conformance/vectors/wallet-payment.json", import.meta.url), "utf8"));
  assert.ok(cases.length >= 3);
  for (const { chainId, payer, shop: to, amount, resource, secret: orderSecret, reference: expected } of cases) {
    const bytes = Buffer.concat([Buffer.from("paxeer/shop-payment/v1\0"), word(BigInt(chainId), 8), Buffer.from(payer.slice(2), "hex"),
      Buffer.from(to.slice(2), "hex"), word(BigInt(amount), 32), keccak256(new TextEncoder().encode(resource)), Buffer.from(orderSecret.slice(2), "hex")]);
    assert.equal(bytes.length, 23 + 8 + 20 + 20 + 32 + 32 + 32);
    assert.equal(hex(keccak256(bytes)), expected);
    assert.equal(hex(walletPaymentReference(offer({ network: `eip155:${chainId}`, amount, payTo: walletPayTo(to) }), resource, payer,
      Buffer.from(orderSecret.slice(2), "hex"))), expected);
  }
  assert.equal(hex(reference()), cases[0].reference);
});

test("a payment for another resource, price or shop does not open the order", async () => {
  const { ask, released } = await shopFor();
  await assert.rejects(ask(receipted(pay({ data: reference(offer(), "https://shop.example/other") }))), refuses("verification-failure"));
  await assert.rejects(ask(receipted(pay({ data: reference(offer({ amount: "1" })), value: 1n }), { value: 1n })), refuses("verification-failure"));
  const elsewhere = `0x${"b2".repeat(20)}`;
  await assert.rejects(ask(receipted(pay({ to: elsewhere, data: reference() }), { to: elsewhere })), refuses("verification-failure"));
  await assert.rejects(ask(receipted(pay({ data: reference(), value: price - 1n }), { value: price - 1n })), refuses("verification-failure"));
  await assert.rejects(ask(receipted(pay({ data: reference(), value: price + 1n }), { value: price + 1n })), refuses("verification-failure"));
  assert.equal(released(), 0);
});

test("only a successful PAX payment on this network counts", async () => {
  const good = pay({ data: reference() });
  assert.equal((await verifyPaymentReceipt(receipted(good), offer(), [pin])).payment.amount, price);
  for (const [raw, facts] of [
    [good, { resultCode: 1 }],
    [good, { asset: sha256(Buffer.from("other")) }],
    [good, { value: price + 1n }],
    [good, { to: `0x${"b2".repeat(20)}` }],
    [pay({ data: reference(), chainId: 126n }), {}],
    [pay({ data: new Uint8Array() }), {}],
    [pay({ data: new Uint8Array(33).fill(1) }), {}],
  ]) await assert.rejects(verifyPaymentReceipt(receipted(raw, facts), offer(), [pin]), refuses("verification-failure"));
  const payer = recoverEip1559Sender(good).slice(2).toLowerCase().padStart(64, "0");
  await verifyPaymentReceipt(receipted(good), offer({ extra: { paxeer: { commitment: "receipted", method: "transfer", expiresAt, payer } } }), [pin]);
  await assert.rejects(verifyPaymentReceipt(receipted(good),
    offer({ extra: { paxeer: { commitment: "receipted", method: "transfer", expiresAt, payer: "33".repeat(32) } } }), [pin]), refuses("verification-failure"));
  await assert.rejects(verifyPaymentReceipt(receipted(good), offer({ asset: "11".repeat(32) }), [pin]), refuses("verification-failure"));
});

test("an offer names a wallet, a price and one set of terms", () => {
  const header = (accepted) => encodePaymentRequiredHeader({ x402Version: 2, resource: { url }, accepts: [accepted] });
  assert.deepEqual(decodePaymentRequiredHeader(header(offer())).accepts, [offer()]);
  assert.equal(walletPayTo("0xAbCdEf0000000000000000000000000000000001"), `${"0".repeat(24)}abcdef0000000000000000000000000000000001`);
  for (const changes of [{ payTo: "22".repeat(32) }, { payTo: "0".repeat(64) }, { payTo: "1015".padStart(64, "0") }, { amount: "0" },
    { extra: { paxeer: { commitment: "receipted", method: "transfer", expiresAt, purposeHash: "44".repeat(32) } } },
    { extra: { paxeer: { commitment: "receipted", method: "transfer", expiresAt }, layerx: { commitment: "receipted" } } }, { asset: "11".repeat(32) },
    { extra: { paxeer: { commitment: "receipted", method: 1 } } }, { extra: { paxeer: { commitment: "receipted", method: "transfer" } } },
    ...["0", "01", "1.5", "-1", "soon", 2000000000, null].map((date) => ({ extra: { paxeer: { commitment: "receipted", method: "transfer", expiresAt: date } } })),
    { extra: { paxeer: null } }]) {
    assert.throws(() => header(offer(changes)), refuses("invalid-payment-required"), JSON.stringify(changes));
  }
  for (const address of [shop.slice(2), `0x${"0".repeat(40)}`, `${shop}0`, `0x${"1015".padStart(40, "0")}`]) {
    assert.throws(() => walletPayTo(address), refuses("invalid-payment-required"));
  }
});

test("an offer says how it is paid, and a shop refuses a way it cannot check", async () => {
  const required = (accepted) => ({ x402Version: 2, resource: { url }, accepts: [accepted] });
  const kept = await KeptOffer.open(offers(), required(offer()));
  const shopWith = (accepted, own = wallets) => () => new SellerMiddleware({ paymentRequired: required(accepted), offer: kept,
    receiptKeys: [pin], authority: new ReceiptPayloadAuthority([pin]), fulfillments: { get: async () => undefined, fulfill: async () => undefined }, wallets: own });
  shopWith(offer())();
  assert.throws(shopWith(offer({ extra: { paxeer: { commitment: "receipted", method: "draw" } } })), refuses("unsupported-payment"));
  const silent = offer({ extra: { paxeer: { commitment: "receipted" } } });
  await assert.rejects(verifyPaymentReceipt(receipted(pay({ data: reference() })), silent, [pin]), refuses("verification-failure"));
});

test("a shop is paid only at a wallet it has looked up", async () => {
  const paymentRequired = { x402Version: 2, resource: { url }, accepts: [offer()] };
  const kept = await KeptOffer.open(offers(), paymentRequired);
  const shopWith = (own) => () => new SellerMiddleware({ paymentRequired, offer: kept, receiptKeys: [pin], authority: new ReceiptPayloadAuthority([pin]), fulfillments: { get: async () => undefined, fulfill: async () => undefined },
    ...(own === undefined ? {} : { wallets: own }) });
  for (const own of [undefined, [], [await ShopWallet.open(chain(), "eip155:125", `0x${"b2".repeat(20)}`)],
    [await ShopWallet.open(chain({ eth_chainId: "0x7e" }), "eip155:126", shop)]]) {
    assert.throws(shopWith(own), refuses("unsupported-payment"));
  }
  for (const answers of [{ eth_getCode: "0x60" }, { eth_getCode: `0xef0100${"c3".repeat(20)}` }, { eth_getCode: null }, { eth_chainId: "0x1" }]) {
    await assert.rejects(ShopWallet.open(chain(answers), "eip155:125", shop), refuses("unsupported-payment"));
  }
  await assert.rejects(ShopWallet.open(chain(), "eip155:125", `0x${"1015".padStart(40, "0")}`), refuses("invalid-payment-required"));
});

test("a second transfer for the same order hands out nothing and says paid twice", async () => {
  const { ask, released, kept } = await shopFor();
  const [first, second] = [receipted(pay({ data: reference() })), receipted(pay({ data: reference(), nonce: 5n }))];
  assert.equal((await ask(first)).kind, "released");
  const again = await ask(second);
  assert.equal(again.kind, "refused");
  assert.equal(again.status, 409);
  assert.equal(again.settlement.errorReason, "paid_twice");
  assert.equal((await ask(first)).kind, "released");
  assert.equal(released(), 1);
  assert.equal(kept.size, 1);
  await assert.rejects(ask(receipted(pay({ data: reference(), nonce: 6n }), { resultCode: 1 })), refuses("verification-failure"));
  const directory = await mkdtemp(join(tmpdir(), "wallet-payment-"));
  try {
    const together = await shopFor(offer(), url, undefined, new DurableFulfillmentRepository(directory));
    const answers = await Promise.all([first, second].map((proof) => together.ask(proof).catch((error) => error)));
    assert.equal(answers.filter(({ kind }) => kind === "released").length, 1);
    assert.equal(together.released(), 1);
  } finally { await rm(directory, { recursive: true }); }
});

test("the buyer's secret is neither kept nor passed on", async () => {
  const seen = []; const inner = new ReceiptPayloadAuthority([pin]);
  const { ask, kept } = await shopFor(offer(), url, { settle: async (request) => { seen.push(structuredClone(request)); return inner.settle(request); } });
  const decision = await ask(receipted(pay({ data: reference() })));
  assert.equal(decision.kind, "released");
  const text = JSON.stringify([seen, [...kept.values()], decision.settlement, decision.headers, Buffer.from(decision.headers["PAYMENT-RESPONSE"], "base64").toString()],
    (_name, value) => typeof value === "bigint" ? value.toString() : value);
  assert.equal(seen.length, 1);
  assert.equal(text.includes("orderSecret"), false);
  assert.equal(text.includes(Buffer.from(secret).toString("hex")), false);
});

test("a resource URL has one offer, and any other one is refused", async () => {
  const { made, ask, released } = await shopFor();
  await shopFor(offer(), url, undefined, undefined, made);
  for (const [terms, about] of [[offer({ amount: "1" }), {}], [offer({ payTo: walletPayTo(`0x${"b2".repeat(20)}`) }), {}],
    [offer({ extra: { paxeer: { commitment: "receipted", method: "transfer", expiresAt: "2000000001" } } }), {}],
    [offer({ maxTimeoutSeconds: 60 }), {}], [offer(), { description: "Another report" }], [offer(), { mimeType: "text/plain" }]]) {
    await assert.rejects(shopFor(terms, url, undefined, undefined, made, about), refuses("requirements-mismatch"), JSON.stringify([terms, about]));
  }
  assert.equal((await ask(receipted(pay({ data: reference() })))).kind, "released");
  assert.equal(released(), 1);
  const paymentRequired = { x402Version: 2, resource: { url }, accepts: [offer()] };
  const other = await KeptOffer.open(offers(), { ...paymentRequired, resource: { url, description: "Another report" } });
  for (const kept of [undefined, other]) {
    assert.throws(() => new SellerMiddleware({ paymentRequired, receiptKeys: [pin], authority: new ReceiptPayloadAuthority([pin]), wallets, offer: kept,
      fulfillments: { get: async () => undefined, fulfill: async () => undefined } }), refuses("unsupported-payment"));
  }
});

test("a signed request with another amount, date, text or recipient is refused", async () => {
  const { ask, released } = await shopFor();
  const proof = receipted(pay({ data: reference() }));
  for (const changes of [{ amount: "1" }, { payTo: walletPayTo(`0x${"b2".repeat(20)}`) }, { maxTimeoutSeconds: 60 },
    { extra: { paxeer: { commitment: "receipted", method: "transfer", expiresAt: "2000000001" } } }]) {
    await assert.rejects(ask(proof, hex(secret), "buyer", offer(changes)), refuses("requirements-mismatch"), JSON.stringify(changes));
  }
  for (const named of [null, { url }, { url, description: "Another report" }, { url: `${url}/other`, description: "Report" },
    { url: `${url}?a=1`, description: "Report" }, { url, description: "Report", mimeType: "text/plain" }]) {
    await assert.rejects(ask(proof, hex(secret), "buyer", offer(), named), refuses("requirements-mismatch"), JSON.stringify(named));
  }
  assert.equal(released(), 0);
  assert.equal((await ask(proof)).kind, "released");
});

test("a shop whose kept offer is gone or changed opens nothing", async () => {
  const { ask, made, released } = await shopFor();
  const proof = receipted(pay({ data: reference() }));
  const original = made.kept.get(url);
  made.kept.delete(url);
  await assert.rejects(ask(proof), refuses("requirements-mismatch"));
  made.kept.set(url, { ...original, resource: { url, description: "Another report" } });
  await assert.rejects(ask(proof), refuses("requirements-mismatch"));
  assert.equal(released(), 0);
  made.kept.set(url, original);
  assert.equal((await ask(proof)).kind, "released");
});

test("a late payment opens nothing; one made in time does, also when shown again after the end", async () => {
  const end = 2_000_000_000_000n;
  const late = await shopFor();
  for (const timestamp of [end, end + 1n]) {
    const answer = await late.ask(receipted(pay({ data: reference() }), { timestamp }));
    assert.equal(answer.kind, "refused");
    assert.equal(answer.status, 409);
    assert.equal(answer.settlement.errorReason, "offer_expired");
  }
  assert.equal(late.released(), 0);
  assert.equal(late.kept.size, 0);
  // The shop's own clock takes no part: this offer ended long before the test runs.
  const past = offer({ extra: { paxeer: { commitment: "receipted", method: "transfer", expiresAt: "1000" } } });
  const { ask, released } = await shopFor(past);
  const proof = receipted(pay({ data: reference(past) }), { timestamp: 999_999n });
  const first = await ask(proof);
  assert.equal(first.kind, "released");
  const again = await ask(proof);
  assert.equal(again.settlement.extensions.layerx.signedReceipt, first.settlement.extensions.layerx.signedReceipt);
  assert.equal(released(), 1);
});

test("the durable store keeps the first of two offers, across restarts", async () => {
  const directory = await mkdtemp(join(tmpdir(), "wallet-offers-"));
  try {
    const made = (amount) => ({ x402Version: 2, resource: { url, description: "Report" }, accepts: [offer({ amount })] });
    const results = await Promise.allSettled(["1", "2", "3"].map((amount) => KeptOffer.open(new DurableOfferRepository(directory), made(amount))));
    assert.equal(results.filter(({ status }) => status === "fulfilled").length, 1);
    const winner = String(results.findIndex(({ status }) => status === "fulfilled") + 1);
    const store = new DurableOfferRepository(directory);
    assert.equal((await store.get(url)).accepts[0].amount, winner);
    assert.equal(await (await KeptOffer.open(store, made(winner))).stands(), true);
    await assert.rejects(KeptOffer.open(store, made("4")), refuses("requirements-mismatch"));
    assert.equal(await store.get(`${url}?a=1`), undefined);
    assert.equal((await readdir(directory)).length, 1);
  } finally { await rm(directory, { recursive: true }); }
});

test("any of the listed keys may sign a receipt, and no other key", async () => {
  const signers = [1, 2, 3, 4].map(() => generateKeyPairSync("ed25519"));
  const keys = signers.map((signer) => ({ keyId: new Uint8Array(sha256(rawKey(signer))), publicKey: rawKey(signer), first_height: 1n, last_height: 1000n }));
  const raw = pay({ data: reference() });
  for (const [index, signer] of signers.entries()) {
    const { ask, released } = await shopFor(offer(), url, undefined, undefined, offers(), {}, keys);
    assert.equal((await ask(receipted(raw, { signer, keyId: keys[index].keyId }))).kind, "released");
    assert.equal(released(), 1);
  }
  const stranger = generateKeyPairSync("ed25519");
  for (const list of [keys, networkReceiptKeys("eip155:125")]) {
    const { ask, released } = await shopFor(offer(), url, undefined, undefined, offers(), {}, list);
    for (const keyId of [new Uint8Array(sha256(rawKey(stranger))), ...list.map((key) => key.keyId)]) {
      const proof = receipted(raw, { signer: stranger, keyId });
      await assert.rejects(ask(proof), refuses("verification-failure"));
      for (const listed of list) {
        const named = { ...proof.receiptKey, keyId: hex(listed.keyId), publicKey: hex(listed.publicKey) };
        await assert.rejects(ask({ ...proof, receiptKey: named }), refuses("verification-failure"));
      }
    }
    assert.equal(released(), 0);
  }
});

test("the shop's own list says how long a key may sign, whatever the buyer's kit says", async () => {
  const proof = receipted(pay({ data: reference() }));
  assert.deepEqual([proof.receiptKey.firstHeight, proof.receiptKey.lastHeight], ["0x1", "0x3e8"]);
  for (const [first_height, last_height, opens] of [[1n, 7n, true], [7n, 5000n, true], [1n, 6n, false], [8n, 1000n, false]]) {
    const { ask, released } = await shopFor(offer(), url, undefined, undefined, offers(), {}, [{ ...pin, first_height, last_height }]);
    if (opens) assert.equal((await ask(proof)).kind, "released");
    else for (const lastHeight of ["0x3e8", `0x${last_height.toString(16)}`]) {
      await assert.rejects(ask({ ...proof, receiptKey: { ...proof.receiptKey, lastHeight } }), refuses("verification-failure"));
    }
    assert.equal(released(), opens ? 1 : 0);
  }
  const directory = await mkdtemp(join(tmpdir(), "ended-key-"));
  try {
    const open = async (keys) => shopFor(offer(), url, undefined, new DurableFulfillmentRepository(directory), offers(), {}, keys);
    assert.equal((await (await open([pin])).ask(proof)).kind, "released");
    const again = await open([{ ...pin, last_height: 7n }]);
    assert.equal((await again.ask(proof)).kind, "released");
    assert.equal(again.released(), 0);
  } finally { await rm(directory, { recursive: true }); }
});

function legacy(data, value, key = 1) {
  const fields = [integer(9n), integer(2n), integer(30000n), Buffer.from(shop.slice(2), "hex"), integer(value), data];
  const signature = secp256k1.sign(keccak256(rlp([...fields, integer(125n), integer(0n), integer(0n)])), new Uint8Array(32).fill(key), { prehash: false, format: "recovered" });
  const { r, s } = secp256k1.Signature.fromBytes(signature, "recovered");
  return rlp([...fields, integer(285n + BigInt(signature[0])), integer(r), integer(s)]);
}

/** A chain on which `moves` change the shop's wallet: a payment, PAX from a contract, or something the shop sends. */
function history(moves, last = 1_000_000n) {
  const calls = [];
  const at = (tag) => moves.filter(({ block }) => block <= BigInt(tag));
  const paid = (hash) => moves.find(({ raw }) => raw !== undefined && hex(keccak256(raw)) === hash);
  const answers = {
    eth_chainId: () => "0x7d", eth_blockNumber: () => `0x${last.toString(16)}`,
    eth_getBalance: ([, tag]) => `0x${at(tag).reduce((sum, { value }) => sum + value, 10n ** 20n).toString(16)}`,
    eth_getTransactionCount: ([, tag]) => `0x${at(tag).filter(({ sent }) => sent).length.toString(16)}`,
    eth_getBlockByNumber: ([tag]) => ({ number: tag, transactions: moves.filter(({ block, raw }) => block === BigInt(tag) && raw !== undefined)
      .map(({ raw }) => ({ hash: hex(keccak256(raw)), to: shop })) }),
    eth_getRawTransactionByHash: ([hash]) => hex(paid(hash).raw),
    pax_sequencerReceipt: ([hash]) => ({ receipt: receipted(paid(hash).raw, paid(hash).facts).signedReceipt }),
  };
  return { calls, answers, call: async (method, params) => { calls.push(method); return answers[method](params); } };
}

test("a shop can list every payment that reached its wallet and what became of it", async () => {
  const early = "1500000000";
  const cheap = offer({ amount: "5", extra: { paxeer: { commitment: "receipted", method: "transfer", expiresAt: early } } });
  const { ask, kept } = await shopFor();
  const [first, second, unseen] = [pay({ data: reference() }), pay({ data: reference(), nonce: 5n }),
    pay({ data: reference(offer(), url, new Uint8Array(32).fill(7)), nonce: 6n })];
  assert.equal((await ask(receipted(first))).kind, "released");
  assert.equal((await ask(receipted(second))).headers["PAYMENT-RESPONSE"].length > 0, true);
  const late = pay({ data: reference(cheap), value: 5n, nonce: 7n });
  const [old, bare] = [legacy(reference(), price), pay({ data: new Uint8Array(), value: 3n, nonce: 8n })];
  const time = BigInt(early) * 1000n;
  const moves = [
    { block: 10n, raw: first, value: price, facts: {} }, { block: 11n, raw: second, value: price, facts: {} },
    { block: 400_000n, raw: late, value: 5n, facts: { value: 5n, timestamp: time } },
    { block: 400_000n, raw: old, value: price, facts: { from: buyer, nonce: 9n } },
    { block: 500_000n, value: -7n, sent: true },
    { block: 600_000n, value: 77n },
    { block: 700_000n, raw: bare, value: 3n, facts: { value: 3n } },
    { block: 700_001n, raw: pay({ data: reference(), nonce: 10n }), value: 0n, facts: { resultCode: 1 } },
    { block: 999_950n, raw: unseen, value: price, facts: {} },
    { block: 999_951n, raw: pay({ data: reference(), nonce: 11n }), value: price, facts: {} },
  ];
  const chainNow = history(moves);
  const config = { rpc: chainNow, network: "eip155:125", shop: shop.toUpperCase().replace("0X", "0x"), receiptKeys: [pin], fromBlock: 1n, wait: async () => {},
    fulfillments: { get: async (key) => kept.get(key) }, offers: [offer(), cheap].map((accepted) => ({ x402Version: 2, resource: { url }, accepts: [accepted] })) };
  const list = await listWalletPayments(config);
  const hash = (raw) => hex(keccak256(raw));
  assert.deepEqual(list.payments.map(({ txHash, state, openedBy }) => [txHash, state, openedBy]), [
    [hash(first), "opened", undefined], [hash(second), "paid-twice", hash(first)], [hash(late), "late", undefined],
    [hash(old), "other-form", undefined], [hash(bare), "other-form", undefined], [hash(unseen), "not-opened", undefined]]);
  assert.deepEqual(list.payments[2], { txHash: hash(late), blockNumber: 400_000n, paidAt: time, from: buyer, amount: 5n, state: "late" });
  assert.deepEqual(list.others, [{ blockNumber: 600_000n, amount: 77n }]);
  assert.deepEqual(list.unverified, []);
  assert.equal(list.nextBlock, 999_951n);
  assert.ok(chainNow.calls.length < 400, String(chainNow.calls.length));
  assert.deepEqual((await listWalletPayments({ ...config, fromBlock: 11n, toBlock: 399_999n })).payments.map(({ txHash }) => txHash), [hash(second)]);
  assert.deepEqual(await listWalletPayments({ ...config, fromBlock: list.nextBlock }), { payments: [], others: [], unverified: [], nextBlock: list.nextBlock });
  const inTime = history(moves.map((move) => move.raw === late ? { ...move, facts: { value: 5n, timestamp: time - 1n } } : move));
  assert.equal((await listWalletPayments({ ...config, rpc: inTime })).payments[2].state, "not-opened");
});

test("a list is whole, or there is none", async () => {
  const raw = pay({ data: reference() });
  const config = { network: "eip155:125", shop, receiptKeys: [pin], fromBlock: 1n, wait: async () => {}, fulfillments: { get: async () => undefined }, offers: [] };
  const wrong = (changes) => { const node = history([{ block: 5n, raw, value: price, facts: {} }], 1000n); Object.assign(node.answers, changes); return listWalletPayments({ ...config, rpc: node }); };
  assert.equal((await wrong({})).payments.length, 1);
  let turn = 0;
  const node = history([{ block: 5n, raw, value: price, facts: {} }], 1000n);
  const shaky = { call: async (method, params) => { if (turn++ % 3 === 0) throw new PaymentRpcError(-32000); return node.call(method, params); } };
  assert.equal((await listWalletPayments({ ...config, rpc: shaky })).payments.length, 1);
  const silent = () => { throw new PaymentRpcError(-32000); };
  for (const changes of [
    { eth_getBalance: () => { throw new PaymentRpcError(-32000); } }, { eth_getBalance: () => null },
    { eth_getBlockByNumber: () => null }, { eth_getBlockByNumber: () => ({ number: "0x6", transactions: [] }) },
    { eth_getRawTransactionByHash: () => null }, { eth_getRawTransactionByHash: silent }, { pax_sequencerReceipt: silent },
    { eth_chainId: () => "0x1" },
  ]) await assert.rejects(wrong(changes), JSON.stringify(Object.keys(changes)));
});

test("a transaction that cannot be verified is named and hides no other payment", async () => {
  const [first, odd, last] = [4n, 5n, 6n].map((nonce) => pay({ data: reference(), nonce }));
  const hash = (raw) => hex(keccak256(raw));
  const stranger = generateKeyPairSync("ed25519");
  const listed = (changes = {}, middle = odd, value = price) => {
    const node = history([first, middle, last].map((raw, index) => ({ block: BigInt(5 + index), raw, value: raw === middle ? value : price, facts: raw === middle ? { value } : {} })), 1000n);
    for (const [method, answer] of Object.entries(changes)) {
      const usual = node.answers[method];
      node.answers[method] = (params) => params[0] === hash(middle) ? answer() : usual(params);
    }
    return listWalletPayments({ rpc: node, network: "eip155:125", shop, receiptKeys: [pin], fromBlock: 1n, wait: async () => {}, fulfillments: { get: async () => undefined }, offers: [] });
  };
  for (const size of [70_000, 120_000]) {
    const large = pay({ data: new Uint8Array(size), value: 1n, nonce: 5n });
    const list = await listed({}, large, 1n);
    assert.deepEqual(list.payments.map(({ txHash, state }) => [txHash, state]), [[hash(first), "not-opened"], [hash(large), "other-form"], [hash(last), "not-opened"]]);
    assert.deepEqual([list.others, list.unverified], [[], []]);
  }
  for (const changes of [
    { pax_sequencerReceipt: () => null }, { pax_sequencerReceipt: () => ({ rung: "submitted" }) },
    { pax_sequencerReceipt: () => ({ receipt: receipted(odd, { signer: stranger }).signedReceipt }) },
    { pax_sequencerReceipt: () => ({ receipt: receipted(last).signedReceipt }) },
    { eth_getRawTransactionByHash: () => hex(last) }, { eth_getRawTransactionByHash: () => `0x${"00".repeat(524_289)}` },
  ]) {
    const list = await listed(changes);
    assert.deepEqual(list.payments.map(({ txHash }) => txHash), [hash(first), hash(last)]);
    assert.deepEqual(list.unverified, [{ txHash: hash(odd), blockNumber: 6n }]);
    assert.deepEqual(list.others, [{ blockNumber: 6n, amount: price }]);
    assert.equal(list.nextBlock, 951n);
  }
  const silent = () => { throw new PaymentRpcError(-32000); };
  await assert.rejects(listed({ pax_sequencerReceipt: silent }));
  await assert.rejects(listed({ eth_getRawTransactionByHash: silent }));
});
