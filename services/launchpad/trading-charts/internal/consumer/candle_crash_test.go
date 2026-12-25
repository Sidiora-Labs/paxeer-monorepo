package consumer

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/engine"
	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/store"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery/natsdriver"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type candleCrashRound struct {
	Name           string
	Place          string
	SentAtKill     int
	Applied        int
	Acknowledged   int
	AfterRestart   int
	AttemptsBefore int
	AttemptsAfter  int
	InboxBefore    int
	InboxAfter     int
	Missing        int
}

type candleCrashGate struct {
	ctx            context.Context
	eventID, place string
	ready, release chan struct{}
	mu             sync.Mutex
	last           string
}

func (g *candleCrashGate) hold(eventID, place string) {
	if g == nil {
		return
	}
	g.mu.Lock()
	g.last = fmt.Sprintf("hook=%s event=%s", place, eventID)
	g.mu.Unlock()
	if g.place != place || (eventID != "" && g.eventID != eventID) {
		return
	}
	select {
	case <-g.ready: // A transaction retry must not close ready twice.
		return
	default:
		close(g.ready)
	}
	select {
	case <-g.release:
	case <-g.ctx.Done():
	}
}

func (g *candleCrashGate) lastSeen() string {
	g.mu.Lock()
	defer g.mu.Unlock()
	return g.last
}

func TestCandleCrashTenTimesKeepsTradesAndCandles(t *testing.T) {
	if os.Getenv("DELIVERY_TEST_DSN") == "" || os.Getenv("DELIVERY_TEST_SCHEMA") == "" {
		t.Skip("private candle PostgreSQL fixture required")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 14*time.Minute)
	defer cancel()
	setSynchronousCommit(t, ctx, "on")
	setWalWriterDelay(t, ctx, "10s")
	baseSuffix := strconv.FormatInt(time.Now().UnixNano(), 10)
	var baseline []string
	for run := 0; run < 2; run++ {
		state, rounds := runCandleCrashScenario(t, ctx, fmt.Sprintf("%s_run%d", baseSuffix, run), false, run == 0)
		t.Logf("candle payloads run=%d count=%d", run, len(state))
		if len(state) == 0 {
			t.Fatalf("candle payloads run=%d are empty", run)
		}
		if run == 0 {
			baseline = state
		} else if !sameCandlePayloads(baseline, state) {
			index, before, after := firstCandlePayloadDifference(baseline, state)
			t.Fatalf("successful crash run differs from baseline candle payloads at index=%d baseline=%s run=%s", index, before, after)
		}
		if run == 0 && len(rounds) != 10 {
			t.Fatalf("completed %d crash rounds, want 10", len(rounds))
		}
		for _, r := range rounds {
			t.Logf("round=%s place=%s sent_at_kill=%d applied_at_kill=%d acknowledged=%d after_restart=%d attempts_before_redelivery=%d attempts_after_redelivery=%d inbox_before=%d inbox_after=%d missing=%d", r.Name, r.Place, r.SentAtKill, r.Applied, r.Acknowledged, r.AfterRestart, r.AttemptsBefore, r.AttemptsAfter, r.InboxBefore, r.InboxAfter, r.Missing)
			if r.Missing > 0 {
				t.Fatalf("durable crash round %s missing=%d", r.Name, r.Missing)
			}
		}
	}
	setSynchronousCommit(t, ctx, "off")
	control, rounds := runCandleCrashScenario(t, ctx, baseSuffix+"_control", true, true)
	setSynchronousCommit(t, ctx, "on")
	if len(control) == len(baseline) && sameCandlePayloads(control, baseline) {
		t.Fatal("control did not expose an unflushed commit")
	}
	failed := false
	for _, r := range rounds {
		t.Logf("control round=%s place=%s sent_at_kill=%d applied_at_kill=%d acknowledged=%d after_restart=%d attempts_before_redelivery=%d attempts_after_redelivery=%d inbox_before=%d inbox_after=%d missing=%d", r.Name, r.Place, r.SentAtKill, r.Applied, r.Acknowledged, r.AfterRestart, r.AttemptsBefore, r.AttemptsAfter, r.InboxBefore, r.InboxAfter, r.Missing)
		if r.Missing > 0 {
			failed = true
		}
	}
	if !failed {
		t.Fatal("control did not lose a committed trade in any crash round")
	}
}

