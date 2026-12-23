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

func TestStalePriceAges(t *testing.T) {
	s := bookState{}
	s.Head.Timestamp = hexutil.Uint64(123)
	s.Feed.TimestampMs = 120000
	ages := s.freshnessAges(PilotConfig{PriceSeconds: 10}, 125000)
	if ages.SourceAgeMS != 5000 || ages.SourceBoundMS != 10000 || ages.PinnedHeadAgeMS != 2000 || ages.HeadBoundMS != 5000 {
		t.Fatalf("unexpected ages: %+v", ages)
	}
}

func TestStaleHaltFormatter(t *testing.T) {
	ages := stalePriceAges{SourceAgeMS: 11000, SourceBoundMS: 10000, PinnedHeadAgeMS: 6000, HeadBoundMS: 5000}
	want := `halt="stale price" incident=abc source_age_ms=11000 source_bound_ms=10000 pinned_head_age_ms=6000 head_bound_ms=5000`
	if got := formatHalt("stale price", "abc", &ages); got != want {
		t.Fatalf("got %q, want %q", got, want)
	}
	if got := formatHalt("daily loss", "abc", &ages); got != `halt="daily loss" incident=abc` {
		t.Fatalf("non-stale halt changed: %q", got)
	}
}

func TestWatchdogCancellationWindowCanHealAfterEmergency(t *testing.T) {
	p := pilot{state: pilotJournal{Attempts: make([]pilotAttempt, 6)}}
	for i := range p.state.Attempts {
		p.state.Attempts[i].Intent.Request.Method = CancelClient
		p.state.Attempts[i].Intent.Nonce = 33917 + uint64(i)
	}
	// The step deadline happens before the remaining cancellations are mined.
	settledBefore := p.settled()
	cancellationsOnly := cancellationDrain(p.state.Attempts)
	if healAllowed(false, "watchdog timeout", settledBefore, cancellationsOnly, true, settledBefore) {
		t.Fatal("unsettled cancellations unexpectedly heal before emergency")
	}
	// emergency() then proves the six cancellations and settles the journal.
	for i := range p.state.Attempts {
		p.state.Attempts[i].Block = uint64(i + 1)
	}
	if !healAllowed(false, "watchdog timeout", settledBefore, cancellationsOnly, true, p.settled()) {
		t.Fatal("watchdog cancellation window did not resume after clean emergency")
	}
}

func TestHealAllowedKeepsFinalStopsFinal(t *testing.T) {
	for _, reason := range []string{"stale price", "expired approval", "daily loss", "total loss", "session ended", "operator stop", "signal", "nonce mismatch", "revert", "placement revert", "admission failure"} {
		if reason == "stale price" || reason == "expired approval" {
			if !healAllowed(false, reason, true, false, true, true) {
				t.Fatalf("transient reason %q no longer heals when settled", reason)
			}
			continue
		}
		if healAllowed(false, reason, true, false, true, true) {
			t.Fatalf("final reason %q healed", reason)
		}
	}
	if healAllowed(false, "watchdog timeout", false, true, false, true) {
		t.Fatal("unclean emergency healed")
	}
	if healAllowed(true, "watchdog timeout", false, true, true, true) {
		t.Fatal("startup halt healed without reset")
	}
	if healAllowed(false, "watchdog timeout", false, false, true, true) {
		t.Fatal("placement or mixed timeout healed")
	}
}

func TestCancellationDrainClassification(t *testing.T) {
	makeAttempt := func(method Method, block uint64) pilotAttempt {
		return pilotAttempt{Intent: Envelope{Nonce: 33917, Request: Request{Method: method}}, Block: block}
	}
	if !cancellationDrain([]pilotAttempt{makeAttempt(CancelClient, 0), makeAttempt(CancelClient, 0)}) {
		t.Fatal("cancellations not classified")
	}
	if cancellationDrain([]pilotAttempt{makeAttempt(Place, 0)}) || cancellationDrain([]pilotAttempt{makeAttempt(CancelClient, 0), makeAttempt(Place, 0)}) {
		t.Fatal("placement or mixed attempts classified as cancellation drain")
	}
	if cancellationDrain([]pilotAttempt{makeAttempt(Place, 1)}) {
		t.Fatal("settled attempts counted as an unsettled drain")
	}
}

