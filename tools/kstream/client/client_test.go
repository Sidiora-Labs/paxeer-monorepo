package client

import (
	"context"
	"errors"
	"fmt"
	"github.com/Sidiora-Labs/Paxeer-X-Network/tools/kstream/internal/feed"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestJumpAndResume(t *testing.T) {
	var events []string
	c := Client{Next: 3, Handle: func(e Event) error { events = append(events, e.Type); return nil }}
	e := Event{V: 1, Type: "tx", Tx: &Tx{Seq: 5}}
	ctx := context.Background()
	if err := c.apply(ctx, e); !errors.Is(err, ErrGap) || c.Next != 3 {
		t.Fatal(err)
	}
	c.Refill = func(_ context.Context, a, b uint64) error {
		if a != 3 || b != 4 {
			t.Fatal(a, b)
		}
		return nil
	}
	if err := c.apply(ctx, feed.Gap(3, 4, "overflow")); err != nil {
		t.Fatal(err)
	}
	if err := c.apply(ctx, e); err != nil || c.Next != 6 {
		t.Fatal(err)
	}
	if err := c.apply(ctx, e); !errors.Is(err, ErrOrder) {
		t.Fatal("duplicate")
	}
	if strings.Join(events, ",") != "gap,gap,tx" {
		t.Fatal(events)
	}
}
func TestCommittedRefill(t *testing.T) {
	hash := "0x" + strings.Repeat("1", 64)
	calls := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		switch calls {
		case 1:
			fmt.Fprintf(w, `{"result":{"number":"0x8","hash":"%s","transactions":["%s","%s"]}}`, hash, hash, hash)
		default:
			fmt.Fprintf(w, `{"result":{"blockNumber":"0x8","blockHash":"%s","transactionHash":"%s","status":"0x1","gasUsed":"0x5","logs":[{"logIndex":"0x7"}]}}`, hash, hash)
		}
	}))
	defer srv.Close()
	var got []Result
	r := Reconciler{RPC: srv.URL, Height: 8, Next: 2, Pending: map[uint64]*Tx{2: {Hash: "old"}}, Apply: func(v Result) error { got = append(got, v); return nil }}
	if err := r.Refill(context.Background(), 3, 3); err != nil {
		t.Fatal(err)
	}
	if calls != 3 || len(got) != 2 || got[0].State != "replaced" || got[1].State != "final" || got[1].Canonical.Logs[0].LogIndex != "0x7" {
		t.Fatal(got)
	}
	if Match(&Tx{}, nil) != "dropped" {
		t.Fatal("missing receipt")
	}
}

func TestResolveCompleteBlock(t *testing.T) {
	h := "0x" + strings.Repeat("1", 64)
	tx := &Tx{Hash: h, Status: 1, GasUsed: "0x5"}
	r := Reconciler{Next: 1, Pending: map[uint64]*Tx{1: tx, 2: tx, 3: tx}}
	var states []string
	r.Apply = func(v Result) error { states = append(states, v.State); return nil }
	receipt := Receipt{TransactionHash: h, BlockHash: h, Status: "0x1", GasUsed: "0x5", Logs: []Log{}}
	mapped := map[uint64]Receipt{1: receipt}
	receipt.Status = "0x0"
	mapped[2] = receipt
	if err := r.Resolve(h, 3, mapped); err != nil || strings.Join(states, ",") != "final,replaced,dropped" {
		t.Fatal(err, states)
	}
}
