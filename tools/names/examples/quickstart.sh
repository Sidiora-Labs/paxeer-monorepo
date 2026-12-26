#!/bin/sh
set -eu
if [ -z "${NAMES_HEADER_RPC_URL:-}" ] && [ -z "${NAMES_CONSENSUS_RPC_URL:-}" ]; then
  export NAMES_CONSENSUS_RPC_URL=http://127.0.0.1:26657
fi
npx --no-install paxnames inspect --name "${1:-example.pax}" \
  --rpc "${NAMES_RPC_URL:-http://127.0.0.1:8545}"
