// Package preview holds volatile comparison data. Only the normal projection
// pipeline may publish final rows.
package preview

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/decode"
	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/kernel"
	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/receipt"
	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/store"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/config/deployment"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
)

const blocks = 3

const (
	// A row is shown until its block is read; this bounds a stalled reader.
	pendingFor = 15 * time.Second
	// A read row stays until its published row has reached the page.
	committedFor = 3500 * time.Millisecond
	maxListeners = 512
)

type key struct {
	hash common.Hash
	ord  uint32
}
type row struct {
	Pool, Hash, Sender, Side, Token, Quote, Seq, Ord string
	PriceWad, Height, Index, LogIndex                string
	seq                                              uint64
	hidden                                           bool
	awaitQualification                               bool

	height   uint64
	log      kernel.Log
	received time.Time
	relayed  int64
}
type observation struct {
	at       time.Time
	height   uint64
	receipts []*receipt.QualifiedReceipt
}
type Overlay struct {
	stats            kernel.Counters
	matched, dropped atomic.Uint64
	commits          chan observation
	mu               sync.Mutex
	rows             map[key]row
	listeners        map[chan struct{}]subscription
	poolListeners    int
	listListeners    int

	emitter  common.Address
	decoder  *decode.Decoder
	manifest deployment.Manifest

	logger *slog.Logger
	height uint64
}

type subscription struct {
	pools map[string]struct{}
	list  bool
}

func New(emitter string, logger *slog.Logger) *Overlay {
	return &Overlay{manifest: deployment.Current(), commits: make(chan observation, 4), rows: make(map[key]row), emitter: common.HexToAddress(emitter), decoder: decode.NewDecoder(), logger: logger}
}

// EnableDisplay switches on the volatile SSE surface. Shadow mode leaves the
// comparison observer's behaviour unchanged and has no HTTP route.
func (o *Overlay) EnableDisplay() { o.listeners = make(map[chan struct{}]subscription) }

func (o *Overlay) notify(pool string) {
	if o.listeners == nil {
		return
	}
	for ch, subscribed := range o.listeners {
		_, interested := subscribed.pools[pool]
		if pool == "" || interested {
			select {
			case ch <- struct{}{}:
			default:
			}
		}
	}
}

func (o *Overlay) resetDisplay() {
	if o.listeners == nil {
		return
	}
	o.mu.Lock()
	defer o.mu.Unlock()
	for k, r := range o.rows {
		if r.LogIndex != "" {
			continue
		}
		r.hidden = true
		o.rows[k] = r
	}
	o.notify("")
}

func (o *Overlay) Accept(f kernel.Frame) bool {
	now := time.Now()
	o.mu.Lock()
	defer o.mu.Unlock()
	if f.From == (common.Address{}) {
		return false
	}
	if f.Height <= o.height {
		return true
	}
	matched := false
	for i, l := range f.Logs {
		if l.Address == (common.Address{}) || (l.Address != o.emitter && l.Address != decode.LaunchpadPrecompileAddress) {
			continue
		}
		if !matched {
			o.matched.Add(1)
			matched = true
		}
		if len(l.Data) > 4096 || l.Ord == nil || int(*l.Ord) != i || len(l.Topics) > 4 {
			return false
		}
		ev, err := o.decoder.Decode(types.Log{Address: l.Address, Topics: l.Topics, Data: l.Data, TxHash: f.Hash, BlockNumber: f.Height, Index: uint(i)})
		if err != nil {
			return false
		}
		if ev == nil || ev.EventName != "Swap" {
			continue
		}
		pool, ok := ev.Args["poolId"].(string)
		if !ok || common.HexToAddress(pool) == (common.Address{}) || common.HexToAddress(pool) == l.Address || len(pool) != 66 || !strings.HasPrefix(pool, "0x000000000000000000000000") {
			return false
		}
		input, a := ev.Args["amountIn"].(string)
		output, b := ev.Args["amountOut"].(string)
		buy, c := ev.Args["isBuy"].(bool)
		price, valid := ev.Args["price"].(string)
		if !a || !b || !c || !valid || price == "0" || input == "0" || output == "0" || len(o.rows) >= 1024 {
			return false
		}
		r := row{Pool: "0x" + pool[26:], Sender: strings.ToLower(f.From.Hex()), Hash: strings.ToLower(f.Hash.Hex()), Token: output, Quote: input, Side: "buy", Seq: fmt.Sprint(f.Seq), Ord: fmt.Sprint(i), PriceWad: price, Height: fmt.Sprint(f.Height), Index: fmt.Sprint(f.Index), seq: f.Seq, height: f.Height, log: l, received: now, relayed: f.RelayedAtMs}
		if !buy {
			r.Side = "sell"
			r.Token, r.Quote = input, output
		}
		// Preview has no discovery epochs. Wait for the canonical decision on
		// listed addresses so a rehydrated market can still win.
		r.awaitQualification = receipt.OldPoolCandidate(o.manifest, common.HexToAddress(pool))
		r.log.Data = bytes.Clone(l.Data)
		r.log.Topics = slices.Clone(l.Topics)
		o.rows[key{f.Hash, *l.Ord}] = r
		o.notify(r.Pool)
	}
	return true
}

