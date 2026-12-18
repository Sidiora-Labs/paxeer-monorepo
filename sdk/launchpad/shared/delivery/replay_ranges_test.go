package delivery

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/internal/testpostgres"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func rangeFixture(t *testing.T) *pgxpool.Pool {
	t.Helper()
	requireDeliveryEnv(t, "DELIVERY_TEST_DSN")
	cfg, err := testpostgres.ParseConfig(os.Getenv("DELIVERY_TEST_DSN"))
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	admin, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(admin.Close)
	name := fmt.Sprintf("replay_range_%d", time.Now().UnixNano())
	id := pgx.Identifier{name}.Sanitize()
	if _, err = admin.Exec(ctx, "CREATE DATABASE "+id); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if _, err := admin.Exec(ctx, "DROP DATABASE "+id+" WITH (FORCE)"); err != nil {
			t.Error(err)
		}
	})
	cfg = cfg.Copy()
	cfg.ConnConfig.Database = name
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	return pool
}

func rangeMigration(t *testing.T, pool *pgxpool.Pool, name string) {
	t.Helper()
	_, file, _, _ := runtime.Caller(0)
	b, err := os.ReadFile(filepath.Join(filepath.Dir(file), "../../../../migrations", name+".sql"))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = pool.Exec(context.Background(), string(b)); err != nil {
		t.Fatal(err)
	}
}

func TestReplayCompleteRanges(t *testing.T) {
	ctx := context.Background()
	pool := rangeFixture(t)
	exec := func(q string) {
		t.Helper()
		if _, err := pool.Exec(ctx, q); err != nil {
			t.Fatal(err)
		}
	}
	exec("CREATE SCHEMA indexer")
	rangeMigration(t, pool, "60000")
	exec(`CREATE VIEW indexer.indexer_block_completeness_v1 AS SELECT * FROM indexer.indexer_block_completeness;
 CREATE VIEW indexer.indexer_ingest_watermarks_v1 AS SELECT * FROM indexer.indexer_ingest_watermarks;
 INSERT INTO indexer.indexer_ingest_watermarks VALUES(125,'main',5,5);
 CREATE TABLE indexer.delivery_rebuilds AS SELECT 'a'::text consumer_id,'g'::text generation,'verified'::text status,6::bigint next_height,0::bigint raw_count,1::bigint revision;
 CREATE TABLE indexer.delivery_consumer_watermarks AS SELECT 'a'::text consumer_id,'g'::text generation,''::text partition_kind,''::text partition_key,'{"height":"0","transaction_index":"0","log_index":"0"}'::jsonb source_order,'stream'::text broker_stream,1::bigint broker_sequence`)
	s := &Store{pool: pool, schema: "indexer"}
	r := &ReplayEngine{archive: &Archive{store: s, stream: "main"}, consumer: "a", generation: "g"}
	check := func(want int64) {
		t.Helper()
		status, err := r.Status(ctx, 5)
		if err != nil || status.Gap != (want < 5) || status.Ready != (want == 5) {
			t.Fatalf("status %+v: %v, expected prefix %d", status, err, want)
		}
		consumer, err := s.ConsumerReplayStatus(ctx, ConsumerKey{ConsumerID: "a", ProjectionGeneration: "g"}, "main", 5)
		if err != nil || consumer.ManifestHeight != want || consumer.Gap != status.Gap || consumer.Ready != status.Ready {
			t.Fatalf("consumer %+v: %v, expected prefix %d", consumer, err, want)
		}
	}
	check(-1)
	exec(`INSERT INTO indexer.indexer_block_completeness SELECT 125,'main',i,'hash',0,true,i<>2 FROM generate_series(0,5)i WHERE i<>3`)
	check(1)
	rangeMigration(t, pool, "60012")
	rangeMigration(t, pool, "60013")
	check(1)
	exec("UPDATE indexer.indexer_block_completeness SET required_decode_complete=true WHERE height=2")
	check(2)
	exec("INSERT INTO indexer.indexer_block_completeness VALUES(125,'main',3,'hash',0,true,true)")
	check(5)
	exec("UPDATE indexer.indexer_block_completeness SET fetch_complete=false WHERE height=1")
	check(0)
	exec("DELETE FROM indexer.indexer_block_completeness WHERE height=0")
	check(-1)
	if status, err := r.Status(ctx, 3); err != nil || status.Gap || !status.Ready {
		t.Fatalf("bounded interval %+v %v", status, err)
	}
	exec("TRUNCATE indexer.indexer_block_completeness")
	check(-1)
}

