package sender

import (
	"context"
	"errors"
	"math/big"
	"os"
	"path/filepath"
	"syscall"
	"testing"
	"time"

	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/crypto"
)

func TestPilotKeyAndLock(t *testing.T) {
	cfg := PilotDefaults()
	cfg.Directory = t.TempDir()
	cfg.KeyFile = filepath.Join(cfg.Directory, "pilot")
	key, err := crypto.GenerateKey()
	must(t, err)
	cfg.Account = crypto.PubkeyToAddress(key.PublicKey).Hex()
	cfg.RPC = "unreachable"
	must(t, crypto.SaveECDSA(cfg.KeyFile, key))
	file, err := privateFile(cfg.KeyFile)
	must(t, err)
	defer file.Close()
	must(t, syscall.Flock(int(file.Fd()), syscall.LOCK_EX|syscall.LOCK_NB))
	if _, err := RunPilot(context.Background(), cfg, "quote"); !errors.Is(err, syscall.EWOULDBLOCK) {
		t.Fatalf("second signer: %v", err)
	}
	must(t, os.Symlink(cfg.KeyFile, cfg.KeyFile+".link"))
	if _, err = privateFile(cfg.KeyFile + ".link"); err == nil {
		t.Fatal("followed link")
	}
	must(t, os.Chmod(cfg.KeyFile, 0644))
	if _, err = privateFile(cfg.KeyFile); err == nil {
		t.Fatal("accepted public key file")
	}
}

func TestPilotIncident(t *testing.T) {
	cfg := PilotDefaults()
	cfg.Directory = t.TempDir()
	dir, err := os.Open(cfg.Directory)
	must(t, err)
	defer dir.Close()
	p := pilot{dir: dir, cfg: cfg}
	p.stop("daily loss")
	old := p.state.StopID
	path := filepath.Join(cfg.Directory, "reset")
	must(t, os.WriteFile(path, []byte("yes"), 0600))
	if p.reset() == nil || p.state.Halt == "" {
		t.Fatal("unbound reset")
	}
	must(t, os.WriteFile(path, []byte(old), 0600))
	must(t, p.reset())
	if _, err = os.Stat(path); !errors.Is(err, os.ErrNotExist) {
		t.Fatal("reset not consumed")
	}
	p.state.Epoch++
	p.stop("daily loss")
	must(t, os.WriteFile(path, []byte(old), 0600))
	if p.reset() == nil {
		t.Fatal("reused reset")
	}
}

func TestPilotLossBoundaries(t *testing.T) {
	cfg := PilotDefaults()
	now := time.Now()
	s := bookState{Mark: dollars(60000)}
	s.Head.Timestamp = hexutil.Uint64(now.Unix())
	s.Head.Number = 1
	s.Feed = c.FeedGetPriceResultValue{IndexPrice: s.Mark, Sources: 1, Fresh: true, TimestampMs: uint64(now.UnixMilli())}
	s.Account = c.GetAccountResultState{EquityUsd: dollars(10000), Collateral: big.NewInt(10000000000), InitialMarginUsd: new(big.Int), MaintenanceMarginUsd: new(big.Int)}
	p := pilot{cfg: cfg, state: pilotJournal{Started: now.Unix(), Open: dollars(10000), Peak: dollars(10000), GasUSD: dollars(200)}}
	_, trip, err := p.observe(s)
	must(t, err)
	if trip != "daily loss" {
		t.Fatal(trip)
	}
	p.state.GasUSD = new(big.Int)
	p.state.Peak = dollars(10400)
	_, trip, err = p.observe(s)
	must(t, err)
	if trip != "total loss" {
		t.Fatal(trip)
	}
	p.state.Peak = dollars(10000)
	s.Feed.Fresh = false
	_, trip, err = p.observe(s)
	must(t, err)
	if trip != "stale price" {
		t.Fatal(trip)
	}
}

func TestPilotStopsBeforeSigning(t *testing.T) {
	p := pilot{cfg: PilotDefaults(), state: pilotJournal{Pulling: true}}
	s := bookState{Mark: dollars(60000)}
	s.Head.Timestamp = hexutil.Uint64(time.Now().Unix())
	s.Feed = c.FeedGetPriceResultValue{IndexPrice: s.Mark, Sources: 1, Fresh: true, TimestampMs: uint64(time.Now().UnixMilli())}
	if err := p.approve(s, Request{Deadline: uint64(s.Head.Timestamp) + 10, Limit: dollars(59900).String(), Buy: true}); !errors.Is(err, ErrApproval) {
		t.Fatal(err)
	}
}

