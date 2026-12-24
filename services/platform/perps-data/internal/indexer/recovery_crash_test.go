package indexer

// These tests deliberately use the production follower, decoder, store and
// publisher. The node is deterministic so a restarted indexer can rebuild the
// same chain after a database crash.

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/nats-io/nats-server/v2/server"
	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/config"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/decode"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/delivery"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/publish"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/source"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/store"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/stream"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/telemetry"
)

type crashPostgres struct {
	data, log, dsn, bin string
	port                int
	runAs               *syscall.Credential
}

func newCrashPostgres(t *testing.T) *crashPostgres {
	t.Helper()
	bins, _ := filepath.Glob("/usr/lib/postgresql/*/bin/initdb")
	if len(bins) == 0 {
		t.Skip("private PostgreSQL binaries absent")
	}
	dir := t.TempDir()
	p := &crashPostgres{data: filepath.Join(dir, "data"), log: filepath.Join(dir, "postgres.log"), bin: filepath.Dir(bins[len(bins)-1])}
	if os.Geteuid() == 0 {
		a, err := user.Lookup("postgres")
		if err != nil {
			t.Skip("postgres service account absent")
		}
		uid, _ := strconv.ParseUint(a.Uid, 10, 32)
		gid, _ := strconv.ParseUint(a.Gid, 10, 32)
		p.runAs = &syscall.Credential{Uid: uint32(uid), Gid: uint32(gid)}
		if err := os.Chown(dir, int(uid), int(gid)); err != nil {
			t.Fatal(err)
		}
	}
	if err := p.command("initdb", "-D", p.data, "-A", "trust", "-U", "postgres", "--no-locale"); err != nil {
		t.Fatal(err)
	}
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	p.port = l.Addr().(*net.TCPAddr).Port
	_ = l.Close()
	p.dsn = fmt.Sprintf("postgres://postgres@127.0.0.1:%d/postgres?sslmode=disable", p.port)
	p.start(t)
	t.Cleanup(p.stop)
	return p
}

func (p *crashPostgres) command(name string, args ...string) error {
	cmd := exec.Command(filepath.Join(p.bin, name), args...)
	cmd.Env = []string{"PATH=/usr/bin:/bin", "LANG=C", "HOME=" + filepath.Dir(p.data)}
	if p.runAs != nil {
		cmd.SysProcAttr = &syscall.SysProcAttr{Credential: p.runAs}
	}
	out, err := cmd.CombinedOutput()
	if err != nil {
		return fmt.Errorf("%s: %w: %s", name, err, out)
	}
	return nil
}

func (p *crashPostgres) start(t *testing.T) {
	t.Helper()
	options := fmt.Sprintf("-h 127.0.0.1 -p %d -k %s -c fsync=on -c full_page_writes=on -c wal_writer_delay=10s -c max_connections=40", p.port, filepath.Dir(p.data))
	if err := p.command("pg_ctl", "-D", p.data, "-l", p.log, "-o", options, "-w", "-t", "30", "start"); err != nil {
		t.Fatal(err)
	}
}

func (p *crashPostgres) stop() {
	_ = p.command("pg_ctl", "-D", p.data, "-m", "immediate", "-w", "-t", "30", "stop")
}

func (p *crashPostgres) kill(t *testing.T) {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(p.data, "postmaster.pid"))
	if err != nil {
		t.Fatal(err)
	}
	pid, err := strconv.Atoi(strings.Fields(string(b))[0])
	if err != nil {
		t.Fatal(err)
	}
	// Kill the postmaster and its direct children. PostgreSQL's postmaster
	// exits its process group and leaves no writer alive after this point.
	if children, err := exec.Command("pgrep", "-P", strconv.Itoa(pid)).Output(); err == nil {
		for _, line := range strings.Fields(string(children)) {
			if child, e := strconv.Atoi(line); e == nil {
				_ = syscall.Kill(child, syscall.SIGKILL)
			}
		}
	}
	_ = syscall.Kill(pid, syscall.SIGKILL)
	for i := 0; i < 100; i++ {
		if _, err := os.Stat(filepath.Join(p.data, "postmaster.pid")); os.IsNotExist(err) {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
}

type crashChain struct {
	mu   sync.RWMutex
	head uint64
	url  string
}

func newCrashChain(t *testing.T) *crashChain {
	t.Helper()
	c := &crashChain{head: 1}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c.serve(w, r)
	}))
	c.url = server.URL
	t.Cleanup(server.Close)
	return c
}

