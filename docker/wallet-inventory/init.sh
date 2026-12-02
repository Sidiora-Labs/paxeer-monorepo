#!/bin/sh
set -eu

if [ "$#" -eq 0 ]; then
    printf '%s\n' 'wallet-inventory-init: a command is required' >&2
    exit 1
fi

if [ "$(id -u)" -eq 0 ]; then
    state_dir="${WALLET_INVENTORY_STATE_DIR:-/data}"
    mkdir -p "$state_dir"
    chown -R 65532:65532 "$state_dir"
    exec setpriv --reuid=65532 --regid=65532 --clear-groups --no-new-privs "$@"
fi

exec "$@"
