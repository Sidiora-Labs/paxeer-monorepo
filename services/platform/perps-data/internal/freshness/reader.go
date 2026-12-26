// Package freshness samples the price feed's verdict for each listed market.
package freshness

import (
	"context"
	"errors"
	"log/slog"
	"math/big"
	"strings"
	"sync/atomic"
	"time"

	"github.com/ethereum/go-ethereum/accounts/abi"

	priceabi "github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/pricefeed/abi"
)

const (
	pollInterval   = 2 * time.Second
	paramsInterval = time.Minute
	retention      = 15 * time.Second
)

// Fields are nullable independently. A missing aggregate has no timestamp,
// but the chain still answers fresh=false.
type Fields struct {
	PriceTime     *uint64 `json:"price_time"`
	PriceStale    *bool   `json:"price_stale"`
	PriceMaxAgeMs *uint64 `json:"price_max_age_ms"`
}

// Source returns an immutable snapshot keyed by decimal market ID.
type Source func() map[string]Fields

func (s Source) Read() map[string]Fields {
	if s == nil {
		return nil
	}
	return s()
}

type sample struct {
	at   time.Time
	rows map[string]Fields
}

type Reader struct {
	latest atomic.Pointer[sample]
}

// Snapshot checks expiry even if a call is still in flight.
func (r *Reader) Snapshot() map[string]Fields {
	s := r.latest.Load()
	if s == nil || time.Since(s.at) >= retention {
		return nil
	}
	return s.rows
}

type callFunc func(context.Context, []byte) ([]byte, error)

// Run samples immediately and then on a fixed cadence. Neither a failed
// request nor a successful parameter read extends the life of a price.
func (r *Reader) Run(ctx context.Context, listed func() []string, call callFunc, logger *slog.Logger) {
	nextParams := time.Now()
	tick := time.NewTicker(pollInterval)
	defer tick.Stop()
	var age *uint64
	var failing bool
	for ctx.Err() == nil {
		poll, cancel := context.WithTimeout(ctx, pollInterval)
		now := time.Now()
		var paramsReady chan *uint64
		if !now.Before(nextParams) {
			nextParams = nextParams.Add(paramsInterval)
			paramsReady = make(chan *uint64, 1)
			go func() { paramsReady <- readAge(poll, call) }()
		}
		ids := listed()
		rows, err := readPrices(poll, call, ids)
		at := time.Now()
		if paramsReady != nil {
			age = <-paramsReady
		}
		cancel()
		if ctx.Err() != nil {
			return
		}
		if err == nil {
			values := make(map[string]Fields, len(ids))
			for i, p := range rows {
				stale := !p.Fresh
				fields := Fields{PriceStale: &stale, PriceMaxAgeMs: age}
				if p.TimestampMs != 0 {
					fields.PriceTime = &p.TimestampMs
				}
				values[ids[i]] = fields
			}
			r.latest.Store(&sample{at: at, rows: values})
		}
		failed := err != nil || age == nil
		if failed != failing {
			if failed {
				logger.Warn("price feed unavailable", "prices", err == nil, "params", age != nil)
			} else {
				logger.Info("price feed recovered")
			}
			failing = failed
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

var contract, contractErr = abi.JSON(strings.NewReader(priceabi.JSON))

type price struct {
	IndexPrice, MarkPrice *big.Int
	TimestampMs           uint64
	Height                int64
	Sources               uint32
	Fresh                 bool
}

type params struct {
	StalenessWindowMs, MaxClockSkewMs                uint64
	MinSources, MaxDivergenceBps, MaxDeviationBps    uint32
	MaxObservationsPerSubmission, MaxSubmissionBytes uint32
	MarkEmaTauMs                                     uint64
	MaxMarkBasisBps                                  uint32
	MaxPriceAgeMs                                    uint64
}

func readAge(ctx context.Context, call callFunc) *uint64 {
	if contractErr != nil {
		return nil
	}
	data, err := call(ctx, contract.Methods["getParams"].ID)
	var out struct{ Params params }
	if err != nil || len(data) != 10*32 || contract.UnpackIntoInterface(&out, "getParams", data) != nil || out.Params.MaxPriceAgeMs == 0 {
		return nil
	}
	return &out.Params.MaxPriceAgeMs
}

func readPrices(ctx context.Context, call callFunc, ids []string) ([]price, error) {
	if contractErr != nil {
		return nil, contractErr
	}
	markets := make([]*big.Int, len(ids))
	for i, id := range ids {
		n, ok := new(big.Int).SetString(id, 10)
		if !ok || !n.IsUint64() {
			return nil, errors.New("invalid market id")
		}
		markets[i] = n
	}
	input, err := contract.Pack("getPrices", markets)
	if err != nil {
		return nil, err
	}
	data, err := call(ctx, input)
	if err != nil {
		return nil, err
	}
	// Validate the entire ordered batch before publishing any part of it.
	var rows []price
	if len(data) != (2+6*len(ids))*32 || contract.UnpackIntoInterface(&rows, "getPrices", data) != nil || len(rows) != len(ids) {
		return nil, errors.New("invalid price batch")
	}
	for _, p := range rows {
		if p.TimestampMs == 0 && (p.Fresh || p.IndexPrice.Sign() != 0 || p.MarkPrice.Sign() != 0 || p.Sources != 0 || p.Height != 0) {
			return nil, errors.New("invalid empty price")
		}
	}
	return rows, nil
}