func runCandleCrashScenario(t *testing.T, parent context.Context, suffix string, control, crash bool) ([]string, []candleCrashRound) {
	t.Helper()
	ctx, pool, st, schema := openCrashFixture(t, parent, suffix)
	defer func() { pool.Close() }()
	defer func() {
		_, _ = pool.Exec(context.Background(), "DROP SCHEMA "+pgx.Identifier{schema}.Sanitize()+" CASCADE")
	}()
	broker := newFaultBroker(t)
	nc := broker.start()
	marketPub, marketReader := faultProvision(t, ctx, nc, accounting.MarketSubject, "crash-fills")
	_, candleReader := faultProvision(t, ctx, nc, "candle.updated.v2", "crash-candles")
	policy := delivery.Policy{Subjects: map[string]bool{accounting.MarketSubject: true, "candle.updated.v2": true}, EventTypes: map[string]bool{accounting.MarketSubject: true, "candle.updated.v2": true}}
	partitions, err := delivery.NewPartitionStore(pool, schema)
	if err != nil {
		t.Fatal(err)
	}
	events := provisionCrashEvents(t, ctx, pool, st, partitions, marketPub, policy)
	var applied atomic.Int64
	var crashGate *candleCrashGate
	newConsumer := func(p *pgxpool.Pool, exact *store.ExactStore) (*AccountingConsumer, *delivery.PartitionStore) {
		deliveries, e := delivery.NewStore(p, schema, policy)
		if e != nil {
			t.Fatal(e)
		}
		ps, e := delivery.NewPartitionStore(p, schema)
		if e != nil {
			t.Fatal(e)
		}
		c, e := NewAccountingConsumer(AccountingConfig{
			Deliveries: deliveries, Partitions: ps, Exact: exact, ConsumerID: "charts", Generation: "live", ProjectionVersion: "market-v1",
			Lease: func(ctx context.Context, fill accounting.FillV1) (delivery.PartitionLease, error) {
				return ps.Acquire(ctx, delivery.ConsumerKey{ConsumerID: "charts", ProjectionGeneration: "live", PartitionKind: "market", PartitionKey: "125:" + fill.PoolAddress}, "crash-owner", 5*time.Minute)
			},
			Authorize: func(context.Context, pgx.Tx, accounting.FillV1) error { return nil },
			// The production source authority derives this from the canonical chain
			// watermark and block header. Fixture publications carry the same
			// height and timestamp, so this callback stands in for that read.
			SeriesCheckpoint: func(_ context.Context, _ pgx.Tx, publication accounting.PublicationV1) (engine.SeriesCheckpoint, error) {
				crashGate.hold(publication.PublicationID, "before_commit")
				if publication.Fill == nil {
					return engine.SeriesCheckpoint{}, errors.New("missing fixture fill")
				}
				height, err := strconv.ParseUint(publication.Fill.Position.Height, 10, 64)
				if err != nil {
					return engine.SeriesCheckpoint{}, err
				}
				timestamp, err := strconv.ParseInt(publication.Fill.BlockTimestampSeconds, 10, 64)
				if err != nil {
					return engine.SeriesCheckpoint{}, err
				}
				return engine.SeriesCheckpoint{Height: height, Timestamp: timestamp}, nil
			},
			DurableAck: !control,
			AfterCommit: func() {
				applied.Add(1)
				crashGate.hold("", "after_commit")
			},
		})
		if e != nil {
			t.Fatal(e)
		}
		return c, ps
	}

	consumer, _ := newConsumer(pool, st)
	rounds := make([]candleCrashRound, 0, 10)
	processed := make(map[string]bool, len(events))
	indexes := make(map[string]int, len(events))
	for i := range events {
		indexes[events[i].EventID] = i
	}
	var pending []*natsdriver.Message
	for len(processed) < len(events) {
		msg := faultFetch(t, ctx, marketReader)
		msg = append(msg, pending...)
		pending = nil
		sort.Slice(msg, func(i, j int) bool { return msg[i].Sequence < msg[j].Sequence })
		for _, one := range msg {
			index, ok := indexes[one.EventID]
			if !ok {
				t.Fatalf("unknown fill event %s", one.EventID)
			}
			// A pull can contain successors before JetStream redelivers
			// the interrupted fill. Only arm a gate for the next fill:
			// a sequence gap returns before either commit hook runs.
			if index > len(processed) {
				pending = append(pending, one)
				continue
			}
			shouldCrash := crash && !processed[one.EventID] && len(rounds) < 10 && index == (len(events)/10)*(len(rounds)+1)-1
			if shouldCrash {
				preCommit := !control && len(rounds) < 5
				r := candleCrashRound{Name: strconv.Itoa(len(rounds) + 1), SentAtKill: index + 1}
				if preCommit {
					r.Place = "before_commit"
				} else {
					r.Place = "after_commit"
				}
				roundCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
				crashGate = &candleCrashGate{ctx: roundCtx, eventID: one.EventID, place: r.Place,
					ready: make(chan struct{}), release: make(chan struct{}), last: "starting Consume"}
				done := make(chan error, 1)
				go func() { done <- consumer.Consume(roundCtx, one) }()
				var err error
				func() {
					defer cancel() // Also releases hold if stopping PostgreSQL fails.
					fail := func(wait string, cause error) {
						t.Helper()
						t.Fatalf("round=%s place=%s fill=%d %s: %v; last seen %s applied=%d", r.Name, r.Place, r.SentAtKill, wait, cause, crashGate.lastSeen(), applied.Load())
					}
					select {
					case <-crashGate.ready:
					case early := <-done:
						fail("Consume returned before ready", early)
					case <-roundCtx.Done():
						fail("waiting for ready", roundCtx.Err())
					}
					r.Applied = int(applied.Load())
					r.Acknowledged = len(processed)
					killCrashDatabase(t, roundCtx, fail)
					close(crashGate.release)
					select {
					case err = <-done:
						if roundCtx.Err() != nil {
							fail("waiting for release", roundCtx.Err())
						}
					case <-roundCtx.Done():
						fail("waiting for Consume after release", roundCtx.Err())
					}
				}()
				crashGate = nil
				if err == nil && !control {
					t.Fatal("durable consumer acknowledged during crash")
				}
				pool.Close()
				startCrashDatabase(t)
				pool = reconnectCrashPool(t, ctx)
				var storeErr error
				st, storeErr = store.NewExact(pool, schema)
				if storeErr != nil {
					t.Fatal(storeErr)
				}
				consumer, _ = newConsumer(pool, st)
				r.AfterRestart = int(applied.Load())
				if err := pool.QueryRow(ctx, "SELECT COALESCE((SELECT attempt_count FROM "+st.Schema+".chart_delivery_attempts WHERE consumer_id='charts' AND generation='live' AND publication_id=$1), 0)", one.EventID).Scan(&r.AttemptsBefore); err != nil {
					t.Fatal(err)
				}
				if err := pool.QueryRow(ctx, "SELECT count(*) FROM "+st.Schema+".chart_inbox").Scan(&r.InboxBefore); err != nil {
					t.Fatal(err)
				}
				rounds = append(rounds, r)
				if control {
					// ConsumeOrdered ACKs after the callback even when async WAL loses
					// the committed row. There is no broker redelivery to wait for.
					stored := &rounds[len(rounds)-1]
					stored.AttemptsAfter = stored.AttemptsBefore
					stored.InboxAfter = stored.InboxBefore
					stored.Missing = stored.SentAtKill - stored.InboxAfter
					return candlePayloads(t, ctx, pool, st), rounds
				}
				break
			}
			if e := consumer.Consume(ctx, one); errors.Is(e, delivery.ErrSequenceAhead) {
				pending = append(pending, one)
				continue
			} else if e != nil {
				if control {
					t.Logf("control redelivery did not recover %s: %v", one.EventID, e)
					if ackErr := one.Ack(ctx); ackErr != nil {
						t.Fatal(ackErr)
					}
					r := &rounds[len(rounds)-1]
					if queryErr := pool.QueryRow(ctx, "SELECT COALESCE((SELECT attempt_count FROM "+st.Schema+".chart_delivery_attempts WHERE consumer_id='charts' AND generation='live' AND publication_id=$1), 0)", one.EventID).Scan(&r.AttemptsAfter); queryErr != nil {
						t.Fatal(queryErr)
					}
					if queryErr := pool.QueryRow(ctx, "SELECT count(*) FROM "+st.Schema+".chart_inbox").Scan(&r.InboxAfter); queryErr != nil {
						t.Fatal(queryErr)
					}
					r.Missing = r.SentAtKill - r.InboxAfter
					return candlePayloads(t, ctx, pool, st), rounds
				}
				t.Fatal(e)
			}
			processed[one.EventID] = true
			if len(rounds) > 0 {
				r := &rounds[len(rounds)-1]
				if r.AttemptsAfter == 0 && one.EventID == events[r.SentAtKill-1].EventID {
					if err := pool.QueryRow(ctx, "SELECT COALESCE((SELECT attempt_count FROM "+st.Schema+".chart_delivery_attempts WHERE consumer_id='charts' AND generation='live' AND publication_id=$1), 0)", one.EventID).Scan(&r.AttemptsAfter); err != nil {
						t.Fatal(err)
					}
					if err := pool.QueryRow(ctx, "SELECT count(*) FROM "+st.Schema+".chart_inbox").Scan(&r.InboxAfter); err != nil {
						t.Fatal(err)
					}
					r.Missing = r.SentAtKill - r.InboxAfter
				}
			}
		}
	}

	// The real outbox relay drains every immutable snapshot after the final restart.
	publisher, e := natsdriver.NewPublisher(nc, "CHART_FAULTS")
	if e != nil {
		t.Fatal(e)
	}
	for {
		published, relayErr := st.PublishNextCommitted(ctx, publisher, "candle.updated.v2")
		if relayErr != nil {
			t.Fatal(relayErr)
		}
		if !published {
			break
		}
	}
	drainCandleMessages(t, ctx, candleReader)
	var inbox int
	if err = pool.QueryRow(ctx, "SELECT count(*) FROM "+st.Schema+".chart_inbox").Scan(&inbox); err != nil {
		t.Fatal(err)
	}
	if inbox != len(events) && !control {
		t.Fatalf("inbox=%d want=%d", inbox, len(events))
	}
	if control && inbox < len(events) && len(rounds) > 0 && rounds[0].InboxAfter == 0 {
		rounds[0].InboxAfter = inbox
		rounds[0].Missing = rounds[0].SentAtKill - inbox
	}
	var unresolved int
	if err = pool.QueryRow(ctx, "SELECT count(*) FROM "+st.Schema+".chart_delivery_attempts WHERE NOT resolved").Scan(&unresolved); err != nil {
		t.Fatal(err)
	}
	if unresolved != 0 && !control {
		t.Fatalf("unresolved attempts=%d", unresolved)
	}
	for _, r := range rounds {
		if r.AttemptsBefore == 0 && !control {
			t.Fatalf("killed trade %s has no recorded attempts", r.Name)
		}
	}
	return candlePayloads(t, ctx, pool, st), rounds
}

