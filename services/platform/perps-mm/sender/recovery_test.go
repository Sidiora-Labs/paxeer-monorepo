package sender

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/sim"
)

type outcome struct {
	Book  map[string]Order
	Head  string
	Nonce uint64
}

// Inject failure immediately after each write barrier, and on both
// external side effects before local acknowledgement. The new manager
// receives only the file and the same independent simulated sequencer.
func scenario(t *testing.T, point string, occurrence int) outcome {
	r := setup(t)
	crashed := false
	r.m.crash = func(event string) {
		if event == point {
			occurrence--
			if occurrence == 0 {
				panic("power loss")
			}
		}
	}
	run := func(fn func()) {
		defer func() {
			if p := recover(); p != nil {
				if p != "power loss" {
					panic(p)
				}
				crashed = true
				r.restart()
				v, err := r.f.Snapshot()
				must(t, err)
				if v.Committed+uint64(len(v.Pending)) < uint64(len(r.m.State().Transactions)) {
					must(t, r.m.Retry(v.Committed))
				}
			}
		}()
		fn()
	}
	run(func() { r.send(bid()) })
	run(func() { r.step() })
	run(func() { r.step(taker("300")) })
	run(func() { r.send(cancel(r.order(0).Client)) })
	run(func() { r.step() })
	run(func() { r.send(bid()) })
	run(func() { r.step(sim.Call{Op: "pause"}) })
	run(func() { r.step(sim.Call{Op: "resume"}) })
	run(func() { r.send(bid()) })
	run(func() {
		c := taker("1200")
		c.Priority = 1
		r.step(c)
	})
	run(func() { r.send(bid()) })
	run(func() { r.step() })
	run(func() {
		b := block(r.height + 1)
		b.TimeMS = (start + 31) * 1000
		must(t, r.f.Step(b))
		must(t, r.m.Sync())
	})
	if point != "" && !crashed {
		t.Fatal("transition never reached")
	}
	s := r.m.State()
	if s.Committed != 5 || r.order(0).Status != Cancelled || r.order(2).Status != Rejected ||
		r.order(3).Status != Filled || r.order(4).Status != Expired {
		t.Fatal(s)
	}
	return outcome{s.Orders, s.Head, s.Committed}
}

func TestCrash(t *testing.T) {
	want := scenario(t, "", 0)
	for _, point := range []string{"reserved", "after sign", "signed", "after broadcast", "submitted", "receipted", "checkpoint"} {
		n := 5
		if point == "checkpoint" {
			n = 8
		}
		for i := 1; i <= n; i++ {
			t.Run(fmt.Sprintf("%s-%d", point, i), func(t *testing.T) {
				if got := scenario(t, point, i); !reflect.DeepEqual(got, want) {
					t.Fatalf("got %+v want %+v", got, want)
				}
			})
		}
	}
}

func TestTornTailAndWatermark(t *testing.T) {
	r := setup(t)
	must(t, r.m.Import(client(0, true, 1, 33)))
	must(t, r.m.Close())
	files, _ := filepath.Glob(filepath.Join(r.dir, "*.mmj"))
	f, err := os.OpenFile(files[0], os.O_APPEND|os.O_WRONLY, 0)
	must(t, err)
	_, err = f.Write([]byte("{"))
	must(t, err)
	must(t, f.Close())
	r.open()
	r.send(bid())
	r.step()
	o := r.order(0)
	if o.Client.generation() != 34 || o.Client[8] != 0xb0 {
		t.Fatal(o)
	}
	r.send(cancel(o.Client))
	r.step()
	r.restart()
	if r.m.Import(o.Client) == nil {
		t.Fatal("duplicate")
	}
	must(t, r.m.Import(client(0, false, 1, maxGeneration)))
	if !errors.Is(r.m.Dispatch([]Request{bid()}), ErrStopped) {
		t.Fatal("generation wrap")
	}
}

func TestWindow(t *testing.T) {
	r := setup(t)
	r.cfg.Window = 2
	r.cfg.VerifiedWidth = 2
	r.restart()
	r.f.drop = true
	if r.m.Dispatch([]Request{bid()}) == nil {
		t.Fatal("drop")
	}
	if !errors.Is(r.m.Dispatch([]Request{bid()}), ErrBusy) {
		t.Fatal("gap")
	}
	r.f.drop = false
	must(t, r.m.Retry(0))
	r.send(bid())
	if !errors.Is(r.m.Dispatch([]Request{bid()}), ErrBusy) || !r.order(1).Reserved() {
		t.Fatal("window")
	}
	r.step()
	if r.m.State().Committed != 2 || r.order(0).Client == r.order(1).Client {
		t.Fatal("noncontiguous")
	}
}

