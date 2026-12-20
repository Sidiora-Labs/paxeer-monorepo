# Paxeer program SDK for AssemblyScript

Build a WebAssembly guest for Paxeer v7.2.0 (chain ID 125). The package
contains AssemblyScript source types for amounts, capabilities and host
calls, deterministic compiler settings and a command to check the program.
Import the SDK from AssemblyScript. Only the lint command runs under Node.js.

## Build a program

Use Node.js 22 and npm in an empty directory after publication.

```sh
npm init -y
npm install --save-dev @sidioralabs/layerx-program-sdk@0.1.0 assemblyscript@0.27.31
```

Save the following ABI v1 program as `guest.ts`, or copy it from
`node_modules/@sidioralabs/layerx-program-sdk/examples/quickstart/guest.ts`.

```ts
import { acceptCallInput, reserveCallInput } from "@sidioralabs/layerx-program-sdk";

export function layerx_main(input: i64): i64 { return input & 255; }
export function layerx_reserve(length: i32): i32 { return reserveCallInput(length); }
export function layerx_call(ptr: i32, length: i32): i32 {
  return acceptCallInput(ptr, length);
}
```

Compile, check both source and bytecode, then call the integer export locally.

```sh
npx asc guest.ts --config node_modules/@sidioralabs/layerx-program-sdk/asconfig.json --outFile guest.wasm
npx layerx-determinism-lint --abi-version 1 guest.ts guest.wasm
node -e 'const m = new WebAssembly.Module(require("node:fs").readFileSync("guest.wasm")); console.log(new WebAssembly.Instance(m).exports.layerx_main(257n))'
```

Expect two passes and `1n`. The deployable module is `guest.wasm`.
This example requires no host grants, account, RPC endpoint or deployment.
The compiler and bundled lint need no separate wasm-tools installation.

## Main calls

| API | Purpose |
| --- | --- |
| `reserveCallInput` | Return the address where the caller writes input. |
| `acceptCallInput` | Check pointer and length. This example returns the accepted length. |
| `readValue`, `readReceipt` | Read state or a settlement receipt with the required grant. |
| `CapabilitySet.insert`, `callProgramWith` | Limit the grants passed to another program. |
| `layerx-determinism-lint` | Check sources and Wasm against the packaged ABI manifest. |

Check negative return codes before using an address or length. For reads,
check the result's `status` before using the value. The lint names each
violation on stderr and exits with 1. Usage and ABI manifest errors exit with 2.

Licensed under Apache-2.0. See LICENSE and NOTICE.
