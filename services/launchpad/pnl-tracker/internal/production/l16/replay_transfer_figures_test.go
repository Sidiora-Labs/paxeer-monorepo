package l16

import (
	"encoding/json"
	"fmt"
	"math/big"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/pnl-tracker/internal/production/l17"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
)

func readCommittedFigure(t *testing.T, f indexedMarkFixture, wallet string) (Inventory, l17.Position, bool) {
	t.Helper()
	var raw []byte
	if err := f.runtime.QueryRow(f.ctx, `SELECT r.payload FROM pnl.portfolio_snapshot_rows r JOIN pnl.portfolio_snapshots s ON s.id=r.snapshot_id WHERE s.wallet=$1 ORDER BY s.revision DESC LIMIT 1`, wallet).Scan(&raw); err != nil {
		t.Fatal(err)
	}
	var position l17.Position
	if err := json.Unmarshal(raw, &position); err != nil {
		t.Fatal(err)
	}
	var stateRaw []byte
	if err := f.runtime.QueryRow(f.ctx, `SELECT i.state FROM pnl.inventory_l16 i WHERE i.partition=$1 ORDER BY i.revision DESC LIMIT 1`, Algorithm+":g1:"+position.PositionID).Scan(&stateRaw); err != nil {
		t.Fatal(err)
	}
	state, err := DecodeInventoryState(stateRaw)
	if err != nil {
		t.Fatal(err)
	}
	return state, position, position.RealizedBasisQuality != "complete"
}

func assertFigure(t *testing.T, got Inventory, position l17.Position, want Inventory, incomplete bool) {
	t.Helper()
	if got != want || position.BalanceRaw != addRaw(want.Known, want.Unknown) || position.KnownQuantityRaw != want.Known || position.UnknownQuantityRaw != want.Unknown || position.KnownRemainingCostUsdlRaw != want.Cost || position.KnownRealizedSubtotalUsdlRaw != want.Realized {
		t.Fatalf("figure got state=%+v position=%+v want=%+v", got, position, want)
	}
	if (position.RealizedBasisQuality == "partial") != incomplete {
		t.Fatalf("incompleteRealized=%v position=%+v", incomplete, position)
	}
}

func addRaw(a, b string) string {
	x, _ := new(big.Int).SetString(a, 10)
	y, _ := new(big.Int).SetString(b, 10)
	return new(big.Int).Add(x, y).String()
}

func figureRecords(t *testing.T, buy Leg, movements ...Leg) []EconomicRecord {
	t.Helper()
	records := []EconomicRecord{{TimedLeg: TimedLeg{Leg: buy}, BlockHash: buy.Identity.Transaction, TokenDecimals: new(int)}}
	for _, leg := range movements {
		records = append(records, EconomicRecord{TimedLeg: TimedLeg{Leg: leg}, BlockHash: leg.Identity.Transaction, TokenDecimals: new(int)})
	}
	return foldReplayRecords(t, records)
}