func TestPullHeld(t *testing.T) {
	r := setup(t)
	must(t, r.f.Delay(2))
	r.send(bid())
	if err := r.m.Pull(); err != nil && !errors.Is(err, ErrBusy) {
		t.Fatal(err)
	}
	if !errors.Is(r.m.Retry(0), ErrStopped) {
		t.Fatal("unsafe replay")
	}
	r.restart()
	must(t, r.f.Delay(0))
	r.step()
	r.step()
	if r.m.State().Committed != 0 || !r.order(0).Reserved() {
		t.Fatal("released pending")
	}
	r.step()
	if !r.order(0).CancelRequested {
		t.Fatal("no cancel on appearance")
	}
	r.step()
	if r.order(0).Status != Cancelled || r.m.State().Stop == "" {
		t.Fatal("pull")
	}
}

func TestExpiry(t *testing.T) {
	r := setup(t)
	r.send(bid())
	r.step()
	b := block(3)
	b.TimeMS = (start + 31) * 1000
	must(t, r.f.Step(b))
	must(t, r.m.Sync())
	if r.order(0).Status != Expired || r.order(0).Reserved() {
		t.Fatal(r.order(0))
	}
	r.restart()
	if r.order(0).Status != Expired {
		t.Fatal("lost expiry")
	}
}

func TestRevalidate(t *testing.T) {
	r := setup(t)
	calls := 0
	r.m.approve = func(State, Envelope) bool { calls++; return calls == 1 }
	if !errors.Is(r.m.Dispatch([]Request{bid()}), ErrApproval) || len(r.f.sends) != 0 || !r.order(0).Reserved() {
		t.Fatal("risk changed")
	}
}

func TestAllowlist(t *testing.T) {
	for name, edit := range map[string]func(*Request){
		"withdraw":       func(q *Request) { q.Method = "withdraw" },
		"tick":           func(q *Request) { q.Limit = "60000000000000000000001" },
		"lot":            func(q *Request) { q.Base = "20000000000000001" },
		"minimum":        func(q *Request) { q.Base = "10000000000000" },
		"zero":           func(q *Request) { q.Deadline = 0 },
		"renew":          func(q *Request) { q.Deadline = start + 10 },
		"ttl":            func(q *Request) { q.Deadline = start + 31 },
		"market":         func(q *Request) { q.Market = 11 },
		"gas":            func(q *Request) { q.PriceWei = "-1" },
		"noncanonical":   func(q *Request) { q.Base = "01" },
		"fake emergency": func(q *Request) { q.Priority = Emergency },
	} {
		t.Run(name, func(t *testing.T) {
			r := setup(t)
			q := bid()
			edit(&q)
			if r.m.Dispatch([]Request{q}) == nil || len(r.f.sends) > 0 || len(r.m.State().Transactions) > 0 {
				t.Fatal("invalid accepted")
			}
			files, _ := filepath.Glob(filepath.Join(r.dir, "*.mmj"))
			data, err := os.ReadFile(files[0])
			must(t, err)
			if !bytes.Contains(data, []byte("refused")) {
				t.Fatal("unlogged refusal")
			}
		})
	}
	r := setup(t)
	r.send(bid())
	e := r.m.State().Transactions[0].Envelope
	for _, change := range []func(*Envelope){func(x *Envelope) { x.Value = 1 }, func(x *Envelope) { x.Chain = 1 }, func(x *Envelope) { x.To = "0x1020" }} {
		x := e
		change(&x)
		if _, err := x.wire(); err == nil {
			t.Fatal("unsafe envelope")
		}
	}
}

func TestAdmission(t *testing.T) {
	r := setup(t)
	r.cfg.Account.Cancel = 200
	r.restart()
	r.send(bid())
	r.step()
	if err := r.m.Dispatch([]Request{bid()}); !errors.Is(err, ErrCapacity) {
		t.Fatal(err)
	}
	r.send(cancel(r.order(0).Client))
	r.step()
	if r.order(0).Status != Cancelled {
		t.Fatal("drain blocked")
	}
}

func TestCapacityAndPriority(t *testing.T) {
	for _, tc := range []struct {
		n    int
		want time.Duration
	}{{13, 6 * time.Second}, {15, 6800 * time.Millisecond}, {120, 48800 * time.Millisecond}, {136, 55200 * time.Millisecond}} {
		d, err := DrainTime(tc.n, 2500, 800*time.Millisecond)
		must(t, err)
		if d != tc.want {
			t.Fatal(d)
		}
	}
	if d, _ := DrainTime(136, 26160, 800*time.Millisecond); d > 6*time.Second {
		t.Fatal(d)
	}
	if _, err := DrainTime(1, 0, 0); err == nil {
		t.Fatal("unknown rate")
	}
	q := Rank([]Request{{Priority: Renewal, Due: 2}, {Priority: Renewal, Due: 1}, {Priority: Emergency, Loss: "2"}, {Priority: Emergency, Loss: "10"}}, 0)
	if q[0].Loss != "10" || q[2].Due != 1 {
		t.Fatal(q)
	}
	c := config()
	var h []stamp
	for i := 0; i < 8; i++ {
		if c.allowed(h, stamp{}) != (i < 4) || !c.allowed(h, stamp{Emergency: true}) {
			t.Fatal(i)
		}
		h = append(h, stamp{})
	}
	if c.allowed(h, stamp{Emergency: true}) || !c.allowed(h, stamp{At: int64(time.Second)}) {
		t.Fatal("rolling market")
	}
	for i := range h {
		h[i].Market = 1
	}
	c.AccountCap = 8
	if c.allowed(h, stamp{Emergency: true}) {
		t.Fatal("rolling account")
	}
}

