#!/usr/bin/env bash
# Build private binaries with the same exact-address pin for the mock USDL.
set -euo pipefail
root=$PWD
out=$LPW_OUT
export GOWORK=off
cp tools/launchpad/e2e/revision.go.in "$out/revision.go"
python3 - "$out" <<'PY'
import json, pathlib, re, sys
out = pathlib.Path(sys.argv[1])
path = pathlib.Path("sdk/launchpad/shared/config/deployment/manifest.go").resolve()
mock = json.loads((out/"chain/market.json").read_text())["quote"]
assert re.fullmatch("0x[0-9a-fA-F]{40}", mock)
pin = "common.HexToAddress(SettlementAddress)"
assert path.read_text().count(pin) == 1
src = path.read_text().replace(pin, 'common.HexToAddress(settlementPin(m))')
src += '''
func settlementPin(m Manifest) string {
    if m.DeploymentVersion == "private-fixture-creation125" { return "%s" }
    return SettlementAddress
}
''' % mock
(out/"manifest.go").write_text(src)
attest = path.with_name("attest.go")
assert attest.read_text().count(pin) == 2
(out/"attest.go").write_text(attest.read_text().replace(pin,"common.HexToAddress(settlementPin(m))"))
catalog = path.parents[1]/"capabilities/catalog.go"
entry = 'c.Released = append(c.Released, Release{ID:"core_market",DeploymentVersion:"private-fixture-creation125"})'
src = catalog.read_text()
assert "func Frozen() Catalog" in src
(out/"catalog.go").write_text(src.replace("return c\n}", entry+"\nreturn c\n}",1))
files = [path, attest, catalog]
(out/"overlay.json").write_text(json.dumps({"Replace":{str(f):str(out/f.name) for f in files}}))
PY
cd "$root/sdk/launchpad/shared"
go build -p 2 -overlay="$out/overlay.json" -o "$out/bin/revision" "$out/revision.go"
cd "$root/services/launchpad/api"
go build -p 2 -overlay="$out/overlay.json" -o "$out/bin/pages-api" ./cmd/apid
