package l16

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/pnl-tracker/internal/consumerhealth"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/auth"
	"github.com/jackc/pgx/v5"
)

var errLiveGatePassed = errors.New("live wallet pass reached the session check")

type liveGateIdentity struct{ auth.RequestIdentityAuthority }

func (liveGateIdentity) CheckStreamSession(context.Context, auth.StreamPrincipal) error {
	return errLiveGatePassed
}

type liveGateFixture struct {
	acceptedHeadBoundFixture
	now    *time.Time
	output *bytes.Buffer
	wallet string
}

// newLiveGateFixture is a live worker over the accepted head fixture: typed
// height 42 with its head row, an unexpired ingest lease, and a current
// canonical source.
func newLiveGateFixture(t *testing.T) liveGateFixture {
	t.Helper()
	f := liveGateFixture{acceptedHeadBoundFixture: newAcceptedHeadBoundFixture(t), output: &bytes.Buffer{}, wallet: "0x" + strings.Repeat("1", 40)}
	now := time.Unix(1700000000, 0).UTC()
	f.now = &now
	a := f.worker.service.authority
	a.schema = "pnl"
	a.epochGuard = func(context.Context, pgx.Tx) error { return nil }
	f.worker.identity = liveGateIdentity{}
	f.worker.Progress = consumerhealth.New("live_wallet_consumer", time.Minute, slog.New(slog.NewJSONHandler(f.output, nil)), func() time.Time { return *f.now })
	f.exec(t, `INSERT INTO indexer.indexer_ingest_leases(chain_id,stream_id,owner_instance,fence_token,expires_at) VALUES(125,$1,'indexer-a',1,clock_timestamp()+interval '1 hour')`, f.stream)
	return f
}

func (f liveGateFixture) exec(t *testing.T, sql string, args ...any) {
	t.Helper()
	if _, err := f.admin.Exec(f.ctx, sql, args...); err != nil {
		t.Fatal(err)
	}
}

func (f liveGateFixture) enrol(t *testing.T, lastAttempt string) {
	t.Helper()
	f.exec(t, `INSERT INTO pnl.inventory_l16_live_owners_v1(wallet,account_id,session_id,auth_epoch,proof_at,expires_at,last_attempt_at) VALUES($1,'5b1f4d8e-0c39-4a8e-9d0f-2f5a6b7c8d90','6c2e5f9a-1d4a-4b9f-8e10-3a6b7c8d9e01',0,clock_timestamp()-interval '1 minute',clock_timestamp()+interval '1 hour',`+lastAttempt+`)`, f.wallet)
}

func (f liveGateFixture) fail(t *testing.T) {
	t.Helper()
	f.worker.Progress.Record(delivery503{}, consumerhealth.SourceUnavailableClass, "125:"+f.wallet)
	*f.now = f.now.Add(2 * time.Minute)
	if err := f.worker.Progress.Check(f.ctx); !errors.Is(err, consumerhealth.ErrNoProgress) {
		t.Fatalf("failed live consumer: %v", err)
	}
}

type delivery503 struct{}

func (delivery503) Error() string { return "replay source unavailable" }

func TestLiveConsumerHealthClearsWithoutEnrolment(t *testing.T) {
	f := newLiveGateFixture(t)
	f.fail(t)
	if changed, err := f.worker.processNext(f.ctx); changed || err != nil {
		t.Fatalf("idle pass = (%t, %v)", changed, err)
	}
	if err := f.worker.Progress.Check(f.ctx); err != nil {
		t.Fatalf("no wallet is enrolled, consumer still failed: %v", err)
	}

	// An enrolled wallet that is not yet due keeps the failure: the pass did
	// nothing because the wallet waits, not because nothing is enrolled.
	f.enrol(t, "clock_timestamp()+interval '1 hour'")
	f.fail(t)
	if changed, err := f.worker.processNext(f.ctx); changed || err != nil {
		t.Fatalf("waiting pass = (%t, %v)", changed, err)
	}
	if err := f.worker.Progress.Check(f.ctx); !errors.Is(err, consumerhealth.ErrNoProgress) {
		t.Fatalf("an enrolled wallet cleared the failure: %v", err)
	}

	// Cancelled and expired enrolments do not count.
	for _, change := range []string{`cancelled_at=clock_timestamp()`, `cancelled_at=NULL,expires_at=clock_timestamp()-interval '1 second'`} {
		f.exec(t, `UPDATE pnl.inventory_l16_live_owners_v1 SET `+change+` WHERE wallet=$1`, f.wallet)
		f.fail(t)
		if changed, err := f.worker.processNext(f.ctx); changed || err != nil {
			t.Fatalf("%s: pass = (%t, %v)", change, changed, err)
		}
		if err := f.worker.Progress.Check(f.ctx); err != nil {
			t.Fatalf("%s: consumer still failed: %v", change, err)
		}
	}
}

