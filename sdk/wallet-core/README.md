# @paxeer/wallet-core

Version 0.1.0. Framework-independent wallet package with explicit runtime ports.

The root, `./approval`, `./payment`, `./contacts`, `./swap`, `./names`,
`./connect`, `./browser` and `./agents` entries are empty modules reserved for the wallet API.
All public entry points resolve to JavaScript and declarations in `dist`.

Run `pnpm install --ignore-workspace --frozen-lockfile` and `pnpm run build`
from this directory. Run `node scripts/wallet-packages/check.mjs wallet-core`
from the repository root to build and check package boundaries.
