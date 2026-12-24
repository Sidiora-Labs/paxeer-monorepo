package l16

import (
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"math/rand"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
)

func replayTransferTestFixture(t *testing.T) (portfolioRow, RebuildSnapshot, []EconomicRecord) {
	t.Helper()
	wallet := "0x" + strings.Repeat("1", 40)
	token := "0x" + strings.Repeat("2", 40)
	buyID := "0x" + strings.Repeat("a", 64)
	buy := accounting.FillV1{SourceFillID: "fill", Position: accounting.SourcePosition{ChainID: "125", Height: "10", TransactionIndex: "0", LogIndex: "0", TransactionHash: buyID, BlockHash: "0x" + strings.Repeat("b", 64)}, Token: accounting.Asset{Address: token}, Side: sideBuy, TokenAmountRaw: "100", USDLAmountRaw: "200", Provenance: accounting.Provenance{ReceiptSHA256: "fill"}, Attribution: accounting.Attribution{Payer: &wallet, Recipient: &wallet}}
	actual := buy.USDLAmountRaw
	buyLeg := Leg{Identity: Identity{Chain: "125", Emitter: token, Transaction: buyID, Log: 1}, Height: 10, Wallet: wallet, Token: token, Kind: sideBuy, Quantity: "100", ActualUSDL: &actual, Payer: wallet, Recipient: wallet, SettlementReference: "fill"}
	state, err := Apply(Empty(), buyLeg)
	if err != nil {
		t.Fatal(err)
	}
	row := portfolioRow{LogicalPartition: "125:" + wallet + ":" + token, Inventory: state, Fill: buy}
	replay := RebuildSnapshot{Generation: "replay_v2", Partition: row.LogicalPartition, Height: 20, State: state}
	return row, replay, []EconomicRecord{{TimedLeg: TimedLeg{Leg: buyLeg, CommittedAt: time.Unix(10, 0).UTC()}, State: state, BlockHash: buy.Position.BlockHash, TokenDecimals: new(int), SourceFillID: buy.SourceFillID}}
}

func replayTransferLeg(wallet, token, tx string, log uint32, height int64, kind, quantity string) Leg {
	leg := Leg{Identity: Identity{Chain: "125", Emitter: token, Transaction: tx, Log: log}, Height: uint64(height), TransactionIndex: 0, Wallet: wallet, Token: token, Kind: kind, Quantity: quantity, SettlementReference: "transfer"}
	if kind == movementIncoming {
		leg.Sender = "0x" + strings.Repeat("3", 40)
		leg.Recipient = wallet
	} else {
		leg.Sender = wallet
		leg.Recipient = "0x" + strings.Repeat("3", 40)
	}
	return leg
}

