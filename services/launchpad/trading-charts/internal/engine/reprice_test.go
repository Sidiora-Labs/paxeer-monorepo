package engine

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"math/big"
	"strings"
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/internaltest"
	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/store"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
	"github.com/jackc/pgx/v5/pgxpool"
)

func replayFill(i int) accounting.FillV1 {
	ts := int64(1704067200 + i*17)
	if i >= 6 {
		ts += 1800
	}
	actor := ""
	if i%3 != 0 {
		actor = fmt.Sprintf("0x%040x", i%5+1)
	}
	f := seriesSource(i, ts, actor)
	if i%2 == 0 {
		f.USDLAmountRaw = fmt.Sprint(2000000 + i)
		f.PaidInputRaw = f.USDLAmountRaw
	}
	if i%2 != 0 {
		f.Side = "sell"
		f.FeeDisposition = "retained_token_reserve"
		f.PaidInputRaw = f.TokenAmountRaw
	}
	return f
}

func replayHistory(t *testing.T, db *pgxpool.Pool, n int) *store.ExactStore {
	t.Helper()
	ctx := t.Context()
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	for _, ddl := range []func(string) (string, error){store.ExactSchemaDDL, store.SeriesSchemaDDL, store.RebuildSchemaDDL} {
		sql, err := ddl("candles")
		check(err)
		_, err = db.Exec(ctx, sql)
		check(err)
	}
	partitionDDL, err := delivery.PartitionSchemaDDL("indexer")
	check(err)
	_, err = db.Exec(ctx, `CREATE SCHEMA indexer;`+partitionDDL+`
CREATE TABLE indexer.indexer_block_completeness_v1(chain_id bigint,stream_id text,height bigint,block_hash text,fetch_complete boolean,required_decode_complete boolean,PRIMARY KEY(chain_id,stream_id,height));
CREATE TABLE indexer.indexer_accounting_fills_v1(source_fill_id text PRIMARY KEY,source_fact_digest text NOT NULL,pool_address text NOT NULL,payload jsonb NOT NULL);
CREATE TABLE indexer.indexer_accounting_publications_v1(publication_id text PRIMARY KEY,payload jsonb NOT NULL);
CREATE VIEW indexer.indexer_market_partition_positions_v1 AS SELECT * FROM indexer.delivery_partition_positions;
CREATE VIEW candles.chart_exact_v2 AS SELECT * FROM candles.chart_exact;
CREATE VIEW candles.chart_outbox_v2 AS SELECT * FROM candles.chart_outbox;
CREATE VIEW candles.chart_inbox_v2 AS SELECT * FROM candles.chart_inbox;
CREATE VIEW candles.chart_stream_sources_v2 AS SELECT * FROM candles.chart_stream_sources;
CREATE SCHEMA api_stream;
CREATE TABLE api_stream.stream_projection(partition_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,topic text NOT NULL UNIQUE,sequence bigint NOT NULL DEFAULT 0 CHECK(sequence>=0),frame bytea,updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),CHECK(sequence=0 OR frame IS NOT NULL));
CREATE TABLE api_stream.stream_delivery_outbox(partition_id bigint NOT NULL REFERENCES api_stream.stream_projection,sequence bigint NOT NULL CHECK(sequence>0),event_id text NOT NULL UNIQUE,frame bytea NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(partition_id,sequence));
CREATE TABLE indexer.indexer_raw_logs_v1(chain_id bigint,transaction_hash text,log_index bigint,height bigint,transaction_index bigint,block_hash text,emitter text,topics jsonb,data bytea,primary key(chain_id,transaction_hash,log_index));
CREATE TABLE indexer.indexer_canonical_creations_v1(pool text primary key,token text,height bigint,payload jsonb);`+delivery.CandleStreamSourceDDL)
	check(err)
	st, err := store.NewExact(db, "candles")
	check(err)
	parts, err := delivery.NewPartitionStore(db, "indexer")
	check(err)
	pool := replayFill(0).PoolAddress
	_, err = db.Exec(ctx, `INSERT INTO indexer.indexer_canonical_creations_v1 VALUES($1,$2,1,jsonb_build_object('token',$2::text,'metadata','{"totalSupply":"1000000000000000","decimals":6}'::jsonb))`, pool, replayFill(0).Token.Address)
	check(err)
	for i := 0; i < n; i++ {
		f := replayFill(i)
		digest, err := accounting.FillDigest(f)
		check(err)
		tx, err := db.Begin(ctx)
		check(err)
		pos, err := parts.AppendTx(ctx, tx, delivery.AppendInput{ProjectionVersion: "market-v1", PartitionKind: "market", PartitionKey: "125:" + pool, SourceEventID: f.SourceFillID, EffectIdentity: accounting.EffectIdentity(f.SourceFillID, "market", "market-v1", "", "market", "125:"+pool), PayloadDigest: digest, SourceOrder: f.Position})
		check(err)
		pub, err := accounting.NewMarketPublication(f, []accounting.PartitionPosition{pos})
		check(err)
		wire, err := accounting.CanonicalPublicationV1(pub)
		check(err)
		_, err = tx.Exec(ctx, `INSERT INTO indexer.indexer_accounting_fills_v1 VALUES($1,$2,$3,$4)`, f.SourceFillID, string(digest), pool, f)
		check(err)
		_, err = tx.Exec(ctx, `INSERT INTO indexer.indexer_accounting_publications_v1 VALUES($1,$2)`, pub.PublicationID, wire)
		check(err)
		_, err = tx.Exec(ctx, `INSERT INTO indexer.indexer_block_completeness_v1 VALUES(125,'canonical',$1,$2,true,true)`, 100+i, f.Position.BlockHash)
		check(err)
		topics := []string{accounting.SwapTopic, "0x" + strings.Repeat("0", 24) + pool[2:], "0x" + strings.Repeat("0", 64)}
		data := make([]byte, 224)
		side, output := "1", f.TokenAmountRaw
		if f.Side == "sell" {
			side, output = "0", f.USDLAmountRaw
		}
		for j, word := range []string{side, f.PaidInputRaw, output, f.FeeRaw, fmt.Sprint(1000000000000 + (i*71%137)*111111111), f.BlockTimestampSeconds, f.Position.Height} {
			v, _ := new(big.Int).SetString(word, 10)
			v.FillBytes(data[j*32 : (j+1)*32])
		}
		_, err = tx.Exec(ctx, `INSERT INTO indexer.indexer_raw_logs_v1 VALUES(125,$1,1,$2,0,$3,$4,$5,$6)`, f.Position.TransactionHash, 100+i, f.Position.BlockHash, f.ActualEmitter, topics, data)
		check(err)
		cp := SeriesCheckpoint{Height: uint64(100 + i), Timestamp: 1704067200 + int64(i)*17 + 1800}
		check(ApplySeriesTx(ctx, tx, st, f, 1, cp))
		if i == 4 {
			check(ApplySeriesTx(ctx, tx, st, f, 1, cp))
		}
		check(tx.Commit(ctx))
	}
	return st
}

