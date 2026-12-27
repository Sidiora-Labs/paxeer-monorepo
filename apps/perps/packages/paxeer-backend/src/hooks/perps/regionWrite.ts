import { assertAvailable, contractAction } from "../../region";
import { writeContract as send } from "./useContract";

export async function writeContract(
  call: Parameters<typeof send>[0],
  sale?: Parameters<typeof contractAction>[1],
) {
  assertAvailable(contractAction(call, sale));
  return send(call);
}