func TestReplayTransferReconciliationCases(t *testing.T) {
	cases := []struct {
		name  string
		build func(portfolioRow, RebuildSnapshot, []EconomicRecord) (Inventory, RebuildSnapshot, []EconomicRecord)
		want  bool
	}{
		{"transfer before buy", func(row portfolioRow, replay RebuildSnapshot, records []EconomicRecord) (Inventory, RebuildSnapshot, []EconomicRecord) {
			in := replayTransferLeg("0x"+strings.Repeat("1", 40), row.Fill.Token.Address, "0x"+strings.Repeat("c", 64), 0, 9, movementIncoming, "25")
			state, err := Apply(Empty(), in)
			if err != nil {
				t.Fatal(err)
			}
			state, err = Apply(state, records[0].Leg)
			if err != nil {
				t.Fatal(err)
			}
			replay.State = state
			return row.Inventory, replay, append([]EconomicRecord{{TimedLeg: TimedLeg{Leg: in, CommittedAt: time.Unix(9, 0).UTC()}, State: Inventory{Known: "0", Unknown: "25", Cost: "0", Realized: "0", UnknownProceeds: "0", IncompleteRealized: false, Version: 2}, BlockHash: "0x" + strings.Repeat("d", 64), TokenDecimals: new(int)}}, records...)
		}, true},
		{"transfer in and out", func(row portfolioRow, replay RebuildSnapshot, records []EconomicRecord) (Inventory, RebuildSnapshot, []EconomicRecord) {
			in := replayTransferLeg("0x"+strings.Repeat("1", 40), row.Fill.Token.Address, "0x"+strings.Repeat("c", 64), 0, 11, movementIncoming, "25")
			state, err := Apply(records[0].State, in)
			if err != nil {
				t.Fatal(err)
			}
			out := replayTransferLeg("0x"+strings.Repeat("1", 40), row.Fill.Token.Address, "0x"+strings.Repeat("e", 64), 0, 12, movementOutgoing, "10")
			state, err = Apply(state, out)
			if err != nil {
				t.Fatal(err)
			}
			replay.State = state
			inState, _ := Apply(records[0].State, in)
			return row.Inventory, replay, append(records, EconomicRecord{TimedLeg: TimedLeg{Leg: in, CommittedAt: time.Unix(11, 0).UTC()}, State: inState, BlockHash: "0x" + strings.Repeat("d", 64), TokenDecimals: new(int)}, EconomicRecord{TimedLeg: TimedLeg{Leg: out, CommittedAt: time.Unix(12, 0).UTC()}, State: state, BlockHash: "0x" + strings.Repeat("f", 64), TokenDecimals: new(int)})
		}, true},
		{"transfer out of everything", func(row portfolioRow, replay RebuildSnapshot, records []EconomicRecord) (Inventory, RebuildSnapshot, []EconomicRecord) {
			out := replayTransferLeg("0x"+strings.Repeat("1", 40), row.Fill.Token.Address, "0x"+strings.Repeat("c", 64), 0, 11, movementOutgoing, "100")
			state, err := Apply(records[0].State, out)
			if err != nil {
				t.Fatal(err)
			}
			replay.State = state
			return row.Inventory, replay, append(records, EconomicRecord{TimedLeg: TimedLeg{Leg: out, CommittedAt: time.Unix(11, 0).UTC()}, State: state, BlockHash: "0x" + strings.Repeat("d", 64), TokenDecimals: new(int)})
		}, true},
		{"transfer after snapshot", func(row portfolioRow, replay RebuildSnapshot, records []EconomicRecord) (Inventory, RebuildSnapshot, []EconomicRecord) {
			replay.Height = 10
			return row.Inventory, replay, records
		}, false},
		{"second buy after snapshot", func(row portfolioRow, replay RebuildSnapshot, records []EconomicRecord) (Inventory, RebuildSnapshot, []EconomicRecord) {
			return row.Inventory, replay, records
		}, false},
		{"unexplained difference", func(row portfolioRow, replay RebuildSnapshot, records []EconomicRecord) (Inventory, RebuildSnapshot, []EconomicRecord) {
			replay.State.Unknown = "1"
			return row.Inventory, replay, records
		}, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			row, replay, records := replayTransferTestFixture(t)
			if tc.name == "second buy after snapshot" {
				second := row
				second.Fill.Position.Height = strconv.FormatInt(20, 10)
				second.Inventory, _ = Acquire(row.Inventory, "10", func() *string { v := "20"; return &v }())
				row = second
			}
			row.Inventory, replay, records = tc.build(row, replay, records)
			previous := ""
			for i := range records {
				records[i].Leg.Predecessor = previous
				previous, _ = records[i].Leg.Identity.Key()
			}
			state := Empty()
			for i := range records {
				var foldErr error
				if records[i].Leg.Kind == sideSell || records[i].Leg.Kind == movementOutgoing || records[i].Leg.Kind == movementBurn {
					var allocation Disposal
					state, allocation, foldErr = Dispose(state, records[i].Leg.Quantity, records[i].Leg.ActualUSDL)
					records[i].Allocation = &allocation
				} else {
					state, foldErr = Apply(state, records[i].Leg)
				}
				if foldErr != nil {
					t.Fatal(foldErr)
				}
				records[i].State = state
			}
			_, explained, err := reconcileReplayRecords("0x"+strings.Repeat("1", 40), row, replay, records)
			if err != nil {
				if tc.want {
					t.Fatal(err)
				}
				return
			}
			if explained != tc.want {
				t.Fatalf("explained=%v want=%v", explained, tc.want)
			}
		})
	}
}

func TestReplayTransferDropsCandidateThatCannotCarryAFill(t *testing.T) {
	row, replay, records := replayTransferTestFixture(t)
	in := replayTransferLeg("0x"+strings.Repeat("1", 40), row.Fill.Token.Address, "0x"+strings.Repeat("c", 64), 0, 9, movementIncoming, "100")
	buy := records[0]
	buy.Leg.Quantity = "10"
	price := "20"
	buy.Leg.ActualUSDL = &price
	row.Fill.TokenAmountRaw = "10"
	row.Fill.USDLAmountRaw = "20"
	var err error
	row.Inventory, err = Apply(Empty(), buy.Leg)
	if err != nil {
		t.Fatal(err)
	}
	sell := buy
	sell.Leg.Identity.Transaction = "0x" + strings.Repeat("e", 64)
	sell.Leg.Height = 11
	sell.Leg.Kind = sideSell
	sell.Leg.Payer = buy.Leg.Wallet
	sell.Leg.Recipient = "0x" + strings.Repeat("3", 40)
	sell.Leg.Quantity = "50"
	sell.Leg.ActualUSDL = &price
	state, err := Apply(Empty(), in)
	if err != nil {
		t.Fatal(err)
	}
	state, err = Apply(state, buy.Leg)
	if err != nil {
		t.Fatal(err)
	}
	row.Inventory = state
	state, _, err = Dispose(state, sell.Leg.Quantity, sell.Leg.ActualUSDL)
	if err != nil {
		t.Fatal(err)
	}
	row.Inventory = state
	row.Fill.Position.Height = "11"
	row.Fill.Position.TransactionHash = sell.Leg.Identity.Transaction
	row.Fill.TokenAmountRaw = "50"
	row.Fill.USDLAmountRaw = "20"
	recipient := sell.Leg.Recipient
	row.Fill.Attribution.Recipient = &recipient
	replay.State = state
	records = []EconomicRecord{
		{TimedLeg: TimedLeg{Leg: in, CommittedAt: time.Unix(9, 0).UTC()}, State: Inventory{Known: "0", Unknown: "100", Cost: "0", Realized: "0", UnknownProceeds: "0", Version: 2}, BlockHash: "0x" + strings.Repeat("c", 64), TokenDecimals: new(int)},
		buy,
		sell,
	}
	previous := ""
	folded := Empty()
	for i := range records {
		records[i].Leg.Predecessor = previous
		previous, _ = records[i].Leg.Identity.Key()
		if records[i].Leg.Kind == sideSell {
			var allocation Disposal
			var foldErr error
			folded, allocation, foldErr = Dispose(folded, records[i].Leg.Quantity, records[i].Leg.ActualUSDL)
			if foldErr != nil {
				t.Fatal(foldErr)
			}
			records[i].Allocation = &allocation
		} else {
			folded, err = Apply(folded, records[i].Leg)
			if err != nil {
				t.Fatal(err)
			}
		}
		records[i].State = folded
	}
	replay.LastIdentity = previous
	got, explained, err := reconcileReplayRecords("0x"+strings.Repeat("1", 40), row, replay, records)
	if err != nil || !explained || got != replay.State {
		t.Fatalf("state=%+v explained=%v err=%v", got, explained, err)
	}
}

