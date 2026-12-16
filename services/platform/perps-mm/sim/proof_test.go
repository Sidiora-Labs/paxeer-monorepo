package sim

import (
	"context"
	"path/filepath"
	"testing"

	r "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/recorder"
	"github.com/stretchr/testify/require"
)

func TestProof(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "capture")
	p, err := RecordProof(dir)
	require.NoError(t, err)
	require.Equal(t, 320, p.Blocks)
	require.Equal(t, []string{"height gap restore=178 tombstones=0", "parent mismatch restore=179 tombstones=1"}, p.Recovery)
	require.Equal(t, 7, len(p.Families))
	require.Equal(t, 2, p.Events["Liquidation"])
	require.Equal(t, 6, p.Events["explicit cancel"])
	t.Logf("digest %s", p.Digest)

	var fills []string
	_, err = r.Replay(filepath.Join(dir, "journal"), func(x r.Entry) error {
		s := x.Batch.Checkpoint
		switch s.Head.Height {
		case 2, 5:
			require.Len(t, s.Orders, 4)
		case 3:
			require.Equal(t, "6000000000000000", s.Orders["3"].Remaining)
		case 4:
			require.Empty(t, s.Orders["3"])
			require.Empty(t, s.Orders["4"])
		case 40:
			require.Zero(t, s.Orders["11"].Status)
		case 41:
			require.Equal(t, uint8(1), s.Orders["11"].Status)
			require.Greater(t, s.Orders["11"].Sequence, s.Orders["7"].Sequence)
		case 61:
			require.Equal(t, "15000000000000000", s.Orders["12"].Remaining)
		case 92:
			require.Len(t, s.Orders, 7)
		}
		for _, rec := range x.Batch.Records {
			l := rec.Lifecycle
			if l == nil {
				continue
			}
			switch l.Name {
			case "Fill":
				fills = append(fills, l.Fields["MakerOrderId"]+"/"+l.ExactBase)
			case "FundingSettled":
				require.Equal(t, uint64(161), s.Head.Height)
			case "Liquidation":
				require.Contains(t, []uint64{210, 240}, s.Head.Height)
			}
		}
		return nil
	})
	require.NoError(t, err)
	require.Equal(t, []string{"3/4000000000000000", "3/6000000000000000", "4/10000000000000000", "7/5000000000000000", "15/4000000000000000000", "17/800000000000000000", "17/800000000000000000"}, fills)
	b, err := r.Files(dir).Read(context.Background(), 4, nil)
	require.NoError(t, err)
	require.Equal(t, []uint64{1, 0, 1}, []uint64{uint64(*b.Receipts[0].Status), uint64(*b.Receipts[1].Status), uint64(*b.Receipts[2].Status)})
	require.Len(t, b.Evidence.Accounts, 8)
}

func TestDepthMismatch(t *testing.T) {
	orders := map[string]r.Order{"1": {ID: "1", Status: 1, Limit: "100", Remaining: "2", Sequence: 2}, "2": {ID: "2", Status: 1, Limit: "100", Remaining: "3", Sequence: 1}}
	market := &Market{Asks: []Level{{Price: "100", Base: "5", Orders: []string{"2", "1"}}}}
	require.NoError(t, compareBook(orders, market))
	market.Asks[0].Orders = []string{"1", "2"}
	require.Error(t, compareBook(orders, market))
	market.Asks[0].Orders = []string{"2", "1"}
	market.Asks[0].Base = "4"
	require.Error(t, compareBook(orders, market))
}
