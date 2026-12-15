package sender

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/recorder"
	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/sim"
)

type testSigner struct{ salt byte }

func (s *testSigner) Sign(e Envelope, data []byte) ([]byte, error) {
	return append(append([]byte{'#', s.salt}, encode(e)...), data...), nil
}

type fault struct {
	*Simulator
	lose, drop bool
	mutate     func(*View)
	sends      [][]byte
}

func (f *fault) Snapshot() (View, error) {
	v, err := f.Simulator.Snapshot()
	if f.mutate != nil {
		f.mutate(&v)
	}
	return v, err
}
func (f *fault) Broadcast(head string, e Envelope, b []byte) (bool, error) {
	f.sends = append(f.sends, bytes.Clone(b))
	if f.drop {
		return false, errors.New("lost before admission")
	}
	ok, err := f.Simulator.Broadcast(head, e, b)
	return ok && !f.lose, err
}

const start = 1800000000

func block(h int64, calls ...sim.Call) sim.Block {
	return sim.Block{Height: h, TimeMS: start*1000 + (h-1)*400, Prices: []sim.Price{{Index: "60000"}}, Calls: calls}
}
func bid() Request {
	return Request{Method: Place, Market: 0, Buy: true, Base: "20000000000000000", Limit: "60000000000000000000000", Deadline: start + 30, Gas: 300000, PriceWei: "2", Priority: Renewal}
}
func cancel(id Client) Request {
	return Request{Method: Cancel, Market: 0, Target: id, Gas: 50000, PriceWei: "2", Priority: Emergency}
}
func taker(usd string) sim.Call {
	return sim.Call{Account: "alice", Op: "place", Type: 4, TIF: 1, USD: usd}
}
func config() Config {
	c := Defaults(400 * time.Millisecond)
	c.Account = Capacity{Mixed: 60000, Cancel: 2500, Burst: 13, Tail: 800 * time.Millisecond}
	c.Markets = map[uint64]Capacity{0: {Mixed: 8000, Cancel: 2500, Burst: 13, Tail: 800 * time.Millisecond}}
	return c
}
func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

type rig struct {
	t       *testing.T
	dir     string
	f       *fault
	signer  *testSigner
	m       *Manager
	cfg     Config
	now     time.Time
	approve Approval
	height  int64
}

func setup(t *testing.T) *rig {
	s, err := NewSimulator(sim.Scenario{Accounts: map[string]string{"house": "10000", "alice": "3000"}, Blocks: []sim.Block{block(1)}}, "house")
	must(t, err)
	must(t, s.Step(block(1)))
	r := &rig{t: t, dir: t.TempDir(), f: &fault{Simulator: s}, signer: &testSigner{}, cfg: config(), now: time.Unix(start, 0), height: 1, approve: func(State, Envelope) bool { return true }}
	r.open()
	t.Cleanup(func() {
		if r.m != nil {
			r.m.Close()
		}
	})
	return r
}
func (r *rig) open() {
	r.t.Helper()
	var err error
	r.m, err = open(r.dir, "house", r.cfg, r.f, r.signer, r.approve, func() time.Time { return r.now })
	must(r.t, err)
}
func (r *rig) restart() { must(r.t, r.m.Close()); r.open() }
func (r *rig) step(calls ...sim.Call) {
	r.t.Helper()
	r.height++
	r.now = r.now.Add(400 * time.Millisecond)
	must(r.t, r.f.Step(block(r.height, calls...)))
	if err := r.m.Sync(); err != nil {
		v, _ := r.f.Snapshot()
		r.t.Fatalf("%v %s receipts=%+v", err, r.m.State().Stop, v.Blocks[len(v.Blocks)-1].Frame.Receipts)
	}
}
func (r *rig) send(q Request) { r.t.Helper(); must(r.t, r.m.Dispatch([]Request{q})) }
func (r *rig) order(n int) Order {
	s := r.m.State()
	return s.Orders[s.Transactions[n].Client.String()]
}

func TestLife(t *testing.T) {
	r := setup(t)
	r.send(bid())
	if r.order(0).Status != Unknown {
		t.Fatal("early confirmation")
	}
	r.step()
	o := r.order(0)
	if o.Status != Resting || o.Sequence == 0 || o.ID == "" {
		t.Fatalf("%+v %+v", o, r.m.State().Transactions)
	}
	r.step(taker("300"))
	r.step(taker("300"))
	o = r.order(0)
	if o.Status != Partial || o.Filled != "10000000000000000" || !o.Reserved() {
		t.Fatal(o)
	}
	c := cancel(o.Client)
	c.Method = CancelClient
	r.send(c)
	if !r.order(0).CancelRequested || !r.order(0).Reserved() {
		t.Fatal("early release")
	}
	r.step()
	if r.order(0).Status != Cancelled || r.order(0).Reserved() {
		t.Fatal(r.order(0))
	}
	r.restart()
	if r.order(0).Status != Cancelled {
		t.Fatal("restart")
	}
}

