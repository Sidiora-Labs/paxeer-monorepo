package consumer

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"sort"
	"strconv"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery/natsdriver"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type candleTimingMode struct {
	name       string
	durableAck bool
	batch      bool
}

type candleTimingStats struct {
	mode            string
	p50, p90, max   time.Duration
	trades, candles int
	rowsPerTrade    int
	ordered         bool
}

func TestCandleTimingTable(t *testing.T) {
	if os.Getenv("DELIVERY_TEST_DSN") == "" {
		t.Skip("private DELIVERY_TEST_DSN required")
	}
	ctx := context.Background()
	for _, statement := range []string{"ALTER SYSTEM SET commit_delay = 100000", "ALTER SYSTEM SET commit_siblings = 0", "SELECT pg_reload_conf()"} {
		if _, err := execTimingSQL(ctx, statement); err != nil {
			t.Fatal(err)
		}
	}
	t.Cleanup(func() {
		for _, statement := range []string{"ALTER SYSTEM SET commit_delay = 0", "ALTER SYSTEM SET commit_siblings = 5", "SELECT pg_reload_conf()"} {
			_, _ = execTimingSQL(context.Background(), statement)
		}
	})
	for _, mode := range []candleTimingMode{{name: "base", batch: false}, {name: "change", durableAck: true, batch: true}} {
		mode := mode
		t.Run(mode.name, func(t *testing.T) {
			stats := runCandleTimingMode(t, mode, 50)
			t.Logf("mode=%s trades=%d candles=%d rows/trade=%d p50=%s p90=%s max=%s ordered=%t", stats.mode, stats.trades, stats.candles, stats.rowsPerTrade, stats.p50, stats.p90, stats.max, stats.ordered)
		})
	}
}

func TestCandleBurstOrdering(t *testing.T) {
	if os.Getenv("DELIVERY_TEST_DSN") == "" {
		t.Skip("private DELIVERY_TEST_DSN required")
	}
	stats := runCandleTimingMode(t, candleTimingMode{name: "burst", durableAck: true, batch: true}, 300)
	if !stats.ordered {
		t.Fatal("candle revisions were not ordered")
	}
	if stats.candles != stats.trades*stats.rowsPerTrade {
		t.Fatalf("candles=%d trades=%d rows=%d", stats.candles, stats.trades, stats.rowsPerTrade)
	}
	t.Logf("burst trades=%d candles=%d rows/trade=%d p50=%s p90=%s max=%s", stats.trades, stats.candles, stats.rowsPerTrade, stats.p50, stats.p90, stats.max)
}

func execTimingSQL(ctx context.Context, sql string) (string, error) {
	// The fixture helpers validate the DSN before opening any connection.
	pool, err := pgxpoolForTiming(ctx)
	if err != nil {
		return "", err
	}
	defer pool.Close()
	_, err = pool.Exec(ctx, sql)
	return "", err
}

func pgxpoolForTiming(ctx context.Context) (*pgxpool.Pool, error) {
	cfg, err := pgxpool.ParseConfig(os.Getenv("DELIVERY_TEST_DSN"))
	if err != nil {
		return nil, err
	}
	return pgxpool.NewWithConfig(ctx, cfg)
}

