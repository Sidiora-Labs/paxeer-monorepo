import "./production-sources.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { join } from "node:path";
import test from "node:test";
import { AgentMiddleware, AgentMiddlewareError } from "../dist/index.js";
import { AgentBudgetLedger, BudgetStore, daemonFixture, receiptsForDaemon, temporaryDirectory } from "./repair-support.mjs";

function preparation(input, payload) {
  return { ...input.preparation, activity_type: "65541", payload,
    payload_hash: createHash("sha256").update("LXP/v1/payload-hash\0").update(Buffer.from(payload, "hex")).digest("hex") };
}

function scenario(budgets = new AgentBudgetLedger(100000n)) {
  const { input, prepared, raw, transcript, signer, receiptKeys } = daemonFixture();
  // The daemon's signed payment transcript contains an actual six-word payExact call.
  assert.equal(prepared.data.length, 392);
  assert.equal(prepared.data.slice(0, 8), "78ea11db");
  input.preparation = { ...preparation(input, prepared.data), idempotency_key: prepared.data.slice(-64) };
  const calls = [];
  const receipts = receiptsForDaemon();
  let observation = transcript.pending;
  const middleware = new AgentMiddleware({
    budgets, receipts, receiptKeys, maximumTrackPolls: 0,
    signer: { async sign(value) { calls.push("sign"); return signer.sign(value); } },
    client: { async agent(operation, request) {
      calls.push(operation);
      if (operation === "prepare") return { ...prepared, ...request };
      if (operation === "track" && request.submission_ref === transcript.submit.tx_hash) return observation;
      throw new Error("unexpected operation");
    } },
  });
  const resume = () => middleware.resume(input, "0x" + raw.toString("hex"), transcript.submit.tx_hash);
  return { budgets, calls, input, middleware, receipts, resume, settle() { observation = transcript.committed; } };
}

function readExisting(budgets) {
  budgets.lookup = async ({ tenant, idempotencyKey }) => budgets.reservations.get(tenant + ":" + idempotencyKey);
}

for (const lookup of [true, false]) {
  test("fresh payExact refuses before reserve, approval, sign or submit, lookup=" + lookup, async () => {
    const { input, middleware, calls, budgets } = scenario();
    if (lookup) readExisting(budgets);
    const reserve = budgets.reserve.bind(budgets);
    budgets.reserve = (request) => { calls.push("reserve"); return reserve(request); };
    for (const capability of [false, true]) {
      if (capability) input.preparation.capability_id = "08".repeat(32);
      await assert.rejects(middleware.spend(input), (error) => error instanceof AgentMiddlewareError
        && error.code === "pay-exact-unavailable" && /resume/u.test(error.message));
      assert.deepEqual(calls, []);
      assert.equal(budgets.available, 100000n);
      assert.equal(budgets.reservations.size, 0);
      assert.deepEqual(budgets.transitions, []);
    }
  });
}

test("lookup failure is ambiguous, never a fresh-payment refusal", async () => {
  const { input, middleware, calls, budgets } = scenario();
  budgets.lookup = async () => { throw new Error("offline"); };
  await assert.rejects(middleware.spend(input), { code: "unknown-outcome", retry: "unknown-outcome" });
  assert.deepEqual(calls, []);
  assert.equal(budgets.reservations.size, 0);
});

test("an existing exact payment survives restart, conflict, retry and resume without another signature", async (t) => {
  const file = join(temporaryDirectory(t), "budget.sqlite");
  const before = scenario(new BudgetStore(file));
  try {
    const pending = await before.resume();
    assert.equal(pending.kind, "unknown");
    assert.equal(pending.submission.state, "Unknown");
    assert.deepEqual(before.calls, ["track"]);
  } finally { before.budgets.close(); }
  const { input, middleware, calls, budgets, resume } = scenario(new BudgetStore(file));
  try {
    readExisting(budgets);
    const replay = await middleware.spend(input);
    assert.equal(replay.kind, "unknown");
    assert.equal(replay.reservation.state, "reserved");
    const data = input.preparation.payload;
    const changed = data.slice(0, 8 + 3 * 64) + (25001).toString(16).padStart(64, "0") + data.slice(-128);
    await assert.rejects(middleware.spend({ ...input, amount: "25001", preparation: preparation(input, changed) }),
      { code: "idempotency-conflict" });
    assert.deepEqual(calls, []);
    assert.equal((await resume()).submission.state, "Unknown");
    assert.deepEqual(calls, ["track"]);
    assert.equal(budgets.available, 75000n);
    assert.deepEqual(budgets.transitions, []);
  } finally { budgets.close(); }
});

test("exact payment resume verifies the original receipt and committed replay never submits", async () => {
  const { input, middleware, calls, budgets, resume, receipts, settle } = scenario();
  settle();
  const result = await resume();
  assert.equal(result.kind, "verified");
  receipts.values.set(result.reservation.receiptDigest, result.submission.portableReceipt);
  readExisting(budgets);
  assert.equal((await middleware.spend(input)).kind, "verified");
  assert.equal(budgets.available, 75000n);
  assert.equal(budgets.transitions.length, 1);
  assert.deepEqual(calls, ["track"]);
});

for (const state of ["held", "released", "committed"]) {
  test("exact payment replay preserves a " + state + " row", async () => {
    const { input, middleware, calls, budgets, resume, receipts } = scenario();
    const { reservation } = await resume();
    const digest = "ab".repeat(32);
    if (state === "held") {
      await budgets.hold({ ...reservation, approvalId: "approval", canonicalBytesDigest: digest });
      assert.equal((await resume()).approval.approvalId, "approval"); // no lookup on this ledger yet
    } else if (state === "released") {
      await budgets.release({ ...reservation, refusal: { code: "policy-refusal", retry: "never" } });
    } else {
      await budgets.commit({ ...reservation, receiptDigest: digest });
      receipts.resolve = async (key) => { calls.push(key); throw new Error("unavailable"); };
    }
    readExisting(budgets);
    const result = await middleware.spend(input);
    assert.equal(result.reservation.state, state);
    assert.equal(result.kind, { held: "approval-hold", released: "refused", committed: "unknown" }[state]);
    assert.deepEqual(calls, state === "committed" ? ["track", digest] : ["track"]);
    assert.equal(budgets.transitions.length, 1);
  });
}

test("ordinary Asset 5 payloads still reach prepare, including a longer selector collision", async () => {
  const { input, middleware, calls, budgets } = scenario();
  budgets.lookup = async () => { throw new Error("unexpected lookup"); };
  input.preparation = preparation(input, "78ea11db" + "01".repeat(360));
  await middleware.spend(input);
  assert.deepEqual(calls, ["prepare", "sign", "submit"]);
});
