# Dedicated BTC pilot

Build the container upload with ./package.sh after setting LPW_OUT and
the library path in ../README.md. Use one replica and a persistent 0700
directory at /opt/mm/data owned by 10001. No port is required. Keep the
incumbent separate. Never use its account or a shared writer.

MODE=dry reads only. MARKETS defaults to BTC, or use BTC,ETH,SOL for
a combined portfolio. CAPITAL_USDL defaults to 20000. The simulated flat
deposit is independent of the house. dry.jsonl contains raw 18-decimal
prices and amounts, reasons and intended calls assuming no fills.

See RUNBOOK.md for keyless watch and one-time setup. MODE=live accepts only BTC and 20000. Supply MM_RPC for a trusted chain
125 endpoint, PILOT_ACCOUNT, ENROLL_NONCE, GAS_TOKEN_USD (conservative
whole-dollar upper bound) and the PILOT_KEY secret. Set OWNER_APPROVED
to BTC_PILOT_20000 only after explicit owner approval. The launcher
places the key in a private file on tmpfs and removes the variable.
Live enrollment requires a flat account, venue funding and exclusive
journal ownership. Enrollment cannot deposit or withdraw.

MM_MAX_OPEN limits concurrent RPC calls per pilot process. It defaults
to 2 and accepts 1, 2 or 3. Allow capacity for other clients on the node.
The signer retries a busy simulation or read (the exact node rate-limit
error, HTTP 429 or 503) after 20, 40, 80 then 160 ms, capped at 160 ms.
When time runs short it skips the step. Stale prices still trigger a drain.
An outstanding signed window still requires nonce and receipt verification
before any new quotes. Never retry an ambiguous submission as a read.

Each new snapshot checks feed validity and account risk. The single
venue index at par is the pilot reference. This profile cannot certify
independent prices, depth, historical costs or exits. Orders are 1x
post-only, with a 60 second deadline, 10 second price limit and 5 second head limit. The
three levels use 30, 45 and 60 bp. Each has a 1000 USDL ceiling and
an inventory-adjusted share of the 3000 USDL shocked position allowance.
Refresh drains first at 50 seconds. Treat a partial ladder as degraded service.

A stop file in the journal directory, TERM, INT, stale state, excess exposure
or loss trips revoke additions. The service drains and halts. Inspect
journal.json for outstanding hashes, StopID and residuals. Keep the
same directory and key. Remove stop only after resolving the incident.
A 0600 file named reset must contain the current StopID. Restart consumes
it only after verification. Reset leaves equity anchors unchanged.
For an earlier busy incident, stop automatic restarts and independently
check the empty book, position and committed nonce against the journal.
Put the incident ID alone in MM_DATA/reset beside journal.json. Restart
in live mode with the same account and look for "reset accepted" with
the matching incident and nonce. Do not repeat setup.
No transfers during a session. The 24 hour session limit requires
operator review. A live incident may need independent position handling.

## Reproduce

Start with the native build in ../README.md and include admin and
tests/testutil in the sparse checkout. Use a fresh absolute LPW_OUT outside
git. The fixture also needs jq, Python 3, curl, openssl and cast. Run from
the monorepo root. Keep the fixture home private. The original launcher
writes throwaway key material there.

```sh
set -eu
umask 077
export TMPDIR="$LPW_OUT" PAXD="$LPW_OUT/paxd"
s="$PWD/services/platform/perps-mm/sender"
v=github.com/Sidiora-Labs/Paxeer-X-Network/sdk/version
digest=$(cat "$LPW_OUT/c-archive/liblayerx.a" "$CARGO_TARGET_DIR/release/liblayerx_programs_sandbox.a" | sha256sum | cut -d' ' -f1)
go build -ldflags "-checklinkname=0 -X $v.Name=paxeer -X $v.Version=$(jq -r .version tools/release/version.json) -X $v.Commit=$(git rev-parse HEAD) -X $v.NativeArchiveDigest=$digest" -o "$PAXD" ./daemon/paxd
(cd "$s" && go build -o "$LPW_OUT/feed" ./proof/feed && go test -c -o "$LPW_OUT/sender.test")
python3 "$s/proof/fixture.py"
bash "$LPW_OUT/validator.sh"
. "$LPW_OUT/lx-localnode/localnode.env"
export MM_FIXTURE="$LOCAL_NODE_HOME" MM_LOOPBACK="$LOCAL_NODE_RPC"
trap 'bash "$LPW_OUT/validator.sh" --stop "$MM_FIXTURE"' EXIT
bash "$s/proof/feed.sh" &
pid=$!
until test -s "$MM_FIXTURE/prices.log"; do kill -0 "$pid"; sleep 1; done
"$LPW_OUT/sender.test" -test.run '^TestPilotChain$' -test.v
```

The fixture adds two independent accounts, each with a test-only allowance
and deposit, before handing nonce 2 to the pilot and taker. The feed uses
a third account. If the outgoing shell feeder had a transaction in flight,
check prices.log for admission failure and restart feed.sh after commitment.
Keep the validator and feed running through the test. Use a new fixture for
another run. Never export or print the contents of localnode.env.

TestPilotChain exercises the bounded round driver separately from live service. Only the test
binary signs the taker's IOC and injects SIGKILL. Set MM_FAST=1 to omit the earlier crash drill. The test uses longer
deadlines (900 seconds), 15 second feed age, 72 sends, $200 per level,
$5,000 position ceiling and $1/$3 stops on $10,000. These settings exercise
placement and the cancel window and both latches. They are unsuitable for real quoting.
