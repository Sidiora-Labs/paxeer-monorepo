package main

import (
	"bufio"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"hash/crc32"
	"io"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/tools/kstream/internal/feed"
)

type record struct {
	Head  uint64     `json:"head"`
	When  int64      `json:"time"`
	Event feed.Event `json:"event"`
	data  []byte
}
type subscription struct {
	queue chan *record
	slow  chan struct{}
}
type store struct {
	sync.Mutex
	dir                         string
	file                        *os.File
	born                        int64
	keep                        time.Duration
	history                     []*record
	head                        uint64
	lag                         int64
	subs                        map[*subscription]bool
	total, gaps, slow, rejected atomic.Uint64
}

const maxRecord = 48 << 20

var crc = crc32.MakeTable(crc32.Castagnoli)

func (s *store) apply(r *record) {
	s.history = append(s.history, r)
	// Marks can outlive the last transaction's segment.
	s.head = max(s.head, r.Head)
	if n := r.Event.End(); n > 0 {
		s.head = n
	}
	if r.Event.Tx != nil {
		s.lag = r.When - r.Event.RelayedAtMs
		s.total.Add(1)
	}
	if r.Event.Type == "gap" {
		s.gaps.Add(1)
	}
	for sub, live := range s.subs {
		if !live {
			continue
		}
		select {
		case sub.queue <- r:
		default:
			close(sub.slow)
			s.subs[sub] = false
			s.slow.Add(1)
		}
	}
}
func (s *store) expire(now int64) {
	cutoff := now - s.keep.Milliseconds()
	for len(s.history) > 0 && s.history[0].When < cutoff {
		s.history[0] = nil
		s.history = s.history[1:]
	}
}
func (s *store) hello() feed.Event {
	oldest := s.head + 1
	for _, r := range s.history {
		e := r.Event
		if e.Tx != nil {
			oldest = e.Seq
			break
		}
		if e.Type == "gap" {
			oldest = e.FromSeq
			break
		}
	}
	return feed.Event{V: 1, Type: "hello", Hello: &feed.Hello{Chain: 125, HeadSeq: s.head, OldestSeq: oldest}}
}

func restore(dir string, keep time.Duration) (*store, error) {
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	s := &store{dir: dir, keep: keep, subs: map[*subscription]bool{}}
	paths, err := filepath.Glob(filepath.Join(dir, "*.seg"))
	if err != nil {
		return nil, err
	}
	for i, p := range paths {
		if err = s.replay(p, i == len(paths)-1); err != nil {
			return nil, err
		}
	}
	s.expire(time.Now().UnixMilli())
	return s, nil
}
func (s *store) replay(p string, last bool) error {
	f, err := os.OpenFile(p, os.O_RDWR, 0600)
	if err != nil {
		return err
	}
	defer f.Close()
	rd := bufio.NewReader(f)
	var off int64
	for {
		var h [8]byte
		_, err = io.ReadFull(rd, h[:])
		if err == io.EOF {
			return nil
		}
		var b []byte
		if err == nil {
			n := binary.BigEndian.Uint32(h[:])
			if n > maxRecord || n == 0 {
				return errors.New("segment length")
			}
			b = make([]byte, n)
			_, err = io.ReadFull(rd, b)
		}
		if last && (err == io.ErrUnexpectedEOF || err == io.EOF) {
			return f.Truncate(off)
		}
		if err != nil {
			return err
		}
		if crc32.Checksum(b, crc) != binary.BigEndian.Uint32(h[4:]) {
			return errors.New("segment checksum")
		}
		r := new(record)
		if err = json.Unmarshal(b, r); err != nil {
			return err
		}
		r.data, err = json.Marshal(r.Event)
		if err != nil {
			return err
		}
		s.apply(r)
		off += int64(len(b) + 8)
	}
}

// One ingest writer. Disk operations never hold the fan-out lock.
func (s *store) rotate(now int64) error {
	if s.file != nil && now-s.born < 60000 {
		return nil
	}
	if s.file != nil {
		if err := s.file.Close(); err != nil {
			return err
		}
	}
	path := filepath.Join(s.dir, fmt.Sprintf("%020d.seg", time.Now().UnixNano()))
	f, err := os.OpenFile(path, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0600)
	if err != nil {
		return err
	}
	s.file = f
	s.born = now
	d, err := os.Open(s.dir)
	if err != nil {
		return err
	}
	defer d.Close()
	return d.Sync()
}
func (s *store) append(events []feed.Event) error {
	now := time.Now().UnixMilli()
	rotated := s.file == nil || now-s.born >= 60000
	if err := s.rotate(now); err != nil {
		return err
	}
	w := bufio.NewWriterSize(s.file, 65536)
	rows := make([]*record, 0, len(events))
	head := s.head
	for _, e := range events {
		head = max(head, e.End())
		r := &record{When: now, Event: e, Head: head}
		b, err := json.Marshal(r)
		if err != nil {
			return err
		}
		if len(b) > maxRecord {
			return errors.New("oversize record")
		}
		var h [8]byte
		binary.BigEndian.PutUint32(h[:], uint32(len(b)))
		binary.BigEndian.PutUint32(h[4:], crc32.Checksum(b, crc))
		if _, err = w.Write(h[:]); err != nil {
			return err
		}
		if _, err = w.Write(b); err != nil {
			return err
		}
		r.data, err = json.Marshal(e)
		if err != nil {
			return err
		}
		rows = append(rows, r)
	}
	if err := w.Flush(); err != nil {
		return err
	}
	if err := s.file.Sync(); err != nil {
		return err
	}
	s.Lock()
	for _, r := range rows {
		s.apply(r)
	}
	s.expire(now)
	s.Unlock()
	if rotated {
		paths, err := filepath.Glob(filepath.Join(s.dir, "*.seg"))
		if err != nil {
			return err
		}
		for _, p := range paths {
			if p == s.file.Name() {
				continue
			}
			st, err := os.Stat(p)
			if err != nil {
				return err
			}
			if st.ModTime().UnixMilli() < now-s.keep.Milliseconds() {
				if err = os.Remove(p); err != nil {
					return err
				}
			}
		}
	}
	return nil
}
