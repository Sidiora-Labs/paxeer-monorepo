package l17

import (
	"context"
	"fmt"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/pnl-tracker/internal/production/settlement"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/db/production/coordinatortest"
	"github.com/jackc/pgx/v5/pgxpool"
)

func TestRecoverNativeRealizedAcrossPages(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	db := coordinatortest.Bootstrap(t, os.Getenv("PNL_TEST_POSTGRES_DSN"), "pnl_runtime", "indexer_runtime")
	admin, err := pgxpool.New(ctx, db.AdminDSN)
	if err != nil {
		t.Fatal(err)
	}
	defer admin.Close()
	pool, err := pgxpool.New(ctx, db.Runtimes["pnl_runtime"].DSN)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := admin.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	wallet, token, market, quote := "0x"+strings.Repeat("1", 40), "0x"+strings.Repeat("2", 40), "0x"+strings.Repeat("3", 40), "0x"+strings.Repeat("4", 40)
	exec(`INSERT INTO indexer.indexer_canonical_creations VALUES ($1,$2,$3,$3,$3,1,1,'block','creation',0,0,1,'{}','{"metadata":{"decimals":6}}')`, token, market, wallet)
	// 64 purchases of two units at cost 10, then one sale of 64 units for 350.
	// The sale is the first transaction of the second page.
	topic := func(a string) string { return "0x" + strings.Repeat("0", 24) + a[2:] }
	for i := 1; i <= 65; i++ {
		tx := fmt.Sprintf("0x%064x", i)
		side, from, to, payer, recipient, amount, qty := "buy", market, wallet, wallet, settlement.Module, 10, "2"
		if i == 65 {
			side, from, to, payer, recipient, amount, qty = "sell", wallet, market, settlement.Module, wallet, 350, "64"
		}
		exec(`INSERT INTO indexer.indexer_raw_logs VALUES
    (125,$1,0,$2,0,$1,$3,'[]',''),
    (125,$1,1,$2,0,$1,$4,jsonb_build_array('0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',$5::text,$6::text),decode($7,'hex')),
    (125,$1,2,$2,0,$1,$8,jsonb_build_array('0xa234ab85728295548823d8a26077ecc77aa5815f9ed8f4c5e6fd390ac851d4cc',$9::text,$10::text),'')`, tx, i+1, token, quote, topic(payer), topic(recipient), fmt.Sprintf("%064x", amount), settlement.NativeExecution, topic(market), topic(wallet))
		exec(`INSERT INTO indexer.indexer_token_transfers VALUES(125,$1,0,$2,$3,$4,$5,$6,0,$1,'{}','{}')`, tx, token, from, to, qty, i+1)
		exec(`INSERT INTO indexer.indexer_accounting_fills VALUES ($1,$1,125,$1,2,$2,$3)`, tx, market, map[string]any{
			"actualEmitter": settlement.NativeExecution, "side": side, "token": map[string]string{"address": token}, "tokenAmountRaw": qty, "usdlAmountRaw": fmt.Sprint(amount),
			"attribution": map[string]string{"transactionSender": wallet}, "settlement": map[string]any{"address": quote, "decimals": 6},
		})
	}
	r := NewBasisRecovery(ctx, pool)
	key := recoveryKey{"snapshot", wallet, token, market, "66", fmt.Sprintf("0x%064x", 65), "64"}
	p, pages, err := r.replay(key)
	if err != nil || pages != 2 || p.RealizedBasisQuality != statusComplete || p.KnownRealizedSubtotalUsdlRaw != "30" || p.KnownRemainingCostUsdlRaw != "320" {
		t.Fatal(p, pages, err)
	}
	saved := p
	saved.RealizedBasisQuality = statusPartial
	saved.KnownRealizedSubtotalUsdlRaw = "0"
	if first := r.lookup(key, saved); first.RealizedBasisQuality != statusPartial || first.basisReason != "history_recovery_pending" {
		t.Fatal(first)
	}
	for {
		got := r.lookup(key, saved)
		if got.RealizedBasisQuality == statusComplete {
			if got.KnownRealizedSubtotalUsdlRaw != "30" || got.KnownRemainingCostUsdlRaw != "320" || got.basisReason != "" {
				t.Fatal(got)
			}
			break
		}
		select {
		case <-ctx.Done():
			t.Fatal(ctx.Err())
		case <-time.After(10 * time.Millisecond):
		}
	}
	// Retaining the sale transfer alone is insufficient evidence.
	exec(`DELETE FROM indexer.indexer_accounting_fills WHERE transaction_hash=$1`, key.block)
	p, _, err = r.replay(key)
	if err != nil || p.RealizedBasisQuality != statusPartial || p.basisReason != missingHistory {
		t.Fatal(p, err)
	}
}