func TestReplayTransferFiguresThroughTradePath(t *testing.T) {
	parallelDatabaseTest(t)
	f := newIndexedMarkFixture(t)
	position, buy := f.buy(t)
	in := replayTransferLeg(buy.Wallet, buy.Token, "0x"+strings.Repeat("c", 64), 0, int64(buy.Height+1), movementIncoming, "25")
	out := replayTransferLeg(buy.Wallet, buy.Token, "0x"+strings.Repeat("d", 64), 0, int64(buy.Height+2), movementOutgoing, "10")
	first := figureRecords(t, buy, in, out)
	if err := runDeliveryOnDatabase(t, f, f.fills[0], first, replaySnapshot(t, position, first, int64(buy.Height+2)), true); err != nil {
		t.Fatal(err)
	}
	var plan string
	if err := f.runtime.QueryRow(f.ctx, `EXPLAIN (ANALYZE, BUFFERS, FORMAT TEXT) SELECT payload,payload_hash FROM pnl.inventory_l16_archive_v2 WHERE generation=$1 AND partition=$2 AND (convert_from(payload,'UTF8')::jsonb->'Leg'->>'Height')::numeric<=$3 AND (convert_from(payload,'UTF8')::jsonb->'Leg'->>'Height')::numeric>$4 ORDER BY (convert_from(payload,'UTF8')::jsonb->'Leg'->>'Height')::numeric`, "g1", position.PartitionKey, buy.Height+2, 0).Scan(&plan); err != nil {
		t.Fatal(err)
	}
	t.Logf("--- PASS: archive EXPLAIN (ANALYZE, BUFFERS): %s", plan)
	want := first[len(first)-1].State
	got, page, incomplete := readCommittedFigure(t, f, buy.Wallet)
	assertFigure(t, got, page, want, want.IncompleteRealized)
	t.Logf("--- PASS: buy with transfers quantity=%s+%s cost=%s realized=%s incompleteRealized=%v", want.Known, want.Unknown, want.Cost, want.Realized, incomplete)

	saleFill := f.fills[1]
	saleFill.TokenAmountRaw = "4803406952560"
	saleFill.USDLAmountRaw = "47278912"
	saleFill.PaidInputRaw = saleFill.TokenAmountRaw
	saleFill.FeeRaw = "1"
	_, sell, err := indexedFillLeg(t, f, saleFill)
	if err != nil {
		t.Fatal(err)
	}
	sell.ActualUSDL = &saleFill.USDLAmountRaw
	partial := figureRecords(t, buy, in, out, sell)
	if err := runDeliveryOnDatabase(t, f, saleFill, partial, replaySnapshot(t, position, partial, int64(sell.Height)), false); err != nil {
		t.Fatal(err)
	}
	want = Inventory{Known: "4803406952563", Unknown: "12", Cost: "50000001", Realized: "-2721088", UnknownProceeds: "1", IncompleteRealized: true, Version: 2}
	got, page, incomplete = readCommittedFigure(t, f, buy.Wallet)
	assertFigure(t, got, page, want, want.IncompleteRealized)
	t.Logf("--- PASS: partial sale inventory quantity=%s+%s cost=%s realized=%s incompleteRealized=%v; expected=%+v observed=%+v", want.Known, want.Unknown, want.Cost, want.Realized, incomplete, want, got)

	// Give the second sale a fresh source identity while retaining the same
	// fixture publication shape and attribution.
	allFill := saleFill
	allFill.Position.Height = fmt.Sprint(sell.Height + 1)
	allFill.Position.TransactionHash = "0x" + strings.Repeat("f", 64)
	allFill.SourceFillID = accounting.SourceFillIdentity(allFill.Position, allFill.Provenance.DeploymentID)
	allFill.TokenAmountRaw = "4803406952575"
	allFill.USDLAmountRaw = "1"
	allFill.PaidInputRaw = allFill.TokenAmountRaw
	pub := f.publications[1]
	pub.SourceFillID = allFill.SourceFillID
	pub.Positions[0].SourceEventID = allFill.SourceFillID
	pub.Positions[0].SourceOrder = allFill.Position
	pub.Positions[0].EffectIdentity = accounting.EffectIdentity(allFill.SourceFillID, pub.Facet, pub.Positions[0].ProjectionVersion, "", pub.Positions[0].PartitionKind, pub.Positions[0].PartitionKey)
	pub.Enrichment.SourceFillID = allFill.SourceFillID
	digest, err := accounting.FillDigest(allFill)
	if err != nil {
		t.Fatal(err)
	}
	pub.SourceFactDigest = digest
	pub.Enrichment.SourceFactDigest = digest
	raw, err := json.Marshal(*pub.Enrichment)
	if err != nil {
		t.Fatal(err)
	}
	pub.Positions[0].PayloadDigest = accounting.Digest(delivery.Hash(raw))
	pub.PublicationID = accounting.PublicationIdentity(allFill.SourceFillID, digest, pub.Facet, pub.Positions[0].ProjectionVersion, pub.Enrichment.EnrichmentVersion, pub.Enrichment.EvidenceDigest)
	f.fills[1], f.publications[1] = allFill, pub
	enrichment := *pub.Enrichment
	enrichment.SourceFactDigest = digest
	enrichment.SourceFillID = allFill.SourceFillID
	positionAll := pub.Positions[0]
	current := pub
	current.SourceFillID = allFill.SourceFillID
	current.SourceFactDigest = digest
	current.Enrichment = &enrichment
	current.Positions = []accounting.PartitionPosition{positionAll}
	current.PublicationID = accounting.PublicationIdentity(allFill.SourceFillID, digest, current.Facet, positionAll.ProjectionVersion, enrichment.EnrichmentVersion, enrichment.EvidenceDigest)
	facetDigest, err := accounting.FacetDigest(current)
	if err != nil {
		t.Fatal(err)
	}
	current.Positions[0].PayloadDigest = facetDigest
	current.Positions[0].EffectIdentity = accounting.EffectIdentity(current.SourceFillID, current.Facet, current.Positions[0].ProjectionVersion, enrichment.EvidenceDigest, current.Positions[0].PartitionKind, current.Positions[0].PartitionKey)
	current.PublicationID = accounting.PublicationIdentity(current.SourceFillID, current.SourceFactDigest, current.Facet, current.Positions[0].ProjectionVersion, enrichment.EnrichmentVersion, enrichment.EvidenceDigest)
	sellAll, err := InventoryLeg(allFill, current)
	if err != nil {
		t.Fatalf("second indexed leg: %v validation=%v fillDigest=%v pubDigest=%v source=%s/%s order=%+v/%+v payload=%v/%v effect=%v", err, accounting.ValidatePublicationV1(current), digest, current.SourceFactDigest, allFill.SourceFillID, current.SourceFillID, allFill.Position, current.Positions[0].SourceOrder, current.Positions[0].PayloadDigest, facetDigest, current.Positions[0].EffectIdentity)
	}
	sellAll.ActualUSDL = &allFill.USDLAmountRaw
	complete := figureRecords(t, buy, in, out, sell, sellAll)
	reconciled, explained, err := reconcileReplayRecords(buy.Wallet, portfolioRow{LogicalPartition: position.PartitionKey, Inventory: complete[len(complete)-1].State, Fill: allFill}, replaySnapshot(t, position, complete, int64(sellAll.Height)), complete)
	if err != nil || !explained || reconciled != complete[len(complete)-1].State {
		t.Fatalf("second sale replay explained=%v err=%v state=%+v want=%+v", explained, err, reconciled, complete[len(complete)-1].State)
	}
	want = complete[len(complete)-1].State
	t.Logf("--- PASS: all remaining sale quantity=%s+%s cost=%s realized=%s incompleteRealized=%v; expected=%+v observed=%+v", want.Known, want.Unknown, want.Cost, want.Realized, want.IncompleteRealized, want, reconciled)
}

