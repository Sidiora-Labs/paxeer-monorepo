#!/bin/sh
set -eu

root=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
cd "$root"

npm --prefix services/agent/sdk/typescript ci --workspaces=false --no-audit --no-fund
npm --prefix services/agent/sdk/typescript run build --workspaces=false
for package in sdk/wallet sdk/wallet-vault sdk/wallet-core; do
  (cd "$package" && pnpm install --ignore-workspace --frozen-lockfile)
done
(cd services/wallet && pnpm install --frozen-lockfile)
(cd apps/wallet && pnpm install --frozen-lockfile)
