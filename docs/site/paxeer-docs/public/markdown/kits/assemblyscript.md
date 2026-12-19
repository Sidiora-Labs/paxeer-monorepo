<!-- Source: https://docs.paxeer.app/kits/assemblyscript/ -->

# Programs in AssemblyScript

Compile a deterministic amount check to WebAssembly.

[SDKs and tools](https://docs.paxeer.app/kits) / Programs

## Install

Publication is planned for the next release of `@sidiora/layerx-program-sdk`.

```
npm init -y
npm install assemblyscript@0.27.31 @sidiora/layerx-program-sdk
```

## Quickstart

Save this as `check.ts` and run `npx asc check.ts -o check.wasm` with Node.js 22. The exported function returns true.

```
import { Amount } from "./node_modules/@sidiora/layerx-program-sdk/assembly/index";
export function empty(): bool {
  return Amount.zero().isZero();
}
```

## Main calls

Use `Amount.fromU64` for small amounts and `Amount.fromParts` for high and low words. `isZero()` tests the result.

## Source and changes

In the [public repository](https://github.com/Sidiora-Labs/paxeer-monorepo), open `programs/sdk/assemblyscript`. See `CHANGELOG.md` for the changelog and the directory history for individual changes.
