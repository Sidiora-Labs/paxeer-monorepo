#!/usr/bin/env bash
set -eu
root=$PWD
out=$LPW_OUT/bin
mkdir -p "$out"
export GOWORK=off
for pair in stats-workers:statsd trading-charts:chartsd ranking-algo:rankingd api:apid pnl-tracker:pnld indexer:indexerd; do
  cd "$root/services/launchpad/${pair%:*}"
  go build -p 2 -o "$out/${pair#*:}" "./cmd/${pair#*:}"
  echo "$pair built"
done
cd "$root/sdk/launchpad/shared"
go build -p 2 -o "$out/provision" ./brokerprovision/cmd/brokerprovision
for pair in stats-workers:bootstrap ranking-algo:peers; do
  cd "$root/services/launchpad/${pair%:*}"
  name=${pair#*:}
  python3 -c 'import json,sys; print(json.dumps({"Replace":{sys.argv[1]:sys.argv[2]}}))' \
    "$PWD/internal/app/rig_test.go" "$root/tools/launchpad/e2e/$name.go.in" >"$out/$name.json"
  go test -p 2 -overlay="$out/$name.json" -c -o "$out/$name" ./internal/app
done