// reconcileReplayRecordsReference is the pre-optimization candidate walk. It
// stays beside the production implementation so randomized histories compare
// the exact result and refusal class.
func reconcileReplayRecordsReference(wallet string, row portfolioRow, replay RebuildSnapshot, records []EconomicRecord) (Inventory, bool, error) {
	full := openingState(replay.OpeningUnknownRaw)
	candidates := []Inventory{full}
	foundFill, movementCount := false, 0
	lastIdentity := ""
	var prior *Leg
	for _, record := range records {
		identity, err := record.Leg.Identity.Key()
		if err != nil || record.Leg.Predecessor != lastIdentity {
			return Inventory{}, false, delivery.ErrIntegrity
		}
		if prior != nil && (record.Leg.Height < prior.Height || record.Leg.Height == prior.Height && (record.Leg.TransactionIndex < prior.TransactionIndex || record.Leg.TransactionIndex == prior.TransactionIndex && record.Leg.Identity.Log <= prior.Identity.Log)) {
			return Inventory{}, false, delivery.ErrIntegrity
		}
		full, err = replayEconomicRecord(full, record)
		if err != nil {
			return Inventory{}, false, err
		}
		if record.Leg.Kind == sideBuy || record.Leg.Kind == sideSell {
			if record.Leg.Identity.Transaction == row.Fill.Position.TransactionHash && record.Leg.Identity.Log == 0 {
				foundFill = true
			}
			for i := 0; i < len(candidates); {
				var next Inventory
				if record.Leg.Kind == sideBuy {
					next, err = Acquire(candidates[i], record.Leg.Quantity, record.Leg.ActualUSDL)
				} else {
					next, _, err = Dispose(candidates[i], record.Leg.Quantity, record.Leg.ActualUSDL)
				}
				if err != nil {
					candidates = append(candidates[:i], candidates[i+1:]...)
					continue
				}
				candidates[i] = next
				i++
			}
			candidates = distinctInventoryCandidates(candidates)
		} else {
			movementCount++
			candidates = append(candidates, full)
		}
		lastIdentity, prior = identity, &record.Leg
	}
	if replay.LastIdentity != "" && lastIdentity != replay.LastIdentity || !foundFill || movementCount == 0 || full != replay.State {
		return Inventory{}, false, nil
	}
	for _, candidate := range candidates {
		if candidate == row.Inventory {
			return full, true, nil
		}
	}
	return Inventory{}, false, nil
}

