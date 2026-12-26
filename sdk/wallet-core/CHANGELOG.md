# Changelog

## Unreleased

- Default names to 0x1028. Report activation, pause, foreign resolvers and contract errors.
- Read chain term limits, support free terms and verify forward and reverse addresses.
- Separate token and records approvals and explain transfer effects in reviews.

## 0.1.0

- Document the eight API subpaths, add a payment example and omit token-bearing icon URLs and source maps.
- Contract C6 entry points (JavaScript and declarations from `dist`): `.`, `./approval`, `./payment`, `./contacts`, `./swap`, `./names`, `./connect`, `./browser`, and `./agents`.
- `./approval`: approval request model, `approvalFacts` and `callFacts`, with `registerReviewed(build)` and `takeReviewed(tx)` for reviewed transactions. Registration returns a release function; taking a matching review returns `true` once and `false` for a changed or already consumed transaction.
- `./payment`: `parsePaymentUri`, `buildPaymentUri`, `validateSend`, and `feePolicy`, including native and token-transfer EIP-681 links.
- `./contacts`: `createContacts(store)` over injected `get` and `set` storage ports.
- `./swap`: `quoteRoutes`, `buildSwap(quote, params, account)`, and `executeSwap(signerOrProvider, quote, params, options?)`, with injected chain constants, journal storage, token metadata cache and logo rewrite.
- `./names`: `namesConfig(env)`, `lookup`, `register`, `renew`, `transfer`, and `setPrimary`. The validated setting group accepts `controller`, `publicResolver`, `reverseRegistrar`, `apiBase` and `shellDomain`; its result includes `enabled`, `missing`, `invalid` and `contracts`.
- `./connect`: `createConnectClient({baseUrl, signIn, fetch})` for C11 sign-in, events, proposals, requests and sessions, and `toApprovalRequest(dappRequest)`.
- `./browser`: `createBrowserClient({baseUrl, token, WebSocket?, createImageBitmap?, canvas?})` for C12 sessions, streamed image decoding and input encoding; browser facilities are resolved at call time.
- `./agents`: `agentPlans` for policy presets and validation, revoke, create-and-claim, and activity formatting over C4 and C14, through `policy`, `presets`, `validatePolicyEdit`, `revoke`, `resumeRevoke`, `create`, `activity` and `formatActivity`.
- Distribute with `@sidioralabs/paxeer-wallet` 0.2.0 and `@sidioralabs/paxeer-wallet-vault` 0.1.1 through the tarball names, SHA-512 integrity values and common source revision in `sdk/wallet-packages.release.json`.
