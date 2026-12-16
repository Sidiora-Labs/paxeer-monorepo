package recorder

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"

	c "github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-mm/contract"
	"github.com/ethereum/go-ethereum/common/hexutil"
)

type memory map[uint64]Capture

func (m memory) Header(_ context.Context, h uint64) (Head, error) {
	if h == 10 {
		return opening().Head, nil
	}
	b, ok := m[h]
	if !ok {
		return Head{}, ErrGap
	}
	return b.Body.head(), nil
}
func (m memory) Read(_ context.Context, h uint64, _ []string) (Capture, error) {
	b, ok := m[h]
	if !ok {
		return b, ErrGap
	}
	return b, nil
}

func TestBoundaries(t *testing.T) {
	ctx := t.Context()
	dir := t.TempDir()
	if path := os.Getenv("MM_FIXTURE_OUT"); path != "" {
		must(t, os.MkdirAll(path, 0700))
		dir = path
	}
	blocks := fixture(t)
	for _, b := range blocks {
		writeJSON(t, dir, fmt.Sprint(uint64(b.Body.Number)), b)
	}
	src := Files(dir)
	j := journal(t, filepath.Join(t.TempDir(), "events"))
	r, err := Start(j, opening())
	must(t, err)
	early := r.State
	writeJSON(t, dir, "early", early)
	must(t, r.Step(ctx, src, 11))
	late := r.State
	writeJSON(t, dir, "late", late)
	must(t, r.Sync(ctx, src, 13))
	if len(r.State.Orders) != 0 {
		t.Fatal(r.State)
	}
	sum, err := Compare(ctx, src, early, late, 13)
	must(t, err)
	if sum != r.State.Digest {
		t.Fatal(sum, r.State.Digest)
	}
	t.Logf("equal from 10 and 11 through 13 %s", sum)
	var families [7]bool
	var fills, synthetics int
	_, err = Replay(j.file.Name(), func(x Entry) error {
		for _, rec := range x.Batch.Records {
			for i, present := range []bool{rec.Block != nil, rec.Input != nil, rec.Intent != nil, rec.Transaction != nil, rec.Book != nil, rec.Lifecycle != nil, rec.Portfolio != nil} {
				if present {
					families[i] = true
				}
			}
			if b := rec.Block; b != nil {
				for _, v := range b.Receipts {
					if v.Kind == "perps-endblock" {
						synthetics++
					}
				}
			}
			if l := rec.Lifecycle; l != nil && l.Name == "Fill" {
				fills++
				if l.ExactBase != units(1).String() || l.Fields["MakerFeeUsd"] != "-2" {
					t.Fatal(l)
				}
			}
			if b := rec.Book; b != nil && b.Reason == "block depth" && b.At.Height == 11 {
				if len(b.Depth) != 10 || b.Depth[3].HouseBid != units(297).String() || b.Depth[3].OtherAsk != units(303).String() || b.Depth[2].Bid != "0" {
					t.Fatal(b)
				}
			}
		}
		return nil
	})
	must(t, err)
	if fills != 1 || synthetics != 1 {
		t.Fatal(fills, synthetics)
	}
	for i, v := range families {
		if !v {
			t.Fatal(i)
		}
	}
	raw, err := os.ReadFile(j.file.Name())
	must(t, err)
	if strings.Contains(string(raw), addr(1).Hex()) {
		t.Fatal("raw identity")
	}
	late.Digest = "tampered"
	if _, err := Compare(ctx, src, early, late, 13); !errors.Is(err, ErrCorrupt) {
		t.Fatal(err)
	}
}
func TestRewindRetainsAttempts(t *testing.T) {
	ctx := t.Context()
	path := filepath.Join(t.TempDir(), "events")
	j := journal(t, path)
	r, err := Start(j, opening())
	must(t, err)
	blocks := fixture(t)
	src := memory{11: blocks[0], 12: blocks[1], 13: blocks[2]}
	must(t, r.Sync(ctx, src, 13))
	a := *blocks[2].Evidence.Extra[2].Transaction
	a.Attempt = 2
	a.State = "submitted"
	a.Inclusion = nil
	must(t, r.Observe(Record{Clock: stamp(20), Transaction: &a}))
	if err = r.Step(ctx, src, 15); !errors.Is(err, ErrGap) || !r.Invalid {
		t.Fatal(err)
	}
	replacement := empty(13)
	replacement.Body.Hash = id(213)
	replacement.Details["1"] = blocks[1].Details["1"]
	src[13] = replacement
	must(t, r.Sync(ctx, src, 13))
	if r.Invalid || r.State.Orders["1"].Remaining != units(2).String() {
		t.Fatal(r.State)
	}
	must(t, j.Close())
	r, err = Start(journal(t, path), State{})
	must(t, err)
	k := a.Key()
	if r.Attempts[k].State != "submitted" {
		t.Fatal(r.Attempts)
	}
	k.Attempt = 1
	if r.Attempts[k].State != "unknown" || r.Attempts[k].Inclusion != nil {
		t.Fatal(r.Attempts)
	}
	if r.State.Head.Hash != id(213).Hex() {
		t.Fatal(r.State)
	}
}

