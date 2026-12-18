package sender

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/ethereum/go-ethereum/rpc"
)

type busyRPC string

func (e busyRPC) Error() string  { return string(e) }
func (e busyRPC) ErrorCode() int { return -32000 }

func TestBusyRead(t *testing.T) {
	const busy = busyRPC("eth_call rejected due to rate limit: server busy")
	for _, err := range []error{busy, rpc.HTTPError{StatusCode: 429}, rpc.HTTPError{StatusCode: 503}} {
		calls := 0
		got, e := retryRead(context.Background(), func() (int, error) {
			calls++
			if calls == 1 {
				return 0, fmt.Errorf("read: %w", err)
			}
			return 42, nil
		})
		if e != nil || calls != 2 || got != 42 {
			t.Fatal(e, calls, got)
		}
	}
	for _, err := range []error{busy + " extra", errors.New(string(busy)), rpc.HTTPError{StatusCode: 500}, busyRPC("execution reverted")} {
		if refusedRead(err) {
			t.Fatal(err)
		}
	}
	for _, price := range []bool{false, true} {
		limit := time.Now().Add(10 * time.Millisecond)
		ctx, cancel := context.WithDeadline(context.Background(), limit)
		if price {
			ctx = context.WithValue(context.Background(), retryUntil{}, limit)
		}
		calls := 0
		_, err := retryRead(ctx, func() (int, error) { calls++; return 0, busy })
		cancel()
		if !errors.Is(err, errReadBusy) || calls != 1 {
			t.Fatal(price, err, calls)
		}
	}
}

func TestPilotReadWidth(t *testing.T) {
	cfg := PilotDefaults()
	if cfg.MaxOpen != 2 {
		t.Fatal(cfg.MaxOpen)
	}
	cfg.Directory, cfg.RPC, cfg.KeyFile, cfg.Account = "data", "local", "file", "0x0000000000000000000000000000000000000001"
	for width := 0; width <= 4; width++ {
		cfg.MaxOpen = width
		if (cfg.validate() == nil) != (width >= 1 && width <= 3) {
			t.Fatal(width)
		}
		if width > 0 && width < 4 {
			p := pilot{cfg: cfg}
			if p.waves(6) != 6/width || p.waves(1) != 1 {
				t.Fatal(width)
			}
		}
	}
}
