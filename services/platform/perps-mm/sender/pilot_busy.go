package sender

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/ethereum/go-ethereum/rpc"
)

var errReadBusy = errors.New("read capacity exhausted")

func refusedRead(err error) bool {
	var status rpc.HTTPError
	if errors.As(err, &status) {
		return status.StatusCode == http.StatusTooManyRequests || status.StatusCode == http.StatusServiceUnavailable
	}
	var remote rpc.Error
	return errors.As(err, &remote) && remote.Error() == "eth_call rejected due to rate limit: server busy"
}

type retryUntil struct{}

// Only read-only operations may use this helper. In particular a transport
// refusal says nothing about whether a signed submission reached consensus.
func retryRead[T any](ctx context.Context, read func() (T, error)) (T, error) {
	until, _ := ctx.Value(retryUntil{}).(time.Time)
	if end, ok := ctx.Deadline(); ok && (until.IsZero() || end.Before(until)) {
		until = end
	}
	// Leave time for the retry to receive a response before the watchdog.
	if !until.IsZero() {
		until = until.Add(-100 * time.Millisecond)
	}
	for pause := 20 * time.Millisecond; ; pause = min(2*pause, 160*time.Millisecond) {
		value, err := read()
		if !refusedRead(err) {
			return value, err
		}
		if !until.IsZero() && !time.Now().Add(pause).Before(until) {
			fmt.Println("busy read skip")
			return value, errReadBusy
		}
		select {
		case <-ctx.Done():
			if errors.Is(ctx.Err(), context.DeadlineExceeded) {
				return value, errReadBusy
			}
			return value, ctx.Err()
		case <-time.After(pause):
		}
		if !until.IsZero() && !time.Now().Before(until) {
			fmt.Println("busy read skip")
			return value, errReadBusy
		}
		fmt.Printf("busy read retry_ms=%d\n", pause.Milliseconds())
	}
}
