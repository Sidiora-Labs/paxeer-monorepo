package app

import (
	"context"
	"errors"
	"log/slog"
	"os"
	"strings"
	"testing"
)

func TestInvalidateStartupMetrics(t *testing.T) {
	permanent := errors.New("permission denied")
	for _, tt := range []struct {
		name                string
		first, second, want error
		calls               int
	}{
		{"success", nil, nil, nil, 1},
		{"timeout recovers", os.ErrDeadlineExceeded, nil, nil, 2},
		{"timeout persists", os.ErrDeadlineExceeded, os.ErrDeadlineExceeded, os.ErrDeadlineExceeded, 2},
		{"permanent", permanent, nil, permanent, 1},
		{"canceled", context.Canceled, nil, context.Canceled, 1},
	} {
		t.Run(tt.name, func(t *testing.T) {
			calls := 0
			err := invalidateStartupMetrics(context.Background(), slog.Default(), func(ctx context.Context) error {
				if _, ok := ctx.Deadline(); !ok {
					t.Fatal("missing deadline")
				}
				calls++
				if calls == 1 {
					return tt.first
				}
				return tt.second
			})
			if calls != tt.calls || !errors.Is(err, tt.want) || (err != nil && !strings.Contains(err.Error(), "Redis DEL platform:metrics")) {
				t.Fatalf("calls=%d err=%v", calls, err)
			}
		})
	}
}
