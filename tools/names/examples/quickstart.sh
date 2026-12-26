#!/bin/sh
set -eu
npx --no-install paxnames inspect --name "${1:-example.pax}" \
  --rpc "${NAMES_RPC_URL:-http://127.0.0.1:8545}" \
  --consensus-rpc "${NAMES_CONSENSUS_RPC_URL:-http://127.0.0.1:26657}"
