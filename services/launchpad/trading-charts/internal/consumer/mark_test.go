package consumer

import (
	"context"
	"encoding/json"
	"errors"
	"math/big"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/engine"
	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/internaltest"
	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/store"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
	"github.com/jackc/pgx/v5"
)

func TestMarkConsumerAcrossDay(t *testing.T) {
	t.Run("mark", func(t *testing.T) { consumeAcrossDay(t, false) })
	t.Run("stale", func(t *testing.T) { consumeAcrossDay(t, true) })
}
func consumeAcrossDay(t *testing.T, stale bool) {
	ctx := t.Context()
	pool := internaltest.OpenPool(t, internaltest.NewDatabase(t))
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	for _, ddl := range []func(string) (string, error){store.ExactSchemaDDL, store.SeriesSchemaDDL, delivery.SchemaDDL, delivery.PartitionSchemaDDL} {
		sql, err := ddl("candles")
		check(err)
		_, err = pool.Exec(ctx, sql)
		check(err)
	}
	st, err := store.NewExact(pool, "candles")
	check(err)
	_, err = pool.Exec(ctx, `CREATE SCHEMA indexer;
CREATE TABLE indexer.indexer_raw_logs_v1(chain_id bigint,transaction_hash text,log_index bigint,height bigint,transaction_index bigint,block_hash text,emitter text,topics jsonb,data bytea);
CREATE TABLE indexer.indexer_canonical_creations_v1(pool text, height bigint,payload jsonb);`)
	check(err)
	_, err = pool.Exec(ctx, `INSERT INTO indexer.indexer_canonical_creations_v1 VALUES($1,1,jsonb_build_object('token',$2::text,'metadata','{"totalSupply":"1000000000000000","decimals":6}'::jsonb))`, faultFill(0).PoolAddress, faultFill(0).Token.Address)
	check(err)
	broker := newFaultBroker(t)
	pub, reader := faultProvision(t, ctx, broker.start(), accounting.MarketSubject, "marks")
	policy := delivery.Policy{Subjects: map[string]bool{accounting.MarketSubject: true}, EventTypes: map[string]bool{accounting.MarketSubject: true}}
	deliveries, err := delivery.NewStore(pool, st.Schema, policy)
	if err != nil {
		t.Fatal(err)
	}
	partitions, err := delivery.NewPartitionStore(pool, st.Schema)
	if err != nil {
		t.Fatal(err)
	}
	key := delivery.ConsumerKey{ConsumerID: "charts", ProjectionGeneration: "live", PartitionKind: "market", PartitionKey: "125:" + faultFill(0).PoolAddress}
	lease, err := partitions.Acquire(ctx, key, "owner", time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	input := delivery.BootstrapInput{Lease: lease, CheckpointDigest: accounting.Digest(delivery.Hash([]byte("fixture"))), NextSequence: "1"}
	if err = partitions.BootstrapTx(ctx, tx, input, func(context.Context, pgx.Tx, delivery.BootstrapInput) error { return nil }); err != nil {
		t.Fatal(err)
	}
	var events []delivery.Envelope
	for i := 0; i < 2; i++ {
		fill := faultFill(i)
		ts := int64(1704067200 + i*86400)
		fill.BlockTimestampSeconds = strconv.FormatInt(ts, 10)
		topics := []string{accounting.SwapTopic, "0x" + strings.Repeat("0", 24) + fill.PoolAddress[2:], "0x" + strings.Repeat("0", 64)}
		data := make([]byte, 224)
		for j, w := range []int64{1, int64(i+1) * 1000000, 1000000, 100, 1234567890123 + int64(i), ts, 100 + int64(i)} {
			big.NewInt(w).FillBytes(data[j*32 : (j+1)*32])
		}
		_, err = tx.Exec(ctx, `INSERT INTO indexer.indexer_raw_logs_v1 VALUES(125,$1,7,$2,$3,$4,$5,$6,$7)`, fill.Position.TransactionHash, 100+i, i, fill.Position.BlockHash, fill.ActualEmitter, topics, data)
		check(err)
		digest, err := accounting.FillDigest(fill)
		if err != nil {
			t.Fatal(err)
		}
		position, err := partitions.AppendTx(ctx, tx, delivery.AppendInput{ProjectionVersion: "market-v1", PartitionKind: key.PartitionKind, PartitionKey: key.PartitionKey, SourceEventID: fill.SourceFillID, SourceOrder: fill.Position, PayloadDigest: digest, EffectIdentity: accounting.EffectIdentity(fill.SourceFillID, "market", "market-v1", "", "market", key.PartitionKey)})
		if err != nil {
			t.Fatal(err)
		}
		publication, err := accounting.NewMarketPublication(fill, []accounting.PartitionPosition{position})
		if err != nil {
			t.Fatal(err)
		}
		payload, err := json.Marshal(publication)
		if err != nil {
			t.Fatal(err)
		}
		events = append(events, delivery.Envelope{EventID: publication.PublicationID, EventType: accounting.MarketSubject, SchemaVersion: 1, ChainID: 125, SourceOrder: delivery.SourceOrder{Height: fill.Position.Height, TransactionIndex: fill.Position.TransactionIndex, LogIndex: fill.Position.LogIndex}, EmittedAt: time.Now().UTC(), TraceID: "marks", PayloadHash: delivery.Hash(payload), Payload: payload})
	}
	if err = tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	for i, event := range events {
		wire, err := event.Encode(policy, accounting.MarketSubject)
		check(err)
		_, err = pub.Publish(ctx, accounting.MarketSubject, event.EventID, wire)
		check(err)
		model := engine.SeriesAlgorithm
		if i == 1 && stale {
			model = engine.LegacySeriesAlgorithm
		}
		bound, err := store.NewSeriesStore(ctx, pool, st.Schema, model)
		check(err)
		c, err := NewAccountingConsumer(AccountingConfig{Deliveries: deliveries, Partitions: partitions, Exact: bound, ConsumerID: key.ConsumerID, Generation: key.ProjectionGeneration, ProjectionVersion: "market-v1", Lease: func(context.Context, accounting.FillV1) (delivery.PartitionLease, error) { return lease, nil }, SeriesCheckpoint: func(context.Context, pgx.Tx, accounting.PublicationV1) (engine.SeriesCheckpoint, error) {
			return engine.SeriesCheckpoint{Height: 101, Timestamp: 1704153600}, nil
		}, Authorize: func(context.Context, pgx.Tx, accounting.FillV1) error { return nil }})
		if err != nil {
			t.Fatal(err)
		}

		bounded, cancel := context.WithTimeout(ctx, 10*time.Second)
		done := make(chan error, 1)
		go func() { done <- c.Run(bounded, reader) }()
		for {
			select {
			case err := <-done:
				cancel()
				t.Fatalf("fill %d: %v", i, err)
			case <-time.After(20 * time.Millisecond):
			}
			var committed bool
			err = pool.QueryRow(ctx, "SELECT EXISTS (SELECT FROM candles.chart_delivery_attempts WHERE publication_id=$1 AND resolved AND last_category='committed')", event.EventID).Scan(&committed)
			if err != nil || committed {
				break
			}
		}
		cancel()
		check(err)
		if err = <-done; err != nil && !errors.Is(err, context.Canceled) {
			t.Fatal(err)
		}
		for _, interval := range engine.ExactIntervals {
			var bar engine.SeriesCandle
			check(pool.QueryRow(ctx, "SELECT snapshot FROM candles.chart_exact WHERE interval=$1 ORDER BY start DESC LIMIT 1", interval).Scan(&bar))
			if bar.AlgorithmVersion != engine.SeriesAlgorithm || bar.CloseSource.Mark == nil || bar.CloseSource.Mark.Wad != strconv.Itoa(1234567890123+i) {
				t.Fatalf("fill %d %s wrong close", i, interval)
			}
			if i == 1 && (bar.OpenSource.Mark == nil || bar.OpenSource.Mark.Wad != "1234567890123" || (interval == "1w" && bar.Trades != 2) || (interval != "1w" && bar.Trades != 1)) {
				t.Fatalf("%s wrong carry or count", interval)
			}
		}
	}
}
