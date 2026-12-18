#!/usr/bin/env bash
set -euo pipefail
umask 077
source "$LPW_OUT/lx-localnode/localnode.env"
cd "$LOCAL_NODE_HOME"
test -f .localnode
source ./process.env
if kill -0 "$(cat feeder.pid)" 2>/dev/null; then
  kill "$(cat feeder.pid)"
  sleep 4
fi
printf 'y\n' | "$PAXD" keys export test --unsafe --unarmored-hex --home "$PWD" --keyring-backend test >feeder.hex 2>/dev/null
info=$("$PAXD" q account "$TEST_ACCOUNT" --node "$NODE" --home "$PWD" -o json)
ACCOUNT=$(jq -er .account_number <<<"$info")
SEQ=$(jq -er .sequence <<<"$info")
export NODE TEST_ACCOUNT ACCOUNT SEQ
echo $$ >feeder.pid
exec "$LPW_OUT/feed" "$PWD" >>prices.log 2>&1
