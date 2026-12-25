package l18

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strconv"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/db/production/coordinatortest"
	"github.com/jackc/pgx/v5/pgxpool"
)

// TestRewardIdleProof records the pacing evidence on a real coordinator database.
// The base worktree runs the same file with ReconcileRewards as its entry point.
func TestRewardIdleProof(t *testing.T) {
	ctx := context.Background()
	db := coordinatortest.Bootstrap(t, os.Getenv("PNL_TEST_POSTGRES_DSN"), "pnl_runtime")
	admin, err := pgxpool.New(ctx, db.AdminDSN)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(admin.Close)
	runtime, err := pgxpool.New(ctx, db.Runtimes["pnl_runtime"].DSN)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(runtime.Close)
	seedFills := func(start, count int, prefix string) {
		t.Helper()
		for i := start; i < start+count; i++ {
			id := fmt.Sprintf("%s-%04d", prefix, i)
			txhash := fmt.Sprintf("0x%064x", i+100000)
			payload, _ := json.Marshal(map[string]any{
				"provenance":  map[string]any{"deploymentId": "proof"},
				"attribution": map[string]any{"trader": "0x1111111111111111111111111111111111111111", "quality": "exact_receipt"},
				"position":    map[string]any{"height": strconv.Itoa(i + 1), "transactionIndex": "0", "logIndex": "0", "transactionHash": txhash, "blockTimestampSeconds": "1"},
				"side":        "sell", "inputDerivationQuality": "exact",
			})
			if _, err := admin.Exec(ctx, `INSERT INTO indexer.indexer_raw_logs(chain_id,transaction_hash,log_index,height,transaction_index,block_hash,emitter,topics,data) VALUES(125,$1,0,$2,0,$3,'proof','[]','\\x') ON CONFLICT DO NOTHING`, txhash, i+1, txhash); err != nil {
				t.Fatal(err)
			}
			if _, err := admin.Exec(ctx, `INSERT INTO indexer.indexer_accounting_fills(source_fill_id,source_fact_digest,chain_id,transaction_hash,log_index,pool_address,payload) VALUES($1,'digest',125,$2,0,'0x2222222222222222222222222222222222222222',$3) ON CONFLICT DO NOTHING`, id, txhash, payload); err != nil {
				t.Fatal(err)
			}
		}
	}
	seedFills(0, 582, "fill")
	ledger, err := NewLedger(runtime, "pnl", "idle-proof", nil)
	if err != nil {
		t.Fatal(err)
	}
	paced := reflect.ValueOf(ledger).MethodByName("ReconcileRewardsPaced")
	reconcile := func(p Program) error {
		if paced.IsValid() {
			out := paced.Call([]reflect.Value{reflect.ValueOf(ctx), reflect.ValueOf(p)})
			if !out[2].IsNil() {
				return out[2].Interface().(error)
			}
			return nil
		}
		_, _, err := ledger.ReconcileRewards(ctx, p)
		return err
	}
	programs := []Program{{ID: "idle-a", Version: "v1", DeploymentID: "proof"}, {ID: "idle-b", Version: "v1", DeploymentID: "proof"}}
	for _, p := range programs {
		if err = reconcile(p); err != nil {
			t.Fatal(err)
		}
	}
	var before, after int64
	if err = admin.QueryRow(ctx, `SELECT pg_current_xact_id()::text::bigint`).Scan(&before); err != nil {
		t.Fatal(err)
	}
	idleSeconds := 60
	if raw := os.Getenv("PNL_IDLE_PROOF_SECONDS"); raw != "" {
		if parsed, parseErr := strconv.Atoi(raw); parseErr == nil && parsed >= 0 {
			idleSeconds = parsed
		}
	}
	end := time.Now().Add(time.Duration(idleSeconds) * time.Second)
	for time.Now().Before(end) {
		for _, p := range programs {
			if err = reconcile(p); err != nil {
				t.Fatal(err)
			}
		}
		time.Sleep(250 * time.Millisecond)
	}
	if err = admin.QueryRow(ctx, `SELECT pg_current_xact_id()::text::bigint`).Scan(&after); err != nil {
		t.Fatal(err)
	}
	t.Logf("idle_xact_delta=%d elapsed_ms=%d calls=%d", after-before-2, time.Since(end.Add(-time.Duration(idleSeconds)*time.Second)).Milliseconds(), int64(2*idleSeconds*4))
	for n := 0; n < 20; n++ {
		started := time.Now()
		if _, err = admin.Exec(ctx, `INSERT INTO pnl.l18_reward_pending(program,version,kind,work_key,source_id,trader,height,tx_index,tx_hash,log_index,unpriced) VALUES('idle-a','v1','fill',$1,$1,'0x1111111111111111111111111111111111111111',1,0,$2,0,false)`, fmt.Sprintf("queued-%d", n), fmt.Sprintf("0x%064x", n+900000)); err != nil {
			t.Fatal(err)
		}
		for {
			if err = reconcile(programs[0]); err != nil {
				t.Fatal(err)
			}
			var left int
			if err = runtime.QueryRow(ctx, `SELECT count(*) FROM pnl.l18_reward_pending WHERE program='idle-a' AND version='v1' AND kind='fill'`).Scan(&left); err != nil {
				t.Fatal(err)
			}
			if left == 0 {
				break
			}
			if time.Since(started) > 2*time.Second {
				t.Fatal("queued fill was not consumed")
			}
			time.Sleep(250 * time.Millisecond)
		}
		t.Logf("queue_%02d_ms=%d", n, time.Since(started).Milliseconds())
	}
	insertSpecial := func(id string, height int, unpriced bool) {
		t.Helper()
		txhash := fmt.Sprintf("0x%064x", height+700000)
		quality, price := "exact", any("100")
		if unpriced {
			quality, price = "receipt_incomplete", nil
		}
		payload, _ := json.Marshal(map[string]any{
			"provenance":  map[string]any{"deploymentId": "proof"},
			"attribution": map[string]any{"trader": "0x3333333333333333333333333333333333333333", "quality": "exact_receipt"},
			"position":    map[string]any{"height": strconv.Itoa(height), "transactionIndex": "0", "logIndex": "0", "transactionHash": txhash, "blockTimestampSeconds": "1"},
			"side":        "buy", "inputDerivationQuality": quality, "pricedInputRaw": price,
		})
		if _, err := admin.Exec(ctx, `INSERT INTO indexer.indexer_raw_logs(chain_id,transaction_hash,log_index,height,transaction_index,block_hash,emitter,topics,data) VALUES(125,$1,0,$2,0,$3,'proof','[]','\\x')`, txhash, height, txhash); err != nil {
			t.Fatal(err)
		}
		if _, err := admin.Exec(ctx, `INSERT INTO indexer.indexer_accounting_fills(source_fill_id,source_fact_digest,chain_id,transaction_hash,log_index,pool_address,payload) VALUES($1,'digest',125,$2,0,'0x2222222222222222222222222222222222222222',$3)`, id, txhash, payload); err != nil {
			t.Fatal(err)
		}
		if _, err := admin.Exec(ctx, `INSERT INTO pnl.l18_reward_pending(program,version,kind,work_key,source_id,trader,height,tx_index,tx_hash,log_index,unpriced)
SELECT 'late','v1','fill',$1,$1,'0x3333333333333333333333333333333333333333',$2,0,$3,0,false
FROM pnl.l18_reward_cursor WHERE program='late' AND version='v1' ON CONFLICT DO NOTHING`, id, height, txhash); err != nil {
			t.Fatal(err)
		}
		if _, err := admin.Exec(ctx, `INSERT INTO pnl.l18_bindings(campaign,beneficiary,policy_version,referrer,attribution,issued_at,consent_at,token_nonce) VALUES('late','0x3333333333333333333333333333333333333333','v1','0x4444444444444444444444444444444444444444','referred',0,0,$1) ON CONFLICT DO NOTHING`, id); err != nil {
			t.Fatal(err)
		}
	}
	lateStarted := time.Now()
	insertSpecial("000-late", 1, false)
	late := Program{ID: "late", Version: "v1", DeploymentID: "proof", CashbackBPS: 100, CashbackStartHeight: "1", CashbackEndHeight: "999999", AwardCapRaw: "1000000", DailyCapRaw: "1000000", BeneficiaryCapRaw: "1000000", ReferralRaw: "0"}
	var lateFound int
	for started := time.Now(); time.Since(started) < 6*time.Second; {
		if err = reconcile(late); err != nil {
			t.Fatal(err)
		}
		if err = runtime.QueryRow(ctx, `SELECT count(*) FROM pnl.l18_reward_pending WHERE program='late' AND source_id='000-late'`).Scan(&lateFound); err != nil {
			t.Fatal(err)
		}
		if lateFound == 1 {
			break
		}
		time.Sleep(250 * time.Millisecond)
	}
	if lateFound != 1 {
		t.Fatalf("late fill pending rows=%d", lateFound)
	}
	t.Logf("late_fill_ms=%d fills=582", time.Since(lateStarted).Milliseconds())
	insertSpecial("unpriced", 2, true)
	var unpriced bool
	for started := time.Now(); time.Since(started) < 6*time.Second; {
		if err = reconcile(late); err != nil {
			t.Fatal(err)
		}
		if err = runtime.QueryRow(ctx, `SELECT unpriced FROM pnl.l18_reward_pending WHERE program='late' AND source_id='unpriced'`).Scan(&unpriced); err == nil {
			break
		}
		time.Sleep(250 * time.Millisecond)
	}
	if !unpriced {
		t.Fatal("unpriced fill was not staged as unpriced")
	}
	if _, err = admin.Exec(ctx, `UPDATE indexer.indexer_accounting_fills SET payload=jsonb_set(jsonb_set(jsonb_set(payload,'{pricedInputRaw}','"100"'),'{ammInputAfterFeeRaw}','"97"'),'{inputDerivationQuality}','"exact"') WHERE source_fill_id='unpriced'`); err != nil {
		t.Fatal(err)
	}
	repairStarted := time.Now()
	for time.Since(repairStarted) < 6*time.Second {
		if err = reconcile(late); err != nil {
			t.Fatal(err)
		}
		if err = runtime.QueryRow(ctx, `SELECT unpriced FROM pnl.l18_reward_pending WHERE program='late' AND source_id='unpriced'`).Scan(&unpriced); err != nil {
			t.Fatal(err)
		}
		if !unpriced {
			break
		}
		time.Sleep(250 * time.Millisecond)
	}
	if err = runtime.QueryRow(ctx, `SELECT unpriced FROM pnl.l18_reward_pending WHERE program='late' AND source_id='unpriced'`).Scan(&unpriced); err != nil {
		t.Fatal(err)
	}
	if unpriced {
		t.Fatal("priced fill remained unpriced")
	}
	t.Logf("unpriced_repair_ms=%d", time.Since(repairStarted).Milliseconds())
	// Finish the deterministic five-page cursor walk before comparing rows
	// with the base implementation.
	for i := 0; i < 16; i++ {
		if _, _, err = ledger.ReconcileRewards(ctx, late); err != nil {
			t.Fatal(err)
		}
		var last string
		if err = runtime.QueryRow(ctx, `SELECT last_source FROM pnl.l18_reward_cursor WHERE program='late' AND version='v1'`).Scan(&last); err != nil {
			t.Fatal(err)
		}
		if last == "" {
			break
		}
	}
	for _, table := range []string{"l18_reward_pending", "l18_reward_cursor", "l18_awards"} {
		var count int
		if err = runtime.QueryRow(ctx, "SELECT count(*) FROM pnl."+table).Scan(&count); err != nil {
			t.Fatal(err)
		}
		t.Logf("rows_%s=%d", table, count)
	}
	if dumpPath := os.Getenv("PNL_PROOF_DUMP"); dumpPath != "" {
		if err = os.MkdirAll(filepath.Dir(dumpPath), 0o755); err != nil {
			t.Fatal(err)
		}
		var dump []byte
		for _, table := range []struct {
			name, query string
		}{
			{"l18_reward_pending", `SELECT row_to_json(x)::text FROM (SELECT * FROM pnl.l18_reward_pending ORDER BY program,version,kind,work_key) x`},
			{"l18_reward_cursor", `SELECT row_to_json(x)::text FROM (SELECT * FROM pnl.l18_reward_cursor ORDER BY program,version) x`},
			{"l18_awards", `SELECT row_to_json(x)::text FROM (SELECT * FROM pnl.l18_awards ORDER BY program,version,kind,provenance,identity) x`},
		} {
			dump = append(dump, []byte("TABLE "+table.name+"\n")...)
			rows, queryErr := runtime.Query(ctx, table.query)
			if queryErr != nil {
				t.Fatal(queryErr)
			}
			for rows.Next() {
				var row string
				if queryErr = rows.Scan(&row); queryErr != nil {
					rows.Close()
					t.Fatal(queryErr)
				}
				dump = append(dump, []byte(row+"\n")...)
			}
			if queryErr = rows.Err(); queryErr != nil {
				rows.Close()
				t.Fatal(queryErr)
			}
			rows.Close()
		}
		if err = os.WriteFile(dumpPath, dump, 0o644); err != nil {
			t.Fatal(err)
		}
		t.Logf("proof_dump=%s", dumpPath)
	}
}
