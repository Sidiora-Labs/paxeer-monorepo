package app

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"sync"
	"testing"
	"time"

	inventory "github.com/Sidiora-Technologies/KindleLaunch/core/pnl-tracker/internal/production/l16"
	sharedprocess "github.com/Sidiora-Technologies/KindleLaunch/shared/process"
)

func TestJobLoopBacksOffOnFailure(t *testing.T) {
	discard := slog.New(slog.NewTextHandler(io.Discard, nil))

	// The fee-ownership job is paced at 30 s.
	var mu sync.Mutex
	first := map[string]time.Duration{}
	jobs := &App{journeys: &pnlJourneys{live: &inventory.LiveTransferWorker{}}, tracker: sharedprocess.NewTracker(), logger: discard,
		backgroundJobWait: func(job string, delay time.Duration) <-chan time.Time {
			mu.Lock()
			defer mu.Unlock()
			if _, seen := first[job]; !seen {
				first[job] = delay
			}
			return nil
		}}
	if err := jobs.tracker.SetReady(); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	jobs.startJourneyJobs(ctx)
	deadline := time.Now().Add(5 * time.Second)
	for {
		mu.Lock()
		interval, scheduled := first["community fee ownership"]
		mu.Unlock()
		if scheduled {
			if interval != 30*time.Second {
				t.Errorf("community fee ownership interval = %s, want 30s", interval)
			}
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("community fee ownership job was not scheduled")
		}
		time.Sleep(time.Millisecond)
	}
	cancel()
	drain, stop := context.WithTimeout(context.Background(), 5*time.Second)
	defer stop()
	if err := jobs.tracker.Drain(drain); err != nil {
		t.Fatal(err)
	}

	cases := []struct {
		interval time.Duration
		want     []time.Duration
	}{
		// Doubles per failed pass up to the absolute cap, resets on success.
		{30 * time.Second, []time.Duration{30 * time.Second, time.Minute, 2 * time.Minute, 4 * time.Minute, 5 * time.Minute, 5 * time.Minute, 5 * time.Minute, 30 * time.Second, time.Minute}},
		// A fast job is capped relative to its own interval.
		{100 * time.Millisecond, []time.Duration{100 * time.Millisecond, 200 * time.Millisecond, 400 * time.Millisecond, 800 * time.Millisecond, 1600 * time.Millisecond, 3200 * time.Millisecond, 3200 * time.Millisecond, 100 * time.Millisecond, 200 * time.Millisecond}},
	}
	for _, c := range cases {
		var delays []time.Duration
		a := &App{logger: discard, backgroundJobNow: func() time.Time { return time.Time{} },
			backgroundJobWait: func(_ string, delay time.Duration) <-chan time.Time {
				delays = append(delays, delay)
				ready := make(chan time.Time, 1)
				ready <- time.Time{}
				return ready
			}}
		ctx, cancel := context.WithCancel(context.Background())
		// Six failures, one success, one failure, then cancellation.
		failed := []bool{true, true, true, true, true, true, false, true, false}
		calls := 0
		a.loop(ctx, c.interval, "community fee ownership", func(context.Context) error {
			calls++
			if calls == len(failed) {
				cancel()
			}
			if failed[calls-1] {
				return errors.New("archive unavailable")
			}
			return nil
		})
		cancel()
		if calls != len(failed) {
			t.Fatalf("interval %s: passes = %d, want %d", c.interval, calls, len(failed))
		}
		if len(delays) != len(c.want) {
			t.Fatalf("interval %s: delays = %v, want %v", c.interval, delays, c.want)
		}
		for i := range c.want {
			if delays[i] != c.want[i] {
				t.Errorf("interval %s: delay %d = %s, want %s (all %v)", c.interval, i, delays[i], c.want[i], delays)
			}
		}
	}
}