func TestReplayTransferOptimizedMatchesReferenceRandomHistories(t *testing.T) {
	rng := rand.New(rand.NewSource(20261223))
	wallet := "0x" + strings.Repeat("1", 40)
	token := "0x" + strings.Repeat("2", 40)
	for caseIndex := 0; caseIndex < 2000; caseIndex++ {
		state := Empty()
		records := make([]EconomicRecord, 0, 60)
		previous := ""
		movements := 0
		trades := 0
		for len(records) < 60 && (len(records) < 1 || rng.Intn(4) != 0 || movements == 0 || trades == 0) {
			height := int64(10 + len(records))
			tx := fmt.Sprintf("0x%064x", caseIndex*1000+len(records)+1)
			kind := rng.Intn(4)
			var leg Leg
			if kind == 0 || state.Known == "0" && state.Unknown == "0" {
				leg = replayTransferLeg(wallet, token, tx, 0, height, movementIncoming, fmt.Sprint(rng.Intn(20)+1))
			} else if kind == 1 {
				leg = replayTransferLeg(wallet, token, tx, 0, height, movementOutgoing, "1")
				if total, _ := new(big.Int).SetString(addRaw(state.Known, state.Unknown), 10); total.Sign() == 0 {
					continue
				}
			} else {
				price := "2"
				leg = Leg{Identity: Identity{Chain: "125", Emitter: token, Transaction: tx}, Height: uint64(height), Wallet: wallet, Token: token, Quantity: "1", ActualUSDL: &price, Payer: wallet, Recipient: wallet, SettlementReference: "fill"}
				if kind == 3 {
					leg.Kind, leg.Payer, leg.Recipient = sideSell, wallet, "0x"+strings.Repeat("3", 40)
					if total, _ := new(big.Int).SetString(addRaw(state.Known, state.Unknown), 10); total.Sign() == 0 {
						continue
					}
				} else {
					leg.Kind = sideBuy
				}
			}
			leg.Predecessor = previous
			var err error
			var allocation Disposal
			if leg.Kind == sideSell || leg.Kind == movementOutgoing {
				state, allocation, err = Dispose(state, leg.Quantity, leg.ActualUSDL)
			} else {
				state, err = Apply(state, leg)
			}
			if err != nil {
				continue
			}
			record := EconomicRecord{TimedLeg: TimedLeg{Leg: leg}, State: state, BlockHash: tx, TokenDecimals: new(int)}
			if leg.Kind == sideSell || leg.Kind == movementOutgoing {
				record.Allocation = &allocation
			}
			records = append(records, record)
			previous, _ = leg.Identity.Key()
			if leg.Kind == sideSell || leg.Kind == sideBuy {
				trades++
			} else {
				movements++
			}
		}
		if movements == 0 || trades == 0 {
			caseIndex--
			continue
		}
		trade := records[rng.Intn(len(records))]
		for trade.Leg.Kind != sideBuy && trade.Leg.Kind != sideSell {
			trade = records[rng.Intn(len(records))]
		}
		row := portfolioRow{LogicalPartition: "125:" + wallet + ":" + token, Inventory: trade.State, Fill: accounting.FillV1{Position: accounting.SourcePosition{Height: fmt.Sprint(trade.Leg.Height), TransactionIndex: fmt.Sprint(trade.Leg.TransactionIndex), LogIndex: "0", TransactionHash: trade.Leg.Identity.Transaction}, Token: accounting.Asset{Address: token}, TokenAmountRaw: trade.Leg.Quantity, USDLAmountRaw: *trade.Leg.ActualUSDL}}
		replay := RebuildSnapshot{Generation: "g1", Partition: row.LogicalPartition, Height: int64(records[len(records)-1].Leg.Height), State: records[len(records)-1].State, LastIdentity: previous}
		if caseIndex%4 == 0 {
			replay.State.Unknown = addRaw(replay.State.Unknown, "1")
		}
		got, explained, gotErr := reconcileReplayRecords(wallet, row, replay, records)
		want, wantExplained, wantErr := reconcileReplayRecordsReference(wallet, row, replay, records)
		if got != want || explained != wantExplained || (gotErr == nil) != (wantErr == nil) {
			t.Fatalf("case %d optimized=(%+v,%v,%v) reference=(%+v,%v,%v)", caseIndex, got, explained, gotErr, want, wantExplained, wantErr)
		}
	}
	t.Log("--- PASS: 2000 randomized legal histories matched optimized and reference replay")
}

func TestReplayTransferSecondBuyRequiresNewerSnapshot(t *testing.T) {
	row, old, records := replayTransferTestFixture(t)
	in := replayTransferLeg("0x"+strings.Repeat("1", 40), row.Fill.Token.Address, "0x"+strings.Repeat("c", 64), 0, 11, movementIncoming, "25")
	second := records[0].Leg
	second.Identity.Transaction = "0x" + strings.Repeat("e", 64)
	second.Height = 12
	second.Quantity = "10"
	price := "20"
	second.ActualUSDL = &price
	all := foldReplayRecords(t, []EconomicRecord{{TimedLeg: TimedLeg{Leg: records[0].Leg}, BlockHash: records[0].BlockHash, TokenDecimals: new(int)}, {TimedLeg: TimedLeg{Leg: in}, BlockHash: "0x" + strings.Repeat("d", 64), TokenDecimals: new(int)}, {TimedLeg: TimedLeg{Leg: second}, BlockHash: "0x" + strings.Repeat("f", 64), TokenDecimals: new(int)}})
	old.Height = 11
	old.State = all[1].State
	old.LastIdentity = mustIdentity(t, all[1].Leg)
	row.Fill.Position.Height = "12"
	row.Fill.Position.TransactionHash = second.Identity.Transaction
	row.Fill.TokenAmountRaw = second.Quantity
	row.Fill.USDLAmountRaw = *second.ActualUSDL
	row.Inventory = all[2].State
	if _, explained, err := reconcileReplayRecords("0x"+strings.Repeat("1", 40), row, old, all[:2]); err != nil || explained {
		t.Fatalf("old snapshot accepted second buy: explained=%v err=%v", explained, err)
	}
	newer := old
	newer.Height = 12
	newer.State = all[2].State
	newer.LastIdentity = mustIdentity(t, all[2].Leg)
	got, explained, err := reconcileReplayRecords("0x"+strings.Repeat("1", 40), row, newer, all)
	if err != nil || !explained || got != newer.State {
		t.Fatalf("new snapshot did not accept second buy: state=%+v explained=%v err=%v", got, explained, err)
	}
}