func TestFailures(t *testing.T) {
	for name, mutate := range map[string]func(*Capture){
		"missing detail":   func(b *Capture) { delete(b.Details, "1") },
		"wrong parent":     func(b *Capture) { b.Body.ParentHash = id(40) },
		"removed":          func(b *Capture) { b.Logs[0].Removed = true },
		"wrong checkpoint": func(b *Capture) { b.Evidence.Checksum = "wrong" },
		"missing receipt":  func(b *Capture) { b.Receipts = nil },
		"missing options":  func(b *Capture) { b.Logs = b.Logs[:3]; b.Receipts[1].Logs = b.Receipts[1].Logs[:1] },
		"duplicate log":    func(b *Capture) { b.Logs[1].LogIndex = 0 },
		"unknown topic":    func(b *Capture) { b.Logs[0].Topics[0] = id(99) },
		"wrong chain":      func(b *Capture) { b.Chain = 126 },
		"missing keeper":   func(b *Capture) { b.Evidence.Rules = "upgrade" },
		"lost log":         func(b *Capture) { b.Logs = b.Logs[:2] },
		"bad inclusion":    func(b *Capture) { b.Evidence.Extra[2].Transaction.Inclusion.Tx = 99 },
		"wrong priority":   func(b *Capture) { o := order(1, true); o.Sequence = 2; set(t, b, o); b.Evidence.Checksum = "" },
	} {
		t.Run(name, func(t *testing.T) {
			b := fixture(t)[0]
			mutate(&b)
			j := journal(t, filepath.Join(t.TempDir(), "events"))
			r, err := Start(j, opening())
			must(t, err)
			if err = r.Step(t.Context(), memory{11: b}, 11); err == nil || !r.Invalid || r.State.Head.Height != 10 {
				t.Fatal("accepted", name)
			}
		})
	}
}
func TestTriggerShrink(t *testing.T) {
	b := empty(11)
	d := order(1, true)
	d.Status = waiting
	d.OrderType = 1
	d.ReduceOnly = true
	d.TimeInForce = 0
	place(t, &b, d)
	batch, err := Reduce(opening(), b)
	must(t, err)
	for _, r := range batch.Records {
		if r.Book != nil {
			for _, v := range r.Book.Depth {
				if v.Bid != "0" {
					t.Fatal("waiting depth")
				}
			}
		}
	}
	b = empty(12)
	d.Sequence = 20
	d.Status = resting
	d.SizeBase = units(2)
	set(t, &b, d)
	logEvent(t, &b, true, c.OrderTriggered{OrderId: word(1), MarketId: word(0), MarkPrice: units(100)})
	next, err := Reduce(*batch.Checkpoint, b)
	must(t, err)
	if o := next.Checkpoint.Orders["1"]; o.Remaining != units(2).String() || o.Sequence != 20 {
		t.Fatal(o)
	}
	d.Sequence = 1
	set(t, &b, d)
	if _, err = Reduce(*batch.Checkpoint, b); !errors.Is(err, ErrAmbiguous) {
		t.Fatal(err)
	}
}
func TestAmbiguousBase(t *testing.T) {
	blocks := fixture(t)
	one, err := Reduce(opening(), blocks[0])
	must(t, err)
	b := blocks[1]
	for _, mutate := range []func(*Capture){
		func(b *Capture) { b.Logs[len(b.Logs)-1].TransactionHash = id(100) },
		func(b *Capture) { b.Evidence.FillBase = map[string]string{"2": "1"} },
		func(b *Capture) { set(t, b, order(1, true)) },
	} {
		b = fixture(t)[1]
		mutate(&b)
		if _, err = Reduce(*one.Checkpoint, b); err == nil {
			t.Fatal("accepted")
		}
	}
	b = fixture(t)[1]
	x, err := decode(b.Logs[2])
	must(t, err)
	events := []any{x, x}
	b.Logs = b.Logs[2:4]
	after := map[string]Order{}
	for k, v := range b.Details {
		after[k], err = detail(k, v)
		must(t, err)
	}
	if _, err = exact(events, b, one.Checkpoint.Orders, after); !errors.Is(err, ErrAmbiguous) {
		t.Fatal(err)
	}
}

