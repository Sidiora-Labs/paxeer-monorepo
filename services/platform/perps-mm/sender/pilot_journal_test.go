package sender

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"
)

func journalTestDir(t *testing.T) (*os.File, string) {
	t.Helper()
	name := t.TempDir()
	d, err := os.Open(name)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = d.Close() })
	return d, name
}
func journalEpoch(t *testing.T, dir string) uint64 {
	t.Helper()
	b, err := os.ReadFile(filepath.Join(dir, "journal.json"))
	if err != nil {
		t.Fatal(err)
	}
	var j pilotJournal
	if err = json.Unmarshal(b, &j); err != nil {
		t.Fatal(err)
	}
	return j.Epoch
}
func waitJournal(t *testing.T, dir string, epoch uint64) {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if b, err := os.ReadFile(filepath.Join(dir, "journal.json")); err == nil {
			var j pilotJournal
			if json.Unmarshal(b, &j) == nil && j.Epoch == epoch {
				return
			}
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatalf("journal epoch %d not written", epoch)
}

func TestPilotJournalOldWriteCannotReplaceNewer(t *testing.T) {
	d, dir := journalTestDir(t)
	w := newPilotJournalWriter(d, new(sync.Mutex))
	defer w.stopAndFlush()
	if err := w.writeBytes(encode(pilotJournal{Epoch: 2}), 2, "intent", time.Now()); err != nil {
		t.Fatal(err)
	}
	if err := w.writeBytes(encode(pilotJournal{Epoch: 1}), 1, "intent", time.Now()); err != nil {
		t.Fatal(err)
	}
	if got := journalEpoch(t, dir); got != 2 {
		t.Fatalf("epoch=%d", got)
	}
}

func TestPilotJournalIntentFailureThenNextSave(t *testing.T) {
	d, dir := journalTestDir(t)
	w := newPilotJournalWriter(d, new(sync.Mutex))
	defer w.stopAndFlush()
	old := pilotJournalSync
	pilotJournalSync = func(*os.File) error { return errors.New("sync") }
	if err := w.intentBytes(encode(pilotJournal{Epoch: 1})); err == nil {
		t.Fatal("expected failure")
	}
	pilotJournalSync = old
	if err := w.intentBytes(encode(pilotJournal{Epoch: 2})); err != nil {
		t.Fatal(err)
	}
	if journalEpoch(t, dir) != 2 {
		t.Fatal("next save not durable")
	}
}

func TestPilotJournalBackgroundFailureIsReturnedOnce(t *testing.T) {
	d, _ := journalTestDir(t)
	w := newPilotJournalWriter(d, new(sync.Mutex))
	old := pilotJournalSync
	pilotJournalSync = func(*os.File) error { return errors.New("sync") }
	t.Cleanup(func() { pilotJournalSync = old })
	_ = w.enqueueBytes(encode(pilotJournal{Epoch: 1}))
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if w.error() != nil {
			break
		}
		time.Sleep(time.Millisecond)
	}
	if err := w.error(); err != nil {
		t.Fatal("error returned twice", err)
	}
	_ = w.stopAndFlush()
}

func TestPilotJournalStopFlushesPending(t *testing.T) {
	d, dir := journalTestDir(t)
	w := newPilotJournalWriter(d, new(sync.Mutex))
	w.enqueueBytes(encode(pilotJournal{Epoch: 1}))
	if err := w.stopAndFlush(); err != nil {
		t.Fatal(err)
	}
	if journalEpoch(t, dir) != 1 {
		t.Fatal("pending not flushed")
	}
}

func TestPilotJournalOvertakenPendingNoWrite(t *testing.T) {
	d, dir := journalTestDir(t)
	w := newPilotJournalWriter(d, new(sync.Mutex))
	defer w.stopAndFlush()
	w.mu.Lock()
	w.seq = 2
	w.durable = 2
	w.pending = &journalSnapshot{seq: 1, data: encode(pilotJournal{Epoch: 1}), handed: time.Now()}
	w.mu.Unlock()
	w.flushPending()
	if _, err := os.Stat(filepath.Join(dir, "journal.json")); !os.IsNotExist(err) {
		t.Fatal("overtaken pending wrote")
	}
}

func TestPilotJournalAfterStopNoWrite(t *testing.T) {
	d, dir := journalTestDir(t)
	w := newPilotJournalWriter(d, new(sync.Mutex))
	if err := w.stopAndFlush(); err != nil {
		t.Fatal(err)
	}
	if err := w.enqueueBytes(encode(pilotJournal{Epoch: 1})); err != nil {
		t.Fatal(err)
	}
	time.Sleep(20 * time.Millisecond)
	if _, err := os.Stat(filepath.Join(dir, "journal.json")); !os.IsNotExist(err) {
		t.Fatal("write after stop")
	}
}

func TestPilotJournalStaleForcesSynchronousSave(t *testing.T) {
	d, dir := journalTestDir(t)
	w := newPilotJournalWriter(d, new(sync.Mutex))
	defer w.stopAndFlush()
	w.mu.Lock()
	w.handovers = []journalHandover{{seq: 1, handed: time.Now().Add(-31 * time.Second)}}
	w.mu.Unlock()
	p := &pilot{dir: d, writer: w, state: pilotJournal{Epoch: 7}}
	if err := p.saveBackground(); err != nil {
		t.Fatal(err)
	}
	waitJournal(t, dir, 7)
}

