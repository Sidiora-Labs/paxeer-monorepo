package consumer

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/internaltest"
	"github.com/Sidiora-Technologies/KindleLaunch/core/trading-charts/internal/store"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/delivery"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/ethclient"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

func newTimingFixture(t *testing.T) (context.Context, *pgxpool.Pool, localChartChain, []accounting.FillV1, SourceVerifiedAccountingConfig) {
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	_ = cancel
	chain := localChartSource(t)
	pool := internaltest.OpenPool(t, internaltest.NewDatabase(t))
	productionMigrations(t, ctx, pool)
	write := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	stream, projection := "canonical", "market-v1"
	counts := map[int64]int{}
	for _, receipt := range append([]*types.Receipt{chain.creation}, chain.swaps...) {
		for _, log := range receipt.Logs {
			topics := make([]string, len(log.Topics))
			for i, topic := range log.Topics {
				topics[i] = topic.Hex()
			}
			encoded, err := json.Marshal(topics)
			if err != nil {
				t.Fatal(err)
			}
			write(`INSERT INTO indexer.indexer_raw_logs(chain_id,transaction_hash,log_index,height,transaction_index,block_hash,emitter,topics,data) VALUES(125,$1,$2,$3,$4,$5,$6,$7,$8)`, log.TxHash.Hex(), int64(log.Index), int64(log.BlockNumber), int64(log.TxIndex), log.BlockHash.Hex(), strings.ToLower(log.Address.Hex()), encoded, log.Data)
			counts[int64(log.BlockNumber)]++
		}
	}
	last := chain.swaps[1].BlockNumber.Int64()
	for height := int64(1); height <= last; height++ {
		write(`INSERT INTO indexer.indexer_block_completeness(chain_id,stream_id,height,block_hash,raw_count,fetch_complete,required_decode_complete) VALUES(125,$1,$2,$3,$4,true,true)`, stream, height, chain.headers[height].Hash, counts[height])
	}
	commit := func(id string, previous, height int64) {
		t.Helper()
		count := 0
		for current := previous + 1; current <= height; current++ {
			count += counts[current]
		}
		write(`INSERT INTO indexer.indexer_ingest_commits(chain_id,stream_id,batch_id,previous_height,last_complete_height,block_hash,record_count,outbox_count) VALUES(125,$1,$2,$3,$4,$5,$6,0)`, stream, id, previous, height, chain.headers[height].Hash, count)
	}
	creationHeight := chain.creation.BlockNumber.Int64()
	commit("activation", 0, creationHeight-1)
	commit("creation", creationHeight-1, creationHeight)
	commit("trades", creationHeight, last)
	write(`INSERT INTO indexer.indexer_ingest_watermarks(chain_id,stream_id,raw_complete_height,typed_complete_height) VALUES(125,$1,$2,$2)`, stream, last)
	write(`INSERT INTO indexer.indexer_ingest_leases(chain_id,stream_id,owner_instance,fence_token,expires_at) VALUES(125,$1,'local-chart',1,clock_timestamp()+interval '1 hour')`, stream)
	write(`INSERT INTO indexer.indexer_committed_heads(chain_id,stream_id,height,block_hash,integrity,source_id) VALUES(125,$1,$2::bigint,'0x'||lpad(to_hex($2::bigint),64,'0'),'healthy','primary')`, stream, last)
	created := chain.creation.Logs[0]
	write(`INSERT INTO indexer.indexer_canonical_creations(token,pool,creator,factory,optical,nft_id,height,block_hash,transaction_hash,transaction_index,log_index,block_timestamp,provenance,payload) VALUES($1,$2,$3,$4,$5,'1',$6,$7,$8,$9,$10,$11,'{}','{}')`, strings.ToLower(chain.token.Hex()), strings.ToLower(chain.pool.Hex()), strings.ToLower(chain.sender.Hex()), strings.ToLower(created.Address.Hex()), strings.ToLower(chain.token.Hex()), creationHeight, created.BlockHash.Hex(), created.TxHash.Hex(), int64(created.TxIndex), int64(created.Index), chain.headers[creationHeight].Time)
	indexerPartitions, err := delivery.NewPartitionStore(pool, "indexer")
	if err != nil {
		t.Fatal(err)
	}
	policy := delivery.Policy{Subjects: map[string]bool{accounting.MarketSubject: true}, EventTypes: map[string]bool{accounting.MarketSubject: true}}
	var fills []accounting.FillV1
	var wires [][]byte
	var publicationIDs []string
	var publications []accounting.PublicationV1
	for _, receipt := range chain.swaps {
		log := receipt.Logs[0]
		fill := accountingFixture()
		fill.Position = accounting.SourcePosition{ChainID: "125", Height: strconv.FormatUint(log.BlockNumber, 10), TransactionIndex: strconv.FormatUint(uint64(log.TxIndex), 10), LogIndex: strconv.FormatUint(uint64(log.Index), 10), TransactionHash: log.TxHash.Hex(), BlockHash: log.BlockHash.Hex()}
		fill.ActualEmitter = strings.ToLower(log.Address.Hex())
		fill.PoolAddress = strings.ToLower(chain.pool.Hex())
		fill.Token.Address = strings.ToLower(chain.token.Hex())
		fill.Settlement.Address = strings.ToLower(chain.settlement.Hex())
		fill.Attribution.TransactionSender = strings.ToLower(chain.sender.Hex())
		fill.TokenAmountRaw, fill.USDLAmountRaw, fill.PaidInputRaw, fill.FeeRaw = "2000000", "1000000", "1000000", "1000"
		fill.BlockTimestampSeconds = strconv.FormatInt(chain.headers[int64(log.BlockNumber)].Time, 10)
		fill.Provenance.DeploymentID = "local-chart"
		fill.Provenance.ReceiptSHA256 = receiptDigest(t, receipt)
		fill.Provenance.HeaderSHA256 = receiptDigest(t, chain.headers[int64(log.BlockNumber)])
		fill.SourceFillID = accounting.SourceFillIdentity(fill.Position, fill.Provenance.DeploymentID)
		if err = accounting.ValidateFillV1(fill); err != nil {
			t.Fatal(err)
		}
		digest, err := accounting.FillDigest(fill)
		if err != nil {
			t.Fatal(err)
		}
		body, err := json.Marshal(fill)
		if err != nil {
			t.Fatal(err)
		}
		write(`INSERT INTO indexer.indexer_accounting_fills(source_fill_id,source_fact_digest,chain_id,transaction_hash,log_index,pool_address,payload) VALUES($1,$2,125,$3,$4,$5,$6)`, fill.SourceFillID, string(digest), fill.Position.TransactionHash, int64(log.Index), fill.PoolAddress, body)
		tx, err := pool.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		position, err := indexerPartitions.AppendTx(ctx, tx, delivery.AppendInput{ProjectionVersion: projection, PartitionKind: "market", PartitionKey: "125:" + fill.PoolAddress, SourceEventID: fill.SourceFillID, EffectIdentity: accounting.EffectIdentity(fill.SourceFillID, "market", projection, "", "market", "125:"+fill.PoolAddress), PayloadDigest: digest, SourceOrder: fill.Position})
		if err != nil {
			_ = tx.Rollback(ctx)
			t.Fatal(err)
		}
		if err = tx.Commit(ctx); err != nil {
			t.Fatal(err)
		}
		publication, err := accounting.NewMarketPublication(fill, []accounting.PartitionPosition{position})
		if err != nil {
			t.Fatal(err)
		}
		payload, err := accounting.CanonicalPublicationV1(publication)
		if err != nil {
			t.Fatal(err)
		}
		write(`INSERT INTO indexer.indexer_ingest_outbox(chain_id,transaction_hash,log_index,event_kind,payload) VALUES(125,$1,$2,'accounting.market.v1',$3)`, fill.Position.TransactionHash, int64(log.Index), payload)
		envelope := delivery.Envelope{EventID: publication.PublicationID, EventType: accounting.MarketSubject, SchemaVersion: 1, ChainID: 125, SourceOrder: delivery.SourceOrder{Height: fill.Position.Height, TransactionIndex: fill.Position.TransactionIndex, LogIndex: fill.Position.LogIndex}, EmittedAt: time.Now().UTC(), TraceID: "local-chart", PayloadHash: delivery.Hash(payload), Payload: payload}
		wire, err := envelope.Encode(policy, accounting.MarketSubject)
		if err != nil {
			t.Fatal(err)
		}
		fills = append(fills, fill)
		wires = append(wires, wire)
		publicationIDs = append(publicationIDs, publication.PublicationID)
		publications = append(publications, publication)
	}
	exact, err := store.NewExact(pool, "candles")
	if err != nil {
		t.Fatal(err)
	}
	deliveries, err := delivery.NewStore(pool, "candles", policy)
	if err != nil {
		t.Fatal(err)
	}
	partitions, err := delivery.NewPartitionStore(pool, "candles")
	if err != nil {
		t.Fatal(err)
	}
	config := SourceVerifiedAccountingConfig{Pool: pool, Deliveries: deliveries, Partitions: partitions, Exact: exact, ConsumerID: "charts", Generation: "local", ProjectionVersion: projection, Owner: "local-chart", SourceStream: stream, SourcePartitionSchema: "indexer", RPC: chain.rpc, MaxReplayBlocks: 4, MaxReplayFills: 10, SeriesV2: true, StreamWriter: &delivery.StreamWriter{Schema: "api_stream"}}
	return ctx, pool, chain, fills, config
}

