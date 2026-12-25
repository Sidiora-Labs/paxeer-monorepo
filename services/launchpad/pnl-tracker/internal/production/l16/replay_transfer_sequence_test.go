package l16

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
	"github.com/jackc/pgx/v5/pgxpool"
)

type countingInventoryDelivery struct{ acknowledgements int }

func (d *countingInventoryDelivery) Ack(context.Context) error {
	d.acknowledgements++
	return nil
}

func recordedDoor(t *testing.T) (*Service, *pgxpool.Pool, *AccountingConsumer, []byte) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 120*time.Second)
	t.Cleanup(cancel)
	service, pool, frames := currentRecordedInventoryFrames(t, ctx)
	consumer := portfolioReplayConsumer(t, service, pool)
	if err := consumer.PreparePartition(ctx, func() string {
		var p accounting.PublicationV1
		if e := json.Unmarshal(frames[0].Payload, &p); e != nil {
			t.Fatal(e)
		}
		return p.Positions[0].PartitionKey
	}()); err != nil {
		t.Fatal(err)
	}
	wire, err := json.Marshal(frames[0])
	if err != nil {
		t.Fatal(err)
	}
	return service, pool, consumer, wire
}

func TestReplayTransferSequenceCasesKeepBaseRefusals(t *testing.T) {
	row, replay, records := replayTransferTestFixture(t)
	wallet := strings.Split(row.LogicalPartition, ":")[1]
	transfer := replayTransferLeg(wallet, row.Fill.Token.Address, "0x"+strings.Repeat("c", 64), 0, 11, movementIncoming, "25")
	records = foldReplayRecords(t, append(records, EconomicRecord{TimedLeg: TimedLeg{Leg: transfer}, BlockHash: transfer.Identity.Transaction, TokenDecimals: new(int)}))
	replay.State = records[len(records)-1].State
	replay.Height = int64(transfer.Height)
	replay.LastIdentity = mustIdentity(t, transfer)
	if got, explained, err := reconcileReplayRecords(wallet, row, replay, records); err != nil || !explained || got != replay.State {
		t.Fatalf("state=%+v explained=%v err=%v", got, explained, err)
	}
}

