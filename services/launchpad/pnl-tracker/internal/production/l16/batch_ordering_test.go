package l16

import (
	"math/big"
	"strings"
	"testing"

	interfaces "github.com/Sidiora-Technologies/KindleLaunch/shared/interfaces/v2"
)

func TestPortfolioBatchChoosesLatestSourceAcrossTokens(t *testing.T) {
	fill, p := inventoryWireFixture(t, 1, sideBuy)
	first := portfolioRow{LogicalPartition: p.Positions[0].PartitionKey, Revision: 1, Inventory: Empty(), Position: p.Positions[0], Fill: fill}
	second := first
	second.Fill.Token.Address = "0x" + strings.Repeat("7", 40)
	second.LogicalPartition = strings.Join([]string{"125", strings.Split(first.LogicalPartition, ":")[1], second.Fill.Token.Address}, ":")
	second.Position.PartitionKey = second.LogicalPartition
	second.Fill.Position.Height = "101"
	second.Position.SourceOrder = second.Fill.Position
	second.Revision = 2
	owner := strings.Split(first.LogicalPartition, ":")[1]
	for _, rows := range [][]portfolioRow{{first, second}, {second, first}} {
		got, watermark, _, err := portfolioBatch("g1", owner, p.Positions[0].EffectIdentity, rows)
		if err != nil || watermark.Height != "101" || got.SummaryRevision != "3" || len(got.Changes) != 2 || got.Summary.PositionCount != 2 || got.Summary.UnpricedAssetCount != 0 {
			t.Fatal(got, watermark, err)
		}
	}
}

func TestPortfolioClosedAndMixedBalances(t *testing.T) {
	fill, p := inventoryWireFixture(t, 1, sideSell)
	pos := p.Positions[0]
	wallet := strings.Split(pos.PartitionKey, ":")[1]
	closed := portfolioRow{LogicalPartition: pos.PartitionKey, Revision: 2, Inventory: Empty(), Position: pos, Fill: fill}
	closed.Inventory.Realized = "-590727"
	prior := big.NewInt(104)
	check := func(rows ...portfolioRow) interfaces.PortfolioSummary {
		t.Helper()
		got, w, _, err := portfolioBatchAfter("g1", wallet, pos.EffectIdentity, rows, prior)
		if err != nil || got.SummaryRevision != "105" || w.ProjectionRevision != "105" || got.Changes[0].Revision != "2" || got.Summary.KnownRealizedSubtotalUsdlRaw != "-590727" || int(got.Summary.PositionCount) != len(rows) {
			t.Fatal(got, err)
		}
		return got.Summary
	}
	s := check(closed)
	if s.UnpricedAssetCount != 0 || s.PricingQuality != "complete" || s.CompleteValueUsdlRaw == nil || *s.CompleteValueUsdlRaw != "0" || s.RealizedPnlRaw == nil || *s.RealizedPnlRaw != "-590727" {
		t.Fatal(s)
	}
	closed.Inventory.IncompleteRealized = true
	s = check(closed)
	if s.RealizedPnlRaw != nil || s.BasisQuality != "complete" {
		t.Fatal(s)
	}
	open := closed
	open.Inventory = Empty()
	open.Inventory.Known = "10"
	open.Fill.Token.Address = "0x" + strings.Repeat("7", 40)
	open.LogicalPartition = "125:" + wallet + ":" + open.Fill.Token.Address
	open.Position.PartitionKey = open.LogicalPartition
	open.Fill.Position.Height = "101"
	open.Position.SourceOrder = open.Fill.Position
	s = check(closed, open)
	if s.UnpricedAssetCount != 1 || s.PricingQuality != "unpriced" || s.CompleteValueUsdlRaw != nil || s.RealizedPnlRaw != nil {
		t.Fatal(s)
	}
}
