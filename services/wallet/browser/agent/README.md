# Wallet browser session agent

Standalone Node 24 service implementing the machine-local portion of contract C12.
Install with `sh scripts/wallet-services/install.sh`, then run `pnpm build` and
`pnpm start` in this directory. Chromium is supplied separately; set
`CHROMIUM_EXECUTABLE_PATH` or use the executable expected by playwright-core.
The service listens on `HOST` (default `::`) and `PORT` (default `3103`).
`AGENT_TOKEN` is required: the controller creates a random 32-byte hex value per
machine and supplies it in the machine environment. Missing or malformed values
prevent startup.

One process serves one session. The controller provisions and destroys the
session machine and handles identity, tickets, account limits and broker calls.
The agent never accepts a wallet token, bearer or key. Its temporary, empty
profile is removed on stop, fatal failure or expiry. Profiles default to the
`.cache/browser-profiles` directory under the working directory.

`createLocalApi(options)` returns `{server, session, close, shutdown}` without listening;
`createBrowserAgent(options)` returns the HTTP server with an asynchronous
`shutdown()` method. Shutdown and stop also cancel a pending start and wait for
browser closure and profile removal. Both factories require `options.agentToken`
alongside the session options. Every HTTP request, including health checks, and
every WebSocket upgrade must carry `Authorization: Bearer <AGENT_TOKEN>`. The
agent compares the bearer in constant time and returns 401 for a missing or wrong
token, including for loopback callers. This transport credential is separate from
wallet credentials. The controller uses
`http://<machine id>.vm.<FLY_APP_NAME>.internal:<PORT>` with the fly provider and
`http://127.0.0.1:<PORT>` with the local provider.

| Method | Path | Body or answer |
| --- | --- | --- |
| POST | `/start` | `{url, viewport: {width, height, dpr}, touch, session_id?}`; 201 `{state, expires_at}` |
| GET | `/state` | C12 state |
| GET | `/pairings` | Drains `{pairings: [{uri, origin}]}` for controller delivery to the broker |
| POST | `/stop` | 204 after browser closure and profile removal |
| WS | `/stream` | C12 binary frames, JSON events and input; one connection at a time |
| GET | `/healthz` | Process health |
| GET | `/readyz` | Availability for the single session |

Start refusals return 422 `{error: "address_refused", reason}`. Stream refusals
are `{type: "refused", url, reason}` with `not_https`, `private_address` or
`unresolvable`. Rejected navigation, including a rejected redirect, preserves
the previous page and the open stream. Invalid input closes the stream with
1008; a fatal browser failure ends the session. Pairing events on the stream
contain only the verified top-level origin; pairing URIs remain on the local
pairings endpoint until the controller drains them. Draining retains URI
deduplication, so repeated detection does not redeliver the same pairing.
State events report loading while the main frame is navigating and clear it
when loading stops, including after a navigation refusal.

HTTPS requests are intercepted before commit, resolved and checked on every
request, then forwarded using the checked address with TLS verification intact.
Redirect destinations are checked before Chromium receives the redirect.
Private, local, metadata and reserved addresses are rejected. WSS connections
use the same destination checks and pinned connections. Direct Chromium traffic
is blocked by a local rejecting proxy; background networking and non-proxied
WebRTC are disabled. Downloads, file selection, notifications, clipboard reads, service
workers and extensions are disabled. No wallet provider is injected. Clipboard
writes, `wc:` navigation and rendered QR codes feed deduplicated pairings.
If Chromium temporarily has no capture surface or active page during navigation,
QR detection retries at its normal scan interval, up to two times. Persistent
capture failures and other capture errors close the session and destroy its profile.

Three tabs are allowed. User input resets the ten-minute idle limit; frame
acknowledgements do not. Sessions expire after sixty minutes at most. Screencast
encoding prefers WebP and falls back to JPEG. Binary frame headers are byte 1
followed by a four-byte network-order sequence. At most two frames await client
acknowledgement; the latest pending image replaces older unsent images.
Acknowledgements use `{type: "ack", sequence}`; `seq` is also accepted for
browser clients using that spelling. Conflicting fields are refused.

Tests run real headless Chromium and WebSocket streams. Fixture HTTPS responses
are intercepted after an injected resolver supplies public addresses. WalletConnect
URIs and QR images are generated during tests. No production service is used.
`SessionOptions` provides executable, profile-directory, resolver, response and
shortened-timeout injections for these tests; configured timeouts cannot exceed
the contract limits.

From the repository root, the qualification command is:

```sh
sh scripts/wallet-services/install.sh && node scripts/wallet-services/check.mjs && pnpm --dir services/wallet/browser/agent exec tsc -p tsconfig.json --noEmit && pnpm --dir services/wallet/browser/agent exec vitest run test/policy.test.ts test/pairing.test.ts test/session.test.ts
```
