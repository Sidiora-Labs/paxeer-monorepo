import { acceptCallInput, reserveCallInput } from "@sidioralabs/layerx-program-sdk";

export function layerx_main(input: i64): i64 { return input & 255; }
export function layerx_reserve(length: i32): i32 { return reserveCallInput(length); }
export function layerx_call(ptr: i32, length: i32): i32 {
  return acceptCallInput(ptr, length);
}
