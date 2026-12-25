package app

import (
	"encoding/json"
	"math/big"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/api/internal/broker"
	"github.com/Sidiora-Technologies/KindleLaunch/core/api/internal/rest"
	"github.com/Sidiora-Technologies/KindleLaunch/core/api/internal/store"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/config/capabilities"
	interfaces "github.com/Sidiora-Technologies/KindleLaunch/shared/interfaces/v2"
	"github.com/ethereum/go-ethereum/common"
	"github.com/go-chi/chi/v5"
)

func TestUntradedPoolAuthorityPolicy(t *testing.T) {
	a, reader, head := newAuthorityReadinessState(t)
	commit := productionAuthorityHeads(t, a)
	commit(reader.header, "healthy")
	config := common.HexToAddress(a.config.Manifest.Roles["ProtocolConfig"].Address)
	for slot, value := range map[int64]int64{4: 10, 5: 300, 6: 30, 8: 199} {
		reader.state.SetState(config, common.BigToHash(big.NewInt(slot)), common.BigToHash(big.NewInt(value)))
	}
	if _, ok := a.poolFeePolicy().FeeBps(time.Now().Unix()); ok {
		t.Fatal("policy available before authority publication")
	}
	if err := a.refresh(t.Context()); err != nil {
		t.Fatal(err)
	}
	if a.lastEnvelope.CommittedHead != head {
		t.Fatal("fee policy differs from published head")
	}
	before := reader.reads.Load()
	policy := a.poolFeePolicy()
	for _, tc := range []struct {
		age  int64
		want int
	}{{0, 229}, {3599, 229}, {3600, 129}, {7201, 96}} {
		if got, ok := policy.FeeBps(a.lastEnvelope.Attestation.BlockTime.Unix() - tc.age); !ok || got != tc.want {
			t.Fatalf("age %d: fee %d available %t, want %d", tc.age, got, ok, tc.want)
		}
	}
	raw, err := json.Marshal(a.lastEnvelope)
	if err != nil {
		t.Fatal(err)
	}
	var wire map[string]json.RawMessage
	if err = json.Unmarshal(raw, &wire); err != nil {
		t.Fatal(err)
	}
	if len(wire) != 4 {
		t.Fatalf("authority fields: %v", wire)
	}
	if reader.reads.Load() != before {
		t.Fatal("pool fee calculation read the chain")
	}
	var unavailable *networkAuthority
	if _, ok := unavailable.poolFeePolicy().FeeBps(time.Now().Unix()); ok {
		t.Fatal("absent authority policy available")
	}
}

// TestPoolReadsDuringAuthorityOutage runs the real REST handlers over one
// untraded coin. The canonical source check is intentionally absent so only
// the fee policy can make the responses stale.
func TestPoolReadsDuringAuthorityOutage(t *testing.T) {
	a, reader, _ := newAuthorityReadinessState(t)
	commit := productionAuthorityHeads(t, a)
	commit(reader.header, "healthy")
	config := common.HexToAddress(a.config.Manifest.Roles["ProtocolConfig"].Address)
	for slot, value := range map[int64]int64{4: 10, 5: 300, 6: 30, 8: 199} {
		reader.state.SetState(config, common.BigToHash(big.NewInt(slot)), common.BigToHash(big.NewInt(value)))
	}
	a.origins = map[string]bool{webOrigin: true}
	now := time.Now()
	a.now = func() time.Time { return now }
	if err := a.refresh(t.Context()); err != nil {
		t.Fatal(err)
	}
	router := chi.NewRouter()
	admission, err := rest.NewAdmission(64, 64, 50*time.Millisecond)
	if err != nil {
		t.Fatal(err)
	}
	a.Register(router, admission)
	model, address := outagePool(t, a)
	if err = rest.RegisterProductionReads(router, rest.ProductionReadOptions{Model: model, Store: store.New(a.pool, nil), Admission: admission, PoolFeePolicy: a.poolFeePolicy}); err != nil {
		t.Fatal(err)
	}
	check := func(req *http.Request, status int, quality, code string) {
		t.Helper()
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		var body struct {
			Quality, Code string
			Data          struct {
				Pool  interfaces.Pool
				Items []interfaces.Pool
			}
		}
		if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		t.Logf("age=%v %s %d quality=%s code=%s", now.Sub(a.builtAt), req.URL.RequestURI(), w.Code, body.Quality, body.Code)
		if w.Code != status || body.Quality != quality || body.Code != code {
			t.Errorf("%s: want %d %q %q", req.URL.Path, status, quality, code)
			return
		}
		if quality != "" {
			coin := body.Data.Pool
			if req.URL.Path == "/v2/pools" {
				if len(body.Data.Items) != 1 {
					t.Fatalf("items: %v", body.Data.Items)
				}
				coin = body.Data.Items[0]
			}
			if coin.PoolAddress != address || coin.FeeBps != 229 {
				t.Errorf("unexpected coin %s fee %d", coin.PoolAddress, coin.FeeBps)
			}
		}
	}
	commit(reader.header, "quarantined")
	for _, tc := range []struct {
		age           time.Duration
		status        int
		quality, code string
	}{
		{20 * time.Second, 200, "partial", ""},
		{20*time.Second + time.Nanosecond, 200, "stale", ""},
		{5 * time.Minute, 200, "stale", ""},
		{15 * time.Minute, 200, "stale", ""},
		{15*time.Minute + time.Nanosecond, 503, "", "DEPENDENCY_UNAVAILABLE"},
	} {
		now = a.builtAt.Add(tc.age)
		if err := a.refresh(t.Context()); err == nil {
			t.Fatal("unhealthy head refreshed authority")
		}
		for _, path := range []string{"/v2/pools?sort=new", "/v2/pools/" + address} {
			check(httptest.NewRequest(http.MethodGet, path, nil), tc.status, tc.quality, tc.code)
		}
		if tc.age == 5*time.Minute {
			check(httptest.NewRequest(http.MethodGet, "/v2/network/authority", nil), 503, "", "DEPENDENCY_UNAVAILABLE")
			check(productionPreflightRequest(t, a, "create", capabilities.Creation, reader.header.Hash()), 409, "", "REVISION_CONFLICT")
			if _, err := a.pool.Exec(t.Context(), "UPDATE indexer.pools_read_v1 SET created_at=created_at+1"); err != nil {
				t.Fatal(err)
			}
			check(httptest.NewRequest(http.MethodGet, "/v2/pools?sort=new", nil), 200, "stale", "")
		}
	}
}

