package projectionstats

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"reflect"
	"sort"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
)

// TestCommittedRefreshUsesRealProjector exercises the production projector and
// the real holdings token row. The fixture deliberately uses a live PostgreSQL
// connection, so no stand-in tables or fake refresh callback can satisfy it.
func TestCommittedRefreshUsesRealProjector(t *testing.T) {
	withoutLock := runCommittedRefreshWithoutLock(t)
	for i := 0; i < 10; i++ {
		t.Run(fmt.Sprintf("run-%02d", i+1), func(t *testing.T) {
			runCommittedRefreshUsesRealProjector(t, withoutLock)
		})
	}
}

func runCommittedRefreshWithoutLock(t *testing.T) publicStatsFrame {
	t.Helper()
	f := newPublicFixture(t)
	f.ingestReal()
	f.advance(33963761, f.real.Blocks["33963761"].Hash)
	p := f.projector()
	now := time.Unix(f.real.Blocks["33963749"].Timestamp+60, 0)
	if _, err := p.RefreshOnce(f.ctx, now); err != nil {
		t.Fatal(err)
	}
	f.appendPendingBuy(time.Now().Unix(), 33963800)
	f.completeHolderFixture(33963801)
	if _, err := f.holdings.CatchUpCanonicalAt(f.ctx, f.real.Token, publicTestStream, "", 50); err != nil {
		t.Fatal(err)
	}
	if _, err := p.RefreshPoolOnceNotify(f.ctx, f.real.Pool, func(PoolRefreshResult) {}); err != nil {
		t.Fatal(err)
	}
	return f.frame(f.real.Pool).frame
}

