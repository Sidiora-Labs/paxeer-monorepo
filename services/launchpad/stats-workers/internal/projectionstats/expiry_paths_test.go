package projectionstats

import (
	"context"
	"errors"
	"testing"
	"time"
)

func TestCanonicalWindowExpiryRefreshesPoolAndPlatform(t *testing.T) {
	ctx, pool, service, address := localReadFixture(t)
	scheduler := ExpiryScheduler{Service: service, Interval: time.Second, Windows: []int64{60}, Clock: func() time.Time { return time.Unix(200, 0) }}
	if err := scheduler.Refresh(ctx, 200); err != nil {
		t.Fatal(err)
	}
	var count int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM stats_local.phase2_windows WHERE pool=$1 OR pool=''`, address).Scan(&count); err != nil || count != 2 {
		t.Fatalf("window snapshots: %d %v", count, err)
	}
	window, err := service.LastWindow(ctx, address, 60)
	if err != nil || window.WindowStart != 140 || window.WindowEnd != 200 {
		t.Fatalf("pool window: %+v %v", window, err)
	}
	runCtx, cancel := context.WithTimeout(ctx, 50*time.Millisecond)
	defer cancel()
	if err := scheduler.Run(runCtx); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("scheduler stop: %v", err)
	}
	if err := (ExpiryScheduler{}).Refresh(ctx, 1); !errors.Is(err, ErrInvalid) {
		t.Fatalf("missing service: %v", err)
	}
	if err := (ExpiryScheduler{Service: service, Windows: []int64{0}}).Refresh(ctx, 1); !errors.Is(err, ErrInvalid) {
		t.Fatalf("zero window: %v", err)
	}
	if err := (ExpiryScheduler{Service: service, Interval: time.Millisecond, Windows: []int64{60}}).Run(ctx); !errors.Is(err, ErrInvalid) {
		t.Fatalf("short interval: %v", err)
	}
}

func TestSharedExpiryMatchesIndividualWindows(t *testing.T) {
	ctx, db, s, pool := localReadFixture(t)
	e := ExpiryScheduler{Service: s, Windows: []int64{1, 60, 86400}}
	if err := e.refreshTogether(ctx, 200); err != nil {
		t.Fatal(err)
	}
	for _, p := range []string{"", pool} {
		for _, seconds := range e.Windows {
			var before, after string
			read := func(dest *string) {
				if err := db.QueryRow(ctx, "SELECT xmin::text||':'||ctid::text||':'||payload::text FROM stats_local.phase2_windows WHERE pool=$1 AND seconds=$2", p, seconds).Scan(dest); err != nil {
					t.Fatal(err)
				}
			}
			read(&before)
			if _, err := s.Window(ctx, p, seconds, 200); err != nil {
				t.Fatal(err)
			}
			read(&after)
			if before != after {
				t.Fatalf("window %s %d changed on identical refresh", p, seconds)
			}
		}
	}
}
