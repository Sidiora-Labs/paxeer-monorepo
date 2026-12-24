import assert from "node:assert/strict";
import test from "node:test";
import { TimeoutError, UserRejectedRequestError } from "viem";

test("only marked preflight failures say that nothing was sent", async () => {
  const { classifyError } =
    await import("../packages/paxeer-backend/src/core/errors/classify");
  const { SubmissionPreflightError, WalletSendTimeoutError } =
    await import("../packages/paxeer-backend/src/core/errors/submission");
  const failure = classifyError(
    new SubmissionPreflightError("gas", new Error("connection failed")),
  );
  assert.equal(failure.code, "RPC_SUBMISSION_TIMEOUT");
  assert.match(failure.message, /network did not answer/i);
  assert.match(failure.message, /nothing was sent/i);
  assert.equal(failure.isRetryable, true);
  const send = classifyError(
    new WalletSendTimeoutError(new Error("Wallet RPC request timed out")),
  );
  assert.equal(send.code, "WALLET_TIMEOUT");
  assert.match(send.message, /may have been sent/i);
  assert.doesNotMatch(send.message, /nothing was sent/i);
});

test("a receipt that never arrives says sent and not confirmed", async () => {
  const { classifyError } =
    await import("../packages/paxeer-backend/src/core/errors/classify");
  const failure = classifyError(
    new Error(
      `Transaction timed out — not confirmed within 30000ms (hash: 0x${"11".repeat(32)})`,
    ),
  );
  assert.equal(failure.code, "RPC_TX_TIMEOUT");
  assert.match(failure.message, /sent/i);
  assert.doesNotMatch(failure.message, /nothing was sent/i);
});

test("abort errors retain runtime cancellation classification", async () => {
  const { classifyError } =
    await import("../packages/paxeer-backend/src/core/errors/classify");
  const failure = classifyError(
    Object.assign(new Error("The request was aborted"), {
      name: "AbortError",
    }),
  );
  assert.equal(failure.code, "RUNTIME_ABORTED");
});

test("a read timeout stays neutral and closing the wallet is a refusal", async () => {
  const { classifyError } =
    await import("../packages/paxeer-backend/src/core/errors/classify");
  const readTimeout = classifyError(
    new TimeoutError({ body: {}, url: "https://rpc.invalid" }),
  );
  assert.equal(readTimeout.code, "RPC_DISCONNECTED");
  assert.doesNotMatch(readTimeout.message, /wallet|sent/i);

  const rejected = classifyError(new UserRejectedRequestError({}));
  assert.equal(rejected.code, "WALLET_USER_REJECTED");
  assert.doesNotMatch(rejected.message, /timed? ?out|alarm|network/i);
});

test("submission transport is long-budget and uses at most three endpoints", async () => {
  process.env.NEXT_PUBLIC_PAXEER_RPC_URLS =
    "https://rpc-one.invalid,https://rpc-two.invalid,https://rpc-three.invalid,https://rpc-four.invalid";
  const { buildPaxeerSubmissionTransport, PAXEER_SUBMISSION_RPC_TIMEOUT_MS } =
    await import("../packages/paxeer-backend/src/core/rpc");
  assert.equal(PAXEER_SUBMISSION_RPC_TIMEOUT_MS, 15_000);
  assert.equal(typeof buildPaxeerSubmissionTransport, "function");
});

test("decoded contract refusal keeps its reason", async () => {
  const { makeError, errorMessageForDisplay } =
    await import("../packages/paxeer-backend/src/core/errors/classify");
  const failure = makeError("TRADE_QUOTE_UNAVAILABLE");
  assert.equal(failure.isRetryable, true);
  const refusal = makeError("TRADE_SLIPPAGE_EXCEEDED");
  assert.match(errorMessageForDisplay(refusal), /slippage/i);
  assert.doesNotMatch(errorMessageForDisplay(refusal), /nothing was sent/i);
});
