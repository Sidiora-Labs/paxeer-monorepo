package l18

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/db/production/coordinatortest"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/jackc/pgx/v5/pgxpool"
)

// bootNode answers the node reads the creator makes while it is constructed:
// the chain id, block headers and the deployed runtime of the four contracts.
type bootNode struct {
	mu      sync.Mutex
	chainID uint64
	code    []byte
	blocks  map[uint64]string
	latest  uint64
	methods []string
}

func (n *bootNode) CallContext(_ context.Context, result any, method string, args ...any) error {
	n.mu.Lock()
	defer n.mu.Unlock()
	n.methods = append(n.methods, method)
	var value any
	switch method {
	case "eth_chainId":
		value = hexutil.EncodeUint64(n.chainID)
	case "eth_getBlockByNumber":
		number := n.latest
		if tag, _ := args[0].(string); tag != "latest" {
			parsed, err := hexutil.DecodeUint64(tag)
			if err != nil {
				return err
			}
			number = parsed
		}
		blockHash, ok := n.blocks[number]
		if !ok {
			value = nil
			break
		}
		value = map[string]any{"hash": blockHash, "number": hexutil.EncodeUint64(number), "timestamp": "0x1"}
	case "eth_getCode":
		value = hexutil.Encode(n.code)
	case "eth_getStorageAt":
		value = hexutil.Encode(make([]byte, 32))
	default:
		return fmt.Errorf("unexpected node method %s", method)
	}
	raw, err := json.Marshal(value)
	if err != nil {
		return err
	}
	return json.Unmarshal(raw, result)
}

type bootFixture struct {
	ctx      context.Context
	admin    *pgxpool.Pool
	runtime  *pgxpool.Pool
	database coordinatortest.Database
	node     *bootNode
	hashes   map[string]string
	stream   string
	block    Checkpoint
	logs     *bytes.Buffer
}

func (f bootFixture) exec(t *testing.T, sql string, args ...any) {
	t.Helper()
	if _, err := f.admin.Exec(f.ctx, sql, args...); err != nil {
		t.Fatal(err)
	}
}

// newBootFixture seeds a canonical source whose typed watermark is complete
// at height 42 and whose ingest lease is alive, with a healthy committed head
// 5000 blocks ahead: the source is behind.
func newBootFixture(t *testing.T) bootFixture {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	t.Cleanup(cancel)
	database := coordinatortest.Bootstrap(t, os.Getenv("PNL_TEST_POSTGRES_DSN"), "pnl_runtime")
	admin, err := pgxpool.New(ctx, database.AdminDSN)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(admin.Close)
	runtime, err := pgxpool.New(ctx, database.Runtimes["pnl_runtime"].DSN)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(runtime.Close)
	code := []byte{0x60, 0x01, 0x60, 0x00, 0x52}
	hashes := map[string]string{}
	for _, target := range []string{NFT, Accumulator, FeesRouter, USDL} {
		hashes[target] = strings.ToLower(crypto.Keccak256Hash(code).Hex())
	}
	block := Checkpoint{42, "0x" + strings.Repeat("a", 64)}
	head := "0x" + strings.Repeat("b", 64)
	node := &bootNode{chainID: 125, code: code, blocks: map[uint64]string{42: block.Hash, 5042: head}, latest: 5042}
	logs := new(bytes.Buffer)
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewJSONHandler(logs, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })
	f := bootFixture{ctx: ctx, admin: admin, runtime: runtime, database: database, node: node, hashes: hashes, stream: "canonical-boot", block: block, logs: logs}
	f.exec(t, `INSERT INTO indexer.indexer_ingest_watermarks(chain_id,stream_id,raw_complete_height,typed_complete_height) VALUES(125,$1,42,42)`, f.stream)
	f.exec(t, `INSERT INTO indexer.indexer_block_completeness(chain_id,stream_id,height,block_hash,raw_count,fetch_complete,required_decode_complete) VALUES(125,$1,42,$2,0,true,true)`, f.stream, block.Hash)
	f.exec(t, `INSERT INTO indexer.indexer_committed_heads(chain_id,stream_id,height,block_hash,integrity,source_id) VALUES(125,$1,42,$2,'healthy','canonical-node')`, f.stream, block.Hash)
	f.exec(t, `INSERT INTO indexer.indexer_committed_heads(chain_id,stream_id,height,block_hash,integrity,source_id) VALUES(125,$1,5042,$2,'healthy','canonical-node')`, f.stream, head)
	f.exec(t, `INSERT INTO indexer.indexer_ingest_leases(chain_id,stream_id,owner_instance,fence_token,expires_at) VALUES(125,$1,'indexer-a',1,clock_timestamp()+interval '1 hour')`, f.stream)
	return f
}