func TestReplayTransferTransferFundedTrade(t *testing.T) {
	row, replay, records := replayTransferTestFixture(t)
	row.Inventory = Empty()
	in := replayTransferLeg("0x"+strings.Repeat("1", 40), row.Fill.Token.Address, "0x"+strings.Repeat("c", 64), 0, 9, movementIncoming, "100")
	buy := records[0].Leg
	buy.Quantity, buy.ActualUSDL = "10", func() *string { v := "20"; return &v }()
	sell := buy
	sell.Identity.Transaction = "0x" + strings.Repeat("e", 64)
	sell.Height = 11
	sell.Kind = sideSell
	sell.Payer, sell.Recipient, sell.Quantity = buy.Wallet, "0x"+strings.Repeat("3", 40), "50"
	all := foldReplayRecords(t, []EconomicRecord{{TimedLeg: TimedLeg{Leg: in}, BlockHash: "0x" + strings.Repeat("c", 64), TokenDecimals: new(int)}, {TimedLeg: TimedLeg{Leg: buy}, BlockHash: buy.Identity.Transaction, TokenDecimals: new(int)}, {TimedLeg: TimedLeg{Leg: sell}, BlockHash: sell.Identity.Transaction, TokenDecimals: new(int)}})
	row.Fill.Position.Height = "10"
	row.Fill.Position.TransactionHash = buy.Identity.Transaction
	row.Fill.TokenAmountRaw, row.Fill.USDLAmountRaw = "10", "20"
	row.Inventory = all[2].State
	replay.Height = 11
	replay.State = all[2].State
	replay.LastIdentity = mustIdentity(t, all[2].Leg)
	got, explained, err := reconcileReplayRecords("0x"+strings.Repeat("1", 40), row, replay, all)
	if err != nil || !explained || got != replay.State {
		t.Fatalf("transfer-funded trade was not reconciled: state=%+v explained=%v err=%v", got, explained, err)
	}
}

func foldReplayRecords(t *testing.T, records []EconomicRecord) []EconomicRecord {
	t.Helper()
	state := Empty()
	previous := ""
	for i := range records {
		records[i].Leg.Predecessor = previous
		var err error
		if records[i].Leg.Kind == sideSell || records[i].Leg.Kind == movementOutgoing || records[i].Leg.Kind == movementBurn {
			var allocation Disposal
			state, allocation, err = Dispose(state, records[i].Leg.Quantity, records[i].Leg.ActualUSDL)
			records[i].Allocation = &allocation
		} else {
			state, err = Apply(state, records[i].Leg)
		}
		if err != nil {
			t.Fatal(err)
		}
		records[i].State = state
		previous, err = records[i].Leg.Identity.Key()
		if err != nil {
			t.Fatal(err)
		}
	}
	return records
}

func runDelivery(t *testing.T, f indexedMarkFixture, fill accounting.FillV1, archive []EconomicRecord, snapshot RebuildSnapshot) error {
	return runDeliveryOnDatabase(t, f, fill, archive, snapshot, true)
}

