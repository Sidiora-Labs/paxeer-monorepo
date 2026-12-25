import { describe, expect, it } from "vitest";
import { classifyError } from "./classify";
import { networkTookNothing } from "./submission";

const TEXT = "no block is open; retry";
const HASH = `0x${"ab".repeat(32)}`;
const UNKNOWN = "We couldn't complete your request";

const wrap = (fields: Record<string, unknown>) =>
  Object.assign(new Error("Internal JSON-RPC error."), {
    code: -32603,
    ...fields,
  });

describe("the node took nothing because no block was open", () => {
  it.each([
    ["the message", new Error(`Err: ${TEXT}`)],
    ["other letters", new Error("No Block Is Open; retry")],
    ["details", wrap({ details: TEXT })],
    ["data.message", wrap({ data: { code: -32000, message: TEXT } })],
    [
      "data.originalError",
      wrap({ data: { originalError: { message: TEXT } } }),
    ],
    [
      "a cause",
      new Error("Transaction failed", {
        cause: wrap({ data: { message: TEXT } }),
      }),
    ],
    ["a plain wallet object", { code: -32000, message: TEXT }],
  ])("is read from %s", (_, error) => {
    expect(classifyError(error)).toMatchObject({
      code: "RPC_NOT_SENT",
      message: expect.stringContaining("nothing was sent"),
    });
  });

  it.each([
    ["a hash in the error", wrap({ details: TEXT, transactionHash: HASH })],
    ["a hash in a cause", new Error(TEXT, { cause: { hash: HASH } })],
    ["a hash in the text", new Error(`${TEXT} (hash: ${HASH})`)],
  ])("is not said with %s", (_, error) => {
    expect(networkTookNothing(error)).toBe(false);
    expect(classifyError(error).code).not.toBe("RPC_NOT_SENT");
  });

  it("does not take the call data for a hash", () => {
    const error = new Error(`${TEXT}\nRequest Arguments:\n  data: ${HASH}`);
    expect(networkTookNothing(error)).toBe(true);
  });

  it("leaves every other error as it was", () => {
    expect(networkTookNothing(undefined)).toBe(false);
    expect(classifyError(wrap({ data: { message: "timeout 429" } })).code).toBe(
      classifyError(wrap({})).code,
    );
    expect(classifyError(new Error("odd")).message).toContain(UNKNOWN);
  });

  it("ends on an error that holds itself", () => {
    const error = new Error("odd") as Error & { cause?: unknown };
    error.cause = error;
    expect(networkTookNothing(error)).toBe(false);
  });
});
