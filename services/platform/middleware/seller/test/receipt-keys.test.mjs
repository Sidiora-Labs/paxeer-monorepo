import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { networkReceiptKeys } from "../dist/index.js";

const hex = (value) => Buffer.from(value).toString("hex");

test("the receipt keys of the main network come with the kit", () => {
  const keys = networkReceiptKeys("eip155:125");
  assert.equal(new Set(keys.map((key) => hex(key.keyId))).size, 4);
  for (const key of keys) assert.equal(hex(key.keyId), createHash("sha256").update(key.publicKey).digest("hex"));
  assert.throws(() => networkReceiptKeys("eip155:1"), (error) => error.code === "unsupported-payment");
  assert.throws(() => networkReceiptKeys("constructor"), (error) => error.code === "unsupported-payment");
});

test("a further key is added and a known key can be ended", () => {
  const [old, ...others] = networkReceiptKeys("eip155:125");
  const next = { keyId: new Uint8Array(32).fill(1), publicKey: new Uint8Array(32).fill(2), first_height: 101n, last_height: 200n };
  assert.deepEqual(networkReceiptKeys("eip155:125", [next]), [old, ...others, next]);
  const ended = { ...old, last_height: 100n };
  assert.deepEqual(networkReceiptKeys("eip155:125", [ended, next]), [...others, ended, next]);
  old.publicKey.fill(0);
  assert.notEqual(hex(networkReceiptKeys("eip155:125")[0].publicKey), hex(old.publicKey));
});

test("a stolen key is taken out altogether", () => {
  const [first, stolen, ...rest] = networkReceiptKeys("eip155:125");
  const stolenKeyId = hex(stolen.keyId);
  assert.deepEqual(networkReceiptKeys("eip155:125").filter((key) => Buffer.from(key.keyId).toString("hex") !== stolenKeyId), [first, ...rest]);
});
