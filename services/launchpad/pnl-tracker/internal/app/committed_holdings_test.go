package app

import (
	"context"
	"encoding/json"
	"fmt"
	"strconv"
	"strings"
	"testing"
	"time"

	inventory "github.com/Sidiora-Technologies/KindleLaunch/core/pnl-tracker/internal/production/l16"
	"github.com/Sidiora-Technologies/KindleLaunch/core/pnl-tracker/internal/production/l17"
	"github.com/jackc/pgx/v5/pgxpool"
)

// Use a six-decimal token worth three USDL. The incoming transfer has no
// attributable cost. Disposals remove known and unknown units proportionally.
func checkCommittedHoldings(t *testing.T, admin *pgxpool.Pool, repo l17.Repository, wallet string, get func(string, int) []byte) {
	ctx := context.Background()
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := admin.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	token := "0x" + strings.Repeat("2", 40)
	pool := "0x" + strings.Repeat("3", 40)
	peer := "0x" + strings.Repeat("4", 40)
	exec(`INSERT INTO indexer.indexer_canonical_creations VALUES
 ($1,$2,$3,$3,$3,1,1,'block','creation',0,0,1,'{}','{"metadata":{"decimals":6}}')`, token, pool, peer)
	exec(`INSERT INTO indexer.pool_state_snapshots VALUES
 ('mark',$1,'2000000','1000000','1000000','0',1,1,'mark',0)`, "0x"+strings.Repeat("0", 24)+pool[2:])
	raw := func(n int) string { return strconv.Itoa(n * 1000000) }
	state := inventory.Empty()
	for i, step := range []struct {
		from, to                                              string
		quantity, consideration, balance, known, cost, profit int
	}{
		{pool, wallet, 8, 16, 8, 8, 16, 0},
		{peer, wallet, 4, 0, 12, 8, 16, 0},
		{wallet, pool, 3, 12, 9, 6, 12, 4},
		{wallet, peer, 3, 0, 6, 4, 8, 4},
		{pool, wallet, 2, 6, 8, 6, 14, 4},
	} {
		height := i + 2
		hash := fmt.Sprintf("0x%064x", height)
		exec(`INSERT INTO indexer.indexer_raw_logs VALUES(125,$1,0,$2,0,$1,$3,'[]','')`, hash, height, token)
		exec(`INSERT INTO indexer.indexer_token_transfers VALUES(125,$1,0,$2,$3,$4,$5,$6,0,$1,'{}','{}')`, hash, token, step.from, step.to, raw(step.quantity), height)
		var amount *string
		if step.consideration != 0 {
			value := raw(step.consideration)
			amount = &value
		}
		var err error
		if step.to == wallet {
			state, err = inventory.Acquire(state, raw(step.quantity), amount)
		} else {
			state, _, err = inventory.Dispose(state, raw(step.quantity), amount)
		}
		if err != nil {
			t.Fatal(err)
		}
		w := l17.Watermark{ChainID: "125", Height: strconv.Itoa(height), BlockHash: hash, ProjectionRevision: strconv.Itoa(height), ObservedAt: time.Now().UTC().Format("2006-01-02T15:04:05.000Z"), Integrity: "healthy"}
		pos, err := inventory.ProjectPosition(wallet, token, state, w, nil, "unpriced")
		if err != nil {
			t.Fatal(err)
		}
		check := func() {
			t.Helper()
			for _, path := range []string{"/v3/me/portfolio", "/v3/wallets/" + wallet + "/portfolio"} {
				body := get(path, 200)
				var result l17.PortfolioResponse
				if json.Unmarshal(body, &result) != nil ||
					len(result.Page.Positions) != 1 {
					t.Fatal(string(body))
				}
				p := result.Page.Positions[0]
				v := result.Page.Summary.CompleteValueUsdlRaw
				if p.BalanceRaw != raw(step.balance) ||
					p.KnownQuantityRaw != raw(step.known) ||
					p.KnownRemainingCostUsdlRaw != raw(step.cost) ||
					p.KnownRealizedSubtotalUsdlRaw != raw(step.profit) ||
					v == nil ||
					*v != raw(3*step.balance) ||
					p.MarkPrice == nil ||
					p.MarkPrice.BaseAsset.Decimals == nil ||
					*p.MarkPrice.BaseAsset.Decimals != 6 ||
					(p.RealizedPnlRaw == nil) != (i >= 2) ||
					(p.RemainingCostUsdlRaw == nil) != (i >= 1) {
					t.Fatalf("step %d %s: %s", i, path, body)
				}
			}
		}
		if step.from == peer || step.to == peer {
			check()
		}
		if _, err = repo.CommitSnapshot(ctx, hash, l17.Summary{Wallet: wallet, Watermark: w}, []l17.Position{pos}, time.Now().Add(time.Hour)); err != nil {
			t.Fatal(err)
		}
		check()
	}

	// Changing the token scale changes the whole-coin quote, never the
	// value of a fixed raw balance. Missing metadata cannot supply a mark.
	for _, tc := range []struct {
		metadata string
		decimals int
		num, den string
	}{
		{`{"decimals":8}`, 8, "300", "1"},
		{`{"decimals":0}`, 0, "3", "1000000"},
		{`{}`, 0, "", ""},
	} {
		exec(`UPDATE indexer.indexer_canonical_creations SET payload=jsonb_build_object('metadata',$1::jsonb) WHERE token=$2`, tc.metadata, token)
		body := get("/v3/me/portfolio", 200)
		var result l17.PortfolioResponse
		if json.Unmarshal(body, &result) != nil || len(result.Page.Positions) != 1 {
			t.Fatal(string(body))
		}
		mark := result.Page.Positions[0].MarkPrice
		value := result.Page.Summary.CompleteValueUsdlRaw
		if tc.num == "" {
			if mark != nil || value != nil {
				t.Fatal(string(body))
			}
			continue
		}
		if mark == nil || mark.BaseAsset.Decimals == nil || *mark.BaseAsset.Decimals != tc.decimals ||
			mark.Numerator != tc.num || mark.Denominator != tc.den || value == nil || *value != raw(24) {
			t.Fatal(string(body))
		}
	}
}
