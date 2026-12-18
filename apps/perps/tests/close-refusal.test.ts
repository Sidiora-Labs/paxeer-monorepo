import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { encodeErrorResult } from "viem";
import {
  classifyError,
  isUserFacingError,
} from "../packages/paxeer-backend/src/core/errors/classify";
import { PerpsPrecompileABI } from "../packages/paxeer-backend/src/core/network/abi/PerpsPrecompile";
import {
  closeEmptyBookText,
  closeRestingOrderText,
  closeOutOfReachText,
  readableCloseFailure,
} from "../packages/paxeer-backend/src/core/perps/closeRefusal";

function venueFailure(
  errorName:
    | "PerpsSlippageExceeded"
    | "PerpsNoLiquidity"
    | "PerpsInvalidTriggerPrice"
    | "PerpsDeadlineExpired",
) {
  return Object.assign(new Error("Request failed."), {
    data: encodeErrorResult({ abi: PerpsPrecompileABI, errorName }),
  });
}

function aCloseOutOfReachGetsThePlainText() {
  const result = readableCloseFailure(venueFailure("PerpsSlippageExceeded"));
  assert.ok(result instanceof Error);
  assert.equal(result.message, closeOutOfReachText);
  assert.equal(
    closeOutOfReachText,
    "No order in the book is close enough to the mark price to fill this close right now. The position is unchanged. Try again in a moment.",
  );
}

test(aCloseOutOfReachGetsThePlainText);

function aCloseIntoAnEmptyBookGetsItsPlainText() {
  const result = readableCloseFailure(venueFailure("PerpsNoLiquidity"));
  assert.ok(result instanceof Error);
  assert.equal(result.message, closeEmptyBookText);
  assert.equal(
    closeEmptyBookText,
    "The book has no order on the other side to fill this close right now. The position is unchanged. Try again in a moment.",
  );
}

test(aCloseIntoAnEmptyBookGetsItsPlainText);

function aRefusalDeepInTheCausesIsFound() {
  const inner = venueFailure("PerpsSlippageExceeded");
  const middle = new Error("Request failed.", { cause: inner });
  const outer = new Error("Request failed.", { cause: middle });
  const result = readableCloseFailure(outer);
  assert.ok(result instanceof Error);
  assert.equal(result.message, closeOutOfReachText);
  assert.ok(Object.is(result.cause, outer));
}

test(aRefusalDeepInTheCausesIsFound);

function anotherRefusalOfTheVenueStaysTheSameThing() {
  const raw = venueFailure("PerpsDeadlineExpired");
  assert.ok(Object.is(readableCloseFailure(raw), raw));
}

test(anotherRefusalOfTheVenueStaysTheSameThing);

function whatIsNoRefusalOfTheVenueStaysTheSameThing() {
  for (const raw of [
    new Error("boom"),
    { code: 4001, message: "User rejected the request" },
    "boom",
    null,
    undefined,
  ])
    assert.ok(Object.is(readableCloseFailure(raw), raw));
}

test(whatIsNoRefusalOfTheVenueStaysTheSameThing);

function theReadableFailureIsAnErrorTheClassifierKeeps() {
  const raw = venueFailure("PerpsSlippageExceeded");
  const classified = classifyError(raw);
  const result = readableCloseFailure(raw);
  assert.ok(result instanceof Error);
  assert.ok(isUserFacingError(result));
  assert.ok(Object.is(classifyError(result), result));
  assert.equal(result.code, "TRADE_SLIPPAGE_EXCEEDED");
  assert.equal(result.suggestedFix, null);
  assert.ok(Object.is(result.cause, raw));
  for (const field of [
    "title",
    "severity",
    "isReportable",
    "isRetryable",
    "fingerprint",
  ] as const)
    assert.deepEqual(result[field], classified[field]);
  const copy = { ...result };
  assert.equal(copy.message, closeOutOfReachText);
  assert.ok(Object.is(copy.cause, raw));
  const contextual = classifyError(result, "close");
  assert.equal(contextual.context, "close");
  assert.equal(contextual.message, closeOutOfReachText);
  assert.ok(Object.is(contextual.cause, raw));
}

test(theReadableFailureIsAnErrorTheClassifierKeeps);

function theTwoTextsHoldNoNameOfTheLibraryOrOfTheRefusal() {
  assert.notEqual(closeOutOfReachText, closeEmptyBookText);
  for (const text of [closeOutOfReachText, closeEmptyBookText]) {
    assert.match(text, /\.$/);
    assert.doesNotMatch(text, /[\r\n]/);
    assert.doesNotMatch(
      text,
      /perps|viem|revert|quote|contract|slippage|liquidity/i,
    );
    assert.ok(
      text.endsWith("The position is unchanged. Try again in a moment."),
    );
  }
}

test(theTwoTextsHoldNoNameOfTheLibraryOrOfTheRefusal);

function theOrderRouteGivesAFailedCloseToTheFunction() {
  const source = readFileSync(
    new URL("../packages/paxeer-backend/src/nativeTrading.ts", import.meta.url),
    "utf8",
  );
  const start = source.indexOf("if (order.reduce_only)");
  const end = source.indexOf("const planned = planNativeOrder(", start);
  assert.ok(start >= 0);
  assert.ok(end > start);
  const branch = source.slice(start, end);
  assert.match(
    branch,
    /\btry\s*\{\s*receipt\s*=\s*plan\.whole\s*\?\s*await\s+usePosition\(\)\.closePosition\s*\([^;]+?\s*:\s*await\s+usePosition\(\)\.partialClose\s*\([^;]+;\s*\}\s*catch\s*\(\s*([A-Za-z_$][\w$]*)\s*\)\s*\{\s*throw\s+readableCloseFailure\s*\(\s*\1\s*\)\s*;\s*\}/,
  );
}

test(theOrderRouteGivesAFailedCloseToTheFunction);

function theCloseBranchReadsNoQuoteOfItsOwn() {
  const source = readFileSync(
    new URL("../packages/paxeer-backend/src/nativeTrading.ts", import.meta.url),
    "utf8",
  );
  const start = source.indexOf("if (order.reduce_only)");
  const end = source.indexOf("const planned = planNativeOrder(", start);
  assert.ok(start >= 0);
  assert.ok(end > start);
  const branch = source.slice(start, end);
  assert.doesNotMatch(
    branch,
    /\b(?:useQuoter|quoteClosePosition|quotePartialClose)\s*\(/,
  );
}

test(theCloseBranchReadsNoQuoteOfItsOwn);

test("full and partial closes explain the resting order without diagnostics", () => {
  const revert = venueFailure("PerpsInvalidTriggerPrice");
  assert.equal(classifyError(revert).code, "TRADE_TP_SL_INVALID");
  for (const raw of [
    new Error("quoteClosePosition", { cause: revert }),
    { data: { errorName: "PerpsInvalidTriggerPrice" } },
    {
      shortMessage:
        "quotePartialClose reverted. Error: PerpsInvalidTriggerPrice() Docs: https://example.org Version: 2",
    },
  ]) {
    const shown = classifyError(readableCloseFailure(raw));
    assert.equal(shown.message, closeRestingOrderText);
    assert.match(shown.message, /resting order.*unchanged.*try again shortly/i);
    assert.doesNotMatch(shown.message, /limit|quote|perps|docs|version/i);
  }
});

test("unknown errors never expose diagnostic text", () => {
  const raw = new Error(
    "quoteClosePosition 0x1015 Docs: https://example.org Version: 2",
  );
  assert.equal(
    classifyError(readableCloseFailure(raw)).message,
    "We couldn't complete your request. Please try again shortly.",
  );
});
