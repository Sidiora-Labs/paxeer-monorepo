package source

import (
	"log/slog"
	"strings"
	"testing"
)

func TestStepCursorTakeoverAndStandstillHealth(t *testing.T) {
	var logs strings.Builder
	f := &Follower{logger: slog.New(slog.NewTextHandler(&logs, nil))}
	f.recordCursorMove(2, 2)
	if err := f.CursorHealthy(); err != nil {
		t.Fatalf("health after first miss = %v, want nil", err)
	}
	f.recordCursorMove(2, 2)
	if err := f.CursorHealthy(); err == nil {
		t.Fatal("health after repeated miss = nil, want error")
	}
	if got := strings.Count(logs.String(), "cursor moved repeatedly without progress"); got != 1 {
		t.Fatalf("standstill log count = %d, want 1", got)
	}
	f.recordCursorMove(2, 2)
	if got := strings.Count(logs.String(), "cursor moved repeatedly without progress"); got != 1 {
		t.Fatalf("repeated standstill log count = %d, want 1", got)
	}
	f.recordCursorProgress()
	if err := f.CursorHealthy(); err != nil {
		t.Fatalf("health after progress = %v, want nil", err)
	}
}
