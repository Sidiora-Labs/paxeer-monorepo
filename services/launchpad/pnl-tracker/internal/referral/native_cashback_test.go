package referral

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"strconv"
	"strings"
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/core/pnl-tracker/internal/internaltest"
	"github.com/Sidiora-Technologies/KindleLaunch/core/pnl-tracker/internal/production/l16"
	"github.com/Sidiora-Technologies/KindleLaunch/core/pnl-tracker/internal/production/l18"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/rpc"
	"github.com/jackc/pgx/v5"
)

func TestRewardMigrationSwitchesWithoutRestart(t *testing.T) {
	ctx := context.Background()
	s, _, _, _ := productionReferralFixture(t)
	// Hide the additive tables in this isolated fixture, then expose them
	// to the same running service and pool.
	for _, installed := range []bool{false, true} {
		ddl := "ALTER TABLE pnl.l18_reward_cursor RENAME TO hidden_cursor; ALTER TABLE pnl.l18_reward_pending RENAME TO hidden_pending"
		if installed {
			ddl = "ALTER TABLE pnl.hidden_cursor RENAME TO l18_reward_cursor; ALTER TABLE pnl.hidden_pending RENAME TO l18_reward_pending"
		}
		if _, err := s.pool.Exec(ctx, ddl); err != nil {
			t.Fatal(err)
		}
		if err := s.RefreshRewards(ctx); err != nil || s.QueueInstalled() != installed {
			t.Fatal(installed, s.QueueInstalled(), err)
		}
		if err := s.CashbackRunOnce(ctx); err != nil {
			t.Fatal(err)
		}
		if err := s.RunOnce(ctx); err != nil {
			t.Fatal(err)
		}
	}
}

