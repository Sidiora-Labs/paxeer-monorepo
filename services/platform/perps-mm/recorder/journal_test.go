package recorder

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"sync"
	"testing"
)

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}
func journal(t *testing.T, path string) *Journal {
	t.Helper()
	j, err := Open(path)
	must(t, err)
	t.Cleanup(func() { j.Close() })
	return j
}
func stamp(i int64) Clock { return Clock{1700000000000000000 + i, i, 42, "offline"} }
func observation(i int64) Batch {
	return Batch{Records: []Record{{Clock: stamp(i), Input: &Input{Source: "feed", Sequence: uint64(i)}}}}
}

func TestTornWriteAndCorruption(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "log")
	j := journal(t, path)
	if _, err := Open(path); err == nil {
		t.Fatal("second writer")
	}
	first, err := j.Append(observation(1))
	must(t, err)
	prefix, err := os.ReadFile(path)
	must(t, err)
	_, err = j.Append(observation(2))
	must(t, err)
	must(t, j.Close())
	data, err := os.ReadFile(path)
	must(t, err)
	for _, cut := range []int{len(prefix) + 1, len(prefix) + 120, len(data) - 1} {
		must(t, os.WriteFile(path, data[:cut], 0600))
		if _, err = Replay(path, nil); !errors.Is(err, ErrTorn) {
			t.Fatal(err)
		}
		recovered := journal(t, path)
		if recovered.Tip() != first {
			t.Fatal("lost committed entry")
		}
		_, err = recovered.Append(observation(2))
		must(t, err)
		must(t, recovered.Close())
		got, err := os.ReadFile(path)
		must(t, err)
		if !bytes.Equal(data, got) {
			t.Fatal("recovery changed history")
		}
	}
	for _, bad := range [][]byte{data[len(prefix):], append(bytes.Clone(prefix), prefix...), bytes.Replace(data, []byte("feed"), []byte("fake"), 1)} {
		must(t, os.WriteFile(path, bad, 0600))
		if _, err = Open(path); !errors.Is(err, ErrCorrupt) {
			t.Fatal(err)
		}
	}
}

func TestFailedWrite(t *testing.T) {
	j := journal(t, filepath.Join(t.TempDir(), "log"))
	must(t, j.Close())
	for i := range 2 {
		if cur, err := j.Append(observation(int64(i))); err == nil || cur.Sequence != 0 {
			t.Fatal(err, cur)
		}
	}
}
func TestConcurrentAndArchive(t *testing.T) {
	dir := t.TempDir()
	src := filepath.Join(dir, "src")
	j := journal(t, src)
	var group sync.WaitGroup
	for i := range 20 {
		group.Go(func() {
			if _, err := j.Append(observation(int64(i))); err != nil {
				t.Error(err)
			}
		})
	}
	group.Wait()
	if j.Tip().Sequence != 20 {
		t.Fatal(j.Tip())
	}
	dest := filepath.Join(dir, "archive")
	a := journal(t, dest)
	lag, err := Archive(src, a, 3)
	must(t, err)
	if lag != 17 {
		t.Fatal(lag)
	}
	must(t, a.Close())
	a = journal(t, dest)
	lag, err = Archive(src, a, 0)
	must(t, err)
	if lag != 0 || a.Tip() != j.Tip() {
		t.Fatal(lag)
	}
	stale := journal(t, filepath.Join(dir, "fork"))
	_, err = stale.Append(observation(300))
	must(t, err)
	if _, err = Archive(src, stale, 0); !errors.Is(err, ErrCorrupt) {
		t.Fatal(err)
	}
}
func TestRecordValidation(t *testing.T) {
	j := journal(t, filepath.Join(t.TempDir(), "log"))
	for _, r := range []Record{{}, {Clock: stamp(1), Transaction: &Attempt{Chain: 125}}, {Clock: stamp(1), Input: &Input{Source: "test"}, Book: &Book{}}} {
		if _, err := j.Append(Batch{Records: []Record{r}}); !errors.Is(err, ErrEvidence) {
			t.Fatal(err)
		}
	}
}

func TestMissingAcknowledgedSuffix(t *testing.T) {
	path := filepath.Join(t.TempDir(), "log")
	j := journal(t, path)
	first, err := j.Append(observation(1))
	must(t, err)
	info, err := j.file.Stat()
	must(t, err)
	last, err := j.Append(observation(2))
	must(t, err)
	must(t, j.Close())
	must(t, VerifyCursor(path, first))
	must(t, VerifyCursor(path, last))
	must(t, os.Truncate(path, info.Size()))
	if err = VerifyCursor(path, last); !errors.Is(err, ErrCorrupt) {
		t.Fatal(err)
	}
}
