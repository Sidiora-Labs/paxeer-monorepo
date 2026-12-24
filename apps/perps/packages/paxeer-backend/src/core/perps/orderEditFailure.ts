import { makeError } from "../errors/classify";

/** An order edit refusal whose own words are safe to show to the trader. */
export function orderEditFailure(message: string, cause?: unknown): Error {
  return Object.assign(new Error(), makeError("UNKNOWN", undefined, cause), {
    message,
    suggestedFix: null,
    isReportable: false,
  });
}