func TestSourceGateLiveWorkerStopsWhenNotCurrent(t *testing.T) {
	f := newLiveGateFixture(t)
	f.enrol(t, "'epoch'")
	lastAttempt := func(t *testing.T) time.Time {
		t.Helper()
		var at time.Time
		if err := f.admin.QueryRow(f.ctx, `SELECT last_attempt_at FROM pnl.inventory_l16_live_owners_v1 WHERE wallet=$1`, f.wallet).Scan(&at); err != nil {
			t.Fatal(err)
		}
		return at
	}
	before := lastAttempt(t)

	// The chain head moved 5000 blocks past the typed height: behind.
	f.exec(t, `INSERT INTO indexer.indexer_committed_heads(chain_id,stream_id,height,block_hash,integrity,source_id) VALUES(125,$1,5042,$2,'healthy','canonical-node')`, f.stream, "0x"+strings.Repeat("b", 64))
	for range 3 {
		if changed, err := f.worker.processNext(f.ctx); changed || err != nil {
			t.Fatalf("behind pass = (%t, %v)", changed, err)
		}
		*f.now = f.now.Add(time.Second)
	}
	if after := lastAttempt(t); !after.Equal(before) {
		t.Fatalf("the wallet advanced over a behind source: %v -> %v", before, after)
	}
	err := f.worker.Progress.Check(f.ctx)
	if !errors.Is(err, consumerhealth.ErrSourceNotCurrent) || !strings.Contains(err.Error(), "state=behind") || !strings.Contains(err.Error(), "lag_blocks=5000") {
		t.Fatalf("readiness over a behind source: %v", err)
	}
	if got := strings.Count(f.output.String(), consumerhealth.SourceStoppedMessage); got != 1 {
		t.Fatalf("stop reason logged %d times in three passes: %s", got, f.output)
	}
	if got := f.worker.Progress.Snapshot(); got.ConsecutiveFailures != 0 {
		t.Fatalf("a gated background pass counted as a delivery failure: %+v", got)
	}
	if _, err := f.worker.processWallet(f.ctx, f.wallet); !errors.Is(err, consumerhealth.ErrSourceNotCurrent) {
		t.Fatalf("a requested replay over a behind source: %v", err)
	}

	// The indexer stopped: its lease expired.
	f.exec(t, `DELETE FROM indexer.indexer_committed_heads WHERE stream_id=$1 AND height=5042`, f.stream)
	f.exec(t, `UPDATE indexer.indexer_ingest_leases SET expires_at=clock_timestamp()-interval '1 second' WHERE stream_id=$1`, f.stream)
	if changed, err := f.worker.processNext(f.ctx); changed || err != nil {
		t.Fatalf("unavailable pass = (%t, %v)", changed, err)
	}
	if err := f.worker.Progress.Check(f.ctx); !errors.Is(err, consumerhealth.ErrSourceNotCurrent) || !strings.Contains(err.Error(), "state=unavailable") {
		t.Fatalf("readiness over an unavailable source: %v", err)
	}

	// Current again: the pass goes on to the owner's session check.
	f.exec(t, `UPDATE indexer.indexer_ingest_leases SET expires_at=clock_timestamp()+interval '1 hour' WHERE stream_id=$1`, f.stream)
	if _, err := f.worker.processNext(f.ctx); !errors.Is(err, errLiveGatePassed) {
		t.Fatalf("current pass stopped before the session check: %v", err)
	}
	if err := f.worker.Progress.Check(f.ctx); errors.Is(err, consumerhealth.ErrSourceNotCurrent) {
		t.Fatalf("readiness over a current source: %v", err)
	}
}
