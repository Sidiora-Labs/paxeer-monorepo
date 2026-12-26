# Paxeer Names shell

This directory holds the Next.js shell for published `.pax` sites on the Paxeer network. It uses `@sidioralabs/paxeer-names` from `sdk/names` to resolve a site's manifest digest with storage-proof verification, checks the manifest and content hashes before serving files from the configured bucket, and provides a status page for checking a name's published content.

## Site liveness

Kit 0.1.0 proved only the last digest. Subnames can retain that digest
indefinitely after expiry, sale or re-registration. The shell uses 0.2.0
to check the digest, expiry plus grace, node versions, stored parents and
the native or unset resolver against one committed state. Trust the configured
consensus endpoint and keep the server clock accurate. The shell refuses
proofs over 600 seconds behind its clock with 503 `chain_behind`.
Ended names return 410 `name_ended`, detached names 410 `parent_changed_hands`,
missing sites 404 `name_has_no_site`, and inactive networks 503 `names_not_active`.
A default node may take several seconds to prove a name. If the node
limits proofs for a minute, the shell returns 503 `proof_rate_limited`.
Try again or switch RPCs. The server checks content hashes on every request and disables response caching.

## Layout

- `src/` — App Router pages and handlers, host routing in `proxy.ts`, and content verification and serving in `lib/serve.ts`.
- `e2e/` — Shell request tests covering published content, host routing, digest checks, proof failures and malformed paths.
- `package.json` — Package dependencies, runtime requirements and development, build, start and preparation scripts.
- `pnpm-lock.yaml` — Locked dependency versions.
- `pnpm-workspace.yaml` — Local pnpm workspace definition.
- `.npmrc` — pnpm module and virtual store locations.
- `next.config.ts` — Next.js response-header and trailing-slash configuration.
- `tsconfig.json` — TypeScript options and source, test and Next.js type inputs.

## Build and test

Use Node.js 24 or later and the pnpm version declared in `package.json`. Install the declared dependencies before running the package scripts. From this directory:

```sh
pnpm run prepare
pnpm run build
```

`prepare` compiles the local `sdk/names` dependency into the shell's installed package. `build` runs `next build`. Use `pnpm run dev` for the development server and `pnpm run start` to serve the production build.

Shell tests are in `e2e/shell.test.ts` and use `node:test`; `apps/names/package.json` does not declare a test script.

## Configuration

The server reads these environment variables:

| Variable | Purpose |
| --- | --- |
| `NAMES_SHELL_DOMAIN` | Base domain used to match site hosts. |
| `NAMES_RPC_URL` | Node JSON-RPC endpoint used for name resolution and storage proofs. |
| `NAMES_CHAIN_ID` | Expected consensus chain ID from trusted settings. Defaults to `hyperpax_125-1`. |
| `NAMES_RESOLVER` | Optional resolver address. Defaults to the native names precompile at `0x1028`. |
| `NAMES_CONSENSUS_RPC_URL` | Consensus RPC endpoint used to retrieve headers for proof verification. |
| `NAMES_BUCKET_BASE_URL` | Base URL for published manifests and content objects. |

Build and package configuration lives in `next.config.ts`, `tsconfig.json`, `package.json`, `pnpm-workspace.yaml` and `.npmrc`.

## Documentation

- [Release readiness matrix](../../docs/release/7.0.0-readiness-matrix.md) — Build and test entry points for the names shell, SDK and publishing tools.
