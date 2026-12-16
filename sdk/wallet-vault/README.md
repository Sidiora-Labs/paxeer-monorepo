# @paxeer/wallet-vault

Version 0.1.1. Framework-independent wallet package with explicit runtime ports.

The root and `./legacy` entries are empty modules reserved for the wallet API.
All public entry points resolve to JavaScript and declarations in `dist`.

Run `pnpm install --ignore-workspace --frozen-lockfile` and `pnpm run build`
from this directory. Run `node scripts/wallet-packages/check.mjs wallet-vault`
from the repository root to build and check package boundaries.
