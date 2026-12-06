#!/bin/sh
set -eu

root=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
cd "$root"

image="wallet-pwa-check:$$"
builder="wallet-pwa-builder-check:$$"
trap 'docker image rm "$image" "$builder" >/dev/null 2>&1 || true' EXIT

build_image() {
  docker build --network=host --file docker/wallet-pwa/Dockerfile \
    --build-arg NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:4174/supabase \
    --build-arg NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=image-check-public-key \
    --build-arg NEXT_PUBLIC_PAXEER_WALLET_API=http://127.0.0.1:4174/wallet \
    --build-arg NEXT_PUBLIC_PAXEER_RPC_URL=http://127.0.0.1:4174/rpc \
    --build-arg NEXT_PUBLIC_AUTH_REDIRECT_URL=http://127.0.0.1:3099/wallet/auth/callback/ \
    "$@" .
}

build_image --tag "$image"
build_image --target builder --tag "$builder"
docker run --rm --network=none --entrypoint node "$builder" -e '
  const { createRequire } = require("node:module");
  const core = createRequire("/src/sdk/wallet-core/package.json");
  const vault = createRequire("/src/sdk/wallet-vault/package.json");
  console.log(core.resolve("viem"));
  console.log(vault.resolve("@scure/bip39"));
'
docker run --rm --network=none --entrypoint node "$image" -e '
  const { statSync } = require("node:fs");
  const server = "/app/apps/wallet/server.js";
  if (!statSync(server).isFile()) throw new Error("Standalone server is missing");
  console.log(server);
'