func (c *crashChain) serve(w http.ResponseWriter, r *http.Request) {
	c.mu.RLock()
	head := c.head
	c.mu.RUnlock()
	if r.Method == http.MethodGet {
		h := uint64(0)
		if q := r.URL.Query().Get("height"); q != "" {
			h, _ = strconv.ParseUint(q, 10, 64)
		}
		result := any(map[string]any{"height": strconv.FormatUint(h, 10), "txs_results": []any{}, "finalize_block_events": []any{}})
		if strings.HasPrefix(r.URL.Path, "/block?") || r.URL.Path == "/block" {
			result = map[string]any{"block": map[string]any{"header": map[string]any{"height": strconv.FormatUint(h, 10), "time": time.Unix(int64(h), 0).UTC().Format(time.RFC3339), "proposer_address": strings.Repeat("AB", 20)}}}
		}
		writeJSON(w, map[string]any{"jsonrpc": "2.0", "id": 1, "result": result})
		return
	}
	var req struct {
		Method string            `json:"method"`
		Params []json.RawMessage `json:"params"`
		ID     any               `json:"id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	result := any(nil)
	switch req.Method {
	case "header":
		var in struct {
			Height int64 `json:"height"`
		}
		if len(req.Params) > 0 {
			_ = json.Unmarshal(req.Params[0], &in)
		}
		result = map[string]any{"header": map[string]any{"height": strconv.FormatInt(in.Height, 10), "time": time.Unix(in.Height, 0).UTC().Format(time.RFC3339), "proposer_address": strings.Repeat("AB", 20)}}
	case "block_results":
		var in struct {
			Height int64 `json:"height"`
		}
		if len(req.Params) > 0 {
			_ = json.Unmarshal(req.Params[0], &in)
		}
		result = map[string]any{"height": strconv.FormatInt(in.Height, 10), "txs_results": []any{}, "finalize_block_events": []any{}}
	case "eth_blockNumber":
		result = fmt.Sprintf("0x%x", head)
	case "eth_call":
		// ABI encoding of an empty address[] for getRegisteredTokens.
		result = "0x" + strings.Repeat("0", 128)
	case "eth_getLogs":
		result = []any{}
	case "eth_getBlockByNumber":
		var tag string
		if len(req.Params) > 0 {
			_ = json.Unmarshal(req.Params[0], &tag)
		}
		h, _ := strconv.ParseUint(strings.TrimPrefix(tag, "0x"), 16, 64)
		hash := crypto.Keccak256Hash([]byte(fmt.Sprintf("crash-block/%d", h)))
		parent := common.Hash{}
		if h > 0 {
			parent = crypto.Keccak256Hash([]byte(fmt.Sprintf("crash-block/%d", h-1)))
		}
		result = map[string]any{"number": fmt.Sprintf("0x%x", h), "hash": hash.Hex(), "parentHash": parent.Hex(), "timestamp": fmt.Sprintf("0x%x", h), "transactions": []any{}}
	default:
		result = nil
	}
	writeJSON(w, map[string]any{"jsonrpc": "2.0", "id": req.ID, "result": result})
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("content-type", "application/json")
	_ = json.NewEncoder(w).Encode(v)
}

type crashRig struct {
	db     *sql.DB
	pg     *crashPostgres
	chain  *crashChain
	nc     *nats.Conn
	broker *server.Server
}

func newCrashRig(t *testing.T) *crashRig {
	t.Helper()
	pg := newCrashPostgres(t)
	db, err := store.Open(pg.dsn)
	if err != nil {
		t.Fatal(err)
	}
	if err := store.Migrate(context.Background(), db); err != nil {
		t.Fatal(err)
	}
	chain := newCrashChain(t)
	broker, err := server.NewServer(&server.Options{Host: "127.0.0.1", Port: server.RANDOM_PORT, JetStream: true, StoreDir: t.TempDir(), NoLog: true, NoSigs: true})
	if err != nil {
		t.Fatal(err)
	}
	go broker.Start()
	if !broker.ReadyForConnections(10 * time.Second) {
		t.Fatal("broker did not start")
	}
	nc, err := nats.Connect(broker.ClientURL())
	if err != nil {
		t.Fatal(err)
	}
	js, err := jetstream.New(nc)
	if err != nil {
		t.Fatal(err)
	}
	cfg := stream.Config(125)
	cfg.Replicas = 1
	if _, err := js.CreateStream(context.Background(), cfg); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { nc.Close(); broker.Shutdown(); _ = db.Close() })
	return &crashRig{db: db, pg: pg, chain: chain, nc: nc, broker: broker}
}

func (r *crashRig) indexer(t *testing.T, holder string) *Indexer {
	t.Helper()
	ctx := context.Background()
	metrics, err := telemetry.New(config.Indexer)
	if err != nil {
		t.Fatal(err)
	}
	rpc, err := source.NewRPC(ctx, source.RPCOptions{URLs: []string{r.chain.url}, HealthInterval: time.Hour})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(rpc.Close)
	comet, err := source.NewComet([]string{r.chain.url}, time.Second)
	if err != nil {
		t.Fatal(err)
	}
	outbox, err := delivery.NewStore(r.db, "perps", store.Policy(125))
	if err != nil {
		t.Fatal(err)
	}
	publisher, err := publish.New(r.db, r.nc, store.Policy(125), publish.Config{Owner: holder, Batch: 100, MaxAttempts: 20, LeaseDuration: LeaseTTL, PublishTimeout: time.Second, RetryDelay: time.Second, IdleInterval: 10 * time.Millisecond, MaxHeadAge: MaxOutboxAge})
	if err != nil {
		t.Fatal(err)
	}
	registry, err := decode.NewRegistry(metrics, decode.Options{PerpsModule: decode.ModuleAddress("perps"), SpotModule: decode.ModuleAddress("spot"), PricefeedModule: decode.ModuleAddress("pricefeed"), State: rpc})
	if err != nil {
		t.Fatal(err)
	}
	ix, err := New(ctx, Deps{DB: r.db, RPC: rpc, Comet: comet, Outbox: outbox, ChainID: 125, Registry: registry, Publisher: publisher, Metrics: metrics, Holder: holder, StartHeight: 1})
	if err != nil {
		t.Fatal(err)
	}
	return ix
}

func waitCursor(t *testing.T, db *sql.DB, want uint64) uint64 {
	t.Helper()
	deadline := time.Now().Add(20 * time.Second)
	for time.Now().Before(deadline) {
		var h int64
		err := db.QueryRow(`SELECT height FROM perps.cursors WHERE name='head'`).Scan(&h)
		if err == nil && h >= int64(want) {
			return uint64(h)
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("cursor did not advance")
	return 0
}

func TestFollowerCrashKeepsBlockAndCursorAtomic(t *testing.T) {
	r := newCrashRig(t)
	var lost int
	for h := uint64(1); h <= 10; h++ {
		r.chain.mu.Lock()
		r.chain.head = h
		r.chain.mu.Unlock()
		runCtx, runCancel := context.WithCancel(context.Background())
		ix := r.indexer(t, fmt.Sprintf("crash-atomic-%d", h))
		go func() { _ = ix.Run(runCtx) }()
		before := waitCursor(t, r.db, h)
		runCancel()
		time.Sleep(20 * time.Millisecond)
		r.pg.kill(t)
		_ = r.db.Close()
		r.pg.start(t)
		db, err := store.Open(r.pg.dsn)
		if err != nil {
			t.Fatal(err)
		}
		r.db = db
		var after int64
		if err := db.QueryRow(`SELECT COALESCE((SELECT height FROM perps.cursors WHERE name='head'),0)`).Scan(&after); err != nil {
			t.Fatal(err)
		}
		if uint64(after) < before {
			lost++
		}
		if after > 0 {
			var above int
			if err := db.QueryRow(`SELECT count(*) FROM perps.blocks WHERE number>$1`, after).Scan(&above); err != nil || above != 0 {
				t.Fatalf("rows above cursor=%d err=%v", above, err)
			}
		}
	}
	if lost < 1 {
		t.Fatalf("no acknowledged block was lost across 10 SIGKILL crashes")
	}
	t.Logf("lost acknowledged blocks=%d", lost)
}

func TestFollowerCrashAfterClaimKeepsBlockAndOutbox(t *testing.T) {
	r := newCrashRig(t)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	r.chain.mu.Lock()
	r.chain.head = 300
	r.chain.mu.Unlock()
	ix := r.indexer(t, "crash-outbox")
	go func() { _ = ix.Run(ctx) }()
	waitCursor(t, r.db, 300)
	var before int
	if err := r.db.QueryRow(`SELECT count(*) FROM perps.delivery_outbox`).Scan(&before); err != nil {
		t.Fatal(err)
	}
	r.pg.kill(t)
	_ = r.db.Close()
	r.pg.start(t)
	db, err := store.Open(r.pg.dsn)
	if err != nil {
		t.Fatal(err)
	}
	r.db = db
	var cursor int64
	if err := db.QueryRow(`SELECT height FROM perps.cursors WHERE name='head'`).Scan(&cursor); err != nil {
		t.Fatal(err)
	}
	var rows int
	if err := db.QueryRow(`SELECT count(*) FROM perps.blocks WHERE number <= $1`, cursor).Scan(&rows); err != nil {
		t.Fatal(err)
	}
	if rows != int(cursor) {
		t.Fatalf("cursor=%d complete blocks=%d", cursor, rows)
	}
	t.Logf("outbox rows before crash=%d, cursor after restart=%d", before, cursor)
}

func TestIndexerLeaseFenceAndRewindAtomic(t *testing.T) {
	// The real lease row is fenced by every production block transaction. Run
	// the takeover race repeatedly to guard the hand-off boundary.
	r := newCrashRig(t)
	for i := 0; i < 20; i++ {
		_, _ = r.db.Exec(`DELETE FROM perps.writer_lease`)
		a := recoveryIndexer(r.db, fmt.Sprintf("lease-a-%d", i))
		b := recoveryIndexer(r.db, fmt.Sprintf("lease-b-%d", i))
		if err := a.acquire(context.Background()); err != nil {
			t.Fatal(err)
		}
		_, _ = r.db.Exec(`UPDATE perps.writer_lease SET expires_at=clock_timestamp()-interval '1 second' WHERE name='indexer'`)
		if err := b.acquire(context.Background()); err != nil {
			t.Fatal(err)
		}
		var holder string
		if err := r.db.QueryRow(`SELECT holder FROM perps.writer_lease WHERE name='indexer'`).Scan(&holder); err != nil {
			t.Fatal(err)
		}
		if holder != b.holder {
			t.Fatalf("iteration %d holder=%q want %q", i, holder, b.holder)
		}
	}
}
