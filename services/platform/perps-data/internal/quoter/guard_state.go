package quoter

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"math/big"
	"os"
	"path/filepath"
	"syscall"
	"time"
)

// Each account and mode has one private persistent directory. Lock the
// directory, not the file replaced by rename. Reload under the lock each round.
type guardState struct {
	Version     int
	Owner       [32]byte
	Revision    uint64
	Markets     map[uint64]*marketWindow
	LossSince   time.Time
	Reset       *accountPoint
	LastAccount *accountPoint
	History     lossRecord
	Reason      string `json:"reason,omitempty"`
}

type indexPoint struct {
	Index *big.Int
	Time  time.Time
}

type marketWindow struct {
	Lows, Highs []indexPoint
	Since       time.Time
	BlockTime   time.Time
}

type accountPoint struct {
	Height uint64
	Time   time.Time
	Equity *big.Int
	Flows  *big.Int
}

func (g *guard) path(file string) string { return filepath.Join(g.cfg.StateDir, file) }

func (g *guard) load() error {
	g.busy = false
	dir, err := os.Open(g.cfg.StateDir)
	if err != nil {
		return err
	}
	g.dir = dir
	info, err := dir.Stat()
	if err != nil || !info.IsDir() || info.Mode().Perm()&0222 == 0 {
		return errGuardState
	}
	if err = syscall.Flock(int(dir.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		g.busy = errors.Is(err, syscall.EWOULDBLOCK)
		return err
	}
	// An interrupted write may contain a newer hold. Never silently fall back.
	if _, err = os.Stat(g.path("guard.next")); !errors.Is(err, os.ErrNotExist) {
		return errGuardState
	}
	info, err = os.Stat(g.path("guard.json"))
	if err != nil || !info.Mode().IsRegular() || info.Size() > maxGuardBytes {
		return errGuardState
	}
	raw, err := os.ReadFile(g.path("guard.json"))
	if err != nil {
		return err
	}
	if bytes.Equal(raw, []byte("INIT\n")) && g.state.Revision == 0 {
		g.state = guardState{Version: 1, Owner: g.owner, Markets: map[uint64]*marketWindow{}}
		return g.save()
	}
	var next guardState
	if len(raw) <= sha256.Size {
		return errGuardState
	}
	body := raw[sha256.Size:]
	sum := sha256.Sum256(body)
	if !bytes.Equal(sum[:], raw[:sha256.Size]) || json.Unmarshal(body, &next) != nil || next.Version != 1 || next.Owner != g.owner || next.Markets == nil || next.Revision == 0 || next.Revision < g.state.Revision {
		return errGuardState
	}
	if !next.History.valid(next.LastAccount, next.Reset) {
		return errGuardState
	}
	g.state = next
	return nil
}

func (g *guard) unlock() {
	if g.dir != nil {
		g.dir.Close()
		g.dir = nil
	}
}

func (g *guard) save() error {
	g.state.Revision++
	body, err := json.Marshal(g.state)
	if err != nil {
		return err
	}
	if len(body)+sha256.Size > maxGuardBytes {
		return errGuardState
	}
	sum := sha256.Sum256(body)
	f, err := os.OpenFile(g.path("guard.next"), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	if err = g.dir.Sync(); err == nil {
		_, err = f.Write(append(sum[:], body...))
	}
	if err == nil {
		err = f.Sync()
	}
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	if err = os.Rename(g.path("guard.next"), g.path("guard.json")); err != nil {
		return err
	}
	return g.dir.Sync()
}

// Monotone queues retain exactly the candidates for each rolling extreme.
// Their tails are always the last readable price, even after a long gap.
func pushIndex(points []indexPoint, p indexPoint, cutoff time.Time, sign int) []indexPoint {
	for len(points) > 0 && points[0].Time.Before(cutoff) {
		points = points[1:]
	}
	for len(points) > 0 && points[len(points)-1].Index.Cmp(p.Index)*sign >= 0 {
		points = points[:len(points)-1]
	}
	return append(points, p)
}

func (w *marketWindow) add(p indexPoint, window time.Duration, bps uint64) bool {
	cutoff := p.Time.Add(-window)
	if n := len(w.Lows); n > 0 {
		last := w.Lows[n-1]
		if last.Time.Before(cutoff) && outside(p.Index, last.Index, bps) {
			cutoff = last.Time
		}
	}
	w.Lows = pushIndex(w.Lows, p, cutoff, 1)
	w.Highs = pushIndex(w.Highs, p, cutoff, -1)
	return outside(p.Index, w.Lows[0].Index, bps) || outside(p.Index, w.Highs[0].Index, bps)
}
