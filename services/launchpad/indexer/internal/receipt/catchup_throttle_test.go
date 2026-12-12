package receipt

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/ethereum/go-ethereum/ethclient"
)

// catchUpNode is a fake chain-125 node serving a run of empty, linked blocks
// above the recorded anchor. It can refuse requests above a number in flight
// with HTTP 429 and JSON-RPC -32005 (as the public nodes do), and can answer a
// block's receipts from a different view of the chain.
type catchUpNode struct {
	base   uint64
	count  int
	anchor BlockAnchor

	// limit > 0 answers 429 to every request above limit in flight.
	limit    atomic.Int64
	inFlight atomic.Int64
	requests atomic.Int64
	refused  atomic.Int64

	mu sync.Mutex
	// peaks is the highest in-flight count seen per 50 ms since start.
	started time.Time
	peaks   map[int64]int64
	// otherView answers the receipts of height from another view of the
	// chain while it returns true for the call number (1-based).
	otherView map[uint64]func(call int) bool
	calls     map[uint64]int
}

func newCatchUpNode(t *testing.T, anchor BlockAnchor, base uint64, count int) (*catchUpNode, string) {
	t.Helper()
	n := &catchUpNode{base: base, count: count, anchor: anchor, started: time.Now(), peaks: map[int64]int64{}, otherView: map[uint64]func(int) bool{}, calls: map[uint64]int{}}
	server := httptest.NewServer(n)
	t.Cleanup(server.Close)
	return n, server.URL
}

func catchUpHash(view string, height uint64) common.Hash {
	var b [8]byte
	binary.BigEndian.PutUint64(b[:], height)
	return crypto.Keccak256Hash([]byte(view), b[:])
}

func (n *catchUpNode) hash(height uint64) common.Hash {
	if height == n.anchor.Height {
		return n.anchor.Hash
	}
	return catchUpHash("view-a", height)
}

func (n *catchUpNode) block(height uint64) map[string]any {
	zeroBloom := "0x" + strings.Repeat("0", 512)
	return map[string]any{
		"number":           hexutil.EncodeUint64(height),
		"hash":             n.hash(height),
		"parentHash":       n.hash(height - 1),
		"sha3Uncles":       types.EmptyUncleHash,
		"miner":            common.Address{},
		"stateRoot":        catchUpHash("state", height),
		"transactionsRoot": types.EmptyTxsHash,
		"receiptsRoot":     types.EmptyReceiptsHash,
		"logsBloom":        zeroBloom,
		"difficulty":       "0x0",
		"gasLimit":         "0x5f5e100",
		"gasUsed":          "0x0",
		"timestamp":        hexutil.EncodeUint64(1_700_000_000 + height),
		"extraData":        "0x",
		"mixHash":          common.Hash{},
		"nonce":            "0x0000000000000000",
		"baseFeePerGas":    "0x3b9aca00",
		"size":             "0x33f",
		"transactions":     []any{},
		"uncles":           []any{},
	}
}

// foreignReceipt is one receipt of the same height from another view of the
// chain: a well-formed answer that does not belong to the requested block.
func (n *catchUpNode) foreignReceipt(height uint64) map[string]any {
	return map[string]any{
		"type":              "0x0",
		"status":            "0x1",
		"cumulativeGasUsed": "0x5208",
		"logsBloom":         "0x" + strings.Repeat("0", 512),
		"logs":              []any{},
		"transactionHash":   catchUpHash("view-b-tx", height),
		"contractAddress":   nil,
		"gasUsed":           "0x5208",
		"effectiveGasPrice": "0x3b9aca00",
		"blockHash":         catchUpHash("view-b", height),
		"blockNumber":       hexutil.EncodeUint64(height),
		"transactionIndex":  "0x0",
		"from":              common.Address{},
		"to":                common.Address{},
	}
}

