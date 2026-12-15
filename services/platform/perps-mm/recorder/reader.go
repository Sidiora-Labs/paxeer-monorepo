package recorder

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"maps"
)

// Reader is owned by one reducer. Reconciliation of reserves is deliberately
// separate from chain catch-up. No state here grants trading permission.
type Reader struct {
	journal     *Journal
	State       State
	Invalid     bool
	Attempts    map[AttemptKey]Attempt
	history     []Head
	checkpoints map[Head]uint64
}

type AttemptKey struct {
	Chain, Epoch, Nonce, Attempt uint64
	Account, Decision            string
}

func (a Attempt) Key() AttemptKey {
	return AttemptKey{a.Chain, a.Epoch, a.Nonce, a.Attempt, a.Account, a.Decision}
}

func Start(j *Journal, opening State) (*Reader, error) {
	if j.Tip().Sequence == 0 {
		if err := opening.check(); err != nil {
			return nil, err
		}
		if opening.Digest == "" {
			opening.Digest = digest(opening)
		}
		if _, err := j.Append(Batch{Checkpoint: &opening}); err != nil {
			return nil, err
		}
	}
	r := &Reader{journal: j, Attempts: map[AttemptKey]Attempt{}, checkpoints: map[Head]uint64{}}
	tip, err := Replay(j.file.Name(), func(x Entry) error { return r.apply(x.Batch, x.Sequence) })
	if err != nil {
		return nil, err
	}
	if tip != j.Tip() || len(r.history) == 0 {
		return nil, ErrCorrupt
	}
	return r, nil
}

func (r *Reader) apply(b Batch, seq uint64) error {
	if err := b.validate(); err != nil {
		return err
	}
	if inv := b.Invalidate; inv != nil {
		r.Invalid = true
		for _, head := range inv.Tombstones {
			if len(r.history) == 0 || r.history[len(r.history)-1] != head {
				return ErrCorrupt
			}
			delete(r.checkpoints, head)
			r.history = r.history[:len(r.history)-1]
		}
		if len(r.history) == 0 || r.history[len(r.history)-1] != inv.Restore {
			return ErrCorrupt
		}
		if r.State.Head != inv.Restore {
			state, err := checkpoint(r.journal.file.Name(), inv.Restore, r.checkpoints[inv.Restore])
			if err != nil {
				return err
			}
			r.State = state
		}
		for k, a := range r.Attempts {
			if a.Inclusion != nil && a.Inclusion.Height > inv.Restore.Height {
				a.State = "unknown"
				a.Inclusion = nil
				r.Attempts[k] = a
			}
		}
		return nil
	}
	if s := b.Checkpoint; s != nil {
		if err := s.check(); err != nil {
			return err
		}
		if len(r.history) != 0 && (s.Head.Parent != r.State.Head.Hash || s.Head.Height != r.State.Head.Height+1) {
			return ErrCorrupt
		}
		r.State = *s
		r.history = append(r.history, s.Head)
		r.checkpoints[s.Head] = seq
		r.Invalid = false
	}
	for _, v := range b.Records {
		if a := v.Transaction; a != nil {
			next := *a
			prior, seen := r.Attempts[a.Key()]
			if seen {
				if prior.Hash != "" && a.Hash != "" && prior.Hash != a.Hash {
					return ErrEvidence
				}
				if next.Hash == "" {
					next.Hash = prior.Hash
				}
				if next.Inclusion == nil {
					next.Inclusion = prior.Inclusion
				}
				if next.Reserve == nil {
					next.Reserve = prior.Reserve
				}
			}
			next.Reserve = maps.Clone(next.Reserve)
			r.Attempts[a.Key()] = next
		}
	}
	return nil
}

func checkpoint(path string, want Head, seq uint64) (State, error) {
	var s State
	_, err := Replay(path, func(x Entry) error {
		if cp := x.Batch.Checkpoint; x.Sequence == seq && cp != nil && cp.Head == want {
			s = *cp
		}
		return nil
	})
	if err != nil {
		return s, err
	}
	if s.Head != want {
		return s, ErrCorrupt
	}
	return s, nil
}

func (r *Reader) commit(b Batch) error {
	// A replacement must have a distinct attempt key. Reject before the WAL.
	hashes := map[AttemptKey]string{}
	for _, rec := range b.Records {
		a := rec.Transaction
		if a == nil || a.Hash == "" {
			continue
		}
		k := a.Key()
		old := r.Attempts[k].Hash
		if old != "" && old != a.Hash || hashes[k] != "" && hashes[k] != a.Hash {
			r.Invalid = true
			return ErrEvidence
		}
		hashes[k] = a.Hash
	}
	cur, err := r.journal.Append(b)
	if err != nil {
		r.Invalid = true
		return err
	}
	if err := r.apply(b, cur.Sequence); err != nil {
		r.Invalid = true
		return err
	}
	return nil
}

