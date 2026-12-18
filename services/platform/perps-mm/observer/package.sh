#!/bin/sh
set -eu
cd "$(dirname "$0")"
out=${LPW_OUT:?}
case "$out" in /*) ;; *) exit 1 ;; esac
mkdir -p "$out/mm-dry" "$out/mm-bin"
export CGO_ENABLED=1 GOTOOLCHAIN=go1.25.8
go build -trimpath -o "$out/mm-bin/observer" .
(cd ../recorder && go build -trimpath -o "$out/mm-bin/complete" ./cmd/complete)
cp host/* "$out/mm-dry/"
tar -cf "$out/mm-dry/payload.tar" -C "$out/mm-bin" observer complete
tar --zstd -cf "$out/mm-dry.tar.zst" -C "$out/mm-dry" .
sha256sum "$out/mm-dry.tar.zst"