func provisionCrashEvents(t *testing.T, ctx context.Context, pool *pgxpool.Pool, st *store.ExactStore, ps *delivery.PartitionStore, pub *natsdriver.Publisher, policy delivery.Policy) []delivery.Envelope {
	t.Helper()
	leases := make(map[string]delivery.PartitionLease)
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(ctx)
	var events []delivery.Envelope
	for i := 0; i < 300; i++ {
		fill := faultFill(i)
		fill.PoolAddress = fmt.Sprintf("0x%040x", i%5+1)
		fill.Position.Height = strconv.Itoa(100 + i)
		fill.SourceFillID = accounting.SourceFillIdentity(fill.Position, fill.Provenance.DeploymentID)
		key := "125:" + fill.PoolAddress
		lease, ok := leases[key]
		if !ok {
			lease, err = ps.Acquire(ctx, delivery.ConsumerKey{ConsumerID: "charts", ProjectionGeneration: "live", PartitionKind: "market", PartitionKey: key}, "crash-owner", 5*time.Minute)
			if err != nil {
				t.Fatal(err)
			}
			if err = ps.BootstrapTx(ctx, tx, delivery.BootstrapInput{Lease: lease, CheckpointDigest: accounting.Digest(delivery.Hash([]byte(key))), NextSequence: "1"}, func(context.Context, pgx.Tx, delivery.BootstrapInput) error { return nil }); err != nil {
				t.Fatal(err)
			}
			leases[key] = lease
		}
		digest, err := accounting.FillDigest(fill)
		if err != nil {
			t.Fatal(err)
		}
		pos, err := ps.AppendTx(ctx, tx, delivery.AppendInput{ProjectionVersion: "market-v1", PartitionKind: "market", PartitionKey: key, SourceEventID: fill.SourceFillID, SourceOrder: fill.Position, PayloadDigest: digest, EffectIdentity: accounting.EffectIdentity(fill.SourceFillID, "market", "market-v1", "", "market", key)})
		if err != nil {
			t.Fatal(err)
		}
		publication, err := accounting.NewMarketPublication(fill, []accounting.PartitionPosition{pos})
		if err != nil {
			t.Fatal(err)
		}
		payload, err := json.Marshal(publication)
		if err != nil {
			t.Fatal(err)
		}
		envelope := delivery.Envelope{EventID: publication.PublicationID, EventType: accounting.MarketSubject, SchemaVersion: 1, ChainID: 125, SourceOrder: delivery.SourceOrder{Height: fill.Position.Height, TransactionIndex: fill.Position.TransactionIndex, LogIndex: fill.Position.LogIndex}, EmittedAt: time.Now().UTC(), TraceID: "candle-crash", PayloadHash: delivery.Hash(payload), Payload: payload}
		wire, err := envelope.Encode(policy, accounting.MarketSubject)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = pub.Publish(ctx, accounting.MarketSubject, envelope.EventID, wire); err != nil {
			t.Fatal(err)
		}
		events = append(events, envelope)
	}
	if err = tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	return events
}

