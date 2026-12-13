#!/usr/bin/env bash
set -eu
cd "$LPW_OUT/chain"
anvil --host 127.0.0.1 --port 18407 --accounts 0 --chain-id 125 --timestamp $(($(date +%s)-173200)) --silent &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
sleep 1
kill -0 "$pid"
if [[ ${RIG_PAGES:-0} == 1 ]]; then
  node -e 'require("./deploy.cjs")().then(d => require("./diagnostic.cjs")(d)).then(() => require("fs").writeFileSync("../traded","20"))' &
  orders=$!
  trap 'kill "$orders" "$pid" 2>/dev/null || true' EXIT
  wait "$orders"
  wait "$pid"
  exit
fi
if [[ ${DIRECT:-0} == 1 ]]; then node diagnostic.cjs; else node probe.cjs; fi
