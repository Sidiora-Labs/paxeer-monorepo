#!/bin/sh
set -eu
cd "$(dirname "$0")"
out=${LPW_OUT:?}
root=$(realpath ../../../..)
stage=$out/payload
mkdir -p "$out/mm-pilot" "$stage/lib"
export GOTOOLCHAIN=go1.25.8 CGO_ENABLED=1
go build -ldflags="-s -w" -o "$stage/pilot" ./cmd/pilot
cp "$root/wasm-runtime/internal/api/libwasmvm.x86_64.so" "$stage/lib/"
for v in 152 155; do
    cp "$root/wasm/x/wasm/artifacts/v$v/api/libwasmvm$v.x86_64.so" "$stage/lib/"
done
cp host/Dockerfile host/start.sh "$out/mm-pilot/"
tar -cf "$out/mm-pilot/payload.tar" -C "$stage" pilot lib
tar --zstd -cf "$out/mm-pilot.tar.zst" -C "$out/mm-pilot" .
sha256sum "$out/mm-pilot.tar.zst"
