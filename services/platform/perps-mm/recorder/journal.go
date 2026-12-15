// Package recorder stores offline evidence for the chain 125 perpetuals venue.
package recorder

import (
	"bufio"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sync"
	"syscall"
)

const Format = "MMJ/1"

var ErrCorrupt = errors.New("invalid journal frame")
var ErrTorn = errors.New("incomplete journal tail")

type Frame struct {
	Format   string
	Sequence uint64
	Previous string
	Batch    Batch
}
type Entry struct {
	Frame
	Digest string
}
type Cursor struct {
	Sequence uint64
	Digest   string
}

func hash(b []byte) string { h := sha256.Sum256(b); return hex.EncodeToString(h[:]) }
func digest(v any) string {
	b, err := json.Marshal(v)
	if err != nil {
		panic(err)
	} // internal, fixed JSON types
	return hash(b)
}

type Journal struct {
	mu     sync.Mutex
	file   *os.File
	tip    Cursor
	failed error
}

func walk(r io.Reader, visit func(Entry) error) (tip Cursor, offset int64, err error) {
	in := bufio.NewReader(r)
	for {
		line, e := in.ReadBytes('\n')
		if e == io.EOF {
			if len(line) > 0 {
				return tip, offset, ErrTorn
			}
			return tip, offset, nil
		}
		if e != nil {
			return tip, offset, e
		}
		var x Entry
		if json.Unmarshal(line, &x) != nil || x.Format != Format || x.Sequence != tip.Sequence+1 || x.Previous != tip.Digest || x.Digest != digest(x.Frame) {
			return tip, offset, fmt.Errorf("%w at %d", ErrCorrupt, offset)
		}
		canonical, e := json.Marshal(x)
		if e != nil || !bytes.Equal(line[:len(line)-1], canonical) {
			return tip, offset, ErrCorrupt
		}
		if visit != nil {
			if e = visit(x); e != nil {
				return tip, offset, e
			}
		}
		tip = Cursor{x.Sequence, x.Digest}
		offset += int64(len(line))
	}
}

// Replay verifies each link before delivery. Concurrent readers can retry ErrTorn.
func Replay(path string, visit func(Entry) error) (Cursor, error) {
	f, err := os.Open(path)
	if err != nil {
		return Cursor{}, err
	}
	defer f.Close()
	tip, _, err := walk(f, visit)
	return tip, err
}

// Open serializes writers with flock. Only an unterminated final frame is recoverable.
func Open(path string) (*Journal, error) {
	f, err := os.OpenFile(path, os.O_CREATE|os.O_RDWR|os.O_APPEND|syscall.O_NOFOLLOW, 0600)
	if err != nil {
		return nil, err
	}
	fail := func(e error) (*Journal, error) { f.Close(); return nil, e }
	info, err := f.Stat()
	if err != nil {
		return fail(err)
	}
	if !info.Mode().IsRegular() || info.Mode().Perm()&0077 != 0 {
		return fail(errors.New("journal requires a private regular file"))
	}
	if err = syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		return fail(err)
	}
	tip, end, err := walk(f, nil)
	if err == ErrTorn {
		err = f.Truncate(end)
	}
	if err != nil {
		return fail(err)
	}
	if err = f.Sync(); err != nil {
		return fail(err)
	}
	dir, err := os.Open(filepath.Dir(path))
	if err != nil {
		return fail(err)
	}
	defer dir.Close()
	if err = dir.Sync(); err != nil {
		return fail(err)
	}
	return &Journal{file: f, tip: tip}, nil
}
func (j *Journal) Close() error { j.mu.Lock(); defer j.mu.Unlock(); return j.file.Close() }
func (j *Journal) Tip() Cursor  { j.mu.Lock(); defer j.mu.Unlock(); return j.tip }

// Append acknowledges only after fsync. Any uncertain write fences this writer.
func (j *Journal) Append(b Batch) (Cursor, error) {
	j.mu.Lock()
	defer j.mu.Unlock()
	if j.failed != nil {
		return j.tip, j.failed
	}
	if err := b.validate(); err != nil {
		return j.tip, err
	}
	f := Frame{Format, j.tip.Sequence + 1, j.tip.Digest, b}
	raw, err := json.Marshal(f)
	if err != nil {
		return j.tip, err
	}
	entry := Entry{f, hash(raw)}
	line, err := json.Marshal(entry)
	if err != nil {
		return j.tip, err
	}
	if _, err = j.file.Write(append(line, '\n')); err == nil {
		err = j.file.Sync()
	}
	if err != nil {
		j.failed = err
		return j.tip, err
	}
	j.tip = Cursor{entry.Sequence, entry.Digest}
	return j.tip, nil
}

// Archive runs independently, copying at most limit new batches (zero means all).
// The destination's verified tail is the durable consumer offset.
func Archive(source string, dst *Journal, limit uint64) (lag uint64, err error) {
	start := dst.Tip()
	tip, err := Replay(source, func(x Entry) error {
		if x.Sequence == start.Sequence && x.Digest != start.Digest {
			return ErrCorrupt
		}
		if x.Sequence <= start.Sequence || limit != 0 && x.Sequence-start.Sequence > limit {
			return nil
		}
		cur, err := dst.Append(x.Batch)
		if err != nil {
			return err
		}
		if cur.Digest != x.Digest {
			return ErrCorrupt
		}
		return nil
	})
	if err != nil {
		return 0, err
	}
	if tip.Sequence < start.Sequence {
		return 0, ErrCorrupt
	}
	return tip.Sequence - dst.Tip().Sequence, nil
}

// VerifyCursor checks an independently retained acknowledgement, detecting
// clean suffix loss which a self-contained hash chain cannot detect alone.
func VerifyCursor(path string, expected Cursor) error {
	found := expected == (Cursor{})
	_, err := Replay(path, func(x Entry) error {
		if x.Sequence == expected.Sequence {
			found = x.Digest == expected.Digest
		}
		return nil
	})
	if err != nil {
		return err
	}
	if !found {
		return ErrCorrupt
	}
	return nil
}