func TestUnsignedAndResend(t *testing.T) {
	path := filepath.Join(t.TempDir(), "events")
	j := journal(t, path)
	r, err := Start(j, opening())
	must(t, err)
	a := Attempt{Chain: 125, Account: "house", Epoch: 1, Nonce: 3, Attempt: 1, Decision: "D", State: "reserved", Reserve: Fields{"base": "1"}}
	clock := stamp(0)
	must(t, r.Observe(Record{Clock: clock, Intent: &Intent{Frame: "F", Decision: "keep", Action: "keep"}},
		Record{Clock: clock, Intent: &Intent{Frame: "F", Decision: "veto", Action: "veto", Reasons: []string{"halt"}}},
		Record{Clock: clock, Intent: &Intent{Frame: "F", Decision: "D", Action: "propose"}},
		Record{Clock: clock, Transaction: &a}))
	a.Hash = id(100).Hex()
	for _, state := range []string{"signed", "submitted"} {
		a.State = state
		must(t, r.Observe(Record{Clock: clock, Transaction: &a}))
	}
	a.Attempt++
	must(t, r.Observe(Record{Clock: clock, Transaction: &a}))
	must(t, j.Close())
	r, err = Start(journal(t, path), State{})
	must(t, err)
	if len(r.Attempts) != 2 || r.Attempts[a.Key()].Hash != a.Hash {
		t.Fatal(r.Attempts)
	}
}

func TestNoAncestor(t *testing.T) {
	path := filepath.Join(t.TempDir(), "events")
	j := journal(t, path)
	r, err := Start(j, opening())
	must(t, err)
	blocked := missingHistory{}
	if err = r.Sync(t.Context(), blocked, 11); !errors.Is(err, ErrNoAncestor) || !r.Invalid {
		t.Fatal(err)
	}
	must(t, j.Close())
	r, err = Start(journal(t, path), State{})
	must(t, err)
	if !r.Invalid {
		t.Fatal("lost invalidation")
	}
}

type missingHistory struct{ memory }

func (missingHistory) Header(context.Context, uint64) (Head, error) { return Head{}, ErrGap }

func TestKeeperBoundary(t *testing.T) {
	b := empty(11)
	b.Body.Timestamp += 86400
	if _, err := Reduce(opening(), b); !errors.Is(err, ErrEvidence) {
		t.Fatal(err)
	}
	b.Evidence.Keeper = Fields{"fixture": "state"}
	result, err := Reduce(opening(), b)
	must(t, err)
	if result.Checkpoint.Keeper["fixture"] != "state" {
		t.Fatal(result.Checkpoint)
	}
}

func TestAttemptCollision(t *testing.T) {
	path := filepath.Join(t.TempDir(), "events")
	j := journal(t, path)
	r, err := Start(j, opening())
	must(t, err)
	a := Attempt{Chain: 125, Account: "house", Epoch: 1, Attempt: 1, Decision: "D", State: "signed", Hash: id(1).Hex()}
	must(t, r.Observe(Record{Clock: stamp(1), Transaction: &a}))
	cur := j.Tip()
	a.Hash = id(2).Hex()
	if err = r.Observe(Record{Clock: stamp(2), Transaction: &a}); !errors.Is(err, ErrEvidence) || j.Tip() != cur {
		t.Fatal(err, j.Tip())
	}
}

func TestPinnedAccountCount(t *testing.T) {
	b := empty(11)
	place(t, &b, order(1, true))
	a := c.GetAccountResultState{Collateral: word(5), EquityUsd: units(1), InitialMarginUsd: word(0), MaintenanceMarginUsd: word(0), Withdrawable: word(0), Volume14dUsd: word(0), PositionCount: word(0), OpenOrderCount: word(1)}
	raw, err := c.Venue.EncodeResult(c.GetAccountResult{State: a})
	must(t, err)
	b.Evidence.Accounts = map[string]hexutil.Bytes{b.Evidence.House: raw}
	_, err = Reduce(opening(), b)
	must(t, err)
	a.OpenOrderCount = word(0)
	raw, err = c.Venue.EncodeResult(c.GetAccountResult{State: a})
	must(t, err)
	b.Evidence.Accounts[b.Evidence.House] = raw
	if _, err = Reduce(opening(), b); !errors.Is(err, ErrEvidence) {
		t.Fatal("wrong account count accepted")
	}
	delete(b.Evidence.Accounts, b.Evidence.House)
	if _, err = Reduce(opening(), b); !errors.Is(err, ErrEvidence) {
		t.Fatal("missing owner accepted")
	}
}

func TestRestingStopLimit(t *testing.T) {
	b := empty(11)
	d := order(1, true)
	for _, tif := range []uint8{1, 2} {
		d.TimeInForce = tif
		d.OrderType = 1
		set(t, &b, d)
		if _, err := detail("1", b.Details["1"]); err != nil {
			t.Fatal(err)
		}
		d.OrderType = 0
		set(t, &b, d)
		if _, err := detail("1", b.Details["1"]); err == nil {
			t.Fatal("ordinary IOC/FOK cannot rest")
		}
	}
}
