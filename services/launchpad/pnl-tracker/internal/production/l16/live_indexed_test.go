package l16

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/pnl-tracker/internal/consumerhealth"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
)

func TestWalletRetryCadence(t *testing.T) {
	var retries walletRetries
	now := time.Unix(100, 0)
	for _, minutes := range []int{1, 2, 4, 8, 16, 32, 60, 60} {
		delay := retries.finish("blocked", now, now.Add(2*time.Hour), ErrBaselineUnavailable)
		if delay != time.Duration(minutes)*time.Minute || len(retries.waiting(now.Add(delay-time.Nanosecond))) != 1 {
			t.Fatal(minutes, delay)
		}
		now = now.Add(delay)
		if len(retries.waiting(now)) != 0 {
			t.Fatal("retry due")
		}
	}
	retries.finish("blocked", now, now.Add(time.Hour), nil)
	if len(retries.failed) != 0 {
		t.Fatal("success must reset cooldown")
	}
}

func TestLiveWalletFailureDoesNotStarveNextOwner(t *testing.T) {
	ctx := context.Background()
	s, pool := recordedRebuildService(t, ctx)
	inventoryCommittedHead(t, ctx, pool)
	worker, p := incrementalWorker(t, s, "0x"+strings.Repeat("f", 40))
	worker.Progress = consumerhealth.New("live_wallet_consumer", time.Second, nil, time.Now)
	// The authority only validates p. An earlier owner has lost its session.
	bad := "0x" + strings.Repeat("1", 40)
	if _, err := pool.Exec(ctx, `INSERT INTO pnl.inventory_l16_live_owners_v1(wallet,account_id,session_id,auth_epoch,proof_at,expires_at) SELECT $1,account_id,session_id,auth_epoch,proof_at,expires_at FROM pnl.inventory_l16_live_owners_v1 WHERE wallet=$2`, bad, p.Wallet); err != nil {
		t.Fatal(err)
	}
	n, err := worker.RunOnce(ctx)
	if n != 1 || err != nil {
		t.Fatal(n, err)
	}
	waiting := worker.retries.waiting(time.Now())
	if len(waiting) != 1 || waiting[0] != bad || worker.Progress.Check(ctx) != nil {
		t.Fatal(waiting, worker.Progress.Snapshot())
	}
	var accepted bool
	if err = pool.QueryRow(ctx, `SELECT accepted_snapshot IS NOT NULL FROM pnl.inventory_l16_live_owners_v1 WHERE wallet=$1`, p.Wallet).Scan(&accepted); err != nil || !accepted {
		t.Fatal(accepted, err)
	}
}

func TestIndexedWalletPrunedReceipts(t *testing.T) {
	ctx := context.Background()
	s, pool := recordedRebuildService(t, ctx)
	inventoryCommittedHead(t, ctx, pool)
	w, p := incrementalWorker(t, s, realMarketCreator)
	origin := coordinatorReplayRecordedRPC(t)
	missing := func(out map[string]any) {
		delete(out, "result")
		out["error"] = map[string]any{"code": -32000, "message": "pruned history: before earliest available block"}
	}
	match := func(r inventoryRPCRequest) bool { return r.Method == "eth_getTransactionReceipt" }
	primary, hits := inventoryProviderVariant(t, origin, match, missing)
	fallback, _ := inventoryProviderVariant(t, origin, match, missing)
	s.authority.rpc, s.authority.liveFallback, s.second = primary, fallback, fallback
	if n, e := w.RunOnce(ctx); n != 1 || e != nil {
		t.Fatal(n, e)
	}
	snap, err := s.Active(ctx, p.Wallet, realMarketToken)
	if err != nil || hits.Load() == 0 || snap.CompleteFromHeight == 0 || snap.State.Known == "0" || snap.Checkpoints[0].CompleteHistory {
		t.Fatal(err, hits.Load(), snap)
	}
	tx, e := pool.Begin(ctx)
	if e != nil {
		t.Fatal(e)
	}
	defer inventoryRollback(tx)
	if _, e = s.resumeLiveSnapshotTx(ctx, tx, snap); e != nil {
		t.Fatal(e)
	}
}

func TestOpeningBalanceIsUnknown(t *testing.T) {
	wallet := "wallet"
	raw, err := openingBalance(Empty(), wallet, []movement{{To: wallet, Amount: "31"}, {From: wallet, Amount: "12"}})
	if err != nil || raw != "19" || !openingState(raw).IncompleteRealized || openingState(raw).Known != "0" {
		t.Fatal(raw, err)
	}
	if _, err = openingBalance(Empty(), wallet, []movement{{From: wallet, Amount: "1"}}); !errors.Is(err, delivery.ErrIntegrity) {
		t.Fatal(err)
	}
}

func TestRetainedSuffixReconcilesToHead(t *testing.T) {
	moves := []movement{{To: "wallet", Amount: "9"}, {From: "wallet", Amount: "13"}}
	head, _ := Uint256("3")
	opening, err := beforeMovements(head, "wallet", moves)
	if err != nil || opening != "7" || head.String() != "3" {
		t.Fatal(opening, head, err)
	}
	if _, err = beforeMovements(head, "wallet", moves[:1]); !errors.Is(err, delivery.ErrIntegrity) {
		t.Fatal(err)
	}
}
