package quoter

import (
	"context"
	"math/big"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/ethclient"
)

type lossHistory struct {
	clients []*ethclient.Client
	floor   uint64
}

var earliestHeight = regexp.MustCompile(`earliest available is ([0-9]+)`)

// The rate only chooses the first probe. Timestamps, including repeated
// seconds, decide the last block on or before the cutoff.
func (r *RPC) historyBlock(ctx context.Context, head *types.Header, cutoff uint64) (*types.Header, error) {
	top := head.Number.Uint64()
	if top < 1 || head.Time <= cutoff {
		return nil, errGuardState
	}
	high := top
	var best *types.Header
	low := uint64(0)
	step := minHeight(top-1, max(uint64(1), (head.Time-cutoff)*455000/86400))
	probe := top - step
	if floor := r.history.floor; floor > 0 && floor < top && floor >= top-minHeight(top, step*2) {
		probe = floor
	}
	// Below the retained range, jump straight to the advertised boundary.
	// Providers without a height hint need a bisection of the unreadable prefix.
	var pruned uint64
	for attempts := 0; attempts < 64; attempts++ {
		n := new(big.Int).SetUint64(probe)
		h, err := r.client.HeaderByNumber(ctx, n)
		if err != nil {
			msg := strings.ToLower(err.Error())
			if !strings.Contains(msg, "pruned") {
				return nil, errGuardState
			}
			pruned = probe
			best = nil
			low = 0
			r.history.floor = 0
			if match := earliestHeight.FindStringSubmatch(msg); match != nil {
				first, e := strconv.ParseUint(match[1], 10, 64)
				if e != nil || first <= probe || first > top {
					return nil, errGuardState
				}
				pruned = first - 1
				probe = first
			} else {
				if pruned >= high {
					return nil, errGuardState
				}
				probe = pruned + 1 + (high-pruned-1)/2
			}
			continue
		}
		if h == nil || h.Number == nil || h.Number.Cmp(n) != 0 || h.Time == 0 || h.Time > head.Time {
			return nil, errGuardState
		}
		if h.Time <= cutoff {
			best, low = h, probe
		} else if probe == pruned+1 {
			// Short history is usable only on a cold start.
			return h, nil
		} else {
			high = probe
		}
		if best != nil {
			if high <= low+1 {
				r.history.floor = low
				return best, nil
			}
			probe = low + (high-low)/2
		} else if pruned > 0 {
			probe = pruned + 1 + (high-pruned-1)/2
		} else {
			step = minHeight(top-1, max(step*2, (top-probe)*2))
			probe = top - step
		}
	}
	return nil, errGuardState
}

// Bind each historical read to the trading chain. Check a common height,
// including when the history service is a few blocks behind.
func (r *RPC) historyReader(ctx context.Context, c *ethclient.Client, head *types.Header) (*RPC, error) {
	if c != r.client {
		id, err := c.ChainID(ctx)
		if err != nil || r.chain == nil || id.Cmp(r.chain) != 0 {
			return nil, errGuardState
		}
		other, err := c.HeaderByNumber(ctx, head.Number)
		if err != nil {
			other, err = c.HeaderByNumber(ctx, nil)
			if err != nil || other.Number == nil || other.Number.Cmp(head.Number) >= 0 {
				return nil, errGuardState
			}
			head, err = r.client.HeaderByNumber(ctx, other.Number)
		}
		if err != nil || other.Number == nil || head.Number == nil || other.Number.Cmp(head.Number) != 0 || other.Hash() != head.Hash() {
			return nil, errGuardState
		}
	}
	return &RPC{client: c, account: r.account, maxOpenReads: r.maxOpenReads}, nil
}

func (r *RPC) sources() []*ethclient.Client {
	if r.history.clients == nil {
		return []*ethclient.Client{r.client}
	}
	return r.history.clients
}

// A slow or silent peer must leave time for the next peer and live reads.
func (r *RPC) candidate(ctx context.Context, c *ethclient.Client, head *types.Header, cutoff time.Time, maxAge time.Duration) (*RPC, *accountPoint, error) {
	ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	reader, err := r.historyReader(ctx, c, head)
	if err != nil {
		return nil, nil, err
	}
	reader.history.floor = r.history.floor
	h, err := reader.historyBlock(ctx, head, uint64(cutoff.Unix()))
	if err != nil {
		return nil, nil, err
	}
	v, err := reader.indexEquity(ctx, h, maxAge)
	if err != nil {
		return nil, nil, err
	}
	return reader, &accountPoint{Height: h.Number.Uint64(), Time: time.Unix(int64(h.Time), 0).UTC(), Equity: v, Flows: new(big.Int)}, nil
}

func minHeight(a, b uint64) uint64 {
	if a < b {
		return a
	}
	return b
}
