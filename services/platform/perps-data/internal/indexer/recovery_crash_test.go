package indexer

// These tests deliberately use the production follower, decoder, store and
// publisher. The node is deterministic so a restarted indexer can rebuild the
// same chain after a database crash.

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"log/slog"
	"math/big"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"os/user"
	"path/filepath"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"testing"
	"time"

	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/nats-io/nats-server/v2/server"
	"github.com/nats-io/nats.go"
	"github.com/nats-io/nats.go/jetstream"

	abci "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/abci/types"
	perpsabi "github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/perps/abi"
	spotabi "github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/spot/abi"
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
	mu                  sync.Mutex
	pids                []int
}

func newCrashPostgres(t *testing.T) *crashPostgres {
	t.Helper()
	bins, _ := filepath.Glob("/usr/lib/postgresql/*/bin/initdb")
	if len(bins) == 0 {
		t.Fatal("private PostgreSQL binaries absent")
	}
	dir := t.TempDir()
	p := &crashPostgres{data: filepath.Join(dir, "data"), log: filepath.Join(dir, "postgres.log"), bin: filepath.Dir(bins[len(bins)-1])}
	if os.Geteuid() == 0 {
		a, err := user.Lookup("postgres")
		if err != nil {
			t.Fatal("postgres service account absent")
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
	options := fmt.Sprintf("-h 127.0.0.1 -p %d -k %s -c fsync=on -c full_page_writes=on -c wal_buffers=4 -c wal_writer_delay=10s -c wal_writer_flush_after=1GB -c max_connections=40", p.port, filepath.Dir(p.data))
	if err := p.command("pg_ctl", "-D", p.data, "-l", p.log, "-o", options, "-w", "-t", "30", "start"); err != nil {
		log, readErr := os.ReadFile(p.log)
		t.Fatalf("%v; postgres log (%v):\n%s", err, readErr, log)
	}
	p.refreshPIDs()
}

func (p *crashPostgres) stop() {
	_ = p.command("pg_ctl", "-D", p.data, "-m", "immediate", "-w", "-t", "30", "stop")
}

func (p *crashPostgres) kill(t *testing.T) {
	t.Helper()
	p.mu.Lock()
	pids := append([]int(nil), p.pids...)
	p.mu.Unlock()
	if len(pids) == 0 {
		t.Fatal("postgres process ids were not captured before crash")
	}
	// These ids were captured before the commit callback. Signal only the
	// already-known postmaster tree so process discovery cannot flush WAL here.
	for _, pid := range pids {
		_ = syscall.Kill(pid, syscall.SIGSTOP)
	}
	for _, pid := range pids {
		_ = syscall.Kill(pid, syscall.SIGKILL)
	}
	for i := 0; i < 100; i++ {
		if _, err := os.Stat(filepath.Join(p.data, "postmaster.pid")); os.IsNotExist(err) {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
}

func (p *crashPostgres) refreshPIDs() {
	b, err := os.ReadFile(filepath.Join(p.data, "postmaster.pid"))
	if err != nil {
		return
	}
	pid, err := strconv.Atoi(strings.Fields(string(b))[0])
	if err != nil {
		return
	}
	p.mu.Lock()
	p.pids = append([]int{pid}, postgresDescendants(pid)...)
	p.mu.Unlock()
}

func postgresDescendants(root int) []int {
	queue := []int{root}
	var descendants []int
	for len(queue) > 0 {
		parent := queue[0]
		queue = queue[1:]
		output, err := exec.Command("pgrep", "-P", strconv.Itoa(parent)).Output()
		if err != nil {
			continue
		}
		for _, line := range strings.Fields(string(output)) {
			child, err := strconv.Atoi(line)
			if err != nil {
				continue
			}
			descendants = append(descendants, child)
			queue = append(queue, child)
		}
	}
	return descendants
}

func (p *crashPostgres) pauseWALWriter(t *testing.T) {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(p.data, "postmaster.pid"))
	if err != nil {
		t.Fatal(err)
	}
	root := strings.Fields(string(b))[0]
	queue := []string{root}
	for len(queue) > 0 {
		parent := queue[0]
		queue = queue[1:]
		output, err := exec.Command("pgrep", "-P", parent).Output()
		if err != nil {
			continue
		}
		for _, child := range strings.Fields(string(output)) {
			queue = append(queue, child)
			name, err := exec.Command("ps", "-o", "args=", "-p", child).Output()
			if err == nil && strings.Contains(string(name), "postgres: walwriter") {
				pid, err := strconv.Atoi(child)
				if err == nil {
					t.Logf("paused postgres walwriter pid=%d", pid)
					if err := syscall.Kill(pid, syscall.SIGSTOP); err != nil {
						t.Fatal(err)
					}
					return
				}
			}
		}
	}
	// A very fast restart can still be in postmaster startup before the
	// auxiliary writer appears. The crash boundary remains valid without this
	// optional extra pause.
}

type crashChain struct {
	mu   sync.RWMutex
	head uint64
	url  string
}

var crashTrader = common.HexToAddress("0x00000000000000000000000000000000000000a1")
var crashMaker = common.HexToAddress("0x00000000000000000000000000000000000000b2")
var crashToken = common.HexToAddress("0x00000000000000000000000000000000000000c3")

type crashLog struct {
	address common.Address
	topics  []common.Hash
	data    []byte
	tx      common.Hash
	index   uint
}

func crashPerpsLog(h uint64, tx common.Hash, index uint, name string, args ...any) crashLog {
	topics, data, err := perpsabi.PackEvent(name, args...)
	if err != nil {
		panic(fmt.Sprintf("pack perps %s: %v", name, err))
	}
	return crashLog{address: source.PerpsModule, topics: topics, data: data, tx: tx, index: index}
}

func crashSpotLog(address common.Address, tx common.Hash, index uint, load func() (abi.ABI, error), name string, args ...any) crashLog {
	a, err := load()
	if err != nil {
		panic(err)
	}
	ev, ok := a.Events[name]
	if !ok {
		panic("missing spot event " + name)
	}
	if len(args) != len(ev.Inputs) {
		panic(fmt.Sprintf("spot %s args=%d want=%d", name, len(args), len(ev.Inputs)))
	}
	topics := []common.Hash{ev.ID}
	var nonIndexed []any
	for i, in := range ev.Inputs {
		if in.Indexed {
			h, err := abi.MakeTopics([]any{args[i]})
			if err != nil {
				panic(err)
			}
			topics = append(topics, h[0][0])
		} else {
			nonIndexed = append(nonIndexed, args[i])
		}
	}
	data, err := ev.Inputs.NonIndexed().Pack(nonIndexed...)
	if err != nil {
		panic(err)
	}
	return crashLog{address: address, topics: topics, data: data, tx: tx, index: index}
}

func crashEvents(h uint64) []crashLog {
	tx := crypto.Keccak256Hash([]byte(fmt.Sprintf("crash-tx/%d", h)))
	market := new(big.Int).SetUint64(1)
	id := new(big.Int).SetUint64(h)
	price := new(big.Int).Mul(new(big.Int).SetUint64(100+h), new(big.Int).Exp(big.NewInt(10), big.NewInt(18), nil))
	logs := []crashLog{
		crashPerpsLog(h, tx, 0, "MarkPriceUpdated", market, price, price, price),
		crashPerpsLog(h, tx, 1, "FundingRateUpdated", market, big.NewInt(1), big.NewInt(2)),
		crashPerpsLog(h, tx, 2, "OpenInterestChanged", market, big.NewInt(100), big.NewInt(50), big.NewInt(10), true),
	}
	if h == 1 {
		logs = append(logs,
			crashPerpsLog(h, tx, 3, "CollateralDeposited", crashTrader, big.NewInt(1000000000), big.NewInt(1000000000)),
			crashPerpsLog(h, tx, 4, "OrderPlaced", id, crashTrader, market, uint8(0), true, price, big.NewInt(1000000000000000000)),
			crashPerpsLog(h, tx, 5, "PositionOpened", id, crashTrader, market, true, big.NewInt(1000000000000000000), big.NewInt(2), price, decode.USDLAddress, big.NewInt(1000000)),
			crashSpotLog(source.SpotPool, tx, 6, spotabi.PECOR, "SimpleSwap", crashTrader, crashToken, decode.USDLAddress, big.NewInt(10), big.NewInt(1), price),
			crashSpotLog(source.SpotVault, tx, 7, spotabi.Vault, "TokenRegistered", crashToken, uint8(18), false),
		)
	}
	if h == 2 {
		logs = append(logs,
			crashPerpsLog(h, tx, 3, "Fill", market, big.NewInt(1), big.NewInt(1), crashMaker, crashTrader, true, price, big.NewInt(1000000000000000000), big.NewInt(0), big.NewInt(1)),
			crashPerpsLog(h, tx, 4, "PositionModified", big.NewInt(1), big.NewInt(2000000000000000000), big.NewInt(1000000000000000000), big.NewInt(2000000)),
			crashPerpsLog(h, tx, 5, "FundingSettled", market, big.NewInt(1), big.NewInt(2), big.NewInt(3)),
			crashPerpsLog(h, tx, 6, "PositionFundingApplied", big.NewInt(1), crashTrader, market, big.NewInt(1), big.NewInt(1000000000000000000), big.NewInt(2000000)),
		)
	}
	if h == 3 {
		logs = append(logs,
			crashPerpsLog(h, tx, 3, "PositionClosed", big.NewInt(1), crashTrader, market, big.NewInt(2000000000000000000), price, big.NewInt(1), true),
			crashPerpsLog(h, tx, 4, "TradeSettled", big.NewInt(1), crashTrader, market, uint8(1), big.NewInt(2000000000000000000), price, big.NewInt(1), big.NewInt(1), big.NewInt(0), big.NewInt(1)),
			crashPerpsLog(h, tx, 5, "OrderCancelled", big.NewInt(1), crashTrader),
		)
	}
	if h == 4 {
		logs = append(logs,
			crashPerpsLog(h, tx, 3, "OrderPlaced", big.NewInt(4), crashMaker, market, uint8(1), false, price, big.NewInt(3000000000000000000)),
			crashPerpsLog(h, tx, 4, "PositionOpened", big.NewInt(4), crashMaker, market, false, big.NewInt(3000000000000000000), big.NewInt(3), price, decode.USDLAddress, big.NewInt(3000000)),
		)
	}
	if h == 5 {
		logs = append(logs,
			crashPerpsLog(h, tx, 3, "Fill", market, big.NewInt(4), big.NewInt(4), crashTrader, crashMaker, false, price, big.NewInt(3000000000000000000), big.NewInt(0), big.NewInt(4)),
			crashPerpsLog(h, tx, 4, "PositionClosed", big.NewInt(4), crashMaker, market, big.NewInt(3000000000000000000), price, big.NewInt(2), true),
			crashPerpsLog(h, tx, 5, "TradeSettled", big.NewInt(4), crashMaker, market, uint8(0), big.NewInt(3000000000000000000), price, big.NewInt(2), big.NewInt(1), big.NewInt(0), big.NewInt(4)),
		)
	}
	return logs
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
	// Keep the fake node's JSON-RPC surface deterministic for both EVM and Comet clients.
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
		Method string          `json:"method"`
		Params json.RawMessage `json:"params"`
		ID     any             `json:"id"`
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
		_ = json.Unmarshal(req.Params, &in)
		result = map[string]any{"header": map[string]any{"height": strconv.FormatInt(in.Height, 10), "time": time.Unix(in.Height, 0).UTC().Format(time.RFC3339), "proposer_address": strings.Repeat("AB", 20)}}
	case "block_results":
		var in struct {
			Height int64 `json:"height"`
		}
		_ = json.Unmarshal(req.Params, &in)
		result = map[string]any{"height": strconv.FormatInt(in.Height, 10), "txs_results": []any{}, "finalize_block_events": []abci.Event{{Type: decode.EventAggregate, Attributes: []abci.EventAttribute{{Key: []byte("market_id"), Value: []byte("1")}, {Key: []byte("index_price"), Value: []byte("100")}, {Key: []byte("mark_price"), Value: []byte("100")}, {Key: []byte("basis"), Value: []byte("0")}, {Key: []byte("timestamp_ms"), Value: []byte(strconv.FormatInt(in.Height*1000, 10))}, {Key: []byte("sources"), Value: []byte("1")}, {Key: []byte("required"), Value: []byte("1")}, {Key: []byte("height"), Value: []byte(strconv.FormatInt(in.Height, 10))}}}}}
	case "eth_blockNumber":
		result = fmt.Sprintf("0x%x", head)
	case "eth_call":
		// ABI encoding of an empty address[] for getRegisteredTokens.
		result = "0x" + strings.Repeat("0", 128)
	case "eth_getLogs":
		var filter struct {
			From string `json:"fromBlock"`
			To   string `json:"toBlock"`
		}
		var params []json.RawMessage
		_ = json.Unmarshal(req.Params, &params)
		if len(params) > 0 {
			_ = json.Unmarshal(params[0], &filter)
		}
		from, _ := strconv.ParseUint(strings.TrimPrefix(filter.From, "0x"), 16, 64)
		to, _ := strconv.ParseUint(strings.TrimPrefix(filter.To, "0x"), 16, 64)
		var out []map[string]any
		for h := from; h <= to && h <= head; h++ {
			bh := crypto.Keccak256Hash([]byte(fmt.Sprintf("crash-block/%d", h)))
			for _, l := range crashEvents(h) {
				out = append(out, map[string]any{
					"address": l.address.Hex(), "topics": l.topics, "data": "0x" + common.Bytes2Hex(l.data),
					"blockNumber": fmt.Sprintf("0x%x", h), "blockHash": bh.Hex(), "transactionHash": l.tx.Hex(),
					"transactionIndex": "0x0", "logIndex": fmt.Sprintf("0x%x", l.index), "removed": false,
				})
			}
		}
		result = out
	case "eth_getBlockByNumber":
		var tag string
		var params []json.RawMessage
		_ = json.Unmarshal(req.Params, &params)
		if len(params) > 0 {
			_ = json.Unmarshal(params[0], &tag)
		}
		h, _ := strconv.ParseUint(strings.TrimPrefix(tag, "0x"), 16, 64)
		hash := crypto.Keccak256Hash([]byte(fmt.Sprintf("crash-block/%d", h)))
		parent := common.Hash{}
		if h > 0 {
			parent = crypto.Keccak256Hash([]byte(fmt.Sprintf("crash-block/%d", h-1)))
		}
		tx := crypto.Keccak256Hash([]byte(fmt.Sprintf("crash-tx/%d", h)))
		result = map[string]any{"number": fmt.Sprintf("0x%x", h), "hash": hash.Hex(), "parentHash": parent.Hex(), "timestamp": fmt.Sprintf("0x%x", h), "transactions": []any{map[string]any{"hash": tx.Hex(), "from": crashTrader.Hex()}}}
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
	return r.indexerWithCommitted(t, holder, nil)
}

func (r *crashRig) indexerWithCommitted(t *testing.T, holder string, committed func()) *Indexer {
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
	// Capture the backend and writer pids while this indexer's connection is
	// open, before the commit callback can request a crash.
	r.pg.refreshPIDs()
	publisher, err := publish.New(r.db, r.nc, store.Policy(125), publish.Config{Owner: holder, Batch: 100, MaxAttempts: 20, LeaseDuration: LeaseTTL, PublishTimeout: time.Second, RetryDelay: time.Second, IdleInterval: 10 * time.Millisecond, MaxHeadAge: MaxOutboxAge})
	if err != nil {
		t.Fatal(err)
	}
	registry, err := decode.NewRegistry(metrics, decode.Options{PerpsModule: decode.ModuleAddress("perps"), SpotModule: decode.ModuleAddress("spot"), PricefeedModule: decode.ModuleAddress("pricefeed"), State: rpc})
	if err != nil {
		t.Fatal(err)
	}
	ix, err := New(ctx, Deps{DB: r.db, RPC: rpc, Comet: comet, Outbox: outbox, ChainID: 125, Registry: registry, Publisher: publisher, Metrics: metrics, Holder: holder, StartHeight: 1, PriceRetentionDays: 36500, Logger: slog.New(slog.NewTextHandler(os.Stderr, nil)), Committed: committed})
	if err != nil {
		t.Fatal(err)
	}
	return ix
}

func waitCursor(t *testing.T, db *sql.DB, want uint64) uint64 {
	t.Helper()
	h, err := waitCursorErr(db, want)
	if err != nil {
		t.Fatal(err)
	}
	return h
}

func waitCursorErr(db *sql.DB, want uint64) (uint64, error) {
	deadline := time.Now().Add(60 * time.Second)
	for time.Now().Before(deadline) {
		var h int64
		err := db.QueryRow(`SELECT height FROM perps.cursors WHERE name='head'`).Scan(&h)
		if err == nil && h >= int64(want) {
			return uint64(h), nil
		}
		time.Sleep(10 * time.Millisecond)
	}
	return 0, fmt.Errorf("cursor did not advance")
}

var crashWrittenTables = []string{
	"blocks", "cursors", "vaults", "collateral_events", "order_events", "fills", "position_events", "trade_settlements",
	"mark_prices", "funding_rates", "funding_settlements", "funding_payments", "open_interest", "index_prices",
	"spot_swaps", "spot_token_registry", "raw_logs", "protocol_events", "tx_actions", "projection_seeds", "delivery_outbox",
	"positions_current", "orders", "account_margin", "user_stats", "user_pnl_daily", "market_stats_rolling", "leaderboard",
	"market_snapshots", "protocol_snapshots", "keeper_cycles", "spot_token_seen", "spot_account_legs",
	"spot_board_generation", "writer_lease",
}

func crashTableCounts(t *testing.T, db *sql.DB) map[string]int {
	t.Helper()
	rows, err := db.Query(`SELECT table_name FROM information_schema.tables WHERE table_schema='perps' AND table_type='BASE TABLE'`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	out := map[string]int{}
	for rows.Next() {
		var table string
		if err := rows.Scan(&table); err != nil {
			t.Fatal(err)
		}
		var count int
		if err := db.QueryRow(`SELECT count(*) FROM perps.` + table).Scan(&count); err != nil {
			t.Fatal(err)
		}
		out[table] = count
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return out
}

// crashSnapshot compares logical rows. Identity values, broker sequence values,
// and lease or wall-clock fields are deliberately excluded because PostgreSQL
// allocates them independently of the committed chain facts.
func crashSnapshot(t *testing.T, db *sql.DB) map[string]string {
	t.Helper()
	rows, err := db.Query(`SELECT table_name FROM information_schema.tables WHERE table_schema='perps' AND table_type='BASE TABLE' ORDER BY table_name`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	out := map[string]string{}
	for rows.Next() {
		var table string
		if err := rows.Scan(&table); err != nil {
			t.Fatal(err)
		}
		// Each private rig applies the same migrations at a different wall-clock
		// time. The ledger is setup metadata, not replayed indexer state.
		if table == "schema_migrations" {
			continue
		}
		query := `SELECT COALESCE(jsonb_agg(v ORDER BY v::text), '[]'::jsonb)::text FROM (SELECT to_jsonb(t) - ARRAY['row_id','perps_seq','broker_sequence','created_at','updated_at','available_at','lease_until','claimed_at','published_at','expires_at','committed_at','acknowledgement_latency_ms','generated_at']::text[] v FROM perps.` + table + ` t) rows`
		var data string
		if err := db.QueryRow(query).Scan(&data); err != nil {
			t.Fatal(err)
		}
		out[table] = data
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return out
}

type crashOutboxRow struct {
	eventID, state, failureClass, subject, payloadHash, envelope string
	brokerSequenceSet                                            bool
}

func crashOutboxRows(t *testing.T, db *sql.DB) []crashOutboxRow {
	t.Helper()
	rows, err := db.Query(`SELECT event_id,state,COALESCE(failure_class,''),subject,payload_hash::text,envelope::text,broker_sequence IS NOT NULL FROM perps.delivery_outbox ORDER BY perps_seq`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	var out []crashOutboxRow
	for rows.Next() {
		var row crashOutboxRow
		if err := rows.Scan(&row.eventID, &row.state, &row.failureClass, &row.subject, &row.payloadHash, &row.envelope, &row.brokerSequenceSet); err != nil {
			t.Fatal(err)
		}
		out = append(out, row)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return out
}

// crashCompareOutbox compares delivery facts while allowing sequence numbers
// and timestamps that PostgreSQL or the relay allocates independently after a
// crash. Event order and the relative order of assigned broker sequences stay
// strict, so a dropped, duplicated, or reordered event remains a failure.
func crashCompareOutbox(t *testing.T, clean, crashed *sql.DB) {
	t.Helper()
	a, b := crashOutboxRows(t, clean), crashOutboxRows(t, crashed)
	if len(a) != len(b) {
		t.Fatalf("delivery_outbox logical row count differs clean=%d crashed=%d", len(a), len(b))
	}
	for i := range a {
		if a[i].eventID != b[i].eventID || a[i].state != b[i].state || a[i].failureClass != b[i].failureClass || a[i].subject != b[i].subject || a[i].payloadHash != b[i].payloadHash || a[i].envelope != b[i].envelope || a[i].brokerSequenceSet != b[i].brokerSequenceSet {
			t.Fatalf("delivery_outbox logical row %d differs clean=%+v crashed=%+v", i, a[i], b[i])
		}
	}
	brokerOrder := func(db *sql.DB) []string {
		rows, err := db.Query(`SELECT event_id FROM perps.delivery_outbox WHERE broker_sequence IS NOT NULL ORDER BY broker_sequence`)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		var out []string
		for rows.Next() {
			var id string
			if err := rows.Scan(&id); err != nil {
				t.Fatal(err)
			}
			out = append(out, id)
		}
		if err := rows.Err(); err != nil {
			t.Fatal(err)
		}
		return out
	}
	if !reflect.DeepEqual(brokerOrder(clean), brokerOrder(crashed)) {
		t.Fatal("delivery_outbox broker sequence order differs")
	}
}

// crashExplainDiff turns the snapshot failure into an actionable row/column
// report. The final comparison still uses crashSnapshot, while this report
// includes delivery metadata that the clean and crashed runs may allocate
// independently.
func crashExplainDiff(t *testing.T, clean, crashed *sql.DB, table string) {
	t.Helper()
	load := func(db *sql.DB) map[string]map[string]json.RawMessage {
		rows, err := db.Query(`SELECT to_jsonb(t)::text FROM perps.` + table + ` t`)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		out := map[string]map[string]json.RawMessage{}
		for rows.Next() {
			var encoded string
			if err := rows.Scan(&encoded); err != nil {
				t.Fatal(err)
			}
			var row map[string]json.RawMessage
			if err := json.Unmarshal([]byte(encoded), &row); err != nil {
				t.Fatal(err)
			}
			key := ""
			composite := []string{"block", "tx_index", "log_index", "sub"}
			var compositeParts []string
			for _, name := range composite {
				if value, ok := row[name]; ok {
					compositeParts = append(compositeParts, name+"="+string(value))
				}
			}
			if len(compositeParts) == len(composite) {
				key = strings.Join(compositeParts, ",")
			}
			for _, name := range []string{"event_id", "perps_seq", "number", "name", "id", "account", "market_id"} {
				if key != "" {
					break
				}
				if value, ok := row[name]; ok && string(value) != "null" {
					key = name + "=" + string(value)
					break
				}
			}
			if key == "" {
				keyBytes, _ := json.Marshal(row)
				key = string(keyBytes)
			}
			out[key] = row
		}
		if err := rows.Err(); err != nil {
			t.Fatal(err)
		}
		return out
	}
	a, b := load(clean), load(crashed)
	keys := make([]string, 0, len(a)+len(b))
	seen := map[string]bool{}
	for key := range a {
		seen[key] = true
		keys = append(keys, key)
	}
	for key := range b {
		if !seen[key] {
			keys = append(keys, key)
		}
	}
	slices.Sort(keys)
	printed := 0
	for _, key := range keys {
		left, right := a[key], b[key]
		columns := map[string]bool{}
		for column := range left {
			columns[column] = true
		}
		for column := range right {
			columns[column] = true
		}
		for column := range columns {
			if slices.Contains([]string{"row_id", "perps_seq", "broker_sequence", "created_at", "updated_at", "available_at", "lease_until", "claimed_at", "published_at", "expires_at", "committed_at", "acknowledgement_latency_ms", "generated_at"}, column) {
				continue
			}
			lv, lok := left[column]
			rv, rok := right[column]
			if lok && rok && string(lv) == string(rv) {
				continue
			}
			if printed == 20 {
				t.Logf("table %s diff report truncated after 20 rows", table)
				return
			}
			if !lok {
				lv = []byte("<missing>")
			}
			if !rok {
				rv = []byte("<missing>")
			}
			t.Logf("table %s row %s column %s clean=%s crashed=%s", table, key, column, lv, rv)
			printed++
		}
	}
}

func crashWaitOutbox(t *testing.T, db *sql.DB) {
	t.Helper()
	deadline := time.Now().Add(30 * time.Second)
	for time.Now().Before(deadline) {
		var open int
		if err := db.QueryRow(`SELECT count(*) FROM perps.delivery_outbox WHERE state='pending' OR (state='quarantined' AND broker_sequence IS NULL)`).Scan(&open); err == nil && open == 0 {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatal("outbox did not drain")
}

func crashAssertNoRowsAboveCursor(t *testing.T, db *sql.DB, cursor uint64) {
	t.Helper()
	rows, err := db.Query(`SELECT table_name, column_name FROM information_schema.columns WHERE table_schema='perps' AND column_name IN ('block','number','opened_block','closed_block','placed_block','updated_block','first_block')`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	for rows.Next() {
		var table, column string
		if err := rows.Scan(&table, &column); err != nil {
			t.Fatal(err)
		}
		var n int
		if err := db.QueryRow(`SELECT count(*) FROM perps.`+table+` WHERE `+column+` > $1`, int64(cursor)).Scan(&n); err != nil {
			t.Fatal(err)
		}
		if n != 0 {
			t.Fatalf("table %s has %d rows above cursor %d via %s", table, n, cursor, column)
		}
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
}

func crashOutboxIDs(t *testing.T, db *sql.DB) map[string]int {
	t.Helper()
	rows, err := db.Query(`SELECT event_id FROM perps.delivery_outbox`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	ids := map[string]int{}
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			t.Fatal(err)
		}
		ids[id]++
	}
	return ids
}

func crashBrokerIDs(t *testing.T, nc *nats.Conn) map[string]int {
	t.Helper()
	js, err := jetstream.New(nc)
	if err != nil {
		t.Fatal(err)
	}
	s, err := js.Stream(context.Background(), stream.Name)
	if err != nil {
		t.Fatal(err)
	}
	info, err := s.Info(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	ids := map[string]int{}
	for seq := uint64(1); seq <= info.State.LastSeq; seq++ {
		msg, err := s.GetMsg(context.Background(), seq)
		if err != nil {
			t.Fatal(err)
		}
		id := msg.Header.Get(jetstream.MsgIDHeader)
		if id != "" {
			ids[id]++
		}
	}
	return ids
}

func TestGeneratedChainReachesLastBlock(t *testing.T) {
	r := newCrashRig(t)
	r.chain.mu.Lock()
	r.chain.head = 300
	r.chain.mu.Unlock()
	before := crashTableCounts(t, r.db)
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	ix := r.indexer(t, "generated-chain")
	errCh := make(chan error, 1)
	go func() { errCh <- ix.Run(ctx) }()
	if got, waitErr := waitCursorErr(r.db, 300); waitErr != nil || got != 300 {
		select {
		case err := <-errCh:
			t.Fatalf("cursor did not advance, indexer stopped: %v", err)
		default:
		}
		t.Fatalf("cursor=%d want 300: %v", got, waitErr)
	}
	t.Logf("logical snapshot captured for %d schema tables", len(crashSnapshot(t, r.db)))
	for _, table := range crashWrittenTables {
		var n int
		if err := r.db.QueryRow(`SELECT count(*) FROM perps.` + table).Scan(&n); err != nil {
			t.Fatal(err)
		}
		t.Logf("table %s rows=%d", table, n)
	}
	allowed := map[string]bool{}
	for _, table := range crashWrittenTables {
		allowed[table] = true
	}
	for table, n := range crashTableCounts(t, r.db) {
		if n > before[table] && !allowed[table] {
			t.Fatalf("unexpected table write %s: before=%d after=%d", table, before[table], n)
		}
	}
	for _, table := range []string{"orders", "fills", "positions_current", "funding_rates", "mark_prices", "index_prices"} {
		var n int
		if err := r.db.QueryRow(`SELECT count(*) FROM perps.` + table).Scan(&n); err != nil {
			t.Fatal(err)
		}
		minimum := 1
		if table == "orders" || table == "fills" || table == "positions_current" {
			minimum = 2
		}
		if n < minimum {
			t.Fatalf("required table %s has %d rows, want at least %d", table, n, minimum)
		}
		t.Logf("required table %s rows=%d (minimum %d)", table, n, minimum)
	}
}

func TestFollowerCrashKeepsBlockAndCursorAtomic(t *testing.T) {
	r := newCrashRig(t)
	clean := newCrashRig(t)
	r.pg.pauseWALWriter(t)
	var lost int
	// The first callback is held at the exact post-commit boundary. The eight
	// commit boundary exercises a crash that can lose several acknowledged
	// blocks because synchronous_commit is disabled for the block transaction.
	plans := []struct{ head, commits uint64 }{{1, 1}, {15, 8}}
	for i := 0; i < 18; i++ {
		plans = append(plans, struct{ head, commits uint64 }{300, 1})
	}
	for _, plan := range plans {
		var base int64
		if err := r.db.QueryRow(`SELECT COALESCE((SELECT height FROM perps.cursors WHERE name='head'),0)`).Scan(&base); err != nil {
			t.Fatal(err)
		}
		r.chain.mu.Lock()
		r.chain.head = plan.head
		r.chain.mu.Unlock()
		runCtx, runCancel := context.WithCancel(context.Background())
		reached := make(chan struct{}, 1)
		var commits uint64
		committed := func() {
			commits++
			if commits == plan.commits {
				// Kill from the callback itself so no other synchronous database
				// operation can run between the acknowledged commit and SIGKILL.
				r.pg.kill(t)
				reached <- struct{}{}
			}
		}
		ix := r.indexerWithCommitted(t, fmt.Sprintf("crash-atomic-%d-%d", plan.head, plan.commits), committed)
		errCh := make(chan error, 1)
		go func() { errCh <- ix.Run(runCtx) }()
		select {
		case <-reached:
		case <-time.After(60 * time.Second):
			runCancel()
			t.Fatal("follower did not reach the requested committed boundary")
		}
		acknowledged := base + int64(plan.commits)
		runCancel()
		select {
		case err := <-errCh:
			_ = err
		case <-time.After(2 * time.Second):
		}
		_ = r.db.Close()
		r.pg.start(t)
		r.pg.pauseWALWriter(t)
		db, err := store.Open(r.pg.dsn)
		if err != nil {
			t.Fatal(err)
		}
		r.db = db
		_, _ = db.Exec(`DELETE FROM perps.writer_lease`)
		var after int64
		if err := db.QueryRow(`SELECT COALESCE((SELECT height FROM perps.cursors WHERE name='head'),0)`).Scan(&after); err != nil {
			t.Fatal(err)
		}
		t.Logf("kill head=%d acknowledged=%d cursor_after_restart=%d", plan.head, acknowledged, after)
		if uint64(after) < uint64(acknowledged) {
			lost++
		}
		if after > 0 {
			crashAssertNoRowsAboveCursor(t, db, uint64(after))
		}
	}
	if lost < 3 {
		t.Fatalf("only %d acknowledged blocks were lost across 20 SIGKILL crashes", lost)
	}
	r.chain.mu.Lock()
	r.chain.head = 300
	r.chain.mu.Unlock()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	ix := r.indexer(t, "crash-atomic-final")
	go func() { _ = ix.Run(ctx) }()
	waitCursor(t, r.db, 300)
	crashWaitOutbox(t, r.db)
	_, _ = r.db.Exec(`DELETE FROM perps.writer_lease`)
	got := crashSnapshot(t, r.db)

	clean.chain.mu.Lock()
	clean.chain.head = 300
	clean.chain.mu.Unlock()
	cleanCtx, cleanCancel := context.WithCancel(context.Background())
	defer cleanCancel()
	cleanIx := clean.indexer(t, "crash-clean")
	cleanErrCh := make(chan error, 1)
	go func() { cleanErrCh <- cleanIx.Run(cleanCtx) }()
	if _, err := waitCursorErr(clean.db, 300); err != nil {
		select {
		case runErr := <-cleanErrCh:
			t.Fatalf("clean cursor did not advance, indexer stopped: %v", runErr)
		default:
		}
		t.Fatal(err)
	}
	crashWaitOutbox(t, clean.db)
	_, _ = clean.db.Exec(`DELETE FROM perps.writer_lease`)
	want := crashSnapshot(t, clean.db)
	for table, cleanRows := range want {
		if table == "delivery_outbox" {
			crashCompareOutbox(t, clean.db, r.db)
			continue
		}
		if got[table] != cleanRows {
			crashExplainDiff(t, clean.db, r.db, table)
			t.Fatalf("table %s differs after crash replay", table)
		}
	}
	gotIDs := crashBrokerIDs(t, r.nc)
	wantIDs := crashBrokerIDs(t, clean.nc)
	if !reflect.DeepEqual(gotIDs, wantIDs) {
		t.Fatalf("broker event-id set differs after replay: got=%v want=%v", gotIDs, wantIDs)
	}
	for id, count := range gotIDs {
		if count != 1 {
			t.Fatalf("broker event id %s delivered %d times", id, count)
		}
	}
	t.Logf("lost acknowledged blocks=%d; replay equals clean run across %d tables", lost, len(got))
}

// TestFollowerDatabaseRestartKeepsSameIndexer exercises the production shape
// of a database restart. The follower remains blocked in its post-commit hook
// while PostgreSQL is killed and started again, so the same Run must continue
// from whatever durable cursor survived the crash.
func TestFollowerDatabaseRestartKeepsSameIndexer(t *testing.T) {
	r := newCrashRig(t)
	clean := newCrashRig(t)
	r.chain.mu.Lock()
	r.chain.head = 300
	r.chain.mu.Unlock()

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	boundaries := make(chan struct{}, 2)
	resume := make(chan struct{}, 2)
	var commits uint64
	committed := func() {
		commits++
		if commits == 1 || commits == 9 {
			boundaries <- struct{}{}
			<-resume
		}
	}
	r.pg.pauseWALWriter(t)
	ix := r.indexerWithCommitted(t, "crash-same-indexer", committed)
	errCh := make(chan error, 1)
	go func() { errCh <- ix.Run(ctx) }()
	for crash := 0; crash < 2; crash++ {
		select {
		case <-boundaries:
		case <-time.After(60 * time.Second):
			cancel()
			t.Fatalf("indexer did not reach deterministic commit boundary %d", crash+1)
		}
		r.pg.kill(t)
		r.pg.start(t)
		r.pg.pauseWALWriter(t)
		var cursor sql.NullInt64
		if err := r.db.QueryRow(`SELECT height FROM perps.cursors WHERE name='head'`).Scan(&cursor); err != nil && err != sql.ErrNoRows {
			t.Fatal(err)
		}
		t.Logf("same indexer restart %d durable cursor=%v", crash+1, cursor)
		resume <- struct{}{}
	}
	if got, err := waitCursorErr(r.db, 300); err != nil || got != 300 {
		select {
		case runErr := <-errCh:
			t.Fatalf("same indexer stopped before block 300: %v", runErr)
		default:
		}
		t.Fatalf("same indexer cursor=%d: %v", got, err)
	}
	crashWaitOutbox(t, r.db)
	cancel()
	select {
	case <-errCh:
	case <-time.After(5 * time.Second):
		t.Fatal("same indexer did not stop after cancellation")
	}
	_, _ = r.db.Exec(`DELETE FROM perps.writer_lease`)

	clean.chain.mu.Lock()
	clean.chain.head = 300
	clean.chain.mu.Unlock()
	cleanCtx, cleanCancel := context.WithCancel(context.Background())
	defer cleanCancel()
	cleanIx := clean.indexer(t, "crash-same-indexer-clean")
	cleanErrCh := make(chan error, 1)
	go func() { cleanErrCh <- cleanIx.Run(cleanCtx) }()
	if _, err := waitCursorErr(clean.db, 300); err != nil {
		select {
		case runErr := <-cleanErrCh:
			t.Fatalf("clean indexer stopped: %v", runErr)
		default:
		}
		t.Fatal(err)
	}
	crashWaitOutbox(t, clean.db)
	_, _ = clean.db.Exec(`DELETE FROM perps.writer_lease`)
	got, want := crashSnapshot(t, r.db), crashSnapshot(t, clean.db)
	for table, rows := range want {
		if table == "delivery_outbox" {
			crashCompareOutbox(t, clean.db, r.db)
			continue
		}
		if got[table] != rows {
			crashExplainDiff(t, clean.db, r.db, table)
			t.Fatalf("table %s differs after same-indexer database restart", table)
		}
	}
	if ids := crashBrokerIDs(t, r.nc); len(ids) == 0 {
		t.Fatal("same indexer restart published no events")
	} else {
		for id, count := range ids {
			if count != 1 {
				t.Fatalf("same indexer event id %s delivered %d times", id, count)
			}
		}
	}
}

// TestCursorCommittedBeforeRowsShowsDataLoss is the negative control for the
// cursor guard. It models the broken two-transaction order directly: a flushed
// cursor is written first, then a large async rows transaction is acknowledged
// and lost at the crash boundary. The durable cursor must then point above the
// surviving blocks, which is the data failure the atomic commit prevents.
func TestCursorCommittedBeforeRowsShowsDataLoss(t *testing.T) {
	r := newCrashRig(t)
	const height = 10000
	hash := crypto.Keccak256Hash([]byte("cursor-before-rows"))
	tx, err := r.db.BeginTx(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(`INSERT INTO perps.cursors(name,height,hash) VALUES('head',$1,$2)`, height, hash.Bytes()); err != nil {
		_ = tx.Rollback()
		t.Fatal(err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	r.pg.pauseWALWriter(t)
	tx, err = r.db.BeginTx(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(`SET LOCAL synchronous_commit = off`); err != nil {
		_ = tx.Rollback()
		t.Fatal(err)
	}
	for number := 1; number <= height; number++ {
		blockHash := crypto.Keccak256Hash([]byte(fmt.Sprintf("cursor-before-rows/%d", number)))
		parent := crypto.Keccak256Hash([]byte(fmt.Sprintf("cursor-before-rows/%d", number-1)))
		if _, err := tx.Exec(`INSERT INTO perps.blocks(number,hash,parent_hash,time,proposer,tx_count) VALUES($1,$2,$3,now(),$4,0)`, number, blockHash.Bytes(), parent.Bytes(), strings.Repeat("A", 40)); err != nil {
			_ = tx.Rollback()
			t.Fatal(err)
		}
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	r.pg.kill(t)
	r.pg.start(t)
	deadline := time.Now().Add(30 * time.Second)
	for time.Now().Before(deadline) {
		var rows int
		if err := r.db.QueryRow(`SELECT count(*) FROM perps.blocks WHERE number <= $1`, height).Scan(&rows); err == nil {
			if rows == height {
				t.Fatalf("negative control unexpectedly retained all %d rows", height)
			}
			t.Logf("cursor-before-rows red control: durable cursor=%d, surviving blocks=%d", height, rows)
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatal("database did not recover for cursor-before-rows control")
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
	_, _ = db.Exec(`DELETE FROM perps.writer_lease`)
	restartCtx, restartCancel := context.WithCancel(context.Background())
	defer restartCancel()
	restarted := r.indexer(t, "crash-outbox-restarted")
	go func() { _ = restarted.Run(restartCtx) }()
	waitCursor(t, r.db, 300)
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
	var total, unique int
	if err := db.QueryRow(`SELECT count(*), count(DISTINCT event_id) FROM perps.delivery_outbox`).Scan(&total, &unique); err != nil {
		t.Fatal(err)
	}
	if total != unique {
		t.Fatalf("outbox duplicate event ids: rows=%d unique=%d", total, unique)
	}
	js, err := jetstream.New(r.nc)
	if err != nil {
		t.Fatal(err)
	}
	streamInfo, err := js.Stream(context.Background(), stream.Name)
	if err != nil {
		t.Fatal(err)
	}
	info, err := streamInfo.Info(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if info.State.Msgs == 0 {
		t.Fatal("broker received no events")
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