func openCrashFixture(t *testing.T, ctx context.Context, suffix string) (context.Context, *pgxpool.Pool, *store.ExactStore, string) {
	t.Helper()
	prefix := os.Getenv("DELIVERY_TEST_SCHEMA")
	cfg, err := pgxpool.ParseConfig(os.Getenv("DELIVERY_TEST_DSN"))
	if err != nil {
		t.Fatal(err)
	}
	pool, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	schema := prefix + "_crash_" + suffix
	for _, ddl := range []func(string) (string, error){store.ExactSchemaDDL, store.SeriesSchemaDDL, store.RebuildSchemaDDL, delivery.SchemaDDL, delivery.PartitionSchemaDDL} {
		sql, e := ddl(schema)
		if e != nil {
			t.Fatal(e)
		}
		if _, e = pool.Exec(ctx, sql); e != nil {
			t.Fatal(e)
		}
	}
	st, err := store.NewExact(pool, schema)
	if err != nil {
		t.Fatal(err)
	}
	return ctx, pool, st, schema
}

func candlePayloads(t *testing.T, ctx context.Context, pool *pgxpool.Pool, st *store.ExactStore) []string {
	t.Helper()
	rows, err := pool.Query(ctx, "SELECT payload::text FROM "+st.Schema+".chart_outbox ORDER BY id")
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var p string
		if err := rows.Scan(&p); err != nil {
			t.Fatal(err)
		}
		out = append(out, p)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return out
}

