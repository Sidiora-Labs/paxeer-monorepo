package l18

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/db/production/coordinatortest"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestRewardCursorIdleAndWrap(t *testing.T) {
	ctx := context.Background()
	db := coordinatortest.Bootstrap(t, os.Getenv("PNL_TEST_POSTGRES_DSN"), "pnl_runtime")
	pool, err := pgxpool.New(ctx, db.Runtimes["pnl_runtime"].DSN)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	l := &Ledger{pool: pool, schema: "pnl"}
	p := Program{ID: "cursor-test", Version: "v1"}
	pass := func() string {
		t.Helper()
		if installed, ready, err := l.ReconcileRewards(ctx, p); err != nil || !installed || !ready {
			t.Fatal(installed, ready, err)
		}
		var version string
		if err := pool.QueryRow(ctx, `SELECT xmin::text FROM pnl.l18_reward_cursor WHERE program=$1 AND version=$2 AND ready AND last_source='' AND last_deferred=''`, p.ID, p.Version).Scan(&version); err != nil {
			t.Fatal(err)
		}
		return version
	}
	first := pass()
	if first != pass() {
		t.Fatal("idle pass rewrote cursor")
	}
	if _, err := pool.Exec(ctx, `UPDATE pnl.l18_reward_cursor SET last_source='z',last_deferred='z' WHERE program=$1 AND version=$2`, p.ID, p.Version); err != nil {
		t.Fatal(err)
	}
	if first == pass() {
		t.Fatal("cursor failed to wrap")
	}
}

func TestRewardQueuedUnpricedFillBecomesRetry(t *testing.T) {
	ctx := context.Background()
	db := coordinatortest.Bootstrap(t, os.Getenv("PNL_TEST_POSTGRES_DSN"), "pnl_runtime")
	admin, err := pgxpool.New(ctx, db.AdminDSN)
	if err != nil {
		t.Fatal(err)
	}
	defer admin.Close()
	runtime, err := pgxpool.New(ctx, db.Runtimes["pnl_runtime"].DSN)
	if err != nil {
		t.Fatal(err)
	}
	defer runtime.Close()

	program := Program{
		ID:                  "queued-unpriced",
		Version:             "v1",
		DeploymentID:        "proof",
		CashbackBPS:         100,
		CashbackStartHeight: "1",
		CashbackEndHeight:   "999999",
		AwardCapRaw:         "1000000",
		DailyCapRaw:         "1000000",
		BeneficiaryCapRaw:   "1000000",
		ReferralRaw:         "0",
	}
	fillID := fmt.Sprintf("%064x", 1)
	txHash := fmt.Sprintf("0x%064x", 2)
	trader := "0x1111111111111111111111111111111111111111"
	payload := func(priced bool) []byte {
		t.Helper()
		body := map[string]any{
			"provenance":  map[string]any{"deploymentId": program.DeploymentID},
			"attribution": map[string]any{"trader": trader, "quality": "exact_receipt"},
			"position": map[string]any{
				"height": "1", "transactionIndex": "0", "logIndex": "0",
				"transactionHash": txHash, "blockTimestampSeconds": "1",
			},
			"side":                   "buy",
			"inputDerivationQuality": "receipt_incomplete",
			"pricedInputRaw":         nil,
			"ammInputAfterFeeRaw":    nil,
		}
		if priced {
			body["inputDerivationQuality"] = "exact"
			body["pricedInputRaw"] = "100"
			body["ammInputAfterFeeRaw"] = "97"
		}
		raw, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		return raw
	}
	if _, err = admin.Exec(ctx, `INSERT INTO indexer.indexer_raw_logs(chain_id,transaction_hash,log_index,height,transaction_index,block_hash,emitter,topics,data) VALUES(125,$1,0,1,0,$1,'proof','[]','\\x') ON CONFLICT DO NOTHING`, txHash); err != nil {
		t.Fatal(err)
	}
	if _, err = admin.Exec(ctx, `INSERT INTO indexer.indexer_accounting_fills(source_fill_id,source_fact_digest,chain_id,transaction_hash,log_index,pool_address,payload) VALUES($1,'digest',125,$2,0,'0x2222222222222222222222222222222222222222',$3)`, fillID, txHash, payload(false)); err != nil {
		t.Fatal(err)
	}
	if _, err = admin.Exec(ctx, `INSERT INTO pnl.l18_reward_cursor(program,version,ready) VALUES($1,$2,true)`, program.ID, program.Version); err != nil {
		t.Fatal(err)
	}
	if _, err = admin.Exec(ctx, `INSERT INTO pnl.l18_reward_pending(program,version,kind,work_key,source_id,trader,height,tx_index,tx_hash,log_index,unpriced) VALUES($1,$2,'fill',$3,$4,$5,1,0,$6,0,false)`, program.ID, program.Version, fillID, fillID, trader, txHash); err != nil {
		t.Fatal(err)
	}

	ledger := &Ledger{pool: runtime, schema: "pnl"}
	if installed, ready, err := ledger.ReconcileRewards(ctx, program); err != nil || !installed || !ready {
		t.Fatal(installed, ready, err)
	}
	var unpriced bool
	if err = runtime.QueryRow(ctx, `SELECT unpriced FROM pnl.l18_reward_pending WHERE program=$1 AND version=$2 AND kind='cashback' AND source_id=$3`, program.ID, program.Version, fillID).Scan(&unpriced); err != nil {
		t.Fatal(err)
	}
	if !unpriced {
		t.Fatal("queued unpriced fill was not staged as a retry")
	}

	if _, err = admin.Exec(ctx, `UPDATE indexer.indexer_accounting_fills SET payload=$2 WHERE source_fill_id=$1`, fillID, payload(true)); err != nil {
		t.Fatal(err)
	}
	if installed, ready, err := ledger.ReconcileRewards(ctx, program); err != nil || !installed || !ready {
		t.Fatal(installed, ready, err)
	}
	if err = runtime.QueryRow(ctx, `SELECT unpriced FROM pnl.l18_reward_pending WHERE program=$1 AND version=$2 AND kind='cashback' AND source_id=$3`, program.ID, program.Version, fillID).Scan(&unpriced); err != nil {
		t.Fatal(err)
	}
	if unpriced {
		t.Fatal("priced fill remained a retry")
	}
}