func (n *catchUpNode) notePeak(current int64) {
	n.mu.Lock()
	defer n.mu.Unlock()
	bucket := time.Since(n.started).Milliseconds() / 50
	if current > n.peaks[bucket] {
		n.peaks[bucket] = current
	}
}

// peakBetween is the highest in-flight count seen in [from, to) since start.
func (n *catchUpNode) peakBetween(from, to time.Duration) int64 {
	n.mu.Lock()
	defer n.mu.Unlock()
	peak := int64(0)
	for bucket := from.Milliseconds() / 50; bucket < to.Milliseconds()/50; bucket++ {
		peak = max(peak, n.peaks[bucket])
	}
	return peak
}

func (n *catchUpNode) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	current := n.inFlight.Add(1)
	defer n.inFlight.Add(-1)
	n.requests.Add(1)
	n.notePeak(current)
	body, _ := io.ReadAll(r.Body)
	var call struct {
		ID     json.RawMessage   `json:"id"`
		Method string            `json:"method"`
		Params []json.RawMessage `json:"params"`
	}
	if err := json.Unmarshal(body, &call); err != nil {
		http.Error(w, "bad request", http.StatusBadRequest)
		return
	}
	// Every answer takes a little time, so requests overlap.
	time.Sleep(3 * time.Millisecond)
	if limit := n.limit.Load(); limit > 0 && current > limit {
		n.refused.Add(1)
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusTooManyRequests)
		_, _ = w.Write([]byte(`{"jsonrpc":"2.0","id":null,"error":{"code":-32005,"message":"rate limit exceeded"}}`))
		return
	}
	var result any
	switch call.Method {
	case "eth_chainId":
		result = "0x7d"
	case "eth_getBlockByNumber":
		var tag string
		_ = json.Unmarshal(call.Params[0], &tag)
		height, err := strconv.ParseUint(strings.TrimPrefix(tag, "0x"), 16, 64)
		if err != nil || height != n.anchor.Height && (height < n.base || height >= n.base+uint64(n.count)) { //nolint:gosec // test count
			result = nil
			break
		}
		result = n.block(height)
	case "eth_getBlockByHash":
		var hash common.Hash
		_ = json.Unmarshal(call.Params[0], &hash)
		result = nil
		for height := n.base; height < n.base+uint64(n.count); height++ { //nolint:gosec // test count
			if n.hash(height) == hash {
				result = n.block(height)
			}
		}
	case "eth_getBlockReceipts":
		var selector struct {
			BlockHash common.Hash `json:"blockHash"`
		}
		var hash common.Hash
		if json.Unmarshal(call.Params[0], &selector) == nil && selector.BlockHash != (common.Hash{}) {
			hash = selector.BlockHash
		} else {
			_ = json.Unmarshal(call.Params[0], &hash)
		}
		result = []any{}
		for height := n.base; height < n.base+uint64(n.count); height++ { //nolint:gosec // test count
			if n.hash(height) != hash {
				continue
			}
			n.mu.Lock()
			n.calls[height]++
			number := n.calls[height]
			foreign := n.otherView[height]
			n.mu.Unlock()
			if foreign != nil && foreign(number) {
				result = []any{n.foreignReceipt(height)}
			}
		}
	default:
		result = nil
	}
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": call.ID, "result": result})
}

// catchUpRun mirrors the block processor's catch-up loop over the fake node:
// each range takes a fresh authority (as the production recovering source
// does), reads every block and its receipts, then qualifies the range. A
// failed range is a failed batch: it waits failureDelay and is retried at half
// the size, regrowing after success, exactly like the processor.
type catchUpRun struct {
	committed []uint64
	failed    int
	lastErr   error
	elapsed   time.Duration
}