func outagePool(t *testing.T, a *networkAuthority) (*store.AccountingReadModel, string) {
	t.Helper()
	var examples struct {
		Endpoints map[string]struct {
			Successes []struct {
				Body struct {
					Data        struct{ Stats json.RawMessage }
					Watermark   json.RawMessage
					GeneratedAt string
				}
			}
		}
	}
	if err := json.Unmarshal(repoFile(t, "services/launchpad/api/internal/rest/testdata/contracts/v2/examples.json"), &examples); err != nil {
		t.Fatal(err)
	}
	example := examples.Endpoints["IF_STATS"].Successes[0].Body
	var stats struct{ PoolAddress string }
	if err := json.Unmarshal(example.Data.Stats, &stats); err != nil {
		t.Fatal(err)
	}
	address := stats.PoolAddress
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := a.pool.Exec(t.Context(), sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`CREATE SCHEMA IF NOT EXISTS stats;
 CREATE SCHEMA api_stream;
 CREATE TABLE stats.accounting_market_commits_v1(pool text,fill jsonb,sequence bigint,projection_version text);
 CREATE TABLE api_stream.stream_projection(topic text,sequence bigint,frame bytea);
 CREATE TABLE indexer.pools_read_v1(pool_address text,pool_id int,created_at bigint,home_chain int);
 CREATE VIEW indexer.pool_state_snapshots_v1 AS SELECT 1 pool_id,'1000'::text virtual_reserve,'0'::text real_reserve,'2000'::text token_reserve,1 block_number,0 log_index;
 `)
	exec("INSERT INTO indexer.pools_read_v1 VALUES($1,1,$2,125)", address, a.lastEnvelope.Attestation.BlockTime.Unix())
	exec(`INSERT INTO indexer.indexer_canonical_creations(token,pool,creator,factory,optical,nft_id,height,block_hash,transaction_hash,transaction_index,log_index,block_timestamp,provenance,payload)
 SELECT '0x'||repeat('1',40),pool_address,'0x'||repeat('2',40),'0x'||repeat('5',40),'0x'||repeat('6',40),1,1,'0x'||repeat('3',64),'0x'||repeat('4',64),0,0,created_at,'{}','{}' FROM indexer.pools_read_v1`)
	ranking, err := json.Marshal(map[string]any{"snapshotId": "11111111-1111-4111-8111-111111111111", "category": "new", "modelVersion": "fixture", "computedAt": example.GeneratedAt, "watermark": example.Watermark, "items": []any{map[string]any{"poolAddress": address, "category": "new", "rank": 1, "score": "100", "modelVersion": "fixture", "computedAt": example.GeneratedAt}}, "totalEligible": "1", "truncated": false, "replace": true})
	if err != nil {
		t.Fatal(err)
	}
	for topic, payload := range map[string]json.RawMessage{"market.stats." + address: example.Data.Stats, "market.rankings.new": ranking} {
		raw, err := json.Marshal(broker.Frame{EventID: "outage_1", Topic: topic, Sequence: "1", Revision: "1", OccurredAt: example.GeneratedAt, Watermark: example.Watermark, Payload: payload})
		if err != nil {
			t.Fatal(err)
		}
		exec("INSERT INTO api_stream.stream_projection VALUES($1,1,$2)", topic, raw)
	}
	model, err := store.NewAccountingReadModel(a.pool, store.AccountingReadConfig{ChartsSchema: "candles", StatsSchema: "stats", ChartsDeliverySchema: "charts_delivery", StatsDeliverySchema: "stats_delivery", StreamSchema: "api_stream", ProjectionVersion: "v1", ProjectionGeneration: "g1", ChartsConsumerID: "charts", StatsConsumerID: "stats", SourceStream: "chain125-canonical", SourcePartitionSchema: "indexer"})
	if err != nil {
		t.Fatal(err)
	}
	return model, address
}
