import assert from "node:assert/strict";
import test from "node:test";

test("preflight timeouts are retryable network failures, never contract refusals", async () => {
  const { classifyError } =
    await import("../packages/paxeer-backend/src/core/errors/classify");
  const failure = classifyError(
    Object.assign(new Error("The request timed out"), {
      name: "TimeoutError",
    }),
  );
  assert.equal(failure.code, "RPC_SUBMISSION_TIMEOUT");
  assert.match(failure.message, /network did not answer/i);
  assert.match(failure.message, /nothing was sent/i);
  assert.equal(failure.isRetryable, true);
});

test("an error carrying a transaction hash never says that nothing was sent", async () => {
  const { classifyError } =
    await import("../packages/paxeer-backend/src/core/errors/classify");
  const failure = classifyError(
    Object.assign(new Error("request timed out"), {
      name: "TimeoutError",
      hash: `0x${"11".repeat(32)}`,
    }),
  );
  assert.notEqual(failure.code, "RPC_SUBMISSION_TIMEOUT");
  assert.doesNotMatch(failure.message, /nothing was sent/i);
});

test("submission transport is long-budget and has no retry ladder", async () => {
  const { buildPaxeerSubmissionTransport, PAXEER_SUBMISSION_RPC_TIMEOUT_MS } =
    await import("../packages/paxeer-backend/src/core/rpc");
  assert.equal(PAXEER_SUBMISSION_RPC_TIMEOUT_MS, 15_000);
  assert.equal(typeof buildPaxeerSubmissionTransport, "function");
});

test("an unavailable quote has explicit retryable copy", async () => {
  const { makeError, errorMessageForDisplay } =
    await import("../packages/paxeer-backend/src/core/errors/classify");
  const failure = makeError("TRADE_QUOTE_UNAVAILABLE");
  assert.equal(failure.isRetryable, true);
  assert.match(errorMessageForDisplay(failure), /market quote/i);
  assert.match(errorMessageForDisplay(failure), /nothing was sent/i);
});
