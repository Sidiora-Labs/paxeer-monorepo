# Paxeer Names shell

This directory holds the Next.js shell for published `.pax` sites on the Paxeer network. It uses `@sidioralabs/paxeer-names` from `sdk/names` to resolve a site's manifest digest with storage-proof verification, checks the manifest and content hashes before serving files from the configured bucket, and provides a status page for checking a name's published content.

## Site liveness

Kit 0.1.0 proved only the last digest. Subnames can retain that digest
indefinitely after expiry, sale or re-registration. The shell uses 0.2.3
to check the digest, expiry plus grace, node versions, stored parents and
the native or unset resolver against one committed state. Trust the configured
consensus endpoint and keep the server clock accurate. The shell refuses
proofs over 600 seconds behind its clock with 503 `chain_behind`.
Ended names return 410 `name_ended`, detached names 410 `parent_changed_hands`,
missing sites 404 `name_has_no_site`, and inactive networks 503 `names_not_active`.
The wildcard covers a single label before `.pax`. Subnames get an explanation
instead of a site. DNS names are case insensitive and may end with a single dot. The chain accepts names
beginning with `xn--`, but this server refuses them with 400 `idn_name`
because browsers can display them as different letters. The shell also
rejects encoded slashes and paths longer than 4096 characters.

Visitors requesting HTML get an explanation and a link to check another
name, or a retry link for a temporary failure. HTML requests and the
verification form have a 14-second deadline. JSON clients retain
the kit's full proof retry window, including 503 `proof_rate_limited` after
a minute of refusals. Simultaneous requests for the same name share one
pending proof. If all visitors leave, the read continues up to the kit's
60-second deadline. Try again on the same server while the read is running
to join it. Each proof map holds at most 64 pending reads. At capacity,
new names get a retryable 503 while existing reads can still be joined.

A verified result normally lasts five seconds from its proven time.
If the read takes longer than five seconds, the server keeps the result
for 15 seconds from arrival so Try again and page assets can reuse it.
With a 60-second read, the state can then be about 75 seconds old.
Each reuse checks the name's end time and leaves the deadline unchanged.
Refusals and errors are never cached. The server checks
content hashes on every request and checks the end time again before
sending files. HTTP responses use `Cache-Control: no-store`.

Use a dedicated domain for untrusted sites. Ordinary same-origin scripts
can run and can set parent-domain cookies. Keep sensitive apps and their
cookies outside that domain. The shell does not use cookies for trust.
New service worker installations are refused. This does not evict an
existing service worker from a browser.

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

Use Node.js 24 or later and the pnpm version declared in `package.json`.
From this directory, install the SDK compiler before the shell's prepare step.

```sh
pnpm --dir ../../sdk/names install --frozen-lockfile
pnpm install --frozen-lockfile
pnpm run prepare
pnpm run build
cp -R .next/static .next/standalone/apps/names/.next/
HOSTNAME=127.0.0.1 PORT=3000 node .next/standalone/apps/names/server.js
```

`prepare` compiles the local `sdk/names` dependency into the shell's installed package. Use `pnpm run dev` for development. Production uses standalone output. Set the variables below before starting the generated server. Deploy the whole standalone directory including the copied static files.

For the request tests also compile the SDK in its own directory and install
the publishing tool dependencies. Use a clean environment without a
`NAMES_CHAIN_ID` override so the test network matches the fixture.
The skin tests read the explorer theme foundations. Run from this directory.

```sh
pnpm --dir ../../sdk/names exec tsc -p tsconfig.json
pnpm --dir ../../tools/names install --frozen-lockfile
pnpm exec tsc --noEmit --incremental false
node --test e2e/*.test.ts
```

## Configuration

The server reads these environment variables:

| Variable | Purpose |
| --- | --- |
| `NAMES_SHELL_DOMAIN` | Base domain used to match site hosts and build verified links. Include a non-default port, for example `localhost:3000`. |
| `NAMES_RPC_URL` | Node JSON-RPC endpoint used for name resolution and storage proofs. |
| `NAMES_CHAIN_ID` | Expected consensus chain ID from trusted settings. Defaults to `hyperpax_125-1`. |
| `NAMES_RESOLVER` | Optional resolver address. Defaults to the native names precompile at `0x1028`. |
| `NAMES_CONSENSUS_RPC_URL` | Consensus RPC endpoint used to retrieve headers for proof verification. |
| `NAMES_BUCKET_BASE_URL` | Base URL for published manifests and content objects. |

Build and package configuration lives in `next.config.ts`, `tsconfig.json`, `package.json`, `pnpm-workspace.yaml` and `.npmrc`.

## Documentation

- [Release readiness matrix](../../docs/release/7.0.0-readiness-matrix.md) — Build and test entry points for the names shell, SDK and publishing tools.
