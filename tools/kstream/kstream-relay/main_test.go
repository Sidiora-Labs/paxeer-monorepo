package main

import (
	"encoding/binary"
	"errors"
	"hash/crc32"
	"io"
	"os"
	"testing"

	"github.com/Sidiora-Labs/Paxeer-X-Network/node/sequencer/wal"
	"github.com/Sidiora-Labs/Paxeer-X-Network/tools/kstream/internal/feed"
)

func TestFrame(t *testing.T) {
	f, err := os.CreateTemp(t.TempDir(), "head")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	body, err := wal.EncodeEntry(&wal.Seal{Height: 7, ToSeq: 11})
	if err != nil {
		t.Fatal(err)
	}
	h := binary.BigEndian.AppendUint32(nil, crc32.Checksum(body, table))
	h = binary.BigEndian.AppendUint32(h, uint32(len(body)))
	all := append(h, body...)
	for _, b := range all {
		if _, off, err := frame(f, 0); err != io.EOF || off != 0 {
			t.Fatal("advanced on torn record")
		}
		if _, err = f.Write([]byte{b}); err != nil {
			t.Fatal(err)
		}
	}
	if _, off, err := frame(f, 0); err != nil || off != int64(len(all)) {
		t.Fatal(off, err)
	}
	if _, err = f.WriteAt([]byte{0}, 8); err != nil {
		t.Fatal(err)
	}
	if _, _, err = frame(f, 0); !errors.Is(err, wal.ErrChecksum) {
		t.Fatal(err)
	}
	if _, err = f.WriteAt([]byte{255}, 4); err != nil {
		t.Fatal(err)
	}
	if _, _, err = frame(f, 0); err == nil {
		t.Fatal("accepted oversize")
	}
}
func TestOverflowResume(t *testing.T) {
	q := &ring{limit: 2}
	for i := uint64(1); i <= 5; i++ {
		q.push(feed.Packet{Entry: []byte{byte(i)}}, i)
	}
	b, id := q.batch(1)
	if len(b) != 3 || b[0].Last != 3 || b[0].Gap != "overflow" || b[1].Entry[0] != 4 {
		t.Fatal(b)
	}
	b, _ = q.batch(4)
	if len(b) != 1 || b[0].Entry[0] != 5 {
		t.Fatal(b)
	}
	q.push(feed.Packet{Entry: []byte{8}}, 8)
	q.remove(id)
	b, _ = q.batch(5)
	if len(b) != 2 || b[0].Last != 7 || b[0].Gap != "wal" {
		t.Fatal(b)
	}
}

func TestMarkAfterPrune(t *testing.T) {
	dir := t.TempDir()
	f, err := os.Create(dir + "/head.seg")
	if err != nil {
		t.Fatal(err)
	}
	b, err := wal.EncodeEntry(&wal.Committed{Height: 4, LastSeq: 12})
	if err != nil {
		t.Fatal(err)
	}
	h := binary.BigEndian.AppendUint32(nil, crc32.Checksum(b, table))
	h = binary.BigEndian.AppendUint32(h, uint32(len(b)))
	if _, err = f.Write(append(h, b...)); err != nil {
		t.Fatal(err)
	}
	// Exit deterministically after processing the complete first frame.
	if _, err = f.Write(make([]byte, 8)); err != nil {
		t.Fatal(err)
	}
	f.Close()
	q := &ring{limit: 1024}
	q.ack.Store(10)
	if err = follow(dir, "", q, false); err == nil {
		t.Fatal("accepted invalid frame")
	}
	batch, _ := q.batch(10)
	if len(batch) != 2 || batch[0].Gap != "wal" || batch[0].Last != 12 {
		t.Fatal(batch)
	}
}