func ageJournalPending(w *pilotJournalWriter, age time.Duration) {
	w.mu.Lock()
	when := time.Now().Add(-age)
	if w.pending != nil {
		w.pending.handed = when
	}
	if len(w.handovers) != 0 {
		w.handovers[0].handed = when
	}
	w.mu.Unlock()
	select {
	case w.wake <- struct{}{}:
	default:
	}
}

func TestPilotJournalDueWaitsForStepGap(t *testing.T) {
	d, dir := journalTestDir(t)
	w := newPilotJournalWriter(d, new(sync.Mutex))
	defer w.stopAndFlush()
	w.beginStep()
	_ = w.enqueueBytes(encode(pilotJournal{Epoch: 1}))
	ageJournalPending(w, 11*time.Second)
	time.Sleep(30 * time.Millisecond)
	if _, err := os.Stat(filepath.Join(dir, "journal.json")); !os.IsNotExist(err) {
		t.Fatal("due state written during step")
	}
	w.endStep()
	waitJournal(t, dir, 1)
}

func TestPilotJournalYoungStateWaitsInGap(t *testing.T) {
	d, dir := journalTestDir(t)
	w := newPilotJournalWriter(d, new(sync.Mutex))
	defer w.stopAndFlush()
	_ = w.enqueueBytes(encode(pilotJournal{Epoch: 1}))
	time.Sleep(100 * time.Millisecond)
	if _, err := os.Stat(filepath.Join(dir, "journal.json")); !os.IsNotExist(err) {
		t.Fatal("young state written in gap")
	}
}

func TestPilotJournalIntentDuringStepOvertakesBackground(t *testing.T) {
	d, dir := journalTestDir(t)
	w := newPilotJournalWriter(d, new(sync.Mutex))
	w.beginStep()
	_ = w.enqueueBytes(encode(pilotJournal{Epoch: 1}))
	ageJournalPending(w, 11*time.Second)
	if err := w.intentBytes(encode(pilotJournal{Epoch: 2})); err != nil {
		t.Fatal(err)
	}
	w.endStep()
	time.Sleep(50 * time.Millisecond)
	if got := journalEpoch(t, dir); got != 2 {
		t.Fatalf("epoch=%d", got)
	}
	if err := w.stopAndFlush(); err != nil {
		t.Fatal(err)
	}
}

func TestPilotJournalDueAfterOneStepGap(t *testing.T) {
	d, dir := journalTestDir(t)
	w := newPilotJournalWriter(d, new(sync.Mutex))
	defer w.stopAndFlush()
	_ = w.enqueueBytes(encode(pilotJournal{Epoch: 3}))
	ageJournalPending(w, 11*time.Second)
	w.beginStep()
	time.Sleep(20 * time.Millisecond)
	w.endStep()
	waitJournal(t, dir, 3)
}

func TestPilotJournalTimerWritesWithoutStep(t *testing.T) {
	d, dir := journalTestDir(t)
	oldAge := pilotJournalBackgroundAge
	pilotJournalBackgroundAge = 25 * time.Millisecond
	t.Cleanup(func() { pilotJournalBackgroundAge = oldAge })
	w := newPilotJournalWriter(d, new(sync.Mutex))
	defer w.stopAndFlush()
	_ = w.enqueueBytes(encode(pilotJournal{Epoch: 4}))
	waitJournal(t, dir, 4)
}

func TestPilotJournalStopFlushesHeldPending(t *testing.T) {
	d, dir := journalTestDir(t)
	w := newPilotJournalWriter(d, new(sync.Mutex))
	w.beginStep()
	_ = w.enqueueBytes(encode(pilotJournal{Epoch: 5}))
	started := time.Now()
	if err := w.stopAndFlush(); err != nil {
		t.Fatal(err)
	}
	if time.Since(started) >= time.Second {
		t.Fatal("stop waited for held step")
	}
	if got := journalEpoch(t, dir); got != 5 {
		t.Fatalf("epoch=%d", got)
	}
}

func TestPilotJournalStepPanicReleasesHold(t *testing.T) {
	d, _ := journalTestDir(t)
	w := newPilotJournalWriter(d, new(sync.Mutex))
	defer w.stopAndFlush()
	p := &pilot{writer: w}
	func() {
		defer func() {
			if recover() == nil {
				t.Fatal("expected measuredTick panic")
			}
		}()
		_ = p.measuredTick(context.Background(), nil)
	}()
	w.mu.Lock()
	held := w.hold
	w.mu.Unlock()
	if held {
		t.Fatal("step hold remained after panic")
	}
}

func TestPilotJournalStepErrorReleasesHold(t *testing.T) {
	d, _ := journalTestDir(t)
	w := newPilotJournalWriter(d, new(sync.Mutex))
	defer w.stopAndFlush()
	p := &pilot{writer: w, timing: &pilotTiming{}, cfg: PilotConfig{MaxOpen: 1, Levels: 1, PriceSeconds: 5}, state: pilotJournal{Attempts: []pilotAttempt{
		{Intent: Envelope{Request: Request{Method: Place}}},
		{Intent: Envelope{Request: Request{Method: CancelClient}}},
	}}}
	if err := p.measuredTick(context.Background(), nil); err == nil {
		t.Fatal("expected measuredTick error")
	}
	w.mu.Lock()
	held := w.hold
	w.mu.Unlock()
	if held {
		t.Fatal("step hold remained after error")
	}
}