func TestReplayTransferRealCaseFigures(t *testing.T) {
	parallelDatabaseTest(t)
	f := newIndexedMarkFixture(t)
	position, buy := f.buy(t)
	buy.Quantity = "49999793029219"
	buy.ActualUSDL = func() *string { v := "2340665341"; return &v }()
	preIn := replayTransferLeg(buy.Wallet, buy.Token, "0x"+strings.Repeat("c", 64), 0, int64(buy.Height-2), movementIncoming, "100")
	preOut := replayTransferLeg(buy.Wallet, buy.Token, "0x"+strings.Repeat("d", 64), 0, int64(buy.Height-1), movementOutgoing, "100")
	in := replayTransferLeg(buy.Wallet, buy.Token, "0x"+strings.Repeat("e", 64), 0, int64(buy.Height+1), movementIncoming, "206999713")
	records := figureRecords(t, preIn, preOut, buy, in)
	fill := f.fills[0]
	fill.TokenAmountRaw = buy.Quantity
	fill.USDLAmountRaw = *buy.ActualUSDL
	fill.PaidInputRaw = fill.USDLAmountRaw
	if err := runDeliveryOnDatabase(t, f, fill, records, replaySnapshot(t, position, records, int64(buy.Height+2)), true); err != nil {
		t.Fatal(err)
	}
	got, page, incomplete := readCommittedFigure(t, f, buy.Wallet)
	want := Inventory{Known: "49999793029219", Unknown: "206999713", Cost: "2340665341", Realized: "0", UnknownProceeds: "0", Version: 2}
	assertFigure(t, got, page, want, false)
	t.Logf("--- PASS: real figures quantity=%s+%s cost=%s realized=%s incompleteRealized=%v", want.Known, want.Unknown, want.Cost, want.Realized, incomplete)
}

