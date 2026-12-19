#!/bin/sh
set -eu
layerx-program-lint --abi
layerx-program-lint --abi-version 1 --artifact guest.wasm
