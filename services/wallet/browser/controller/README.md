# Wallet browser controller

Standalone Node 24 package for contract C12. Install with
`sh scripts/wallet-services/install.sh` from the repository root, or
`pnpm install --ignore-workspace --frozen-lockfile` here. It owns its lockfile and
is not a member of the wallet workspace.

`pnpm build` emits `dist`; `pnpm start` listens on loopback port 3102 (or `PORT`).
`createBrowserController({provider})` constructs Fastify and its WebSocket plugin
without listening. `/healthz` reports process health; `/readyz` returns 503 until
the C12 routes and C11 authentication are wired. No session or stream is exposed.

`SessionMachineProvider` defines `create`, `start`, `stop` and `destroy`. Creation
takes a session id, URL, viewport, touch preference and optional region, and
returns the machine id and private API/stream endpoints. It never takes a wallet
key, C11 token or gateway bearer. `destroy` must remove the machine and its empty
profile; stopping alone does not finish a session. The default provider is
unavailable and refuses all operations with `browser_unavailable`.

C12 session authorization, single-use tickets, caps, stream proxying and pairing
forwarding belong to the controller implementation. The provider interface allows
local processes in tests and isolated session machines in operation. No machine
is created by the scaffold. Fastify, the WebSocket plugin, JOSE, undici, ws and zod
are pinned; Playwright is available for local end-to-end verification.