func runDeliveryOnDatabase(t *testing.T, f indexedMarkFixture, fill accounting.FillV1, archive []EconomicRecord, snapshot RebuildSnapshot, first bool) error {
	t.Helper()
	position, leg, err := indexedFillLeg(t, f, fill)
	if err != nil {
		return err
	}
	tx := f.transaction(t)
	committed := false
	defer func() {
		if !committed {
			_ = tx.Rollback(f.ctx)
		}
	}()
	for _, record := range archive {
		raw, err := json.Marshal(record)
		if err != nil {
			return fmt.Errorf("archive marshal: %w", err)
		}
		identity, err := record.Leg.Identity.Key()
		if err != nil {
			return fmt.Errorf("archive identity: %w", err)
		}
		if _, err = tx.Exec(f.ctx, `INSERT INTO inventory_l16_archive_v2(generation,partition,identity,payload_hash,payload) VALUES($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`, snapshot.Generation, snapshot.Partition, identity, delivery.Hash(raw), raw); err != nil {
			return fmt.Errorf("archive insert: %w", err)
		}
	}
	putPortfolioReplay(t, f.ctx, tx, snapshot)
	guarded := delivery.GuardedPosition{Position: position, Lease: delivery.PartitionLease{Key: delivery.ConsumerKey{ConsumerID: "pnl", ProjectionGeneration: "g1", PartitionKind: "inventory", PartitionKey: position.PartitionKey}, Epoch: 1}}
	state, inserted, err := applyOwnedLegTxDeferred(f.ctx, tx, guarded, leg, "g1", nil)
	if err != nil {
		return fmt.Errorf("apply owned: %w", err)
	}
	_ = inserted
	statePartition := Algorithm + ":g1:" + position.PartitionKey
	var storedRaw []byte
	var storedRevision int64
	if err = tx.QueryRow(f.ctx, `SELECT state,revision FROM inventory_l16 WHERE partition=$1`, statePartition).Scan(&storedRaw, &storedRevision); err != nil {
		return fmt.Errorf("read owned inventory: %w", err)
	}
	storedState, err := DecodeInventoryState(storedRaw)
	if err != nil {
		return fmt.Errorf("decode owned inventory: %w", err)
	}
	if storedState != state {
		return fmt.Errorf("owned inventory mismatch: returned=%+v stored=%+v revision=%d", state, storedState, storedRevision)
	}
	row := portfolioRow{LogicalPartition: position.PartitionKey, Revision: storedRevision, Inventory: storedState, Position: position, Fill: fill}
	if !inserted {
		if err = tx.Commit(f.ctx); err != nil {
			return err
		}
		committed = true
		return nil
	}
	consumer := portfolioReplayConsumer(t, f.service, f.runtime)
	if first {
		var existing int
		if err = tx.QueryRow(f.ctx, `SELECT count(*) FROM delivery_outbox`).Scan(&existing); err != nil {
			return err
		}
		if existing != 0 {
			return fmt.Errorf("preexisting outbox rows: %d", existing)
		}
		var snapshots, rows, portfolioOutbox int
		if err = tx.QueryRow(f.ctx, `SELECT count(*) FROM portfolio_snapshots`).Scan(&snapshots); err != nil {
			return err
		}
		if err = tx.QueryRow(f.ctx, `SELECT count(*) FROM portfolio_snapshot_rows`).Scan(&rows); err != nil {
			return err
		}
		if err = tx.QueryRow(f.ctx, `SELECT count(*) FROM portfolio_outbox`).Scan(&portfolioOutbox); err != nil {
			return err
		}
		if snapshots != 0 || rows != 0 || portfolioOutbox != 0 {
			return fmt.Errorf("preexisting portfolio rows: %d/%d/%d", snapshots, rows, portfolioOutbox)
		}
	}
	var stored []byte
	var storedDigest string
	if err = tx.QueryRow(f.ctx, `SELECT payload,snapshot_digest FROM inventory_l16_active_v2 a JOIN inventory_l16_snapshots_v2 s USING(generation,partition,snapshot_digest) WHERE a.partition=$1`, snapshot.Partition).Scan(&stored, &storedDigest); err != nil {
		return err
	}
	if delivery.Hash(stored) != storedDigest {
		return fmt.Errorf("snapshot digest mismatch before commit")
	}
	if _, _, _, err = consumer.commitFullPortfolioTx(f.ctx, tx, guarded, leg, []portfolioRow{row}); err != nil {
		return fmt.Errorf("commit portfolio: %w", err)
	}
	if err = tx.Commit(f.ctx); err != nil {
		return err
	}
	committed = true
	if err = f.runtime.QueryRow(f.ctx, `SELECT state,revision FROM pnl.inventory_l16 WHERE partition=$1`, statePartition).Scan(&storedRaw, &storedRevision); err != nil {
		return fmt.Errorf("read committed inventory: %w", err)
	}
	committedState, err := DecodeInventoryState(storedRaw)
	if err != nil {
		return fmt.Errorf("decode committed inventory: %w", err)
	}
	if committedState != snapshot.State || storedRevision != row.Revision {
		return fmt.Errorf("committed inventory mismatch: state=%+v snapshot=%+v revision=%d want=%d", committedState, snapshot.State, storedRevision, row.Revision)
	}
	return nil
}

func indexedFillLeg(t *testing.T, f indexedMarkFixture, fill accounting.FillV1) (accounting.PartitionPosition, Leg, error) {
	t.Helper()
	for _, publication := range f.publications {
		if publication.SourceFillID != fill.SourceFillID {
			continue
		}
		enrichment := *publication.Enrichment
		digest, err := accounting.FillDigest(fill)
		if err != nil {
			return accounting.PartitionPosition{}, Leg{}, err
		}
		enrichment.SourceFactDigest = digest
		raw, err := json.Marshal(enrichment)
		if err != nil {
			return accounting.PartitionPosition{}, Leg{}, err
		}
		position := publication.Positions[0]
		position.PayloadDigest = accounting.Digest(delivery.Hash(raw))
		current, err := accounting.NewEnrichmentPublication(enrichment, []accounting.PartitionPosition{position})
		if err != nil {
			return accounting.PartitionPosition{}, Leg{}, err
		}
		leg, err := InventoryLeg(fill, current)
		return position, leg, err
	}
	return accounting.PartitionPosition{}, Leg{}, errors.New("unexpected fill")
}

func replaySnapshot(t *testing.T, position accounting.PartitionPosition, records []EconomicRecord, height int64) RebuildSnapshot {
	t.Helper()
	return RebuildSnapshot{Generation: "g1", Partition: position.PartitionKey, Height: height, State: records[len(records)-1].State, LastIdentity: mustIdentity(t, records[len(records)-1].Leg)}
}

