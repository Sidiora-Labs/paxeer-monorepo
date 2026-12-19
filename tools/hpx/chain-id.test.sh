#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
curl() {
    [[ "$*" == *eth_chainId* && "$*" != *Authorization* ]] || return 1
    printf '{"jsonrpc":"2.0","id":1,"result":"%s"}\n' "$reply"
}
export -f curl
[[ "$(reply=0x7d ./hpx chain-id)" == 125 ]]
if reply=0x1 ./hpx chain-id 2>/dev/null; then exit 1; fi
