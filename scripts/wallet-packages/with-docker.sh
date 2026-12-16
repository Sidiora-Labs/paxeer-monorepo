#!/bin/sh
set -eu

if [ "$#" -eq 0 ]; then
  echo 'Usage: with-docker.sh <command> [arguments...]' >&2
  exit 2
fi

if ! docker info >/dev/null 2>&1; then
  root=$(CDPATH= cd -- "$(dirname -- "$0")/../.." && pwd)
  mkdir -p "$root/.logs"
  dockerd --storage-driver=vfs --iptables=false --ip-masq=false --bridge=none \
    >"$root/.logs/wallet-dockerd.log" 2>&1 &
  daemon_pid=$!
  deadline=$(($(date +%s) + 60))
  until docker info >/dev/null 2>&1; do
    if ! kill -0 "$daemon_pid" 2>/dev/null || [ "$(date +%s)" -ge "$deadline" ]; then
      echo "Docker did not become ready; see $root/.logs/wallet-dockerd.log" >&2
      exit 1
    fi
    sleep 1
  done
fi

exec "$@"
