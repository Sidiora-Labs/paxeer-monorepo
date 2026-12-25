package processor

import (
	"bytes"
	"encoding/json"
	"io"
	"log/slog"
	"testing"
	"time"
)

func TestPassWindow(t *testing.T) {
	var buf bytes.Buffer
	logger := slog.New(slog.NewJSONHandler(&buf, nil))
	now := time.Unix(10, 0)
	c := newCommitProgress()
	c.now = func() time.Time { return now }
	c.since = now.Add(-progressLogInterval)
	sample := passTimes{start: now.Add(-100 * time.Millisecond)}
	sample.head = 1500 * time.Microsecond
	sample.lease = time.Millisecond
	sample.db.FenceWait = time.Millisecond
	sample.reads.Blocks = 3 * time.Millisecond
	sample.receipts = 4 * time.Millisecond
	sample.commit = 5 * time.Millisecond
	sample.db.RoundTrips = 7
	sample.publication = 6 * time.Millisecond
	sample.blocks, sample.waiting, sample.limitBefore = 2, 9, 2
	c.record(logger, &sample, 4)
	c.record(logger, &sample, 4) // finishPass must not count it twice.
	sample.start = now.Add(-90 * time.Millisecond)
	sample.waiting = 11
	sample.lease = time.Millisecond
	c.record(logger, &sample, 8)
	c.renewNanos.Add(int64(7 * time.Millisecond))
	c.committed(logger.With("lastPassMs", 90, "lastPassBlocks", 2), 10, 13)
	var line map[string]any
	if err := json.Unmarshal(buf.Bytes(), &line); err != nil {
		t.Fatal(err)
	}
	for k, v := range map[string]float64{
		"passes": 2, "batchPasses": 2, "limit": 8, "maxWaiting": 11,
		"passMs": 190, "headMs": 3, "leaseMs": 4, "blocksLogsMs": 6, "receiptsPinnedMs": 8,
		"headWriteMs": 0,
		"commitMs":    10, "commitRoundTrips": 14, "publicationMs": 12, "otherMs": 147,
		"lastPassMs": 90, "lastPassBlocks": 2, "backgroundRenewMs": 7,
	} {
		if line[k] != v {
			t.Errorf("%s = %v, want %v", k, line[k], v)
		}
	}
	slow := line["slowest"].(map[string]any)
	for k, v := range map[string]float64{
		"passMs": 100, "headMs": 1, "headWriteMs": 0, "leaseMs": 2, "blocksLogsMs": 3, "receiptsPinnedMs": 4,
		"commitMs": 5, "commitRoundTrips": 7, "publicationMs": 6, "otherMs": 78,
		"blocks": 2, "waiting": 9, "limitBefore": 2, "limitAfter": 4,
	} {
		if slow[k] != v {
			t.Errorf("slowest %s = %v, want %v", k, slow[k], v)
		}
	}
	if c.window != (passWindow{}) || c.renewNanos.Load() != 0 {
		t.Fatal("window leaked into next interval")
	}
}

func TestPassSlowWarning(t *testing.T) {
	var buf bytes.Buffer
	logger := slog.New(slog.NewJSONHandler(&buf, nil))
	now := time.Unix(10, 0)
	c := newCommitProgress()
	c.now = func() time.Time { return now }
	record := func(d time.Duration) {
		sample := passTimes{start: now.Add(-d)}
		sample.limitBefore, sample.blocks, sample.waiting = 4, 3, 3
		sample.commit = 900 * time.Millisecond
		c.record(logger, &sample, 1)
	}
	record(time.Second)
	if buf.Len() != 0 {
		t.Fatal("warned at threshold")
	}
	record(time.Second + time.Nanosecond)
	now = now.Add(time.Second - time.Nanosecond)
	record(2 * time.Second)
	now = now.Add(time.Nanosecond)
	record(2 * time.Second)
	if bytes.Count(buf.Bytes(), []byte("\n")) != 2 {
		t.Fatal(buf.String())
	}
	var line map[string]any
	if err := json.NewDecoder(&buf).Decode(&line); err != nil {
		t.Fatal(err)
	}
	if line["level"] != "WARN" || line["blocks"] != float64(3) || line["commitMs"] != float64(900) || line["limitBefore"] != float64(4) || line["limitAfter"] != float64(1) {
		t.Fatal(line)
	}
}

func BenchmarkPassRecord(b *testing.B) {
	c := newCommitProgress()
	logger := slog.New(slog.NewJSONHandler(io.Discard, nil))
	for i := 0; i < b.N; i++ {
		now := time.Now()
		sample := passTimes{start: now.Add(-time.Millisecond)}
		sample.reads.RecordReadPart("blocksLogs", time.Microsecond)
		sample.reads.RecordReadPart("qualifiedBatch", time.Microsecond)
		c.now = func() time.Time { return now }
		c.record(logger, &sample, 1)
	}
}
