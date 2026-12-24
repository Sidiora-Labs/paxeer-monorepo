package sender

import (
	"context"
	"errors"
	"os"
	"sync"
	"testing"
	"time"
)

func stopDiskWriter(t *testing.T) (*pilot, *pilotJournalWriter, func()) {
	t.Helper()
	dir, err := os.Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	w := newPilotJournalWriter(dir, new(sync.Mutex))
	p := &pilot{dir: dir, writer: w, state: pilotJournal{Epoch: 1}}
	return p, w, func() {
		_ = w.stopAndFlush()
		_ = dir.Close()
	}
}

func TestPilotStopDiskCancelIntentDoesNotWaitForWrite(t *testing.T) {
	p, w, closeWriter := stopDiskWriter(t)
	defer closeWriter()
	old := pilotJournalSync
	defer func() { pilotJournalSync = old }()
	started := make(chan struct{})
	release := make(chan struct{})
	pilotJournalSync = func(f *os.File) error {
		close(started)
		<-release
		return nil
	}
	start := time.Now()
	if err := p.saveIntent(); err != nil {
		t.Fatal(err)
	}
	if time.Since(start) > 100*time.Millisecond {
		t.Fatalf("cancel intent waited %s", time.Since(start))
	}
	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("intent writer did not start")
	}
	close(release)
	if err := w.waitDurable(context.Background(), p.lastJournalSeq); err != nil {
		t.Fatal(err)
	}
}

func TestPilotStopDiskPlacementWaitsForDurability(t *testing.T) {
	p, _, closeWriter := stopDiskWriter(t)
	old := pilotJournalSync
	release := make(chan struct{})
	pilotJournalSync = func(f *os.File) error {
		<-release
		return nil
	}
	ctx, cancel := context.WithTimeout(context.Background(), 40*time.Millisecond)
	defer cancel()
	if err := p.savePlacement(ctx); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("placement wait error = %v", err)
	}
	close(release)
	if err := p.writer.waitDurable(context.Background(), p.lastJournalSeq); err != nil {
		t.Fatal(err)
	}
	closeWriter()
	pilotJournalSync = old
}