// Reconcile only after the canonical transaction has committed. A receipt
// ordinal includes unrelated logs and is not the global block log index.
// The processor hands off immutable qualified receipts without waiting for
// decoding, logging or the network. Count overload instead of blocking.
func (o *Overlay) Commit(_ context.Context, b store.CanonicalBatch, receipts []*receipt.QualifiedReceipt) {
	select {
	case o.commits <- observation{time.Now(), uint64(b.Blocks[len(b.Blocks)-1].Height), receipts}:
	default:
		o.dropped.Add(1)
	}
}

func (o *Overlay) compare(ctx context.Context, c observation) {
	now, receipts := c.at, c.receipts
	o.mu.Lock()
	defer o.mu.Unlock()
	o.height = c.height
	if len(o.rows) == 0 {
		return
	}
	seen := make(map[common.Hash]bool)
	for _, q := range receipts {
		logs, err := q.SourceLogs(ctx)
		if err != nil {
			clear(o.rows)
			o.notify("")
			o.logger.Warn("trade comparison unavailable")
			return
		}
		omitted := q.OmittedTrades()
		for n, l := range logs {
			seen[l.TxHash] = true
			k := key{l.TxHash, uint32(n)}
			r, ok := o.rows[k]
			if !ok || r.LogIndex != "" {
				continue
			}
			equal := l.BlockNumber == r.height && l.Address == r.log.Address && bytes.Equal(l.Data, r.log.Data) && slices.Equal(l.Topics, r.log.Topics)
			if equal && slices.ContainsFunc(omitted, func(trade receipt.OmittedTrade) bool { return trade.LogIndex == l.Index }) {
				delete(o.rows, k)
				continue
			}
			index := strconv.FormatUint(uint64(l.Index), 10)
			if equal {
				fills, e := q.Fills(ctx)
				equal = e == nil && slices.ContainsFunc(fills, func(f accounting.FillV1) bool {
					return f.Position.LogIndex == index && f.Position.TransactionHash == r.Hash && f.PoolAddress == r.Pool && f.Side == r.Side && f.TokenAmountRaw == r.Token && f.USDLAmountRaw == r.Quote && f.Attribution.TransactionSender == r.Sender
				})
			}
			o.record(r, equal, now)
			if equal && o.listeners != nil && !r.hidden {
				r.awaitQualification = false
				r.LogIndex, r.received = index, now
				o.rows[k] = r
			} else {
				delete(o.rows, k)
			}
			o.notify(r.Pool)
		}
	}
	for k, r := range o.rows {
		if r.LogIndex == "" && (seen[k.hash] || (o.height >= r.height && o.height-r.height >= blocks)) {
			o.record(r, false, now)
			delete(o.rows, k)
			o.notify(r.Pool)
		}
	}
}

func (o *Overlay) record(r row, equal bool, now time.Time) {
	o.logger.Info("trade preview", "seq", r.Seq, "tx", r.Hash, "ordinal", r.Ord,
		"equal", equal, "lead_ms", now.UnixMilli()-r.relayed,
		"native", o.stats.Native.Load(), "evm", o.stats.EVM.Load(), "matched", o.matched.Load(),
		"gaps", o.stats.Gaps.Load(), "skipped", o.stats.Skipped.Load(), "reconnects", o.stats.Reconnects.Load(), "dropped_batches", o.dropped.Load())
}