func runCommittedRefreshUsesRealProjector(t *testing.T, withoutLock publicStatsFrame) {
	f := newPublicFixture(t)
	fills := f.ingestReal()
	f.advance(33963761, f.real.Blocks["33963761"].Hash)
	p := f.projector()
	now := time.Unix(f.real.Blocks["33963749"].Timestamp+60, 0)
	if _, err := p.RefreshOnce(f.ctx, now); err != nil {
		t.Fatal(err)
	}
	prior := f.frame(f.real.Pool).frame.Payload
	var cursor []byte
	if err := f.pg.QueryRow(f.ctx, "SELECT last_event FROM "+publicTestHolders+".tokens WHERE token=$1", f.real.Token).Scan(&cursor); err != nil {
		t.Fatal(err)
	}
	pending := f.appendPendingBuy(time.Now().Unix(), 33963800)
	f.completeHolderFixture(33963801)
	f.exec("UPDATE "+publicTestHolders+".tokens SET last_event=$2 WHERE token=$1", f.real.Token, cursor)

	lock, err := f.pg.Acquire(f.ctx)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = lock.Exec(f.ctx, "BEGIN"); err != nil {
		t.Fatal(err)
	}
	if _, err = lock.Exec(f.ctx, "SELECT token FROM stats_transfer_holdings.tokens WHERE token=$1 FOR UPDATE", f.real.Token); err != nil {
		t.Fatal(err)
	}
	defer lock.Release()
	releasedAt := make(chan time.Time, 1)
	go func() {
		time.Sleep(2 * time.Second)
		_, _ = lock.Exec(context.Background(), "ROLLBACK")
		releasedAt <- time.Now()
	}()

	probe, err := f.pg.Acquire(f.ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer probe.Release()
	_, err = probe.Exec(f.ctx, "SELECT token FROM stats_transfer_holdings.tokens WHERE token=$1 FOR UPDATE NOWAIT", f.real.Token)
	var pgErr *pgconn.PgError
	if !errors.As(err, &pgErr) || pgErr.Code != "55P03" {
		t.Fatalf("held token row was not locked, err=%v", err)
	}

	start := time.Now()
	var mu sync.Mutex
	var notified int
	var notifyAt, priceAt, statsAt, holderAt time.Time
	var commitTimes []time.Time
	var releaseAt time.Time
	ctx, cancel := context.WithTimeout(f.ctx, 5*time.Second)
	defer cancel()
	resultErr := CommittedRefreshRound(ctx, MarketChange{Pool: f.real.Pool, Token: f.real.Token}, func(context.Context) {
		mu.Lock()
		notified++
		if notifyAt.IsZero() {
			notifyAt = time.Now()
		}
		mu.Unlock()
	}, func(c context.Context) (bool, error) {
		batch, err := f.holdings.CatchUpCanonicalAt(c, f.real.Token, publicTestStream, "", 50)
		if err == nil {
			holderAt = time.Now()
		}
		return batch.More, err
	}, func(c context.Context, pool string, onCommit func(PoolRefreshResult)) (PoolRefreshResult, error) {
		return p.RefreshPoolOnceNotify(c, pool, func(result PoolRefreshResult) {
			committedAt := time.Now()
			mu.Lock()
			commitTimes = append(commitTimes, committedAt)
			if result.Priced && priceAt.IsZero() {
				priceAt = committedAt
			}
			if result.Appended && statsAt.IsZero() {
				statsAt = committedAt
			}
			mu.Unlock()
			onCommit(result)
		})
	})
	if resultErr != nil {
		t.Fatal(resultErr)
	}
	releaseAt = <-releasedAt
	if priceAt.IsZero() {
		t.Fatal("missing committed price frame")
	}
	if statsAt.IsZero() {
		t.Fatal("missing committed stats frame")
	}
	var seq int64
	var frame []byte
	if err := f.pg.QueryRow(f.ctx, "SELECT sequence,frame FROM api_stream.stream_projection WHERE topic=$1", "market.stats."+f.real.Pool).Scan(&seq, &frame); err != nil {
		t.Fatal(err)
	}
	if seq < 1 || len(frame) == 0 {
		t.Fatal("missing committed stats frame")
	}

	frames := f.statsFrames()
	if len(frames) < 3 {
		t.Fatalf("stats frames=%d, want baseline plus first and last trade frames", len(frames))
	}
	first := frames[len(frames)-2].Payload
	last := frames[len(frames)-1].Payload
	for i, frame := range frames {
		assertPriceAndValuationFields(t, frame.Payload, fmt.Sprintf("frame %d", i))
	}
	if valueOrNil(first.SpotPriceWad) != valueOrNil(withoutLock.Payload.SpotPriceWad) || valueOrNil(first.SpotPriceUsdlRaw) != valueOrNil(withoutLock.Payload.SpotPriceUsdlRaw) {
		t.Fatalf("first trade prices=%s/%s, want unlocked=%s/%s", valueOrNil(first.SpotPriceWad), valueOrNil(first.SpotPriceUsdlRaw), valueOrNil(withoutLock.Payload.SpotPriceWad), valueOrNil(withoutLock.Payload.SpotPriceUsdlRaw))
	}
	if valueOrNil(last.SpotPriceWad) != valueOrNil(withoutLock.Payload.SpotPriceWad) || valueOrNil(last.SpotPriceUsdlRaw) != valueOrNil(withoutLock.Payload.SpotPriceUsdlRaw) {
		t.Fatalf("last trade prices=%s/%s, want unlocked=%s/%s", valueOrNil(last.SpotPriceWad), valueOrNil(last.SpotPriceUsdlRaw), valueOrNil(withoutLock.Payload.SpotPriceWad), valueOrNil(withoutLock.Payload.SpotPriceUsdlRaw))
	}
	if first.Volume24hRaw != pending.USDLAmountRaw || first.TxCount24h != "1" {
		stored := f.frame(f.real.Pool)
		t.Fatalf("first trade aggregates volume=%s count=%s revision=%s source=%+v prior=%+v", first.Volume24hRaw, first.TxCount24h, stored.frame.Revision, first.SourceUpperPosition, prior)
	}
	assertCarriedHolderFieldsExceptCirculation(t, prior, first)
	wantFirstCirculating := new(big.Int)
	wantFirstCirculating.SetString(valueOrNil(prior.CirculatingSupplyRaw), 10)
	wantFirstCirculating.Add(wantFirstCirculating, big.NewInt(95000000))
	if valueOrNil(first.CirculatingSupplyRaw) != wantFirstCirculating.String() {
		t.Fatalf("first circulating supply=%s, want=%s", valueOrNil(first.CirculatingSupplyRaw), wantFirstCirculating)
	}
	if prior.HolderCount == nil {
		t.Fatal("baseline holder number missing")
	}
	wantHolderCount := new(big.Int)
	wantHolderCount.SetString(*prior.HolderCount, 10)
	wantHolderCount.Add(wantHolderCount, big.NewInt(1))
	if last.HolderCount == nil || *last.HolderCount != wantHolderCount.String() {
		t.Fatalf("last frame holder number=%s, want prior plus one from %s", valueOrNil(last.HolderCount), *prior.HolderCount)
	}
	assertStatsFrameEqualIgnoringWriteMetadata(t, withoutLock, frames[len(frames)-1])

	if len(commitTimes) == 0 || holderAt.IsZero() {
		t.Fatal("missing committed holder catch-up frame")
	}
	values := []int64{priceAt.Sub(start).Milliseconds(), notifyAt.Sub(start).Milliseconds(), statsAt.Sub(start).Milliseconds()}
	sort.Slice(values, func(i, j int) bool { return values[i] < values[j] })
	fmt.Printf("timing pool=%s fill=%s pending=%s commit-to-price-frame=%d commit-to-first-notify=%d commit-to-stats-frame=%d release-to-holder-number=%d ms\n", f.real.Pool, fills["sell"].SourceFillID, pending.SourceFillID, priceAt.Sub(start).Milliseconds(), notifyAt.Sub(start).Milliseconds(), statsAt.Sub(start).Milliseconds(), holderAt.Sub(releaseAt).Milliseconds())
	fmt.Printf("timing median=%d maximum=%d ms notifications=%d\n", values[1], values[2], notified)
}

func assertStatsFrameEqualIgnoringWriteMetadata(t *testing.T, want, got publicStatsFrame) {
	t.Helper()
	toMap := func(frame publicStatsFrame) map[string]any {
		raw, err := json.Marshal(frame)
		if err != nil {
			t.Fatal(err)
		}
		var out map[string]any
		if err := json.Unmarshal(raw, &out); err != nil {
			t.Fatal(err)
		}
		return out
	}
	wantMap, gotMap := toMap(want), toMap(got)
	for _, key := range []string{"eventId", "sequence", "revision", "occurredAt"} {
		delete(wantMap, key)
		delete(gotMap, key)
	}
	for _, m := range []map[string]any{wantMap, gotMap} {
		if watermark, ok := m["watermark"].(map[string]any); ok {
			delete(watermark, "observedAt")
			delete(watermark, "projectionRevision")
		}
		if payload, ok := m["payload"].(map[string]any); ok {
			delete(payload, "windowStart")
			delete(payload, "windowEnd")
			if watermark, ok := payload["watermark"].(map[string]any); ok {
				delete(watermark, "observedAt")
				delete(watermark, "projectionRevision")
			}
		}
	}
	if !reflect.DeepEqual(wantMap, gotMap) {
		t.Fatalf("locked final frame differs from no-lock frame: want=%v got=%v", wantMap, gotMap)
	}
}

func (f *publicFixture) completeHolderFixture(watermark int64) {
	f.t.Helper()
	creation := f.real.Transactions[0]
	f.exec("UPDATE "+publicTestHolders+".tokens SET expected_initial_supply=$2::numeric,creation_transaction_hash=$3 WHERE token=$1", f.real.Token, "1000000000000000", creation.Hash)
	f.exec(`INSERT INTO indexer.indexer_block_completeness(chain_id,stream_id,height,block_hash,raw_count,fetch_complete,required_decode_complete)
SELECT 125,$1,h,'fixture-'||h,0,true,true FROM generate_series($2::bigint,$3::bigint) h
ON CONFLICT (chain_id,stream_id,height) DO UPDATE SET fetch_complete=true,required_decode_complete=true`, publicTestStream, creation.BlockNumber, watermark)
}

func (f *publicFixture) statsFrames() []publicStatsFrame {
	f.t.Helper()
	rows, err := f.pg.Query(f.ctx, `SELECT o.frame FROM api_stream.stream_delivery_outbox o JOIN api_stream.stream_projection p USING(partition_id) WHERE p.topic=$1 ORDER BY o.sequence`, "market.stats."+f.real.Pool)
	if err != nil {
		f.t.Fatal(err)
	}
	defer rows.Close()
	var frames []publicStatsFrame
	for rows.Next() {
		var wire []byte
		if err := rows.Scan(&wire); err != nil {
			f.t.Fatal(err)
		}
		var frame publicStatsFrame
		if err := json.Unmarshal(wire, &frame); err != nil {
			f.t.Fatal(err)
		}
		frames = append(frames, frame)
	}
	if err := rows.Err(); err != nil {
		f.t.Fatal(err)
	}
	return frames
}

func assertHolderFieldsEqual(t *testing.T, want, got PublicPoolStats) {
	t.Helper()
	if valueOrNil(want.HolderCount) != valueOrNil(got.HolderCount) || valueOrNil(want.TotalSupplyRaw) != valueOrNil(got.TotalSupplyRaw) || valueOrNil(want.CirculatingSupplyRaw) != valueOrNil(got.CirculatingSupplyRaw) || valueOrNil(want.CirculationModel) != valueOrNil(got.CirculationModel) || int64OrNil(want.Top10HolderShareBps) != int64OrNil(got.Top10HolderShareBps) || int64OrNil(want.CreatorHoldingShareBps) != int64OrNil(got.CreatorHoldingShareBps) {
		t.Fatalf("holder fields differ: want=%+v got=%+v", want, got)
	}
}

func assertCarriedHolderFieldsExceptCirculation(t *testing.T, want, got PublicPoolStats) {
	t.Helper()
	if valueOrNil(want.HolderCount) != valueOrNil(got.HolderCount) || valueOrNil(want.TotalSupplyRaw) != valueOrNil(got.TotalSupplyRaw) || valueOrNil(want.CirculationModel) != valueOrNil(got.CirculationModel) || int64OrNil(want.Top10HolderShareBps) != int64OrNil(got.Top10HolderShareBps) || int64OrNil(want.CreatorHoldingShareBps) != int64OrNil(got.CreatorHoldingShareBps) {
		t.Fatalf("carried holder fields differ: want=%+v got=%+v", want, got)
	}
}

func assertPriceAndValuationFields(t *testing.T, doc PublicPoolStats, label string) {
	t.Helper()
	if doc.SpotPriceWad == nil || doc.SpotPriceUsdlRaw == nil || doc.TotalSupplyValuationUsdlRaw == nil || doc.CirculatingMarketCapUsdlRaw == nil {
		t.Fatalf("%s has incomplete price or valuation fields: %+v", label, doc)
	}
}

func int64OrNil(value *int64) string {
	if value == nil {
		return "<nil>"
	}
	return strconv.FormatInt(*value, 10)
}

func valueOrNil(value *string) string {
	if value == nil {
		return "<nil>"
	}
	return *value
}

func TestCommittedRefreshRoundRetryableHolderLock(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	attempts := 0
	err := CommittedRefreshRound(ctx, MarketChange{Pool: "pool", Token: "token"}, func(context.Context) {}, func(context.Context) (bool, error) {
		attempts++
		if attempts == 1 {
			time.Sleep(1500 * time.Millisecond)
		}
		return false, nil
	}, func(context.Context, string, func(PoolRefreshResult)) (PoolRefreshResult, error) {
		return PoolRefreshResult{}, nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if attempts != 1 {
		t.Fatalf("catch-up attempts=%d, want one attempt", attempts)
	}
}

func TestCarriedHolderFieldsAreAtomic(t *testing.T) {
	previous := PublicPoolStats{HolderCount: ptr("2"), TotalSupplyRaw: ptr("100"), CirculatingSupplyRaw: ptr("80"), CirculationModel: ptr(circulationModel), Top10HolderShareBps: ptrInt64(4000), CreatorHoldingShareBps: ptrInt64(1000)}
	doc := PublicPoolStats{SpotPriceWad: ptr("2000000000000000000")}
	if !carryHolderFields(&doc, previous) {
		t.Fatal("carryHolderFields returned false")
	}
	if *doc.HolderCount != "2" || *doc.TotalSupplyRaw != "100" || *doc.CirculatingSupplyRaw != "80" || *doc.CirculationModel != circulationModel || *doc.Top10HolderShareBps != 4000 || *doc.CreatorHoldingShareBps != 1000 || doc.CirculatingMarketCapUsdlRaw == nil || *doc.CirculatingMarketCapUsdlRaw != "160" {
		t.Fatalf("unexpected carried document: %+v", doc)
	}
	previous = PublicPoolStats{SpotPriceWad: ptr("1000000000000000000"), SpotPriceUsdlRaw: ptr("1"), TotalSupplyValuationUsdlRaw: ptr("100"), CirculatingMarketCapUsdlRaw: ptr("80"), SupplyValuationQuality: "verified", HolderCount: ptr("2"), TotalSupplyRaw: ptr("100"), CirculatingSupplyRaw: ptr("80"), CirculationModel: ptr(circulationModel), Top10HolderShareBps: ptrInt64(4000), CreatorHoldingShareBps: ptrInt64(1000)}
	if carryHolderFields(&PublicPoolStats{}, previous) {
		t.Fatal("carryHolderFields carried a document that lost price and valuations")
	}
}

func TestPendingBuyCarriesCirculatingSupplyFromTrade(t *testing.T) {
	f := newPublicFixture(t)
	f.ingestReal()
	f.advance(33963761, f.real.Blocks["33963761"].Hash)
	p := f.projector()
	now := time.Unix(f.real.Blocks["33963749"].Timestamp+60, 0)
	if _, err := p.RefreshOnce(f.ctx, now); err != nil {
		t.Fatal(err)
	}
	prior := f.frame(f.real.Pool).frame.Payload
	f.appendPendingBuy(time.Now().Unix(), 33963800)
	f.completeHolderFixture(33963801)
	if _, err := p.RefreshPoolOnce(f.ctx, f.real.Pool); err != nil {
		t.Fatal(err)
	}
	frames := f.statsFrames()
	if len(frames) < 2 {
		t.Fatalf("frames=%d, want baseline and pending buy", len(frames))
	}
	first := frames[len(frames)-1].Payload
	want := new(big.Int)
	want.SetString(valueOrNil(prior.CirculatingSupplyRaw), 10)
	want.Add(want, big.NewInt(95000000))
	if valueOrNil(first.CirculatingSupplyRaw) != want.String() {
		t.Fatalf("pending circulating supply=%s, want=%s", valueOrNil(first.CirculatingSupplyRaw), want)
	}
	price, ok := new(big.Int).SetString(valueOrNil(first.SpotPriceWad), 10)
	wantMarketCap := wadValue(want, price)
	if !ok || valueOrNil(first.CirculatingMarketCapUsdlRaw) != valueOrNil(wantMarketCap) {
		t.Fatalf("pending circulating market cap=%s, want=%s", valueOrNil(first.CirculatingMarketCapUsdlRaw), valueOrNil(wantMarketCap))
	}
}

func TestBoundedCirculatingSupplyRejectsOutOfRangeDeltas(t *testing.T) {
	for _, tc := range []struct {
		name, previous, total, delta string
	}{
		{name: "below zero", previous: "10", total: "100", delta: "-11"},
		{name: "above total", previous: "90", total: "100", delta: "11"},
		{name: "valid sell", previous: "90", total: "100", delta: "-10"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			previous, _ := new(big.Int).SetString(tc.previous, 10)
			total, _ := new(big.Int).SetString(tc.total, 10)
			delta, _ := new(big.Int).SetString(tc.delta, 10)
			got, ok := boundedCirculatingSupply(previous, total, delta)
			wantOK := tc.name == "valid sell"
			if ok != wantOK {
				t.Fatalf("ok=%v, want=%v", ok, wantOK)
			}
			if wantOK && got.String() != "80" {
				t.Fatalf("supply=%s, want=80", got)
			}
		})
	}
}

func ptrInt64(value int64) *int64 { return &value }

func TestCommittedRefreshRoundNonRetryableCatchupReturnsRefreshError(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	want := errors.New("permanent catch-up failure")
	refreshErr := errors.New("refresh failure")
	err := CommittedRefreshRound(ctx, MarketChange{Pool: "pool", Token: "token"}, func(context.Context) {}, func(context.Context) (bool, error) { return false, want }, func(context.Context, string, func(PoolRefreshResult)) (PoolRefreshResult, error) {
		return PoolRefreshResult{}, refreshErr
	})
	if !errors.Is(err, refreshErr) {
		t.Fatalf("err=%v, want refresh error", err)
	}
}

func TestCommittedRefreshRoundNonRetryableCatchupPendingJoinsErrors(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	want := errors.New("permanent catch-up failure")
	err := CommittedRefreshRound(ctx, MarketChange{Pool: "pool", Token: "token"}, func(context.Context) {}, func(context.Context) (bool, error) { return false, want }, func(context.Context, string, func(PoolRefreshResult)) (PoolRefreshResult, error) {
		return PoolRefreshResult{Pending: true}, nil
	})
	if !errors.Is(err, want) {
		t.Fatalf("err=%v, want catch-up error", err)
	}
}
