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
	"github.com/Sidiora-Technologies/KindleLaunch/core/pnl-tracker/internal/production/l18"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/rpc"
	"github.com/jackc/pgx/v5"
)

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
	insert := func(f accounting.FillV1, height uint64, unpriced bool) string {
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
			f.Execution = accounting.ExecutionPolicy{Quality: "unavailable", Evidence: []accounting.EvidenceRef{}}
			f.InputDerivationQuality = "receipt_incomplete"
			f.PricedInputRaw, f.AMMInputAfterFeeRaw = nil, nil
			f.Position.TransactionHash = fmt.Sprintf("0x%064x", height)
		}
		f.SourceFillID = accounting.SourceFillIdentity(f.Position, f.Provenance.DeploymentID)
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
	run := func(n int) {
		t.Helper()
		logs.Reset()
		if err := s.CashbackRunOnce(ctx); err != nil {
			t.Fatal(err)
		}
		if strings.Count(logs.String(), "cashback deferred unpriced buys") != 1 || !strings.Contains(logs.String(), fmt.Sprintf("skipped=%d\n", n)) {
			t.Fatal(logs.String())
		}
		t.Logf("deferred %d", n)
	}
	check := func(id, amount string) {
		t.Helper()
		award, err := s.ledger.Liability(ctx, id)
		if err != nil || award.Kind != "cashback" || award.EligibleRaw != amount {
			t.Fatal(award, err)
		}
		t.Logf("eligible %s", award.EligibleRaw)
	}
	old := insert(five, 1, true)
	first := insert(five, 2, false)
	second := insert(twenty, 3, false)
	run(1)
	check(first, "49710")
	check(second, "199040")
	if _, err := s.ledger.Liability(ctx, old); !errors.Is(err, pgx.ErrNoRows) {
		t.Fatalf("unpriced buy: %v", err)
	}

	// More old rows than the award limit must not starve the next buy.
	for i := 4; i <= 35; i++ {
		insert(five, uint64(i), true)
	}
	five.Position.TransactionHash = fmt.Sprintf("0x%064x", 36)
	later := insert(five, 36, false)
	run(33)
	check(later, "49710")
	run(33)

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
	insert(five, uint64(latest), false)
	if err := s.CashbackRunOnce(ctx); !errors.Is(err, l18.ErrUnavailable) {
		t.Fatalf("checkpoint error: %v", err)
	}
}