func TestRewindPlacement(t *testing.T) {
	r := setup(t)
	r.send(bid())
	r.step()
	r.step(taker("300"))
	old := r.order(0)
	must(t, r.f.Rewind(2))
	r.height = 1
	r.restart()
	if x := r.m.State().Transactions[0]; x.Approved != "" || x.Included != "" || x.Phase != Signed || r.order(0).Status != Unknown || !r.order(0).Reserved() {
		t.Fatal("lost orphan reservation", x)
	}
	if !errors.Is(r.m.Dispatch([]Request{bid()}), ErrBusy) {
		t.Fatal("replaced orphaned nonce")
	}
	must(t, r.m.Retry(0))
	r.step()
	r.step(taker("300"))
	if r.order(0) != old || !bytes.Equal(r.f.sends[0], r.f.sends[1]) {
		t.Fatal(r.order(0), old)
	}
}

func TestRevocationSurvivesRestart(t *testing.T) {
	r := setup(t)
	r.send(bid())
	r.m.approve = func(_ State, e Envelope) bool { return e.Request.Method != Place }
	must(t, r.m.Sync())
	r.restart()
	if !errors.Is(r.m.Retry(0), ErrApproval) {
		t.Fatal("replayed revoked intent")
	}
	r.step()
	if !r.order(0).CancelRequested || len(r.f.sends) != 2 {
		t.Fatal("missing emergency cancel")
	}
	r.step()
	if r.order(0).Status != Cancelled {
		t.Fatal(r.order(0))
	}
}

func TestForeignWriterBeforeSign(t *testing.T) {
	r := setup(t)
	r.m.approve = func(State, Envelope) bool {
		r.f.mutate = func(v *View) { v.Pending[0] = "foreign" }
		return true
	}
	if !errors.Is(r.m.Dispatch([]Request{bid()}), ErrStopped) || len(r.f.sends) != 0 || r.m.State().Stop == "" {
		t.Fatal("failed to recheck pending prefix")
	}
}

func TestMissedDecision(t *testing.T) {
	r := setup(t)
	r.m.approve = func(State, Envelope) bool { r.now = r.now.Add(101 * time.Millisecond); return true }
	if !errors.Is(r.m.Dispatch([]Request{bid()}), ErrApproval) || len(r.f.sends) != 0 {
		t.Fatal("signed late")
	}
}

func TestAcknowledgementLimit(t *testing.T) {
	for _, clock := range []string{"head", "wall"} {
		t.Run(clock, func(t *testing.T) {
			r := setup(t)
			r.cfg.Window = 2
			r.cfg.VerifiedWidth = 2
			r.restart()
			must(t, r.f.Delay(4))
			r.f.lose = true
			r.send(bid())
			if clock == "head" {
				r.step()
				r.step()
			} else {
				r.now = r.now.Add(1200 * time.Millisecond)
			}
			if !errors.Is(r.m.Dispatch([]Request{bid()}), ErrBusy) || !r.order(0).Reserved() {
				t.Fatal("ack timeout did not freeze additions")
			}
		})
	}
}

func TestConfigBounds(t *testing.T) {
	for _, change := range []func(*Config){
		func(c *Config) { c.Window = 2 },
		func(c *Config) { c.Window = 17; c.VerifiedWidth = 17 },
		func(c *Config) { c.MarketCap = 9 },
		func(c *Config) { c.AccountCap = 61 },
		func(c *Config) { c.Decision = 101 * time.Millisecond },
		func(c *Config) { c.AckBlocks = 3 },
		func(c *Config) { c.Ack = 1201 * time.Millisecond },
		func(c *Config) { c.Drain = 6001 * time.Millisecond },
		func(c *Config) { c.TTL = 14 * time.Second },
		func(c *Config) { c.Renew = 7 * time.Second },
		func(c *Config) { c.Account.Tail = -1 },
	} {
		c := config()
		change(&c)
		if c.validate() == nil {
			t.Fatal(c)
		}
	}
}

func TestEmergencyPreemptsOrdinary(t *testing.T) {
	r := setup(t)
	r.send(bid())
	r.step()
	for range 3 {
		invalid := bid()
		invalid.Base = "malformed"
		if !errors.Is(r.m.Dispatch([]Request{invalid}), ErrInvalid) {
			t.Fatal("expected refusal")
		}
	}
	r.restart()
	if !errors.Is(r.m.Dispatch([]Request{bid()}), ErrBudget) {
		t.Fatal("refusals not charged")
	}
	must(t, r.m.Dispatch([]Request{bid(), cancel(r.order(0).Client)}))
	r.step()
	if r.order(0).Status != Cancelled {
		t.Fatal("ordinary cap blocked emergency")
	}
}