func (f bootFixture) construct(pool *pgxpool.Pool, digest string, hashes map[string]string) (*Creator, error) {
	return NewIndexedCreator(f.ctx, f.node, pool, f.stream, time.Now, digest, hashes)
}

// assertHeld checks that every read that needs the checkpoint answers the
// gate's unavailable answer, never a zero checkpoint presented as data.
func assertHeld(t *testing.T, f bootFixture, creator *Creator, state string) {
	t.Helper()
	got, err := creator.checkpoint(f.ctx)
	if !errors.Is(err, ErrUnavailable) || got != (Checkpoint{}) {
		t.Fatalf("held checkpoint = (%+v, %v)", got, err)
	}
	preview, err := creator.Preview(f.ctx, "1", "0x"+strings.Repeat("1", 40))
	if !errors.Is(err, ErrUnavailable) || preview != (FeePreview{}) {
		t.Fatalf("held preview = (%+v, %v)", preview, err)
	}
	if _, err = creator.PrepareClaim(f.ctx, "1", "0x"+strings.Repeat("1", 40), "0x"+strings.Repeat("1", 40)); !errors.Is(err, ErrUnavailable) {
		t.Fatalf("held claim preparation: %v", err)
	}
	if _, err = creator.ClaimReceipt(f.ctx, "0x"+strings.Repeat("c", 64), "0x"+strings.Repeat("2", 40), "0x"+strings.Repeat("1", 40)); !errors.Is(err, ErrUnavailable) {
		t.Fatalf("held claim receipt: %v", err)
	}
	response := httptest.NewRecorder()
	writeJourneyError(response, err)
	var body struct {
		Code      string `json:"code"`
		Retryable bool   `json:"retryable"`
	}
	if response.Code != http.StatusServiceUnavailable || response.Header().Get("Retry-After") != "5" || json.Unmarshal(response.Body.Bytes(), &body) != nil || body.Code != "DEPENDENCY_UNAVAILABLE" || !body.Retryable {
		t.Fatalf("held route answer = %d %s", response.Code, response.Body.String())
	}
	if !strings.Contains(f.logs.String(), sourceGateStoppedMessage) || !strings.Contains(f.logs.String(), `"state":"`+state+`"`) {
		t.Fatalf("stop reason missing from the log: %s", f.logs.String())
	}
	if got := strings.Count(f.logs.String(), sourceGateStoppedMessage); got != 1 {
		t.Fatalf("stop reason logged %d times within a minute, want 1: %s", got, f.logs.String())
	}
}

func TestCreatorConstructsWhileSourceBehind(t *testing.T) {
	f := newBootFixture(t)
	creator, err := f.construct(f.runtime, ManifestDigest, f.hashes)
	if err != nil {
		t.Fatalf("construction while the source is behind: %v", err)
	}
	if creator.checked != nil || creator.committed == nil {
		t.Fatal("a creator constructed while the source is behind must hold no checkpoint and keep its source")
	}
	assertHeld(t, f, creator, "behind")

	// A source without a live lease is unavailable; construction still holds.
	unavailable := newBootFixture(t)
	unavailable.exec(t, `UPDATE indexer.indexer_ingest_leases SET expires_at=clock_timestamp()-interval '1 second' WHERE stream_id=$1`, unavailable.stream)
	creator, err = unavailable.construct(unavailable.runtime, ManifestDigest, unavailable.hashes)
	if err != nil {
		t.Fatalf("construction while the source is unavailable: %v", err)
	}
	assertHeld(t, unavailable, creator, "unavailable")
}