func (o *Overlay) Run(ctx context.Context, reader kernel.Reader) {
	reader.Stats = &o.stats
	go reader.Run(ctx, o.Accept, func() {
		o.resetDisplay()
		o.logger.Warn("trade stream interrupted", "gaps", o.stats.Gaps.Load(), "skipped", o.stats.Skipped.Load(), "reconnects", o.stats.Reconnects.Load())
	})
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case c := <-o.commits:
			o.compare(ctx, c)
		case now := <-tick.C:
			o.expire(now)
		}
	}
}

func (o *Overlay) expire(now time.Time) {
	o.mu.Lock()
	defer o.mu.Unlock()
	for k, r := range o.rows {
		age := now.Sub(r.received)
		if r.LogIndex != "" {
			if age >= committedFor {
				delete(o.rows, k)
				o.notify(r.Pool)
			}
			continue
		}
		if o.listeners != nil && !r.hidden && age >= pendingFor {
			r.hidden = true
			o.rows[k] = r
			o.notify(r.Pool)
		}
		if age >= time.Minute {
			o.logger.Warn("trade comparison unavailable", "seq", r.Seq, "ordinal", r.Ord)
			delete(o.rows, k)
		}
	}
}

func (o *Overlay) snapshot(pool string) []row {
	return o.snapshotPools(map[string]struct{}{pool: {}})
}

func (o *Overlay) snapshotPools(pools map[string]struct{}) []row {
	o.mu.Lock()
	defer o.mu.Unlock()
	rows := make([]row, 0)
	for _, r := range o.rows {
		if _, wanted := pools[r.Pool]; wanted && !r.hidden && !r.awaitQualification {
			rows = append(rows, r)
		}
	}
	slices.SortFunc(rows, func(a, b row) int {
		if a.seq != b.seq {
			return cmp.Compare(b.seq, a.seq)
		}
		return cmp.Compare(*b.log.Ord, *a.log.Ord)
	})
	return rows
}

// ServeHTTP exposes only the display stream. It is installed only when the
// explicit display flag is false, and drops slow or excessive viewers.
func (o *Overlay) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	pool := strings.ToLower(r.URL.Query().Get("pool"))
	poolsValue, hasPools := r.URL.Query()["pools"]
	var pools map[string]struct{}
	if len(poolsValue) == 1 {
		parts := strings.Split(poolsValue[0], ",")
		if len(parts) == 0 || len(parts) > 50 {
			http.NotFound(w, r)
			return
		}
		pools = make(map[string]struct{}, len(parts))
		for _, part := range parts {
			if len(part) != 42 || !common.IsHexAddress(part) || part != strings.ToLower(part) {
				http.NotFound(w, r)
				return
			}
			if _, exists := pools[part]; exists {
				http.NotFound(w, r)
				return
			}
			pools[part] = struct{}{}
		}
	}
	if r.Method != http.MethodGet || o.listeners == nil || (hasPools && len(pools) == 0) || (!hasPools && (!common.IsHexAddress(pool) || len(pool) != 42)) || (hasPools && pool != "") {
		http.NotFound(w, r)
		return
	}
	if !hasPools {
		pools = map[string]struct{}{pool: {}}
	}
	wake := make(chan struct{}, 1)
	o.mu.Lock()
	isList := hasPools
	if (isList && o.listListeners >= maxListeners) || (!isList && o.poolListeners >= maxListeners) {
		o.mu.Unlock()
		w.WriteHeader(http.StatusServiceUnavailable)
		return
	}
	o.listeners[wake] = subscription{pools: pools, list: isList}
	if isList {
		o.listListeners++
	} else {
		o.poolListeners++
	}
	o.mu.Unlock()
	defer func() {
		o.mu.Lock()
		if sub, ok := o.listeners[wake]; ok {
			if sub.list {
				o.listListeners--
			} else {
				o.poolListeners--
			}
			delete(o.listeners, wake)
		}
		o.mu.Unlock()
	}()
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Accel-Buffering", "no")
	controller := http.NewResponseController(w)
	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Minute)
	defer cancel()
	tick := time.NewTicker(2 * time.Second)
	defer tick.Stop()
	for {
		data, err := json.Marshal(o.snapshotPools(pools))
		if err != nil {
			return
		}
		if err := controller.SetWriteDeadline(time.Now().Add(3 * time.Second)); err != nil {
			return
		}
		if _, err = fmt.Fprintf(w, "data: %s\n\n", data); err != nil || controller.Flush() != nil {
			return
		}
		select {
		case <-ctx.Done():
			return
		case <-wake:
		case <-tick.C:
		}
	}
}
