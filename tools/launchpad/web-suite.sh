#!/usr/bin/env bash
# Run from a launchpad sparse checkout on Linux, as a non-root user.
# Needs Git, rsync, Node 22/Corepack/pnpm, Python 3, OpenSSL, Go (auto),
# Foundry, PostgreSQL 18 (pg_config, psql), Redis server/CLI, Chromium for
# Playwright 1.58.2, and access to package/compiler caches or downloads.
# Allow about an hour. Run serially (private Anvil ports 18531/22500/22700).
# LPW_OUT must be outside the checkout. Keep evidence private (fixture keys).
# --changed BASE uses Vitest's import graph, including new and edited tests.
# Use the full run for runtime reads, service changes and non-imported fixtures.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
root=$(pwd -P)
out=$(realpath -m "${LPW_OUT:?set LPW_OUT outside the checkout}")
if [[ "$out/" == "$root/"* ]]; then
  echo 'LPW_OUT must be outside the checkout' >&2
  exit 2
fi
mkdir -p "$out"
work=$(mktemp -d "$out/ws.XXXXXX")
echo "Private workspace: $work"
mkdir "$work"/{bin,src,tmp}
export TMPDIR="$work/tmp"
export NEXT_TELEMETRY_DISABLED=1 GOFLAGS=-p=1 GOTOOLCHAIN=auto
export JOINED_NEXT_TIMEOUT_SECONDS="${JOINED_NEXT_TIMEOUT_SECONDS:-900}"
export JOINED_PRIVATE_COMMENTS=1
export NATS_SERVER_BINARY="$work/bin/nats-server"
export NODE_COMPILE_CACHE="$work/node-cache"
paths=(apps/launchpad sdk/launchpad contracts/launchpad services/launchpad
       precompiles/launchpad migrations deploy/launchpad tools/launchpad
       tools/ui-check tests/ci tests/vectors .github/workflows/launchpad-test.yml)
command=(pnpm run test)
if [[ $# == 2 && $1 == --changed ]]; then
  base=$(git rev-parse --verify --end-of-options "$2^{commit}")
  git diff --name-only -z "$base" -- "${paths[@]}" > "$work/changes"
  git ls-files -zo --exclude-standard -- "${paths[@]}" >> "$work/changes"
  mapfile -d '' -t changed < "$work/changes"
  if (( ! ${#changed[@]} )); then
    echo "No launchpad changes since $base"
    exit 0
  fi
  command=(python3 scripts/prepare-test-environment.py -- pnpm exec vitest related --run)
  for file in "${changed[@]}"; do command+=("$work/src/$file"); done
elif (( $# )); then
  echo "usage: $0 [--changed BASE]" >&2
  exit 2
fi
# Include working changes, omit ignored builds. The runner compiles contracts
# in place, creates private databases and warms / and /coin before Vitest.
git ls-files -zco --exclude-standard -- "${paths[@]}" ':(top,glob)*' |
  rsync -a --ignore-missing-args --from0 --files-from=- ./ "$work/src/"
# Direct imports in tests can be outside the launchpad sparse checkout.
for file in services/platform/hosted/indexer/tests/fixtures/chains_blocks.json \
            services/wallet/gateway/src/auth/did.ts; do
  mkdir -p "$work/src/${file%/*}"
  if [[ -f "$file" ]]; then
    cp "$file" "$work/src/$file"
  else
    git show "HEAD:$file" > "$work/src/$file"
  fi
done
cd "$work/src/apps/launchpad"
GOBIN="$work/bin" go install github.com/nats-io/nats-server/v2@v2.11.6
pnpm install --frozen-lockfile
pnpm run build:packages
cd web
time "${command[@]}"