func catchUp(t *testing.T, ctx context.Context, client *ethclient.Client, options RPCOptions, from uint64, blocks int, failureDelay time.Duration, deadline time.Duration) catchUpRun {
	t.Helper()
	var run catchUpRun
	started := time.Now()
	end := from + uint64(blocks) - 1 //nolint:gosec // test count
	size := uint64(64)
	for from <= end && time.Since(started) < deadline {
		to := min(from+size-1, end)
		if err := commitCatchUpRange(ctx, client, options, from, to); err != nil {
			run.failed++
			run.lastErr = err
			size = max(1, size/2)
			time.Sleep(failureDelay)
			continue
		}
		for height := from; height <= to; height++ {
			run.committed = append(run.committed, height)
		}
		size = min(64, size*2)
		from = to + 1
	}
	run.elapsed = time.Since(started)
	return run
}

func commitCatchUpRange(ctx context.Context, client *ethclient.Client, options RPCOptions, from, to uint64) error {
	authority, err := NewRPCQualification(ctx, client, options)
	if err != nil {
		return err
	}
	reads, err := authority.ReadBatch(ctx, from, to)
	if err != nil {
		if errors.Is(err, ErrQualification) {
			return fmt.Errorf("%w: %v", ErrBinding, err)
		}
		return err
	}
	for i, read := range reads {
		if read.Height != from+uint64(i) || i > 0 && read.ParentHash != reads[i-1].Hash { //nolint:gosec // test index
			return ErrBinding
		}
	}
	batch, _, err := authority.FetchQualifiedBatch(ctx, from, to)
	if err != nil {
		return err
	}
	if len(batch.Blocks) != len(reads) {
		return ErrBinding
	}
	for i, block := range batch.Blocks {
		if block.Hash != strings.ToLower(reads[i].Hash.Hex()) {
			return ErrBinding
		}
	}
	return nil
}

func catchUpOptions(t *testing.T) RPCOptions {
	t.Helper()
	input := receiptReplayInputsFromProducer(t)
	options := input.Options
	if options.Anchor == nil || options.BlockIdentity != BlockIdentityReported {
		t.Fatal("recorded options must pin a reported-identity anchor")
	}
	options.History = nil
	return options
}

const catchUpBase = 50_555_325

func catchUpClient(t *testing.T, ctx context.Context, endpoint string) *ethclient.Client {
	t.Helper()
	client, closeClient, err := NewBoundedRPCClient(ctx, endpoint, "")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(closeClient)
	return client
}

func assertCommittedInOrder(t *testing.T, run catchUpRun, from uint64, blocks int) {
	t.Helper()
	if len(run.committed) != blocks {
		t.Fatalf("committed %d of %d blocks (failed batches %d, last error %v)", len(run.committed), blocks, run.failed, run.lastErr)
	}
	for i, height := range run.committed {
		if height != from+uint64(i) { //nolint:gosec // test index
			t.Fatalf("block %d committed at position %d", height, i)
		}
	}
}

func TestHistoricalRead429RetriesTheRequestNotTheBatch(t *testing.T) {
	ctx := context.Background()
	options := catchUpOptions(t)
	const blocks = 256
	node, endpoint := newCatchUpNode(t, *options.Anchor, catchUpBase, blocks)
	node.limit.Store(5)
	client := catchUpClient(t, ctx, endpoint)
	run := catchUp(t, ctx, client, options, catchUpBase, blocks, 100*time.Millisecond, 60*time.Second)
	if run.failed != 0 {
		t.Fatalf("%d failed batches under 429 (last: %v)", run.failed, run.lastErr)
	}
	assertCommittedInOrder(t, run, catchUpBase, blocks)
	if node.refused.Load() == 0 {
		t.Fatal("the fake node never refused a request; the test did not exercise 429")
	}
}