func TestFormatUnsettled(t *testing.T) {
	w := []pilotAttempt{
		{Intent: Envelope{Nonce: 33917, Request: Request{Method: CancelClient}}},
		{Intent: Envelope{Nonce: 33918, Request: Request{Method: CancelClient}}},
		{Intent: Envelope{Nonce: 33919, Request: Request{Method: Place}}},
	}
	got, ok := formatUnsettled(w, 33917, true, 5*time.Second)
	if !ok || got != "unsettled method=mixed first_nonce=33917 count=3 committed=33917 elapsed_ms=5000" {
		t.Fatalf("unexpected unsettled line %q", got)
	}
	if _, ok := formatUnsettled([]pilotAttempt{{Block: 1}}, 0, false, time.Second); ok {
		t.Fatal("settled window emitted an unsettled line")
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
	p := pilot{cfg: PilotDefaults(), timing: new(pilotTiming)}
	s := bookState{Mark: big.NewInt(1)}
	s.Head.Timestamp = hexutil.Uint64(time.Now().Unix())
	s.Feed.TimestampMs = uint64(time.Now().UnixMilli())
	s.Feed.IndexPrice = big.NewInt(1)
	s.Feed.Sources = 1
	s.Feed.Fresh = true
	if !p.fits(context.Background(), s, 0, 6) {
		t.Fatal("fresh price declined")
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()
	if p.fits(ctx, s, 0, 1) {
		t.Fatal("no settlement reserve")
	}
	s.Head.Timestamp -= 5
	if p.fits(context.Background(), s, 0, 1) {
		t.Fatal("expired head")
	}
	s.Head.Timestamp += 5
	s.Feed.TimestampMs -= 9800
	if p.fits(context.Background(), s, 0, 1) {
		t.Fatal("price expires during submission")
	}
}

func TestMeasuredPilotBudget(t *testing.T) {
	p := pilot{cfg: PilotDefaults(), timing: new(pilotTiming)}
	for i := 0; i < 100; i++ {
		p.timing.record(time.Duration(i+1) * time.Millisecond)
	}
	if n, d, _ := p.timing.stats(); n != 100 || d != 95*time.Millisecond {
		t.Fatal(n, d)
	}
	for i := 0; i < 6; i++ {
		p.timing.record(time.Second)
	}
	if n, d, _ := p.timing.stats(); n != 106 || d != time.Second {
		t.Fatal(n, d)
	}
	for d, want := range map[time.Duration]time.Duration{15 * time.Millisecond: 4 * time.Second, 300 * time.Millisecond: 7800 * time.Millisecond, time.Second: 10 * time.Second} {
		if got := p.budget(d); got != want {
			t.Fatal(d, got, want)
		}
	}
}

func TestPilotRestartLimits(t *testing.T) {
	var p pilot
	for i := 0; i < 12; i++ {
		if !p.restartSlot(10000 + int64(i)) {
			t.Fatal(i)
		}
	}
	if p.restartSlot(13599) || !p.restartSlot(13600) || p.restartSlot(13600) {
		t.Fatal("rolling hour")
	}
	p.state.Attempts = []pilotAttempt{{}}
	if p.settled() {
		t.Fatal("unresolved nonce")
	}
	for _, reason := range []string{"daily loss", "total loss", "nonce mismatch", "operator stop", "signal", "placement revert", "admission failure"} {
		p.state.Halt = "stale price"
		p.stop(reason)
		p.stop("watchdog timeout")
		if p.state.Halt != reason || transient(reason) {
			t.Fatal(reason)
		}
	}
}
