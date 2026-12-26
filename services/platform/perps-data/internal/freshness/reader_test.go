package freshness

import (
	"bytes"
	"context"
	"errors"
	"log/slog"
	"math/big"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/synctest"
	"time"
)

type fixture struct {
	mu                           sync.Mutex
	rows                         []price
	age                          uint64
	down, garbage, invalidParams bool
	prices, params               int
	ids                          []uint64
}

func (f *fixture) call(_ context.Context, input []byte) ([]byte, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	method, err := contract.MethodById(input)
	if err != nil {
		return nil, err
	}
	switch method.Name {
	case "getPrices":
		f.prices++
		args, err := method.Inputs.Unpack(input[4:])
		if err != nil {
			return nil, err
		}
		f.ids = nil
		for _, v := range args[0].([]*big.Int) {
			f.ids = append(f.ids, v.Uint64())
		}
	case "getParams":
		f.params++
	default:
		return nil, errors.New("unexpected method")
	}
	if f.down {
		return nil, errors.New("offline")
	}
	if method.Name == "getParams" {
		if f.invalidParams {
			return []byte{1}, nil
		}
		return method.Outputs.Pack(params{MaxPriceAgeMs: f.age})
	}
	if f.garbage {
		return []byte("bad response"), nil
	}
	return method.Outputs.Pack(f.rows)
}

// Advancing the virtual clock alone does not synchronize fixture changes
// with the next poll.
func (f *fixture) advance(d time.Duration) {
	f.mu.Lock()
	f.mu.Unlock()
	time.Sleep(d)
}

func quote(ms uint64, fresh bool) price {
	return price{IndexPrice: big.NewInt(100), MarkPrice: big.NewInt(101), TimestampMs: ms, Height: 9, Sources: 3, Fresh: fresh}
}

func TestPriceVerdicts(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		const block = 1700000000000
		f := fixture{age: 15000, rows: []price{
			quote(block-500, true),
			quote(block-86400000, false),
			quote(block, false),                                 // disabled despite a current timestamp
			quote(block+500, true),                              // within the allowed skew
			quote(block+20000, false),                           // beyond the allowed skew
			{IndexPrice: new(big.Int), MarkPrice: new(big.Int)}, // no aggregate
		}}
		ids := []string{"17", "2", "9", "4", "6", "31"}
		var reader Reader
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		go reader.Run(ctx, func() []string { f.mu.Lock(); defer f.mu.Unlock(); return ids }, f.call, slog.Default())
		synctest.Wait()
		if len(f.ids) != 6 || f.ids[0] != 17 || f.ids[5] != 31 {
			t.Fatalf("requested %v", f.ids)
		}
		first := reader.Snapshot()
		for i, id := range ids {
			row := first[id]
			if row.PriceMaxAgeMs == nil || *row.PriceMaxAgeMs != 15000 || row.PriceStale == nil || *row.PriceStale == f.rows[i].Fresh {
				t.Fatalf("verdict %s: %+v", id, row)
			}
			if i == 5 {
				if row.PriceTime != nil {
					t.Fatal("missing aggregate has a time")
				}
			} else if row.PriceTime == nil || *row.PriceTime != f.rows[i].TimestampMs {
				t.Fatalf("time for %s", id)
			}
		}
		f.rows[0].Fresh = false
		f.advance(2 * time.Second)
		synctest.Wait()
		if !*reader.Snapshot()["17"].PriceStale || *first["17"].PriceStale {
			t.Fatal("lost one stale reading or mutated prior sample")
		}
		f.rows[0].Fresh = true
		f.age = 20000
		f.advance(2 * time.Second)
		synctest.Wait()
		if *reader.Snapshot()["17"].PriceStale {
			t.Fatal("smoothed fresh reading")
		}
		f.advance(55 * time.Second)
		synctest.Wait()
		if f.prices != 30 || f.params != 1 {
			t.Fatalf("first minute: %d batches, %d parameters", f.prices, f.params)
		}
		ids = append(ids, "93")
		f.rows = append(f.rows, quote(block, true))
		f.advance(time.Second)
		synctest.Wait()
		if f.prices != 31 || f.params != 2 || *reader.Snapshot()["93"].PriceMaxAgeMs != 20000 {
			t.Fatalf("new market or parameter missing: %+v", reader.Snapshot())
		}
	})
}

