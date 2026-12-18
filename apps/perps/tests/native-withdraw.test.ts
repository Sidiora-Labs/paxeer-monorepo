import assert from "node:assert/strict";
import test from "node:test";
import { updateNativeSnapshot } from "../packages/paxeer-backend/src/runtime";

process.env.NEXT_PUBLIC_PERPS_GATEWAY_URL = "http://127.0.0.1:3111";
const {
  nativeWithdraw,
} = require("../packages/paxeer-backend/src/nativeClient");
const receiver = "0x0000000000000000000000000000000000000001";
const token = "USDL";

test("withdraw requires a wallet before checking the receiver", async () => {
  await assert.rejects(
    nativeWithdraw({ token, receiver, amount: "1" }),
    /Connect your wallet first/,
  );
});

for (const amount of [1e-7, "1e-7", "1.1234567", "1.0000000", "NaN"]) {
  test(`withdraw refuses ${typeof amount} ${amount} before wallet calls`, async () => {
    updateNativeSnapshot({ address: receiver });
    await assert.rejects(
      nativeWithdraw({ token, amount }),
      /at most 6 decimal places/,
    );
  });
}

test("exact withdrawal reaches the wallet check", async () => {
  updateNativeSnapshot({ address: receiver });
  await assert.rejects(
    nativeWithdraw({ token, amount: "0.000001" }),
    /Connect the requested wallet/,
  );
});