type timingProxy struct {
	mu                    sync.Mutex
	active, max, requests int
}

func (p *timingProxy) handler(target *httputil.ReverseProxy) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		r.Body = io.NopCloser(bytes.NewReader(b))
		p.mu.Lock()
		p.active++
		p.requests++
		if p.active > p.max {
			p.max = p.active
		}
		p.mu.Unlock()
		time.Sleep(100 * time.Millisecond)
		target.ServeHTTP(w, r)
		p.mu.Lock()
		p.active--
		p.mu.Unlock()
	})
}
func TestSourceFirstTradeTiming(t *testing.T) {
	for round := 0; round < timingRounds(); round++ {
		for _, warm := range []bool{false, true} {
			name := "cold"
			if warm {
				name = "warmed"
			}
			t.Run(strconv.Itoa(round+1)+"/"+name, func(t *testing.T) {
				ctx, pool, chain, fills, config := newTimingFixture(t)
				defer pool.Close()
				target := mustTimingURL(t, chain.url)
				st := &timingProxy{}
				server := httptest.NewServer(st.handler(httputil.NewSingleHostReverseProxy(target)))
				defer server.Close()
				rpc, err := ethclient.Dial(server.URL)
				if err != nil {
					t.Fatal(err)
				}
				config.RPC = rpc
				defer rpc.Close()
				c, err := NewSourceVerifiedAccountingConsumer(config)
				if err != nil {
					t.Fatal(err)
				}
				if warm {
					height := chain.swaps[0].BlockNumber.Int64()
					timestamp := chain.headers[height].Time
					q := pgx.Identifier{config.Exact.Schema}.Sanitize()
					if _, err = pool.Exec(ctx, fmt.Sprintf(`INSERT INTO %s.chart_series_clock(chain_id,pool,revision,watermark_height,watermark_timestamp,has_gaps) VALUES('125',$1,1,$2,$3,false)`, q), fills[0].PoolAddress, height, timestamp); err != nil {
						t.Fatal(err)
					}
					c.warmup.run(ctx)
				}
				st.mu.Lock()
				before := st.requests
				st.max = 0
				st.mu.Unlock()
				begin := time.Now()
				if _, err = c.config.Lease(ctx, fills[0]); err != nil {
					t.Fatal(err)
				}
				first := time.Since(begin)
				st.mu.Lock()
				mid := st.requests
				st.mu.Unlock()
				begin = time.Now()
				if _, err = c.config.Lease(ctx, fills[0]); err != nil {
					t.Fatal(err)
				}
				second := time.Since(begin)
				st.mu.Lock()
				requestsFirst, requestsSecond, max := mid-before, st.requests-mid, st.max
				st.mu.Unlock()
				t.Logf("round=%d warm=%t first_ms=%d second_ms=%d first_requests=%d second_requests=%d max=%d", round+1, warm, first.Milliseconds(), second.Milliseconds(), requestsFirst, requestsSecond, max)
			})
		}
	}
}

func timingRounds() int {
	if n, err := strconv.Atoi(os.Getenv("SOURCE_TIMING_ROUNDS")); err == nil && n > 0 {
		return n
	}
	return 1
}

func mustTimingURL(t *testing.T, raw string) *url.URL {
	u, e := url.Parse(raw)
	if e != nil {
		t.Fatal(e)
	}
	return u
}