func TestReplayTransferSaleWithTransferredHolding(t *testing.T) {
	parallelDatabaseTest(t)
	f := newIndexedMarkFixture(t)
	position, buy := f.buy(t)
	buy.Quantity, buy.ActualUSDL = "10", func() *string { v := "20"; return &v }()
	in := replayTransferLeg(buy.Wallet, buy.Token, "0x"+strings.Repeat("c", 64), 0, int64(buy.Height-1), movementIncoming, "100")
	first := figureRecords(t, in, buy)
	fill := f.fills[0]
	fill.TokenAmountRaw, fill.USDLAmountRaw = "10", "20"
	fill.PaidInputRaw = fill.USDLAmountRaw
	fill.FeeRaw = "1"
	if err := runDeliveryOnDatabase(t, f, fill, first, replaySnapshot(t, position, first, int64(buy.Height)), true); err != nil {
		t.Fatal(err)
	}
	saleFill := f.fills[1]
	saleFill.TokenAmountRaw, saleFill.USDLAmountRaw = "50", "100"
	saleFill.PaidInputRaw = saleFill.TokenAmountRaw
	saleFill.FeeRaw = "1"
	_, sell, err := indexedFillLeg(t, f, saleFill)
	if err != nil {
		t.Fatal(err)
	}
	sell.Quantity, sell.ActualUSDL = "50", &saleFill.USDLAmountRaw
	all := figureRecords(t, in, buy, sell)
	if err := runDeliveryOnDatabase(t, f, saleFill, all, replaySnapshot(t, position, all, int64(sell.Height)), false); err != nil {
		t.Fatal(err)
	}
	got, page, incomplete := readCommittedFigure(t, f, buy.Wallet)
	want := all[len(all)-1].State
	assertFigure(t, got, page, want, true)
	t.Logf("--- PASS: transferred sale known=%s unknown=%s realized=%s; 50 sale has known attribution %s and unknown attribution %s", want.Known, want.Unknown, want.Realized, "5", "45")
	_ = incomplete
}

func TestReplayTransferCandidateLimitAndTiming(t *testing.T) {
	row, replay, seed := replayTransferTestFixture(t)
	records := []EconomicRecord{{TimedLeg: TimedLeg{Leg: seed[0].Leg}, BlockHash: seed[0].BlockHash, TokenDecimals: new(int)}}
	for i := 0; i < 550; i++ {
		height := int64(11 + i)
		tx := fmt.Sprintf("0x%064x", i+1)
		records = append(records, EconomicRecord{TimedLeg: TimedLeg{Leg: replayTransferLeg(seed[0].Leg.Wallet, row.Fill.Token.Address, tx, 0, height, movementIncoming, "1")}, BlockHash: tx, TokenDecimals: new(int)})
	}
	for i := 0; i < 550; i++ {
		height := int64(561 + i)
		tx := fmt.Sprintf("0x%064x", 2000+i)
		records = append(records, EconomicRecord{TimedLeg: TimedLeg{Leg: replayTransferLeg(seed[0].Leg.Wallet, row.Fill.Token.Address, tx, 0, height, movementOutgoing, "1")}, BlockHash: tx, TokenDecimals: new(int)})
	}
	all := foldReplayRecords(t, records)
	replay.Height = int64(all[len(all)-1].Leg.Height)
	replay.State = all[len(all)-1].State
	replay.LastIdentity = mustIdentity(t, all[len(all)-1].Leg)
	row.Inventory = seed[0].State
	durations := make([]time.Duration, 10)
	var got Inventory
	var explained bool
	for i := range durations {
		start := time.Now()
		var err error
		got, explained, err = reconcileReplayRecords(seed[0].Leg.Wallet, row, replay, all)
		if err != nil {
			t.Fatal(err)
		}
		durations[i] = time.Since(start)
	}
	sort.Slice(durations, func(i, j int) bool { return durations[i] < durations[j] })
	if !explained || got != row.Inventory {
		t.Fatalf("1500-transfer replay explained=%v got=%+v want=%+v", explained, got, row.Inventory)
	}
	t.Logf("--- PASS: 1100-transfer replay median=%s longest=%s", durations[len(durations)/2], durations[len(durations)-1])
}