func TestLostReceiptCongestion(t *testing.T) {
	for delay := 0; delay < 5; delay++ {
		t.Run(fmt.Sprint(delay+1), func(t *testing.T) {
			r := setup(t)
			r.f.lose = true
			must(t, r.f.Delay(delay))
			r.send(bid())
			for i := 0; i < delay; i++ {
				if r.m.State().Transactions[0].Phase != Submitted || !r.order(0).Reserved() {
					t.Fatal("assumed success")
				}
				if !errors.Is(r.m.Dispatch([]Request{bid()}), ErrBusy) {
					t.Fatal("bypassed held nonce")
				}
				r.step()
			}
			r.restart()
			r.step()
			if r.order(0).Status != Resting || r.m.State().Committed != 1 {
				t.Fatal(r.order(0))
			}
		})
	}
}

func TestCancelLosesRace(t *testing.T) {
	r := setup(t)
	r.send(bid())
	r.step()
	r.send(cancel(r.order(0).Client))
	r.step(taker("1200"))
	s := r.m.State()
	if r.order(0).Status != Filled || s.Committed != 2 || s.Transactions[1].Phase != Revert || s.Transactions[1].PaidWei != "100000" {
		t.Fatalf("%+v", s)
	}
}

func TestSameBlockFill(t *testing.T) {
	r := setup(t)
	r.send(bid())
	c := taker("1200")
	c.Priority = 1
	r.step(c)
	if o := r.order(0); o.Status != Filled || o.Filled != o.Base {
		t.Fatal(o)
	}
}

func TestRevert(t *testing.T) {
	r := setup(t)
	r.send(bid())
	r.step(sim.Call{Op: "pause"})
	s := r.m.State()
	if r.order(0).Status != Rejected || s.Transactions[0].Phase != Revert || s.Committed != 1 || s.Transactions[0].PaidWei != "600000" {
		t.Fatal(s)
	}
}

func TestRewind(t *testing.T) {
	r := setup(t)
	r.send(bid())
	r.step()
	r.step(taker("300"))
	r.send(cancel(r.order(0).Client))
	r.step()
	if r.order(0).Status != Cancelled {
		t.Fatal("expected cancel")
	}
	must(t, r.f.Rewind(2))
	must(t, r.f.Step(block(3, taker("600"))))
	must(t, r.f.Step(block(4)))
	r.restart()
	o := r.order(0)
	if o.Status != Partial || o.Filled != "10000000000000000" || !o.CancelRequested || !o.Reserved() || r.m.State().Transactions[1].Approved != "" {
		t.Fatal(o)
	}
	must(t, r.m.Retry(1))
	r.step()
	if r.order(0).Status != Cancelled || !bytes.Equal(r.f.sends[1], r.f.sends[2]) {
		t.Fatal("replay")
	}
}

func TestFence(t *testing.T) {
	r := setup(t)
	must(t, r.m.Close())
	start := make(chan struct{})
	result := make(chan *Manager, 2)
	for range 2 {
		go func() { <-start; m, _ := Open(r.dir, "house", r.cfg, r.f, r.signer, r.approve); result <- m }()
	}
	close(start)
	a, b := <-result, <-result
	if (a == nil) == (b == nil) {
		t.Fatal("expected one owner")
	}
	if a == nil {
		a = b
	}
	r.m = a
	if a.State().Epoch != 2 {
		t.Fatal("epoch")
	}
}

func TestUnknownWriter(t *testing.T) {
	for _, n := range []uint64{0, 1} {
		t.Run(fmt.Sprint(n), func(t *testing.T) {
			r := setup(t)
			r.send(bid())
			r.f.mutate = func(v *View) { v.Pending = map[uint64]string{n: "foreign"} }
			if !errors.Is(r.m.Sync(), ErrStopped) {
				t.Fatal("not stopped")
			}
			r.f.mutate = nil
			r.step()
			r.restart()
			if r.m.State().Stop == "" || !errors.Is(r.m.Dispatch([]Request{bid()}), ErrStopped) {
				t.Fatal("lost stop")
			}
		})
	}
}

func TestIdenticalRetry(t *testing.T) {
	r := setup(t)
	r.f.drop = true
	if r.m.Dispatch([]Request{bid()}) == nil {
		t.Fatal("expected ambiguity")
	}
	r.restart()
	r.f.drop = false
	must(t, r.m.Retry(0))
	must(t, r.m.Retry(0))
	if len(r.f.sends) != 3 || !bytes.Equal(r.f.sends[0], r.f.sends[1]) || !bytes.Equal(r.f.sends[1], r.f.sends[2]) {
		t.Fatal("changed bytes")
	}
	r.signer.salt++
	if !errors.Is(r.m.Retry(0), ErrStopped) || len(r.f.sends) != 3 {
		t.Fatal("accepted changed payload")
	}
	files, _ := filepath.Glob(filepath.Join(r.dir, "*.mmj"))
	seen := map[uint64]bool{}
	_, err := recorder.Replay(files[0], func(e recorder.Entry) error {
		for _, rec := range e.Batch.Records {
			if a := rec.Transaction; a != nil {
				if a.Decision != "1" || a.PayloadDigest == "" || a.Fees["priceWei"] != "2" {
					t.Fatal("missing evidence")
				}
				seen[a.Attempt] = true
			}
		}
		return nil
	})
	must(t, err)
	if len(seen) != 4 {
		t.Fatal(seen)
	}
	data, err := os.ReadFile(files[0])
	must(t, err)
	if bytes.Contains(data, r.f.sends[0]) {
		t.Fatal("persisted signed bytes")
	}
}