func sameCandlePayloads(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

func firstCandlePayloadDifference(a, b []string) (int, string, string) {
	limit := len(a)
	if len(b) > limit {
		limit = len(b)
	}
	for i := 0; i < limit; i++ {
		left, right := "<missing>", "<missing>"
		if i < len(a) {
			left = a[i]
		}
		if i < len(b) {
			right = b[i]
		}
		if left != right {
			return i, left, right
		}
	}
	return -1, "", ""
}

func setWalWriterDelay(t *testing.T, ctx context.Context, delay string) {
	setSystemSetting(t, ctx, "wal_writer_delay", delay)
	got, err := queryRig(t, ctx, "SHOW wal_writer_delay")
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("wal_writer_delay=%s synchronous_commit=%s", got, currentSetting(t, ctx, "synchronous_commit"))
}
func setSynchronousCommit(t *testing.T, ctx context.Context, value string) {
	setSystemSetting(t, ctx, "synchronous_commit", value)
}
func setSystemSetting(t *testing.T, ctx context.Context, name, value string) {
	if err := execRig(t, ctx, "ALTER SYSTEM SET "+name+" = '"+value+"'"); err != nil {
		t.Fatal(err)
	}
	if err := execRig(t, ctx, "SELECT pg_reload_conf()"); err != nil {
		t.Fatal(err)
	}
}

func execRig(t *testing.T, ctx context.Context, sql string) error {
	cfg, err := pgxpool.ParseConfig(os.Getenv("DELIVERY_TEST_DSN"))
	if err != nil {
		return err
	}
	p, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		return err
	}
	defer p.Close()
	_, err = p.Exec(ctx, sql)
	return err
}
func currentSetting(t *testing.T, ctx context.Context, name string) string {
	s, err := queryRig(t, ctx, "SHOW "+name)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

func drainCandleMessages(t *testing.T, ctx context.Context, reader *natsdriver.Consumer) {
	t.Helper()
	for {
		messages := faultFetch(t, ctx, reader)
		for _, message := range messages {
			if err := message.Ack(ctx); err != nil {
				t.Fatal(err)
			}
		}
		if len(messages) == 0 {
			return
		}
		return
	}
}
func queryRig(t *testing.T, ctx context.Context, sql string) (string, error) {
	cfg, err := pgxpool.ParseConfig(os.Getenv("DELIVERY_TEST_DSN"))
	if err != nil {
		t.Fatal(err)
	}
	p, err := pgxpool.NewWithConfig(ctx, cfg)
	if err != nil {
		t.Fatal(err)
	}
	defer p.Close()
	var value string
	err = p.QueryRow(ctx, sql).Scan(&value)
	return value, err
}
func killCrashDatabase(t *testing.T, ctx context.Context, fail func(string, error)) {
	t.Helper()
	out := filepath.Join(os.Getenv("LPW_OUT"), "rig", "pg")
	if output, err := exec.CommandContext(ctx, "/usr/lib/postgresql/18/bin/pg_ctl", "-D", out, "stop", "-m", "immediate").CombinedOutput(); err != nil {
		fail("stopping PostgreSQL", fmt.Errorf("%w: %s", err, output))
	}
}
func startCrashDatabase(t *testing.T) {
	if err := exec.Command(filepath.Join(os.Getenv("LPW_OUT"), "rig", "start.sh")).Run(); err != nil {
		t.Fatal(err)
	}
}
func reconnectCrashPool(t *testing.T, ctx context.Context) *pgxpool.Pool {
	cfg, err := pgxpool.ParseConfig(os.Getenv("DELIVERY_TEST_DSN"))
	if err != nil {
		t.Fatal(err)
	}
	for deadline := time.Now().Add(20 * time.Second); time.Now().Before(deadline); {
		p, e := pgxpool.NewWithConfig(ctx, cfg)
		if e == nil && p.Ping(ctx) == nil {
			return p
		}
		if p != nil {
			p.Close()
		}
		time.Sleep(100 * time.Millisecond)
	}
	t.Fatal("database did not restart")
	return nil
}