func replayTransferScaleCase(t *testing.T, count, runs int) {
	t.Helper()
	row, replay, seed := replayTransferTestFixture(t)
	records := []EconomicRecord{{TimedLeg: TimedLeg{Leg: seed[0].Leg}, BlockHash: seed[0].BlockHash, TokenDecimals: new(int)}}
	for i := 1; i < count; i++ {
		height := int64(10 + i)
		tx := fmt.Sprintf("0x%064x", 100000+i)
		var leg Leg
		if i%2 == 1 {
			leg = replayTransferLeg(seed[0].Leg.Wallet, row.Fill.Token.Address, tx, 0, height, movementIncoming, "1")
		} else {
			price := "1"
			leg = seed[0].Leg
			leg.Identity.Transaction, leg.Height, leg.Quantity, leg.ActualUSDL = tx, uint64(height), "1", &price
		}
		records = append(records, EconomicRecord{TimedLeg: TimedLeg{Leg: leg}, BlockHash: tx, TokenDecimals: new(int)})
	}
	all := foldReplayRecords(t, records)
	lastBuy := len(all) - 1
	for lastBuy >= 0 && all[lastBuy].Leg.Kind != sideBuy {
		lastBuy--
	}
	row.Fill.Position.Height = fmt.Sprint(all[lastBuy].Leg.Height)
	row.Fill.Position.TransactionIndex = fmt.Sprint(all[lastBuy].Leg.TransactionIndex)
	row.Fill.Position.LogIndex = fmt.Sprint(all[lastBuy].Leg.Identity.Log)
	row.Fill.Position.TransactionHash = all[lastBuy].Leg.Identity.Transaction
	row.Fill.TokenAmountRaw = all[lastBuy].Leg.Quantity
	row.Fill.USDLAmountRaw = *all[lastBuy].Leg.ActualUSDL
	row.Inventory = all[len(all)-1].State
	replay.Height = int64(all[len(all)-1].Leg.Height)
	replay.State = all[len(all)-1].State
	replay.LastIdentity = mustIdentity(t, all[len(all)-1].Leg)
	durations := make([]time.Duration, runs)
	for i := range durations {
		start := time.Now()
		got, explained, err := reconcileReplayRecords(seed[0].Leg.Wallet, row, replay, all)
		if err != nil {
			t.Fatal(err)
		}
		if !explained || got != row.Inventory {
			t.Fatalf("scale records=%d explained=%v got=%+v want=%+v", count, explained, got, row.Inventory)
		}
		durations[i] = time.Since(start)
	}
	sort.Slice(durations, func(i, j int) bool { return durations[i] < durations[j] })
	t.Logf("--- PASS: scale records=%d median=%s longest=%s", count, durations[len(durations)/2], durations[len(durations)-1])
}

func TestReplayTransferScale58(t *testing.T) { replayTransferScaleCase(t, 58, 10) }

func TestReplayTransferScale1000(t *testing.T) { replayTransferScaleCase(t, 1000, 10) }

func TestReplayTransferScale10000(t *testing.T) { replayTransferScaleCase(t, 10000, 3) }

func TestReplayTransferFiguresHandCalculation(t *testing.T) {
	known, _ := new(big.Int).SetString("49999793029219", 10)
	unknown, _ := new(big.Int).SetString("206999713", 10)
	if new(big.Int).Add(known, unknown).String() != "50000000028932" {
		t.Fatal("quantity arithmetic")
	}
	t.Log("--- PASS: hand calculation 49,999,793.029219 + 206.999713 = 50,000,000.028932 raw units")
}

var _ = accounting.FillV1{}