func TestCreatorCheckpointResumesWhenSourceCurrent(t *testing.T) {
	f := newBootFixture(t)
	creator, err := f.construct(f.runtime, ManifestDigest, f.hashes)
	if err != nil {
		t.Fatalf("construction while the source is behind: %v", err)
	}
	if _, err = creator.checkpoint(f.ctx); !errors.Is(err, ErrUnavailable) {
		t.Fatalf("behind checkpoint: %v", err)
	}
	f.exec(t, `DELETE FROM indexer.indexer_committed_heads WHERE stream_id=$1 AND height=5042`, f.stream)
	for range 2 {
		got, err := creator.checkpoint(f.ctx)
		if err != nil || got != f.block {
			t.Fatalf("resumed checkpoint = (%+v, %v), want %+v", got, err, f.block)
		}
	}
	f.exec(t, `INSERT INTO indexer.indexer_committed_heads(chain_id,stream_id,height,block_hash,integrity,source_id) VALUES(125,$1,5042,$2,'healthy','canonical-node')`, f.stream, "0x"+strings.Repeat("b", 64))
	if got, err := creator.checkpoint(f.ctx); !errors.Is(err, ErrUnavailable) || got != (Checkpoint{}) {
		t.Fatalf("checkpoint after the source fell behind again = (%+v, %v)", got, err)
	}
}

func TestCreatorConstructionStillFailsOnBadDocument(t *testing.T) {
	f := newBootFixture(t)
	// The control: the same source, the right document, constructs.
	if _, err := f.construct(f.runtime, ManifestDigest, f.hashes); err != nil {
		t.Fatalf("construction with the right document while behind: %v", err)
	}
	wrongHashes := map[string]string{}
	for target := range f.hashes {
		wrongHashes[target] = "0x" + strings.Repeat("d", 64)
	}
	noRights := "pnl_boot_" + strings.ReplaceAll(strings.ToLower(t.Name()), "/", "_")
	if len(noRights) > 60 {
		noRights = noRights[:60]
	}
	f.exec(t, `DROP ROLE IF EXISTS `+noRights)
	f.exec(t, `CREATE ROLE `+noRights+` LOGIN PASSWORD 'boot-fixture-password'`)
	t.Cleanup(func() { _, _ = f.admin.Exec(context.Background(), `DROP ROLE IF EXISTS `+noRights) })
	config, err := pgxpool.ParseConfig(f.database.AdminDSN)
	if err != nil {
		t.Fatal(err)
	}
	config.ConnConfig.User, config.ConnConfig.Password = noRights, "boot-fixture-password"
	unprivileged, err := pgxpool.NewWithConfig(f.ctx, config)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(unprivileged.Close)
	unreachableConfig, err := pgxpool.ParseConfig("postgres://nobody:nothing@127.0.0.1:1/none?sslmode=disable&connect_timeout=2")
	if err != nil {
		t.Fatal(err)
	}
	unreachable, err := pgxpool.NewWithConfig(f.ctx, unreachableConfig)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(unreachable.Close)
	for _, tc := range []struct {
		name   string
		pool   *pgxpool.Pool
		digest string
		hashes map[string]string
		chain  uint64
	}{
		{"wrong manifest digest", f.runtime, strings.Repeat("0", 64), f.hashes, 125},
		{"wrong runtime hashes", f.runtime, ManifestDigest, wrongHashes, 125},
		{"missing runtime hashes", f.runtime, ManifestDigest, map[string]string{}, 125},
		{"wrong chain", f.runtime, ManifestDigest, f.hashes, 1},
		{"missing right", unprivileged, ManifestDigest, f.hashes, 125},
		{"unreachable database", unreachable, ManifestDigest, f.hashes, 125},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f.node.mu.Lock()
			f.node.chainID = tc.chain
			f.node.mu.Unlock()
			defer func() {
				f.node.mu.Lock()
				f.node.chainID = 125
				f.node.mu.Unlock()
			}()
			creator, err := f.construct(tc.pool, tc.digest, tc.hashes)
			if err == nil || creator != nil {
				t.Fatalf("construction with %s = (%v, %v), want a refusal", tc.name, creator, err)
			}
			t.Logf("%s: %v", tc.name, err)
		})
	}
}