func TestCashbackDefersIncompleteNativeBuys(t *testing.T) {
	ctx := context.Background()
	// Use the serialized outputs of TestNativeBuyReceiptPricing. Bind them to
	// the fixture headers so the canonical authority can check hash and time.
	load := func(name string) accounting.FillV1 {
		raw, err := os.ReadFile("testdata/" + name + ".json")
		if err != nil {
			t.Fatal(err)
		}
		f, err := accounting.DecodeFillV1(raw)
		if err != nil {
			t.Fatal(err)
		}
		return f
	}
	five, twenty := load("native_buy_five"), load("native_buy_twenty")
	var node *rpc.Client
	s, _, _, _ := productionReferralFixture(t, func(client *rpc.Client, _ internaltest.ChainFixture) {
		node = client
		if err := node.CallContext(ctx, nil, "anvil_mine", "0x24"); err != nil {
			t.Fatal(err)
		}
	})
	var corrected, latestFill accounting.FillV1
	insert := func(t *testing.T, f accounting.FillV1, height uint64, unpriced bool) string {
		t.Helper()
		var header struct {
			Hash      string
			Timestamp hexutil.Uint64
		}
		if err := node.CallContext(ctx, &header, "eth_getBlockByNumber", hexutil.EncodeUint64(height), false); err != nil {
			t.Fatal(err)
		}
		f.Position.Height = strconv.FormatUint(height, 10)
		f.Position.BlockHash = header.Hash
		f.BlockTimestampSeconds = strconv.FormatUint(uint64(header.Timestamp), 10)

		if unpriced {
			if height == 1 {
				corrected = f
				corrected.Position.TransactionHash = fmt.Sprintf("0x%064x", height)
				corrected.SourceFillID = accounting.SourceFillIdentity(corrected.Position, corrected.Provenance.DeploymentID)
			}
			f.Execution = accounting.ExecutionPolicy{Quality: "unavailable", Evidence: []accounting.EvidenceRef{}}
			f.InputDerivationQuality = "receipt_incomplete"
			f.PricedInputRaw, f.AMMInputAfterFeeRaw = nil, nil
			f.Position.TransactionHash = fmt.Sprintf("0x%064x", height)
		}
		f.SourceFillID = accounting.SourceFillIdentity(f.Position, f.Provenance.DeploymentID)
		latestFill = f
		digest, err := accounting.FillDigest(f)
		if err != nil {
			t.Fatal(err)
		}
		p := f.Position
		if _, err = s.pool.Exec(ctx, `INSERT INTO indexer.indexer_raw_logs(chain_id,transaction_hash,log_index,height,transaction_index,block_hash,emitter,topics,data) VALUES(125,$1,$2,$3,$4,$5,$6,'[]','')`, p.TransactionHash, p.LogIndex, p.Height, p.TransactionIndex, p.BlockHash, f.ActualEmitter); err != nil {
			t.Fatal(err)
		}
		if _, err = s.pool.Exec(ctx, `INSERT INTO indexer.indexer_accounting_fills(source_fill_id,source_fact_digest,chain_id,transaction_hash,log_index,pool_address,payload) VALUES($1,$2,125,$3,$4,$5,$6)`, f.SourceFillID, string(digest), p.TransactionHash, p.LogIndex, f.PoolAddress, f); err != nil {
			t.Fatal(err)
		}
		id, err := l18.CashbackAwardIdentity(s.campaign, s.version, f.SourceFillID)
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	var logs bytes.Buffer
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&logs, nil)))
	defer slog.SetDefault(previous)
	// Direct indexer writes have no live inventory delivery. Drive one
	// historical scan explicitly instead of waiting for the paced worker.
	program, err := s.authority.Program(s.campaign, s.version)
	if err != nil {
		t.Fatal(err)
	}
	reconcile := func(t *testing.T) {
		t.Helper()
		if installed, ready, err := s.ledger.ReconcileRewards(ctx, program); err != nil || !installed || !ready {
			t.Fatal(installed, ready, err)
		}
	}
	run := func(t *testing.T, n, wantLines int) {
		t.Helper()
		logs.Reset()
		if err := s.CashbackRunOnce(ctx); err != nil {
			t.Fatal(err)
		}
		lines := strings.Count(logs.String(), "cashback deferred unpriced buys")
		if lines != wantLines || (lines > 0 && !strings.Contains(logs.String(), fmt.Sprintf("skipped=%d\n", n))) {
			t.Fatalf("deferred %d, want %d lines, got %q", n, wantLines, logs.String())
		}
		t.Logf("deferred %d, logged %d lines", n, lines)
	}
	check := func(id, amount string) {
		t.Helper()
		award, err := s.ledger.Liability(ctx, id)
		if err != nil || award.Kind != "cashback" || award.EligibleRaw != amount {
			t.Fatal(award, err)
		}
		t.Logf("eligible %s", award.EligibleRaw)
	}
	run(t, 0, 1)
	run(t, 0, 0)
	old := insert(t, five, 1, true)
	first := insert(t, five, 2, false)
	second := insert(t, twenty, 3, false)
	reconcile(t)
	run(t, 1, 1)
	check(first, "49710")
	check(second, "199040")
	if _, err := s.ledger.Liability(ctx, old); !errors.Is(err, pgx.ErrNoRows) {
		t.Fatalf("unpriced buy: %v", err)
	}

	next := uint64(4)
	deferBuy := func(t *testing.T) {
		t.Helper()
		insert(t, five, next, true)
		next++
	}
	t.Run("log only changes in deferred count", func(t *testing.T) {
		deferBuy(t)
		reconcile(t)
		run(t, 2, 1)
		run(t, 2, 0)
		deferBuy(t)
		reconcile(t)
		run(t, 3, 1)
	})

	// More old rows than the award limit must not starve the next buy.
	for next <= 35 {
		deferBuy(t)
	}
	five.Position.TransactionHash = fmt.Sprintf("0x%064x", 36)
	later := insert(t, five, 36, false)
	reconcile(t)
	run(t, 33, 1)
	check(later, "49710")
	run(t, 33, 0)

	t.Run("late fill below previously awarded height", func(t *testing.T) {
		five.Position.TransactionHash = fmt.Sprintf("0x%064x", 1001)
		late := insert(t, five, 2, false)
		reconcile(t)
		run(t, 33, 0)
		check(late, "49710")
		run(t, 33, 0)
	})

	t.Run("deferred fill priced by correction", func(t *testing.T) {
		digest, err := accounting.FillDigest(corrected)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = s.pool.Exec(ctx, `UPDATE indexer.indexer_accounting_fills SET payload=$1,source_fact_digest=$2 WHERE source_fill_id=$3`, corrected, string(digest), corrected.SourceFillID); err != nil {
			t.Fatal(err)
		}
		reconcile(t)
		run(t, 32, 1)
		check(old, "49710")
		run(t, 32, 0)
	})

	t.Run("live delivery twice while bootstrap crosses the fill", func(t *testing.T) {
		// Emulate an interrupted final page. This source will sort behind
		// the committed cursor, so only the live handoff can cover it now.
		if _, err = s.pool.Exec(ctx, "UPDATE pnl.l18_reward_cursor SET ready=false,last_source=repeat('f',64)"); err != nil {
			t.Fatal(err)
		}
		five.Position.TransactionHash = fmt.Sprintf("0x%064x", 1002)
		id := insert(t, five, 2, false)
		deliver := func() {
			t.Helper()
			if err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
				if _, err := tx.Exec(ctx, "SET LOCAL search_path TO pnl, pg_catalog"); err != nil {
					return err
				}
				_, err := l16.RecordInventoryEffect(ctx, tx, "g1", "wallet", id, id, latestFill.SourceFillID, []byte("position"), &latestFill)
				return err
			}); err != nil {
				t.Fatal(err)
			}
		}
		deliver()
		if _, ready, err := s.ledger.ReconcileRewards(ctx, program); err != nil || !ready {
			t.Fatal(ready, err)
		}
		var staged int
		if err := s.pool.QueryRow(ctx, "SELECT count(*) FROM pnl.l18_reward_pending WHERE source_id=$1 AND kind='cashback'", latestFill.SourceFillID).Scan(&staged); err != nil || staged != 1 {
			t.Fatal(staged, err)
		}
		deliver()
		run(t, 32, 0)
		check(id, "49710")
		deliver()
		run(t, 32, 0)
		var pending, awards int
		if err := s.pool.QueryRow(ctx, "SELECT (SELECT count(*) FROM pnl.l18_reward_pending WHERE source_id=$1),(SELECT count(*) FROM pnl.l18_awards WHERE identity=$2)", latestFill.SourceFillID, id).Scan(&pending, &awards); err != nil || pending != 0 || awards != 1 {
			t.Fatal(pending, awards, err)
		}
	})

	// A source above the checkpoint also returns ErrUnavailable. It must
	// still fail the pass, even when there are other incomplete buys.
	if err := node.CallContext(ctx, nil, "evm_mine"); err != nil {
		t.Fatal(err)
	}
	var latest hexutil.Uint64
	if err := node.CallContext(ctx, &latest, "eth_blockNumber"); err != nil {
		t.Fatal(err)
	}
	five.Position.TransactionHash = fmt.Sprintf("0x%064x", uint64(latest)+100)
	insert(t, five, uint64(latest), false)
	reconcile(t)
	if err := s.CashbackRunOnce(ctx); !errors.Is(err, l18.ErrUnavailable) {
		t.Fatalf("checkpoint error: %v", err)
	}
}