func TestOutage(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		f := fixture{age: 15000, rows: []price{quote(1600000000000, true)}}
		var reader Reader
		var logs bytes.Buffer
		logger := slog.New(slog.NewTextHandler(&logs, nil))
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		go reader.Run(ctx, func() []string { return []string{"1"} }, f.call, logger)
		synctest.Wait()
		wait := func(d time.Duration) { f.advance(d); synctest.Wait() }
		check := func(known bool) {
			t.Helper()
			row := reader.Snapshot()["1"]
			if known {
				if row.PriceStale == nil || *row.PriceStale || row.PriceTime == nil || row.PriceMaxAgeMs == nil {
					t.Fatalf("lost reading at %v: %+v", time.Now(), row)
				}
			} else if row != (Fields{}) {
				t.Fatalf("expected unknown at %v: %+v", time.Now(), row)
			}
		}
		check(true)
		f.down = true
		wait(5 * time.Second)
		check(true)
		f.down = false
		wait(time.Second)
		check(true)
		f.down = true
		wait(15 * time.Second)
		check(false)
		wait(45 * time.Second)
		check(false)
		f.down = false
		wait(2 * time.Second)
		if reader.Snapshot()["1"].PriceStale == nil {
			t.Fatal("freshness did not recover")
		}
		wait(52 * time.Second)
		check(true)
		if strings.Count(logs.String(), "\n") != 4 {
			t.Fatalf("transition logs: %s", logs.String())
		}
	})
}

func TestBadPrices(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		f := fixture{age: 20000, down: true, rows: []price{quote(1, true)}}
		var reader Reader
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		go reader.Run(ctx, func() []string { return []string{"0", "7"} }, f.call, slog.Default())
		synctest.Wait()
		if reader.Snapshot() != nil {
			t.Fatal("offline start returned prices")
		}
		f.down = false
		for _, rows := range [][]price{nil, f.rows, {quote(1, true), quote(0, true)}} {
			f.garbage = rows == nil
			f.rows = rows
			f.advance(2 * time.Second)
			synctest.Wait()
			if reader.Snapshot() != nil {
				t.Fatalf("published malformed batch: %+v", rows)
			}
		}
		f.rows = []price{quote(1, false), quote(2, true)}
		f.invalidParams = true
		f.advance(54 * time.Second)
		synctest.Wait()
		row := reader.Snapshot()["7"]
		if row.PriceMaxAgeMs != nil || row.PriceStale == nil || *row.PriceStale {
			t.Fatalf("bad parameters: %+v", row)
		}
		f.garbage = true
		f.advance(14 * time.Second)
		synctest.Wait()
		if reader.Snapshot() == nil {
			t.Fatal("bad data erased good sample early")
		}
		f.advance(time.Second)
		if reader.Snapshot() != nil {
			t.Fatal("bad data extended sample lifetime")
		}
	})
}

func TestReadsDuringPoll(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		var r Reader
		ctx, cancel := context.WithCancel(t.Context())
		defer cancel()
		var calls atomic.Int64
		go r.Run(ctx, func() []string { return []string{"0"} }, func(ctx context.Context, _ []byte) ([]byte, error) {
			calls.Add(1)
			<-ctx.Done()
			return nil, ctx.Err()
		}, slog.Default())
		synctest.Wait()
		for range 20 {
			go func() {
				if r.Snapshot() != nil {
					t.Error("pending request returned a sample")
				}
			}()
		}
		synctest.Wait()
		if calls.Load() != 2 {
			t.Fatalf("expected 2 background calls, got %d", calls.Load())
		}
	})
}
