package app

import (
	"bytes"
	"errors"
	"log/slog"
	"strings"
	"testing"
	"time"

	mediastore "github.com/Sidiora-Technologies/KindleLaunch/media/gateway/internal/storage"
	"github.com/google/uuid"
)

func TestMediaFailuresLifecycle(t *testing.T) {
	var output bytes.Buffer
	log := slog.New(slog.NewTextHandler(&output, nil))
	failures := make(mediaFailures)
	start := time.Now()
	id := uuid.NewString()
	failure := &mediastore.AssetError{ID: id, Err: errors.New("SELECT wallet approved/private.png")}
	for _, step := range []string{"deletion_intake", "import", "delete", "retention"} {
		output.Reset()
		for _, elapsed := range []time.Duration{0, time.Second, time.Hour - time.Second, time.Hour, time.Hour + time.Second} {
			failures.report(log, start.Add(elapsed), step, 0, failure)
		}
		failures.report(log, start.Add(2*time.Hour), step, 0, nil)
		failures.report(log, start.Add(3*time.Hour), step, 0, nil)
		lines := output.String()
		if strings.Count(lines, "level=WARN") != 2 || strings.Count(lines, "recovered") != 1 || strings.Count(lines, "step="+step) != 3 || strings.Count(lines, "asset_id="+id) != 3 || strings.Contains(lines, "wallet") || strings.Contains(lines, "SELECT") || strings.Contains(lines, "approved/") {
			t.Fatal(lines)
		}
	}
	output.Reset()
	second := &mediastore.AssetError{ID: uuid.NewString(), Err: mediastore.ErrRestricted}
	for i := range 3 {
		now := start.Add(time.Duration(i) * time.Second)
		failures.report(log, now, "import", mediastore.MediaBatchSize-1, errors.Join(failure))
		failures.report(log, now, "import", 5, errors.Join(second))
	}
	if strings.Count(output.String(), "level=WARN") != 2 || strings.Contains(output.String(), "recovered") {
		t.Fatal(output.String())
	}
	failures.report(log, start.Add(time.Minute), "import", 1, second)
	if strings.Count(output.String(), "recovered") != 1 || len(failures) != 1 {
		t.Fatal(output.String())
	}
}
