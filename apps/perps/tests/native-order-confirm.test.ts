import assert from "node:assert/strict";
import test from "node:test";

process.env.NEXT_PUBLIC_PERPS_GATEWAY_URL ??= "https://gateway.test";

test("an expired market quote is refreshed at Confirm", async () => {
  const { getNativeQuoteForSubmission } =
    await import("../packages/hooks/src/native/useNativeOrderEntry");
  let refreshes = 0;
  const quote = await getNativeQuoteForSubmission({
    current: null,
    refresh: async () => ({ id: `quote-${++refreshes}` }),
  });
  assert.deepEqual(quote, { id: "quote-1" });
  assert.equal(refreshes, 1);
});

test("a still-valid market quote is reused without weakening its price bound", async () => {
  const { getNativeQuoteForSubmission } =
    await import("../packages/hooks/src/native/useNativeOrderEntry");
  const current = { id: "quote-from-mark-3000", entryPrice: 3000 };
  let refreshes = 0;
  const quote = await getNativeQuoteForSubmission({
    current,
    refresh: async () => {
      refreshes++;
      return { id: "new" };
    },
  });
  assert.equal(quote, current);
  assert.equal(refreshes, 0);
});
