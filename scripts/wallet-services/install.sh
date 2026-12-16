#!/bin/sh
set -eu

repo_dir=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
for service in connect browser/controller browser/agent; do
  (
    cd "$repo_dir/services/wallet/$service"
    pnpm install --ignore-workspace --frozen-lockfile
  )
done