func TestFoldVerifiedHistory(t *testing.T) {
	ctx := context.Background()
	pool := rangeFixture(t)
	exec := func(q string) {
		t.Helper()
		if _, err := pool.Exec(ctx, q); err != nil {
			t.Fatal(err)
		}
	}
	exec("CREATE SCHEMA indexer")
	for _, m := range []string{"60000", "60001", "60006", "60012", "60013", "60019"} {
		rangeMigration(t, pool, m)
	}
	exec(`INSERT INTO indexer.indexer_ingest_watermarks VALUES(125,'main',5,5);
 INSERT INTO indexer.indexer_block_completeness SELECT 125,'main',i,'0x'||repeat(md5(i::text),2),0,true,true FROM generate_series(1,5)i;
 INSERT INTO indexer.indexer_committed_heads SELECT 125,'main',height,block_hash,'healthy','node' FROM indexer.indexer_block_completeness;
 INSERT INTO indexer.indexer_ingest_commits SELECT 125,'main',height::text,height-1,height,block_hash,0,0 FROM indexer.indexer_block_completeness;
 INSERT INTO indexer.indexer_replay_authorizations VALUES('a','owner',repeat('b',64),'retention','main','g','r',1,5,1,now()+interval '1 hour');
 CREATE TABLE public.before_blocks AS SELECT * FROM indexer.indexer_block_completeness_v1;
 CREATE TABLE public.before_commits AS SELECT * FROM indexer.indexer_ingest_commits_v1;
 CREATE TABLE public.before_heads AS SELECT * FROM indexer.indexer_committed_heads_v2;`)
	const fold = "SELECT indexer.fold_history('a','owner','main',1,3)"
	var n int
	if err := pool.QueryRow(ctx, fold).Scan(&n); err != nil || n != 0 {
		t.Fatalf("disabled fold %d %v", n, err)
	}
	const enable = "SET LOCAL indexer.retention_keep_blocks='2';"
	if _, err := pool.Exec(ctx, enable+fold); err == nil {
		t.Fatal("accepted missing archive")
	}
	exec(`INSERT INTO indexer.indexer_archive_segments VALUES('a',125,'main',1,5,'{}','hash','key')`)
	if _, err := pool.Exec(ctx, enable+"SELECT indexer.fold_history('a','owner','main',1,4)"); err == nil {
		t.Fatal("folded recent blocks")
	}
	exec(enable + fold)
	var complete bool
	if err := pool.QueryRow(ctx, "SELECT heights @> int8range(1,6) FROM indexer.indexer_complete_heights_v1 WHERE chain_id=125 AND stream_id='main'").Scan(&complete); err != nil || !complete {
		t.Fatalf("lost statistics coverage after fold: %v", err)
	}
	exec(`INSERT INTO indexer.indexer_block_completeness
 SELECT * FROM public.before_blocks WHERE height=2 ON CONFLICT DO NOTHING`)
	if _, err := pool.Exec(ctx, `INSERT INTO indexer.indexer_block_completeness
 VALUES(125,'main',2,'conflict',0,true,true) ON CONFLICT DO NOTHING`); err == nil {
		t.Fatal("accepted a different archived block")
	}
	if _, err := pool.Exec(ctx, `INSERT INTO indexer.indexer_ingest_commits
 VALUES(125,'main','2',5,6,'hash',0,0)`); err == nil {
		t.Fatal("reused an archived batch id")
	}
	for table, fixture := range map[string]string{"block_completeness_v1": "blocks", "ingest_commits_v1": "commits", "committed_heads_v2": "heads"} {
		query := "SELECT * FROM indexer.indexer_" + table
		before := "SELECT * FROM public.before_" + fixture
		if err := pool.QueryRow(ctx, "SELECT count(*) FROM (("+query+" EXCEPT ALL "+before+") UNION ALL ("+before+" EXCEPT ALL "+query+")) d").Scan(&n); err != nil || n != 0 {
			t.Fatalf("%s mismatches %d %v", table, n, err)
		}
	}
	for _, table := range []string{"block_completeness", "ingest_commits", "committed_heads"} {
		if err := pool.QueryRow(ctx, "SELECT count(*) FROM indexer.indexer_"+table).Scan(&n); err != nil || n != 2 {
			t.Fatalf("%s retained %d %v", table, n, err)
		}
	}
	s := &Store{pool: pool}
	if through, err := s.completeThrough(ctx, "main", 1, 5, true); err != nil || through != 5 {
		t.Fatalf("lost prefix %d %v", through, err)
	}
}