func TestFundedDryPortfolio(t *testing.T) {
	cfg := PilotDefaults()
	d := dryReport{Head: pilotHead{Number: 1, Timestamp: 100}, AtMS: 100500}
	for id, price := range []int64{45000, 1400, 55} {
		m := c.Seed()[id]
		tick, lot, err := m.Steps()
		must(t, err)
		fair := dollars(price)
		d.Markets = append(d.Markets, dryMarket{
			Config: c.GetMarketConfigResultConfig{MarketId: big.NewInt(int64(id)), Symbol: m.Symbol, OracleSymbol: m.Symbol, Enabled: true, TickSize: tick, LotSize: lot},
			Feed:   c.FeedGetPriceResultValue{IndexPrice: fair, MarkPrice: fair, Height: 1, TimestampMs: 100000, Sources: 1, Fresh: true},
			Mark:   c.GetMarkPriceDetailsResult{IndexPrice: fair, MarkPrice: fair, Fresh: true},
		})
	}
	d.decide(cfg)
	if len(d.Levels) != 18 {
		t.Fatal(len(d.Levels))
	}
	for _, row := range d.Levels {
		size, ok := amount(row.USD)
		if row.Refusal != "" || !ok || size.Cmp(dollars(1000)) > 0 {
			t.Fatalf("bad level %+v", row)
		}
	}
	d.Levels = nil
	d.AtMS += int64(cfg.PriceSeconds) * 1000
	d.decide(cfg)
	for _, row := range d.Levels {
		if row.Refusal == "" {
			t.Fatal("approved stale quote")
		}
	}
	d.Levels = nil
	d.AtMS -= int64(cfg.PriceSeconds) * 1000
	cfg.CapitalUSD = 1000
	d.decide(cfg)
	for _, row := range d.Levels {
		if row.Refusal == "" {
			t.Fatal("approved beyond haircut equity")
		}
	}
}

func TestPilotCrossOnly(t *testing.T) {
	if !postOnlyCross(errors.New("execution reverted: LXP_PERPS_POST_ONLY_WOULD_CROSS")) || postOnlyCross(errors.New("execution reverted")) {
		t.Fatal("wrong post-only classification")
	}
}

func TestWindowCapacity(t *testing.T) {
	p := pilot{cfg: PilotDefaults()}
	s := bookState{Mark: dollars(60000)}
	s.Feed.IndexPrice = s.Mark
	flat, err := p.room(s, true)
	must(t, err)
	s.Position.SizeBase = flat
	s.Position.IsLong = true
	for range 2 {
		s.Orders = append(s.Orders, c.GetOrderDetailsResultDetails{IsLong: true, SizeBase: flat, FilledBase: new(big.Int)})
	}
	room, err := p.room(s, true)
	must(t, err)
	if room.Cmp(flat) >= 0 {
		t.Fatal("replaced a filled bid without capacity")
	}
	opposite, err := p.room(s, false)
	must(t, err)
	if opposite.Cmp(flat) != 0 {
		t.Fatal("wrong side clipped")
	}
}

type admissionError struct {
	code    int
	message string
}

func (e admissionError) Error() string  { return e.message }
func (e admissionError) ErrorCode() int { return e.code }

func TestClosedBlockRefusal(t *testing.T) {
	const message = "no block is open; retry"
	if !blockClosed(admissionError{-32000, message}) {
		t.Fatal("missed explicit refusal")
	}
	for _, err := range []error{nil, context.DeadlineExceeded, errors.New(message), admissionError{-32001, message}, admissionError{-32000, "sequencer: no block is open"}} {
		if blockClosed(err) {
			t.Fatalf("unsafe retry for %v", err)
		}
	}
}

func TestPlacementTimeReserve(t *testing.T) {
	cfg := PilotDefaults()
	s := bookState{}
	s.Feed.TimestampMs = uint64(time.Now().UnixMilli())
	if !sendTimeLeft(context.Background(), s, cfg) {
		t.Fatal("fresh price declined")
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	if sendTimeLeft(ctx, s, cfg) {
		t.Fatal("no reconciliation reserve")
	}
	s.Feed.TimestampMs -= cfg.PriceSeconds * 1000
	if sendTimeLeft(context.Background(), s, cfg) {
		t.Fatal("expired price")
	}
}