// Golden SHA-256 over the unmodified beba519b canonical JSON in interval/time order.
func TestRecordedExecutionHistory(t *testing.T) {
	db := internaltest.OpenPool(t, internaltest.NewDatabase(t))
	replayHistory(t, db, 12)
	sources := map[string]accounting.FillV1{}
	for i := 0; i < 12; i++ {
		f := replayFill(i)
		sources[f.SourceFillID] = f
	}
	rows, err := db.Query(t.Context(), "SELECT snapshot FROM candles.chart_exact ORDER BY interval,start")
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	hash := sha256.New()
	for rows.Next() {
		var bar SeriesCandle
		if err := rows.Scan(&bar); err != nil {
			t.Fatal(err)
		}
		c, err := CanonicalCandle(bar, sources)
		if err != nil {
			t.Fatal(err)
		}
		raw, err := json.Marshal(c)
		if err != nil {
			t.Fatal(err)
		}
		hash.Write(raw)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	if got := fmt.Sprintf("%x", hash.Sum(nil)); got != "d724e69a3061eb5abc2735b827618468faf2da1a55ca3755ea94fa51e5b82cfc" {
		t.Fatal(got)
	}
}

func TestRepriceResumesAndContinuesLive(t *testing.T) {
	ctx := t.Context()
	db := internaltest.OpenPool(t, internaltest.NewDatabase(t))
	st := replayHistory(t, db, 12)
	pool := replayFill(0).PoolAddress
	check := func(err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
	}
	// Force a refusal between durable staging and fenced promotion.
	_, err := db.Exec(ctx, "UPDATE candles.chart_pool_fences SET frozen=true")
	check(err)
	if _, err = RepricePool(ctx, st, pool, "resume"); err == nil {
		t.Fatal("promoted frozen pool")
	}
	var validated bool
	check(db.QueryRow(ctx, `SELECT status='validated' AND NOT EXISTS(SELECT 1 FROM candles.chart_exact WHERE snapshot->>'algorithmVersion' <> 'qualified-exact-v2') FROM candles.chart_rebuild_runs WHERE run_id='resume'`).Scan(&validated))
	if !validated {
		t.Fatal("old series changed before promotion")
	}
	_, err = db.Exec(ctx, "UPDATE candles.chart_pool_fences SET frozen=false")
	check(err)
	for _, run := range []struct {
		id   string
		want int
	}{{"resume", 12}, {"resume", 0}, {"another", 0}} {
		n, err := RepricePool(ctx, st, pool, run.id)
		check(err)
		if n != run.want {
			t.Fatalf("replayed %d fills, expected %d", n, run.want)
		}
	}
	var wrong int
	check(db.QueryRow(ctx, `SELECT count(*) FROM candles.chart_stream_sources WHERE payload#>>'{close,source,kind}' IS DISTINCT FROM 'post_swap_spot' OR payload->>'seriesModelVersion' IS DISTINCT FROM 'qualified-mark-v3'`).Scan(&wrong))
	if wrong != 0 {
		t.Fatal("wrong stream model")
	}
	_, err = RecomputeRollups(ctx, st, 64)
	check(err)
	// Add a new source position after conversion, checking the live lookup
	// independently of the bulk replay join.
	f := replayFill(12)
	f.BlockTimestampSeconds = "1704072000"
	topics := []string{accounting.SwapTopic, "0x" + strings.Repeat("0", 24) + pool[2:], "0x" + strings.Repeat("0", 64)}
	data := make([]byte, 224)
	for i, v := range []int64{1, 2000012, 1000000, 100, 1234567890123, 1704072000, 112} {
		big.NewInt(v).FillBytes(data[32*i : 32*(i+1)])
	}
	tx, err := db.Begin(ctx)
	check(err)
	defer tx.Rollback(ctx)
	_, err = tx.Exec(ctx, `INSERT INTO indexer.indexer_raw_logs_v1 VALUES(125,$1,1,112,0,$2,$3,$4,$5)`, f.Position.TransactionHash, f.Position.BlockHash, f.ActualEmitter, topics, data)
	check(err)
	st, err = store.NewSeriesStore(ctx, db, "candles", SeriesAlgorithm)
	check(err)
	check(ApplySeriesTx(ctx, tx, st, f, 1, SeriesCheckpoint{Height: 112, Timestamp: 1704072000}))
	check(tx.Commit(ctx))
	bars, err := ReadSeries(ctx, st, pool, "1m", 1704067200, 1704072060, false)
	check(err)
	if len(bars) < 2 {
		t.Fatal("missing live bars")
	}
	last := bars[len(bars)-1]
	if last.Open != bars[len(bars)-2].Close || last.CloseSource.Mark == nil || last.CloseSource.Mark.Wad != "1234567890123" {
		t.Fatal("wrong live mark or carry")
	}
	_, err = RecomputeRollups(ctx, st, 64)
	check(err)
}