// Observe journals asynchronous decisions, inputs, attempts and portfolio changes.
func (r *Reader) Observe(records ...Record) error {
	for _, v := range records {
		if v.Block != nil || v.Book != nil || v.Lifecycle != nil || v.Transaction != nil && v.Transaction.Inclusion != nil {
			return ErrEvidence
		}
	}
	return r.commit(Batch{Records: records})
}

var ErrGap = errors.New("missing or noncontiguous committed height")
var ErrNoAncestor = errors.New("no matching checkpoint")

func (r *Reader) invalidate(ctx context.Context, src Source, cause error) error {
	r.Invalid = true
	inv := Invalidation{Reason: "incomplete evidence", Restore: r.State.Head}
	if errors.Is(cause, ErrFork) {
		inv.Reason = "parent mismatch"
	}
	if errors.Is(cause, ErrGap) {
		inv.Reason = "height gap"
	}
	found := false
	for i := len(r.history) - 1; i >= 0; i-- {
		h := r.history[i]
		now, err := src.Header(ctx, h.Height)
		if err != nil {
			break
		}
		if now == h {
			inv.Restore = h
			found = true
			break
		}
		inv.Tombstones = append(inv.Tombstones, h)
	}
	if !found {
		// Keep the last state for forensics only. No guessed ancestor.
		inv.Tombstones = nil
		inv.Reason += "; no verified ancestor"
		cause = errors.Join(cause, ErrNoAncestor)
	}
	if err := r.commit(Batch{Invalidate: &inv}); err != nil {
		return errors.Join(cause, err)
	}
	return cause
}

// Step requires a contiguous next height. An invalidation is durable even
// when the supplied source cannot prove an ancestor.
func (r *Reader) Step(ctx context.Context, src Source, h uint64) error {
	if h != r.State.Head.Height+1 {
		return r.invalidate(ctx, src, ErrGap)
	}
	b, err := src.Read(ctx, h, keys(r.State.Orders))
	if errors.Is(err, fs.ErrNotExist) {
		err = errors.Join(ErrGap, err)
	}
	if err != nil {
		return r.invalidate(ctx, src, fmt.Errorf("read %d: %w", h, err))
	}
	if uint64(b.Body.Number) != h {
		return r.invalidate(ctx, src, ErrGap)
	}
	batch, err := Reduce(r.State, b)
	if err != nil {
		return r.invalidate(ctx, src, err)
	}
	return r.commit(batch)
}

// Sync verifies even an unchanged tip. Replay a replaced suffix only after
// its rewind was synced. A moving fork requires a new invocation.
func (r *Reader) Sync(ctx context.Context, src Source, to uint64) error {
	h := r.State.Head
	if to < h.Height {
		return r.invalidate(ctx, src, ErrGap)
	}
	current, err := src.Header(ctx, h.Height)
	if err != nil {
		return r.invalidate(ctx, src, err)
	}
	if current != h {
		if err = r.invalidate(ctx, src, ErrFork); err != ErrFork {
			return err
		}
	}
	for r.State.Head.Height < to {
		if err = r.Step(ctx, src, r.State.Head.Height+1); err != nil {
			return err
		}
	}
	if r.Invalid {
		return ErrGap
	}
	return nil
}

// Compare recomputes the prefix to the second checkpoint, then independently
// re-reads the common suffix. It compares full evidence, not just final depth.
func Compare(ctx context.Context, src Source, early, late State, to uint64) (string, error) {
	if early.Head.Height >= late.Head.Height || late.Head.Height >= to {
		return "", ErrGap
	}
	run := func(s State, end uint64) (State, error) {
		for s.Head.Height < end {
			h := s.Head.Height + 1
			b, err := src.Read(ctx, h, keys(s.Orders))
			if err != nil {
				return State{}, err
			}
			batch, err := Reduce(s, b)
			if err != nil {
				return State{}, fmt.Errorf("height %d: %w", h, err)
			}
			s = *batch.Checkpoint
		}
		return s, nil
	}
	a, err := run(early, late.Head.Height)
	if err != nil {
		return "", err
	}
	if digest(a) != digest(late) {
		return "", fmt.Errorf("%w: boundary mismatch", ErrCorrupt)
	}
	a, err = run(a, to)
	if err != nil {
		return "", err
	}
	b, err := run(late, to)
	if err != nil {
		return "", err
	}
	if a.Digest != b.Digest || digest(a) != digest(b) {
		return "", fmt.Errorf("%w: replay mismatch", ErrCorrupt)
	}
	return a.Digest, nil
}
