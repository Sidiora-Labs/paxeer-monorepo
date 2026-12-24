import { SDKError } from "@paxeer-network/types";

/** Reject a cancel-all operation if any of its requests was refused. */
export function settledValues<T>(results: PromiseSettledResult<T>[]) {
  const refused = results.flatMap((result) =>
    result.status === "rejected" ? [result.reason] : [],
  );
  if (refused.length === 1) throw refused[0];
  if (refused.length > 1)
    throw new SDKError(
      refused.map((cause) => cause?.message ?? String(cause)).join(" "),
    );
  return results.map((result) => (result as PromiseFulfilledResult<T>).value);
}
