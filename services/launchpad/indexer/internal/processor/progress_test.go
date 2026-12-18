package processor

import (
	"bytes"
	"encoding/json"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/core/indexer/internal/receipt"
)

func TestCommitProgressLogsAtMostOncePerInterval(t *testing.T) {
	var out bytes.Buffer
	logger := slog.New(slog.NewJSONHandler(&out, nil))
	clock := time.Unix(0, 0)
	counters := receipt.TransportCounters{}
	c := &commitProgress{now: func() time.Time { return clock }, counters: func() receipt.TransportCounters { return counters }}
	c.since = clock
	for i := int64(0); i < 10; i++ {
		clock = clock.Add(time.Second)
		counters.Requests += 100
		counters.Retries += 2
		counters.Throttled++
		if i == 4 {
			c.failedBatch()
		}
		c.committed(logger, 1000+64*i, 1063+64*i)
	}
	lines := strings.Split(strings.TrimSpace(out.String()), "\n")
	if len(lines) != 1 {
		t.Fatalf("one line per ten seconds expected, got %d: %s", len(lines), out.String())
	}
	var line map[string]any
	if err := json.Unmarshal([]byte(lines[0]), &line); err != nil {
		t.Fatal(err)
	}
	want := map[string]float64{"from": 1000, "to": 1639, "blocks": 640, "ms": 10000, "requests": 1000, "retries": 20, "rateLimited": 10, "failedBatches": 1}
	for key, value := range want {
		if line[key] != value {
			t.Fatalf("%s = %v, want %v (%s)", key, line[key], value, lines[0])
		}
	}
	if line["msg"] != "canonical range committed" || line["level"] != "INFO" {
		t.Fatalf("progress line: %s", lines[0])
	}
	clock = clock.Add(3 * time.Second)
	c.committed(logger, 1640, 1703)
	if strings.Count(out.String(), "\n") != 1 {
		t.Fatal("a second line inside the interval")
	}
}

func TestNewestPassTimesOnProgressLine(t *testing.T) {
	var out bytes.Buffer
	log := slog.New(slog.NewJSONHandler(&out, nil))
	times := passTimes{head: time.Millisecond, lease: 2 * time.Millisecond, commit: 5 * time.Millisecond, publication: 6 * time.Millisecond}
	times.reads.Blocks = 3 * time.Millisecond
	times.receipts = 4 * time.Millisecond
	progress := newCommitProgress()
	progress.since = time.Now().Add(-2 * progressLogInterval)
	progress.committed(times.logger(log, 18*time.Millisecond, 2), 10, 11)
	var fields map[string]any
	if err := json.Unmarshal(out.Bytes(), &fields); err != nil {
		t.Fatal(err)
	}
	for name, want := range map[string]float64{"headMs": 1, "leaseMs": 2, "blocksLogsMs": 3, "receiptsPinnedMs": 4, "commitMs": 5, "publicationMs": 6, "lastPassMs": 18, "lastPassBlocks": 2} {
		if fields[name] != want {
			t.Errorf("%s = %v want %v", name, fields[name], want)
		}
	}
}
