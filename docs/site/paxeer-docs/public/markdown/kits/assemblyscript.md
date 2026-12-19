<!-- Source: https://docs.paxeer.app/kits/assemblyscript/ -->

# Programs in AssemblyScript

Compile a deterministic amount check to WebAssembly.

[SDKs and tools](https://docs.paxeer.app/kits) / Programs

## Install

Use the following commands after the next release.

```
npm init -y
npm install --save-dev assemblyscript@0.27.31 @sidiora/layerx-program-sdk@0.1.0
```

## Quickstart

Save as guest.ts and compile with the supplied settings.

```
import { acceptCallInput, reserveCallInput } from "@sidiora/layerx-program-sdk";

export function layerx_main(input: i64): i64 { return input & 255; }
export function layerx_reserve(length: i32): i32 { return reserveCallInput(length); }
export function layerx_call(ptr: i32, length: i32): i32 {
  return acceptCallInput(ptr, length);
}
```

```
npx asc guest.ts --config node_modules/@sidiora/layerx-program-sdk/asconfig.json --outFile guest.wasm
npx layerx-determinism-lint --abi-version 1 guest.ts guest.wasm
```

## Source

See `programs/sdk/assemblyscript` for the package, examples and changelog.
