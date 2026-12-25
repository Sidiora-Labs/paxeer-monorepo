# Changelog

## 0.2.1

- Pass an optional `idempotency_key` to `AgentClient.sign`, `send`, `transfer` or `approve`. Reuse the same key and request if you need to retry the same operation.
- Check `replayed` to see whether the gateway returned a recorded result. If a broadcast reports `outcome_unknown`, poll for its receipt without sending again.
- If the gateway replays a refusal, read the recorded outcome from `GatewayClientError.body`.
- Treat `provision_in_progress` as retryable while the wallet is being set up.

## 0.2.0

- Include a read-only RPC example, licensing for the bundled browser client and public package metadata.
- Contract C6 entry points (JavaScript and declarations from `dist`): `.` (wallet SDK), `./provider` (gateway provider), `./receipt` (receipt decoding and authentication), `./types` (shared types), `./owner` (owner client), `./react` (optional React hooks), and `./agent-client` (agent client).
- Ship JavaScript and declarations for every public entry point, with the required agent SDK code bundled into the package.
- Add `createGatewayProvider` with an access-token getter, confirmation callback, chain RPC discovery and typed gateway refusals.
- Return accepted but unresolved sends as pending outcomes and retain their idempotency keys without resubmitting them.
- Add `createOwnerClient` for owner operations using an existing session.
- Export `PaxeerWallet`, `createGatewayProvider`, `createOwnerClient`, `OwnerClient` and `AgentClient` from the root; expose `OwnerClient` and `AgentClient` through their dedicated entry points too.
- Keep React optional: `./react` provides `useSession`, `useWallet` and `usePaxeerWallet`; the other entry points import without React or browser globals.
- Gate send idempotency and outcome lookup on the gateway capabilities in C1, and map both current and earlier refusal codes in C2.
- Distribute with `@sidioralabs/paxeer-wallet-vault` 0.1.1 and `@sidioralabs/paxeer-wallet-core` 0.1.0 through the tarball names, SHA-512 integrity values and common source revision in `sdk/wallet-packages.release.json`.