func TestReplayTransferReconciliationDatabase(t *testing.T) {
	parallelDatabaseTest(t)
	cases := []struct {
		name  string
		build func(t *testing.T, f indexedMarkFixture) (accounting.FillV1, []EconomicRecord, RebuildSnapshot)
		want  string
	}{
		{"a buy transfer in out", func(t *testing.T, f indexedMarkFixture) (accounting.FillV1, []EconomicRecord, RebuildSnapshot) {
			position, buy := f.buy(t)
			in := replayTransferLeg(buy.Wallet, buy.Token, "0x"+strings.Repeat("c", 64), 0, int64(buy.Height+1), movementIncoming, "25")
			out := replayTransferLeg(buy.Wallet, buy.Token, "0x"+strings.Repeat("d", 64), 0, int64(buy.Height+2), movementOutgoing, "10")
			records := foldReplayRecords(t, []EconomicRecord{{TimedLeg: TimedLeg{Leg: buy}, BlockHash: buy.Identity.Transaction, TokenDecimals: new(int)}, {TimedLeg: TimedLeg{Leg: in}, BlockHash: in.Identity.Transaction, TokenDecimals: new(int)}, {TimedLeg: TimedLeg{Leg: out}, BlockHash: out.Identity.Transaction, TokenDecimals: new(int)}})
			return f.fills[0], records, replaySnapshot(t, position, records, int64(buy.Height+2))
		}, "accepted"},
		{"b transfer before buy", func(t *testing.T, f indexedMarkFixture) (accounting.FillV1, []EconomicRecord, RebuildSnapshot) {
			position, buy := f.buy(t)
			in := replayTransferLeg(buy.Wallet, buy.Token, "0x"+strings.Repeat("c", 64), 0, int64(buy.Height-1), movementIncoming, "25")
			records := foldReplayRecords(t, []EconomicRecord{{TimedLeg: TimedLeg{Leg: in}, BlockHash: in.Identity.Transaction, TokenDecimals: new(int)}, {TimedLeg: TimedLeg{Leg: buy}, BlockHash: buy.Identity.Transaction, TokenDecimals: new(int)}})
			return f.fills[0], records, replaySnapshot(t, position, records, int64(buy.Height))
		}, "accepted"},
		{"c transfer all out", func(t *testing.T, f indexedMarkFixture) (accounting.FillV1, []EconomicRecord, RebuildSnapshot) {
			position, buy := f.buy(t)
			out := replayTransferLeg(buy.Wallet, buy.Token, "0x"+strings.Repeat("c", 64), 0, int64(buy.Height+1), movementOutgoing, buy.Quantity)
			records := foldReplayRecords(t, []EconomicRecord{{TimedLeg: TimedLeg{Leg: buy}, BlockHash: buy.Identity.Transaction, TokenDecimals: new(int)}, {TimedLeg: TimedLeg{Leg: out}, BlockHash: out.Identity.Transaction, TokenDecimals: new(int)}})
			return f.fills[0], records, replaySnapshot(t, position, records, int64(buy.Height+1))
		}, "accepted"},
		{"d transfer after snapshot", func(t *testing.T, f indexedMarkFixture) (accounting.FillV1, []EconomicRecord, RebuildSnapshot) {
			position, buy := f.buy(t)
			in := replayTransferLeg(buy.Wallet, buy.Token, "0x"+strings.Repeat("c", 64), 0, int64(buy.Height+1), movementIncoming, "10")
			out := replayTransferLeg(buy.Wallet, buy.Token, "0x"+strings.Repeat("d", 64), 0, int64(buy.Height+2), movementOutgoing, "5")
			records := foldReplayRecords(t, []EconomicRecord{{TimedLeg: TimedLeg{Leg: buy}, BlockHash: buy.Identity.Transaction, TokenDecimals: new(int)}, {TimedLeg: TimedLeg{Leg: in}, BlockHash: in.Identity.Transaction, TokenDecimals: new(int)}, {TimedLeg: TimedLeg{Leg: out}, BlockHash: out.Identity.Transaction, TokenDecimals: new(int)}})
			s := replaySnapshot(t, position, records[:1], int64(buy.Height))
			return f.fills[0], records, s
		}, "accepted"},
		{"e second buy after snapshot", func(t *testing.T, f indexedMarkFixture) (accounting.FillV1, []EconomicRecord, RebuildSnapshot) {
			position, buy := f.buy(t)
			second := buy
			second.Identity.Transaction = "0x" + strings.Repeat("e", 64)
			second.Height++
			price := "1"
			second.ActualUSDL = &price
			second.Quantity = "1"
			records := foldReplayRecords(t, []EconomicRecord{{TimedLeg: TimedLeg{Leg: buy}, BlockHash: buy.Identity.Transaction, TokenDecimals: new(int)}, {TimedLeg: TimedLeg{Leg: second}, BlockHash: second.Identity.Transaction, TokenDecimals: new(int)}})
			s := replaySnapshot(t, position, records, int64(buy.Height))
			s.LastIdentity = mustIdentity(t, second)
			return f.fills[0], records, s
		}, "portfolio replay state mismatch"},
		{"f unexplained difference", func(t *testing.T, f indexedMarkFixture) (accounting.FillV1, []EconomicRecord, RebuildSnapshot) {
			position, buy := f.buy(t)
			in := replayTransferLeg(buy.Wallet, buy.Token, "0x"+strings.Repeat("c", 64), 0, int64(buy.Height+1), movementIncoming, "25")
			records := foldReplayRecords(t, []EconomicRecord{{TimedLeg: TimedLeg{Leg: buy}, BlockHash: buy.Identity.Transaction, TokenDecimals: new(int)}, {TimedLeg: TimedLeg{Leg: in}, BlockHash: in.Identity.Transaction, TokenDecimals: new(int)}})
			s := replaySnapshot(t, position, records, int64(buy.Height+1))
			s.State.Unknown = "1"
			return f.fills[0], records, s
		}, "portfolio replay state mismatch"},
		{"g missing archive record", func(t *testing.T, f indexedMarkFixture) (accounting.FillV1, []EconomicRecord, RebuildSnapshot) {
			position, buy := f.buy(t)
			in := replayTransferLeg(buy.Wallet, buy.Token, "0x"+strings.Repeat("c", 64), 0, int64(buy.Height+1), movementIncoming, "25")
			full := foldReplayRecords(t, []EconomicRecord{{TimedLeg: TimedLeg{Leg: buy}, BlockHash: buy.Identity.Transaction, TokenDecimals: new(int)}, {TimedLeg: TimedLeg{Leg: in}, BlockHash: in.Identity.Transaction, TokenDecimals: new(int)}})
			return f.fills[0], full[:1], replaySnapshot(t, position, full, int64(buy.Height+1))
		}, "portfolio replay state mismatch"},
		{"g changed archive record", func(t *testing.T, f indexedMarkFixture) (accounting.FillV1, []EconomicRecord, RebuildSnapshot) {
			position, buy := f.buy(t)
			in := replayTransferLeg(buy.Wallet, buy.Token, "0x"+strings.Repeat("c", 64), 0, int64(buy.Height+1), movementIncoming, "26")
			records := foldReplayRecords(t, []EconomicRecord{{TimedLeg: TimedLeg{Leg: buy}, BlockHash: buy.Identity.Transaction, TokenDecimals: new(int)}, {TimedLeg: TimedLeg{Leg: in}, BlockHash: in.Identity.Transaction, TokenDecimals: new(int)}})
			expected := records[1].State
			expected.Unknown = "25"
			s := replaySnapshot(t, position, records, int64(buy.Height+1))
			s.State = expected
			return f.fills[0], records, s
		}, "portfolio replay state mismatch"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := newIndexedMarkFixture(t)
			fill, archive, snapshot := tc.build(t, f)
			err := runDelivery(t, f, fill, archive, snapshot)
			if tc.want == "accepted" {
				if err != nil {
					t.Fatal(err)
				}
			} else if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("error=%v want %q", err, tc.want)
			}
			t.Logf("--- PASS: %s (%v)", tc.name, err)
		})
	}
}

