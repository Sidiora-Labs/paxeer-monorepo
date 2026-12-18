# BTC sender on a disposable validator

The pilot is a single-round signing component for the private proof. Keep
the incumbent running separately. Never supply an incumbent key, shared
wallet, live endpoint or a copy of another writer's state. A network ID
alone cannot distinguish the private validator from chain 125.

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

TestPilotChain runs the same round implementation as cmd/pilot. Only the test
binary signs the taker's IOC and injects SIGKILL. The test uses longer
deadlines (900 seconds), 15 second feed age, 72 sends, $200 per level,
$5,000 position ceiling and $1/$3 stops on $10,000. These settings exercise
serial delivery and both latches. They are unsuitable for real quoting.

## Operating model

PILOT_CONFIG points to a JSON object over PilotDefaults in pilot.go. Supply
RPC, Account, KeyFile, Directory and the independently verified EnrollNonce.
Use a single 0700 persistent directory and a single 0400 or 0600 regular
hex private key file. Keep both outside the tree. Locks fence cooperating
local processes only. Never replace the key or directory while running.
Freeze the configuration for the session. No transfers during the session.

* enroll checks a flat account, capital and nonce, and records opening equity.
* quote starts a BTC wave or continues the outstanding plan. One overlap
  at a time. The successor must be resting at full size before cancellation.
* resume reconciles the outbox and risk, then continues unfinished work.
  Run it on every new head and after interruptions. Monitor Orders, Remaining,
  Halt and the return error. A round can end partway through a drain.
* pull discards unsent work and drains using cancelByCloid. Repeat until
  the pinned read reports zero. A nonce gap or RPC error requires immediate
  investigation. Unresolved signed additions can block cancellation.
* reset requires zero orders, a cleared trip and an operator-created private
  file named reset in Directory containing the exact StopID. The file is
  consumed. Reset separately from any quote request. Positions remain open.

journal.json is replaced via fsync and rename. It stores the attempt history,
current plan, ID high water, gas, account anchors and latch. Do not truncate,
reinitialize or roll back the directory. An ambiguous result requires
reconciliation against the same endpoint. No fee bumps. The one-session
loss model assumes a flat start, no transfers, USDL at par and a conservative
fixed USD gas conversion. It stops after 24 hours. It cannot substitute for
continuous observation, inventory exits, a watchdog, account-wide risk
approval or the full production loss ledger.