func runCandleTimingMode(t *testing.T, mode candleTimingMode, count int) candleTimingStats {
	t.Helper()
	ctx, pool, st := faultFixture(t, fmt.Sprintf("tim%s%d", mode.name, time.Now().UnixNano()%100000))
	broker := newFaultBroker(t)
	nc := broker.start()
	marketPub, marketReader := faultProvision(t, ctx, nc, accounting.MarketSubject, "timing_market_"+mode.name)
	_, candleReader := faultProvision(t, ctx, nc, "candle.updated.v2", "timing_candle_"+mode.name)
	policy := delivery.Policy{Subjects: map[string]bool{accounting.MarketSubject: true, "candle.updated.v2": true}, EventTypes: map[string]bool{accounting.MarketSubject: true, "candle.updated.v2": true}}
	deliveries, err := delivery.NewStore(pool, st.Schema, policy)
	if err != nil {
		t.Fatal(err)
	}
	partitions, err := delivery.NewPartitionStore(pool, st.Schema)
	if err != nil {
		t.Fatal(err)
	}
	leases := map[string]delivery.PartitionLease{}
	for i := 0; i < 5; i++ {
		fill := timingFill(i, 0)
		key := delivery.ConsumerKey{ConsumerID: "timing_" + mode.name, ProjectionGeneration: "live", PartitionKind: "market", PartitionKey: "125:" + fill.PoolAddress}
		lease, acquireErr := partitions.Acquire(ctx, key, "timing-owner", 4*time.Minute)
		if acquireErr != nil {
			t.Fatal(acquireErr)
		}
		leases[fill.PoolAddress] = lease
		tx, beginErr := pool.Begin(ctx)
		if beginErr != nil {
			t.Fatal(beginErr)
		}
		if beginErr = partitions.BootstrapTx(ctx, tx, delivery.BootstrapInput{Lease: lease, CheckpointDigest: accounting.Digest(delivery.Hash([]byte("timing"))), NextSequence: "1"}, func(context.Context, pgx.Tx, delivery.BootstrapInput) error { return nil }); beginErr != nil {
			t.Fatal(beginErr)
		}
		if beginErr = tx.Commit(ctx); beginErr != nil {
			t.Fatal(beginErr)
		}
	}
	consumer, err := NewAccountingConsumer(AccountingConfig{Deliveries: deliveries, Partitions: partitions, Exact: st, ConsumerID: "timing_" + mode.name, Generation: "live", ProjectionVersion: "market-v1", DurableAck: mode.durableAck, Lease: func(_ context.Context, fill accounting.FillV1) (delivery.PartitionLease, error) {
		return leases[fill.PoolAddress], nil
	}, Authorize: func(context.Context, pgx.Tx, accounting.FillV1) error { return nil }})
	if err != nil {
		t.Fatal(err)
	}
	publisher, err := natsdriver.NewPublisher(nc, "CHART_FAULTS")
	if err != nil {
		t.Fatal(err)
	}
	latencies := make([]time.Duration, 0, count)
	ordered := true
	lastRevision := map[string]int64{}
	rowsBefore := 0
	rowsPerTrade := 0
	for i := 0; i < count; i++ {
		fill := timingFill(i%5, i)
		wire := timingWire(t, ctx, pool, partitions, policy, fill)
		envelope, err := delivery.Decode(wire, policy, accounting.MarketSubject)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = marketPub.Publish(ctx, accounting.MarketSubject, envelope.EventID, wire); err != nil {
			t.Fatal(err)
		}
		message := faultFetch(t, ctx, marketReader)[0]
		started := time.Now()
		if err = consumer.Consume(ctx, message); err != nil {
			var integrity *delivery.IntegrityFailure
			if errors.As(err, &integrity) {
				t.Fatalf("trade %d consume: %v class=%s pools=%v cause=%v", i, err, integrity.Class, integrity.AffectedPools, integrity.Cause)
			}
			t.Fatalf("trade %d consume: %v wire=%s", i, err, wire)
		}
		var rowsAfter int
		if err = pool.QueryRow(ctx, "SELECT count(*) FROM "+st.Schema+".chart_outbox").Scan(&rowsAfter); err != nil {
			t.Fatal(err)
		}
		expectedRows := rowsAfter - rowsBefore
		rowsBefore = rowsAfter
		if expectedRows < 1 {
			t.Fatal("consumer wrote no candle rows")
		}
		rowsPerTrade += expectedRows
		got := 0
		if mode.batch {
			if _, err = st.PublishPendingBatch(ctx, publisher, "candle.updated.v2", 64); err != nil {
				t.Fatal(err)
			}
		} else {
			for j := 0; j < expectedRows; j++ {
				if _, err = st.PublishNextCommitted(ctx, publisher, "candle.updated.v2"); err != nil {
					t.Fatal(err)
				}
			}
		}
		for got < expectedRows {
			for _, candle := range faultFetch(t, ctx, candleReader) {
				got++
				var payload struct {
					PoolAddress, Interval string
					Revision              int64
				}
				if json.Unmarshal(candle.Wire, &payload) == nil {
					key := payload.PoolAddress + "/" + payload.Interval
					if payload.Revision <= lastRevision[key] {
						ordered = false
					}
					lastRevision[key] = payload.Revision
				}
				if err = candle.Ack(ctx); err != nil {
					t.Fatal(err)
				}
			}
		}
		if got != expectedRows {
			t.Fatalf("trade %d published %d/%d candles", i, got, expectedRows)
		}
		latencies = append(latencies, time.Since(started))
	}
	sort.Slice(latencies, func(i, j int) bool { return latencies[i] < latencies[j] })
	percentile := func(p float64) time.Duration { return latencies[int(float64(len(latencies)-1)*p)] }
	return candleTimingStats{mode: mode.name, trades: count, candles: rowsPerTrade, rowsPerTrade: rowsPerTrade / count, p50: percentile(.5), p90: percentile(.9), max: latencies[len(latencies)-1], ordered: ordered}
}

func timingFill(poolIndex, trade int) accounting.FillV1 {
	fill := faultFill(trade)
	fill.PoolAddress = fmt.Sprintf("0x%040x", poolIndex+1)
	fill.Position.TransactionHash = fmt.Sprintf("0x%064x", trade+1)
	fill.Position.TransactionIndex = strconv.Itoa(trade)
	fill.SourceFillID = accounting.SourceFillIdentity(fill.Position, fill.Provenance.DeploymentID)
	return fill
}

func timingWire(t *testing.T, ctx context.Context, pool interface {
	Begin(context.Context) (pgx.Tx, error)
}, partitions *delivery.PartitionStore, policy delivery.Policy, fill accounting.FillV1) []byte {
	t.Helper()
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	digest, err := accounting.FillDigest(fill)
	if err != nil {
		t.Fatal(err)
	}
	position, err := partitions.AppendTx(ctx, tx, delivery.AppendInput{ProjectionVersion: "market-v1", PartitionKind: "market", PartitionKey: "125:" + fill.PoolAddress, SourceEventID: fill.SourceFillID, SourceOrder: fill.Position, PayloadDigest: digest, EffectIdentity: accounting.EffectIdentity(fill.SourceFillID, "market", "market-v1", "", "market", "125:"+fill.PoolAddress)})
	if err != nil {
		_ = tx.Rollback(ctx)
		t.Fatal(err)
	}
	publication, err := accounting.NewMarketPublication(fill, []accounting.PartitionPosition{position})
	if err != nil {
		_ = tx.Rollback(ctx)
		t.Fatal(err)
	}
	if err = tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	envelope := delivery.Envelope{EventID: publication.PublicationID, EventType: accounting.MarketSubject, SchemaVersion: 1, ChainID: 125, SourceOrder: delivery.SourceOrder{Height: fill.Position.Height, TransactionIndex: fill.Position.TransactionIndex, LogIndex: fill.Position.LogIndex}, EmittedAt: time.Now().UTC(), TraceID: "candle_timing", PayloadHash: delivery.Hash(mustJSON(t, publication)), Payload: mustJSON(t, publication)}
	wire, err := envelope.Encode(policy, accounting.MarketSubject)
	if err != nil {
		t.Fatal(err)
	}
	return wire
}

func mustJSON(t *testing.T, v any) []byte {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return b
}