func TestHistoricalReadSlowsDownUnder429(t *testing.T) {
	ctx := context.Background()
	options := catchUpOptions(t)
	const blocks = 1 << 16
	node, endpoint := newCatchUpNode(t, *options.Anchor, catchUpBase, blocks)
	client := catchUpClient(t, ctx, endpoint)
	const limit = 4
	phase := 1500 * time.Millisecond
	done := make(chan struct{})
	go func() {
		defer close(done)
		time.Sleep(phase)
		node.limit.Store(limit)
		time.Sleep(2 * phase)
		node.limit.Store(0)
	}()
	run := catchUp(t, ctx, client, options, catchUpBase, blocks, 50*time.Millisecond, 5*phase)
	<-done
	before := node.peakBetween(0, phase)
	// After the first refusals of the limited phase have been answered.
	limited := node.peakBetween(phase+phase, 3*phase)
	recovered := node.peakBetween(4*phase, 5*phase)
	t.Logf("in flight: before %d, under 429 %d, after %d; refused %d; failed batches %d; committed %d", before, limited, recovered, node.refused.Load(), run.failed, len(run.committed))
	if before <= 2*limit {
		t.Fatalf("reader never ran above the limit before 429s (peak %d)", before)
	}
	if limited > 2*limit {
		t.Fatalf("requests in flight did not fall under 429: peak %d with a limit of %d", limited, limit)
	}
	if recovered <= 2*limit {
		t.Fatalf("requests in flight did not recover after 429s stopped: peak %d", recovered)
	}
	if run.failed != 0 {
		t.Fatalf("%d failed batches while slowing down (last: %v)", run.failed, run.lastErr)
	}
}

func TestTransientBindingMismatchIsReReadNotFailed(t *testing.T) {
	ctx := context.Background()
	options := catchUpOptions(t)
	const blocks = 128
	node, endpoint := newCatchUpNode(t, *options.Anchor, catchUpBase, blocks)
	node.otherView[catchUpBase+70] = func(call int) bool { return call == 1 }
	client := catchUpClient(t, ctx, endpoint)
	run := catchUp(t, ctx, client, options, catchUpBase, blocks, 100*time.Millisecond, 30*time.Second)
	if run.failed != 0 {
		t.Fatalf("%d failed batches for one answer from another view (last: %v)", run.failed, run.lastErr)
	}
	assertCommittedInOrder(t, run, catchUpBase, blocks)
}

func TestPersistentBindingMismatchStillFailsTheBatch(t *testing.T) {
	ctx := context.Background()
	options := catchUpOptions(t)
	const blocks = 64
	node, endpoint := newCatchUpNode(t, *options.Anchor, catchUpBase, blocks)
	node.otherView[catchUpBase+10] = func(int) bool { return true }
	client := catchUpClient(t, ctx, endpoint)
	err := commitCatchUpRange(ctx, client, options, catchUpBase, catchUpBase+63)
	if !errors.Is(err, ErrBinding) {
		t.Fatalf("a persistent answer from another view must fail the batch as a binding mismatch: %v", err)
	}
	if err = commitCatchUpRange(ctx, client, options, catchUpBase, catchUpBase+9); err != nil {
		t.Fatalf("blocks below the mismatch: %v", err)
	}
}

func TestCatchUpThroughputUnderRateLimit(t *testing.T) {
	ctx := context.Background()
	options := catchUpOptions(t)
	const blocks = 384
	node, endpoint := newCatchUpNode(t, *options.Anchor, catchUpBase, blocks)
	node.limit.Store(6)
	client := catchUpClient(t, ctx, endpoint)
	// The processor waits five seconds after a failed batch.
	run := catchUp(t, ctx, client, options, catchUpBase, blocks, 5*time.Second, 60*time.Second)
	rate := float64(len(run.committed)) / run.elapsed.Seconds()
	t.Logf("catch-up under rate limit: %d blocks in %s = %.1f blocks/s; failed batches %d; node requests %d, refused %d", len(run.committed), run.elapsed.Round(time.Millisecond), rate, run.failed, node.requests.Load(), node.refused.Load())
	assertCommittedInOrder(t, run, catchUpBase, blocks)
	// A failed batch costs five seconds, so a reader that fails batches
	// under the limit cannot reach this rate.
	if run.failed != 0 || rate < 40 {
		t.Fatalf("catch-up too slow under rate limit: %.1f blocks/s, %d failed batches", rate, run.failed)
	}
}