func mustIdentity(t *testing.T, leg Leg) string {
	t.Helper()
	id, err := leg.Identity.Key()
	if err != nil {
		t.Fatalf("identity %+v: %v", leg.Identity, err)
	}
	return id
}

func TestReplayTransferBookFigures(t *testing.T) {
	known, _ := new(big.Int).SetString("49999793029219", 10)
	unknown, _ := new(big.Int).SetString("206999713", 10)
	if new(big.Int).Add(known, unknown).String() != "50000000028932" {
		t.Fatal("production quantity arithmetic changed")
	}
	price := func(value string) *string { return &value }
	state, err := Acquire(Empty(), "100", price("200"))
	if err != nil {
		t.Fatal(err)
	}
	state, allocation, err := Dispose(state, "40", price("100"))
	if err != nil {
		t.Fatal(err)
	}
	if state.Known != "60" || state.Cost != "120" || state.Realized != "20" || allocation.Known != "40" || allocation.KnownProceeds != "100" {
		t.Fatal(state, allocation)
	}
	state, allocation, err = Dispose(state, "60", price("200"))
	if err != nil {
		t.Fatal(err)
	}
	if state.Known != "0" || state.Cost != "0" || state.Realized != "100" || allocation.Known != "60" || allocation.KnownProceeds != "200" || state.IncompleteRealized {
		t.Fatal(state, allocation)
	}
}

func TestReplayTransferDuplicateDeliveryKeepsInventoryRevision(t *testing.T) {
	parallelDatabaseTest(t)
	f := newIndexedMarkFixture(t)
	position, buy := f.buy(t)
	in := replayTransferLeg(buy.Wallet, buy.Token, "0x"+strings.Repeat("c", 64), 0, int64(buy.Height+1), movementIncoming, "25")
	out := replayTransferLeg(buy.Wallet, buy.Token, "0x"+strings.Repeat("d", 64), 0, int64(buy.Height+2), movementOutgoing, "10")
	records := foldReplayRecords(t, []EconomicRecord{{TimedLeg: TimedLeg{Leg: buy}, BlockHash: buy.Identity.Transaction, TokenDecimals: new(int)}, {TimedLeg: TimedLeg{Leg: in}, BlockHash: in.Identity.Transaction, TokenDecimals: new(int)}, {TimedLeg: TimedLeg{Leg: out}, BlockHash: out.Identity.Transaction, TokenDecimals: new(int)}})
	snapshot := replaySnapshot(t, position, records, int64(buy.Height+2))
	if err := runDeliveryOnDatabase(t, f, f.fills[0], records, snapshot, true); err != nil {
		t.Fatal(err)
	}
	if err := runDeliveryOnDatabase(t, f, f.fills[0], records, snapshot, false); err != nil {
		t.Fatal(err)
	}
	var state []byte
	var revision int64
	if err := f.runtime.QueryRow(f.ctx, `SELECT state,revision FROM pnl.inventory_l16 WHERE partition=$1`, Algorithm+":g1:"+position.PartitionKey).Scan(&state, &revision); err != nil {
		t.Fatal(err)
	}
	got, err := DecodeInventoryState(state)
	if err != nil {
		t.Fatal(err)
	}
	if got != snapshot.State || revision != 1 {
		t.Fatalf("duplicate changed inventory: state=%+v revision=%d", got, revision)
	}
}