func TestReplayTransferRefusedFirstAcceptedLaterOnOneDatabaseState(t *testing.T) {
	parallelDatabaseTest(t)
	_, pool, consumer, wire := recordedDoor(t)
	ctx := context.Background()
	message := new(countingInventoryDelivery)
	policy := delivery.Policy{Subjects: map[string]bool{accounting.InventorySubject: true}, EventTypes: map[string]bool{accounting.InventorySubject: true}}
	envelope, err := delivery.Decode(wire, policy, accounting.InventorySubject)
	if err != nil {
		t.Fatal(err)
	}
	publication, err := accounting.DecodePublicationV1(envelope.Payload)
	if err != nil {
		t.Fatal(err)
	}
	var raw []byte
	if err = pool.QueryRow(ctx, `SELECT payload FROM indexer.indexer_accounting_fills_v1 WHERE source_fill_id=$1`, publication.SourceFillID).Scan(&raw); err != nil {
		t.Fatal(err)
	}
	fill, err := accounting.DecodeFillV1(raw)
	if err != nil {
		t.Fatal(err)
	}
	leg, err := InventoryLeg(fill, publication)
	if err != nil {
		t.Fatal(err)
	}
	// Build the archive buy through the same movement normalizer used in production.
	tokenMovement := movement{
		TransactionHash:  fill.Position.TransactionHash,
		LogIndex:         leg.Identity.Log + 1,
		Height:           int64(leg.Height),
		TransactionIndex: leg.TransactionIndex,
		BlockHash:        fill.Position.BlockHash,
		From:             fill.PoolAddress,
		To:               leg.Wallet,
		Amount:           fill.TokenAmountRaw,
	}
	settlement := &receiptSettlement{fill: fill, tokenMovement: tokenMovement, payer: leg.Wallet, recipient: leg.Wallet, digest: fill.Provenance.ReceiptSHA256}
	archiveBuy, include, err := normalizeMovement(leg.Wallet, leg.Token, tokenMovement, settlement, time.Unix(int64(leg.Height), 0), fill.Provenance.ReceiptSHA256)
	if err != nil || !include {
		t.Fatalf("archive buy normalization err=%v include=%v", err, include)
	}
	leg = archiveBuy.Leg
	decimals := int(fill.Token.Decimals)
	in := replayTransferLeg(leg.Wallet, leg.Token, "0x"+strings.Repeat("c", 64), 0, int64(leg.Height)+1, movementIncoming, "25")
	out := replayTransferLeg(leg.Wallet, leg.Token, "0x"+strings.Repeat("d", 64), 0, int64(leg.Height)+2, movementOutgoing, "10")
	archiveBuy.TokenDecimals = &decimals
	records := foldReplayRecords(t, []EconomicRecord{archiveBuy, {TimedLeg: TimedLeg{Leg: in}, BlockHash: in.Identity.Transaction, TokenDecimals: &decimals}})
	full := foldReplayRecords(t, append(append([]EconomicRecord(nil), records...), EconomicRecord{TimedLeg: TimedLeg{Leg: out}, BlockHash: out.Identity.Transaction, TokenDecimals: &decimals}))
	replay := RebuildSnapshot{Generation: consumer.generation, Partition: publication.Positions[0].PartitionKey, Height: int64(out.Height), BlockHash: out.Identity.Transaction, State: full[len(full)-1].State, LastIdentity: mustIdentity(t, out)}
	insertArchiveAndReplay := func(includeOut bool) {
		tx, e := pool.Begin(ctx)
		if e != nil {
			t.Fatal(e)
		}
		if _, e = tx.Exec(ctx, "SET LOCAL search_path TO pnl,pg_catalog"); e != nil {
			t.Fatal(e)
		}
		for i, record := range full {
			if !includeOut && i == len(full)-1 {
				continue
			}
			r, e := json.Marshal(record)
			if e != nil {
				t.Fatal(e)
			}
			id, e := record.Leg.Identity.Key()
			if e != nil {
				t.Fatal(e)
			}
			if _, e = tx.Exec(ctx, `INSERT INTO inventory_l16_archive_v2(generation,partition,identity,payload_hash,payload) VALUES($1,$2,$3,$4,$5)`, replay.Generation, replay.Partition, id, delivery.Hash(r), r); e != nil {
				t.Fatal(e)
			}
		}
		putPortfolioReplay(t, ctx, tx, replay)
		if e = tx.Commit(ctx); e != nil {
			t.Fatal(e)
		}
	}
	insertArchiveAndReplay(false)
	refusalErr := consumer.PrepareAndConsume(ctx, accounting.InventorySubject, wire, message)
	if refusalErr == nil || !errors.Is(refusalErr, delivery.ErrGap) {
		t.Fatalf("missing transfer refusal=%v", refusalErr)
	}
	var inventory, snapshots, next int
	if err = pool.QueryRow(ctx, `SELECT (SELECT count(*) FROM pnl.inventory_l16),(SELECT count(*) FROM pnl.portfolio_snapshots),(SELECT next_sequence::int FROM pnl.delivery_partition_offsets WHERE consumer_id=$1 AND projection_generation=$2 AND partition_key=$3)`, consumer.consumerID, consumer.generation, replay.Partition).Scan(&inventory, &snapshots, &next); err != nil {
		t.Fatal(err)
	}
	if inventory != 0 || snapshots != 0 || next != 1 || message.acknowledgements != 0 {
		t.Fatalf("refused state inventory=%d snapshots=%d next=%d ack=%d", inventory, snapshots, next, message.acknowledgements)
	}
	t.Logf("missing archive refusal=%v inventory=%d snapshots=%d next_sequence=%d ack=%d", refusalErr, inventory, snapshots, next, message.acknowledgements)
	r, err := json.Marshal(full[len(full)-1])
	if err != nil {
		t.Fatal(err)
	}
	id, err := full[len(full)-1].Leg.Identity.Key()
	if err != nil {
		t.Fatal(err)
	}
	if _, err = pool.Exec(ctx, `INSERT INTO pnl.inventory_l16_archive_v2(generation,partition,identity,payload_hash,payload) VALUES($1,$2,$3,$4,$5)`, replay.Generation, replay.Partition, id, delivery.Hash(r), r); err != nil {
		t.Fatal(err)
	}
	err = consumer.PrepareAndConsume(ctx, accounting.InventorySubject, wire, message)
	if err != nil {
		t.Fatal(err)
	}
	if err = pool.QueryRow(ctx, `SELECT (SELECT count(*) FROM pnl.inventory_l16),(SELECT count(*) FROM pnl.portfolio_snapshots),(SELECT next_sequence::int FROM pnl.delivery_partition_offsets WHERE consumer_id=$1 AND projection_generation=$2 AND partition_key=$3)`, consumer.consumerID, consumer.generation, replay.Partition).Scan(&inventory, &snapshots, &next); err != nil {
		t.Fatal(err)
	}
	if inventory != 1 || snapshots != 1 || next != 2 || message.acknowledgements != 1 {
		t.Fatalf("accepted state inventory=%d snapshots=%d next=%d ack=%d", inventory, snapshots, next, message.acknowledgements)
	}
	var stored []byte
	if err = pool.QueryRow(ctx, `SELECT state FROM pnl.inventory_l16 WHERE partition=$1`, Algorithm+":"+consumer.generation+":"+replay.Partition).Scan(&stored); err != nil {
		t.Fatal(err)
	}
	got, err := DecodeInventoryState(stored)
	if err != nil {
		t.Fatal(err)
	}
	if got != replay.State {
		t.Fatalf("inventory state=%+v want=%+v", got, replay.State)
	}
}

func TestReplayTransferSameWalletOtherCoinDoesNotWait(t *testing.T) {
	parallelDatabaseTest(t)
	f := newIndexedMarkFixture(t)
	position, buy := f.buy(t)
	wallet := buy.Wallet
	in := replayTransferLeg(wallet, buy.Token, "0x"+strings.Repeat("c", 64), 0, int64(buy.Height)+1, movementIncoming, "25")
	records := foldReplayRecords(t, []EconomicRecord{{TimedLeg: TimedLeg{Leg: buy}, BlockHash: buy.Identity.Transaction, TokenDecimals: new(int)}, {TimedLeg: TimedLeg{Leg: in}, BlockHash: in.Identity.Transaction, TokenDecimals: new(int)}})
	replay := replaySnapshot(t, position, records, int64(in.Height))
	otherToken := "0x" + strings.Repeat("e", 40)
	otherRow := portfolioRow{LogicalPartition: "125:" + wallet + ":" + otherToken, Fill: f.fills[0]}
	otherRow.Fill.Token.Address = otherToken
	otherReplay := replay
	otherReplay.Partition = otherRow.LogicalPartition
	if _, explained, err := reconcileReplayRecords(wallet, otherRow, otherReplay, records); err == nil && explained {
		t.Fatal("coin Y reused coin X replay records")
	}
	var archived int
	if err := f.runtime.QueryRow(f.ctx, `SELECT count(*) FROM pnl.inventory_l16_archive_v2 WHERE partition=$1`, replay.Partition).Scan(&archived); err != nil {
		t.Fatal(err)
	}
	if archived != 0 {
		t.Fatal("inner path unexpectedly used archive rows")
	}
}
