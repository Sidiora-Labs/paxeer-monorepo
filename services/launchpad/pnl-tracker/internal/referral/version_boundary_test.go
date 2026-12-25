package referral

import (
	"context"
	"os"
	"strconv"
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/core/pnl-tracker/internal/internaltest"
	"github.com/Sidiora-Technologies/KindleLaunch/core/pnl-tracker/internal/production/l18"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/rpc"
)

// A programme whose terms change at a block pays every trade once: by the old
// terms up to the block before, by the new terms from it on.
func TestCashbackVersionsMeetAtABlock(t *testing.T) {
	ctx := context.Background()
	raw, err := os.ReadFile("testdata/native_buy_twenty.json")
	if err != nil {
		t.Fatal(err)
	}
	fill, err := accounting.DecodeFillV1(raw)
	if err != nil {
		t.Fatal(err)
	}
	var node *rpc.Client
	s, _, _, _ := productionReferralFixture(t, func(client *rpc.Client, _ internaltest.ChainFixture) {
		node = client
		if err := node.CallContext(ctx, nil, "anvil_mine", "0x10"); err != nil {
			t.Fatal(err)
		}
	})
	services := []*ProductionService{versionService(t, s, "change", "v1"), versionService(t, s, "change", "v2")}
	run := func() {
		t.Helper()
		for _, service := range services {
			if err := service.RefreshRewards(ctx); err != nil {
				t.Fatal(err)
			}
			if err := service.CashbackRunOnce(ctx); err != nil {
				t.Fatal(err)
			}
		}
	}
	run()
	sources := map[uint64]string{}
	for height := uint64(4); height <= 7; height++ {
		var header struct {
			Hash      string
			Timestamp hexutil.Uint64
		}
		if err := node.CallContext(ctx, &header, "eth_getBlockByNumber", hexutil.EncodeUint64(height), false); err != nil {
			t.Fatal(err)
		}
		f := fill
		f.Position.Height = strconv.FormatUint(height, 10)
		f.Position.BlockHash = header.Hash
		f.Position.TransactionHash = "0x" + hexutil.EncodeUint64(1<<60 + height)[2:] + "000000000000000000000000000000000000000000000000"
		f.BlockTimestampSeconds = strconv.FormatUint(uint64(header.Timestamp), 10)
		f.SourceFillID = accounting.SourceFillIdentity(f.Position, f.Provenance.DeploymentID)
		sources[height] = f.SourceFillID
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
	}
	// The second pass must not find anything new.
	for range 2 {
		for _, service := range services {
			p, err := s.authority.Program("change", service.version)
			if err != nil {
				t.Fatal(err)
			}
			if _, ready, err := s.ledger.ReconcileRewards(ctx, p); err != nil || !ready {
				t.Fatal(ready, err)
			}
			if err := service.CashbackRunOnce(ctx); err != nil {
				t.Fatal(err)
			}
		}
	}
	var count int
	if err := s.pool.QueryRow(ctx, "SELECT count(*) FROM pnl.l18_awards WHERE program='change'").Scan(&count); err != nil || count != 4 {
		t.Fatalf("four trades, %d awards, %v", count, err)
	}
	// 1 % of 19.904 USDL is 199,040; a tenth of the fee of 0.096 is 9,600.
	for height, want := range map[uint64][2]string{4: {"v1", "199040"}, 5: {"v1", "199040"}, 6: {"v2", "9600"}, 7: {"v2", "9600"}} {
		id, err := l18.CashbackAwardIdentity("change", want[0], sources[height])
		if err != nil {
			t.Fatal(err)
		}
		award, err := s.ledger.Liability(ctx, id)
		if err != nil || award.EligibleRaw != want[1] {
			t.Fatalf("block %d: %+v %v", height, award, err)
		}
	}
}
