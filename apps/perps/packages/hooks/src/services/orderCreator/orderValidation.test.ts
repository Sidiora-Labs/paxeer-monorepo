import assert from "node:assert/strict";
import test from "node:test";
import { OrderValidation } from "./orderValidation";
import { plainLimit } from "@paxeer-network/utils";

test("plain limits in validation and translated values", () => {
  assert.match(
    OrderValidation.min("order_quantity", 1e-8).message,
    /0\.00000001$/,
  );
  assert.match(
    OrderValidation.max("order_price", "2e-9").message,
    /0\.000000002$/,
  );
  assert.equal(plainLimit("1e-8 ETH"), "0.00000001 ETH");
  assert.equal(plainLimit("3.5 ETH"), "3.5 ETH");
});
