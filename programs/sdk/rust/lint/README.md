# Paxeer program lint

Check a guest before deploying it to Paxeer v7.2.0 (chain ID 125).
The command checks the frozen ABI tables, imports and exports and passes
the Wasm module to the same validator used by the LayerX runtime.

## Install from source

Use Rust 1.91.1. Until the matching SDK and runtime crates are published,
install from the repository's programs directory so Cargo finds the pinned
runtime dependencies.

```sh
cd programs
cargo install --locked --offline --path sdk/rust/lint
```

## Check a guest

In a directory containing the SDK quickstart's `guest.wasm`, run the
commands from `examples/quickstart.sh`. No network connection, signing key
or separate wasm-tools installation is needed.

```sh
layerx-program-lint --abi
layerx-program-lint --abi-version 1 --artifact guest.wasm
```

| Command or API | Purpose |
| --- | --- |
| `--abi` | Compare guest and runtime tables. |
| `--abi-version N --artifact FILE` | Validate a module against ABI 1 through 5. |
| `layerx-program-lint PROJECT [FILE]` | Read `layerx-program.json`, check project sources and validate the artifact. |
| `lint_artifact_for_abi`, `lint_project_for_abi` | Return a list of typed violations from Rust. |

Success is silent (exit 0). Violations print a rule name on stderr and exit 1.
Invalid CLI usage exits 2. A successful check says nothing about grants or
state available at execution time.

Licensed under Apache-2.0. See LICENSE and NOTICE.
