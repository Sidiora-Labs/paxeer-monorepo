import assert from "node:assert/strict";
import test from "node:test";

test("cancel all stops after the first refusal and reports completed order ids", async () => {
  process.env.NEXT_PUBLIC_PERPS_GATEWAY_URL ??= "https://gateway.test";
  const { cancelNativeOrdersSequentially } =
    await import("../packages/paxeer-backend/src/nativeClient");
  const calls: string[] = [];
  await assert.rejects(
    cancelNativeOrdersSequentially(["11", "12", "13"], async (id) => {
      calls.push(id);
      if (id === "12") throw new Error("wallet refused");
    }),
    (error: any) => {
      assert.equal(error.failedOrderId, "12");
      assert.equal(error.cancelled.length, 1);
      assert.match(error.message, /order 12 is still open/);
      return true;
    },
  );
  assert.deepEqual(calls, ["11", "12"]);
});
