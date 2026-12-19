package wal

import (
	"os"
	"path/filepath"
	"testing"
)

func TestFlushBeforeSync(t *testing.T) {
	path := filepath.Join(t.TempDir(), "wal")
	l, err := OpenLog(path, DefaultConfig())
	if err != nil {
		t.Fatal(err)
	}
	defer l.Close()
	if err := l.Append([]byte("end")); err != nil {
		t.Fatal(err)
	}
	if err := l.Flush(); err != nil {
		t.Fatal(err)
	}
	b, err := os.ReadFile(path)
	if err != nil || int64(len(b)) != headerSize+3 {
		t.Fatalf("read %d bytes: %v", len(b), err)
	}
	l.Close()
	if err := l.Flush(); err != ErrClosed {
		t.Fatalf("closed Flush: %v", err)
	}
}
