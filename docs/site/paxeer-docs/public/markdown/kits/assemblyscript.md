<!-- Source: https://docs.paxeer.app/kits/assemblyscript/ -->

# Programs in AssemblyScript

Compile a deterministic amount check to WebAssembly.

[SDKs and tools](https://docs.paxeer.app/kits) / Programs

## Install

```
npm init -y
npm install @sidioralabs/layerx-program-sdk@0.1.0
npm install --save-dev assemblyscript@0.27.31
```

## Quickstart

Save as guest.ts and compile with the supplied settings.

```
import { acceptCallInput, reserveCallInput } from "@sidioralabs/layerx-program-sdk";

export function layerx_main(input: i64): i64 { return input & 255; }
export function layerx_reserve(length: i32): i32 { return reserveCallInput(length); }
export function layerx_call(ptr: i32, length: i32): i32 {
  return acceptCallInput(ptr, length);
}
```

```
npx asc guest.ts --config node_modules/@sidioralabs/layerx-program-sdk/asconfig.json --outFile guest.wasm
npx layerx-determinism-lint --abi-version 1 guest.ts guest.wasm
```

## Source

See `programs/sdk/assemblyscript` for the package, examples and changelog.
