package memiavl

import (
	"context"
	"encoding/binary"
	"os"
	"testing"

	"github.com/stretchr/testify/require"
	"golang.org/x/sys/unix"
)

func openCommitSnapshotDB(t *testing.T, dir string) *DB {
	t.Helper()
	db, err := OpenDB(0, Options{
		Dir: dir, CreateIfMissing: true, InitialStores: []string{"bank"},
		Config: Config{AsyncCommitBuffer: 0, SnapshotKeepRecent: 0, SnapshotInterval: 10000},
	})
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, db.Close()) })
	return db
}

func commitSnapshotHeight(t *testing.T, db *DB, height int64) {
	t.Helper()
	v, err := db.Commit()
	require.NoError(t, err)
	require.Equal(t, height, v)
}

func TestCommitSnapshotDirectoryReads(t *testing.T) {
	dir := t.TempDir()
	db := openCommitSnapshotDB(t, dir)
	commitSnapshotHeight(t, db, 1)

	fd, err := unix.InotifyInit1(unix.IN_NONBLOCK | unix.IN_CLOEXEC)
	require.NoError(t, err)
	defer unix.Close(fd)
	_, err = unix.InotifyAddWatch(fd, dir, unix.IN_ACCESS|unix.IN_ONLYDIR)
	require.NoError(t, err)
	drain := func() bool {
		var buf [4096]byte
		read := false
		for {
			n, err := unix.Read(fd, buf[:])
			if err == unix.EINTR {
				continue
			}
			if err == unix.EAGAIN {
				return read
			}
			require.NoError(t, err)
			require.Positive(t, n)
			for events := buf[:n]; len(events) > 0; {
				var event unix.InotifyEvent
				size, err := binary.Decode(events, binary.NativeEndian, &event)
				require.NoError(t, err)
				require.Zero(t, event.Mask&unix.IN_Q_OVERFLOW)
				if event.Len == 0 && event.Mask&unix.IN_ACCESS != 0 {
					read = true
				}
				events = events[size+int(event.Len):]
			}
		}
	}

	for _, start := range []int64{2, 5} {
		_, err := os.ReadDir(dir)
		require.NoError(t, err)
		require.True(t, drain(), "missing inotify positive control")
		for h := start; h < start+3; h++ {
			commitSnapshotHeight(t, db, h)
		}

		if drain() {
			t.Errorf("unexpected snapshot directory read starting at height %d", start)
		}
		if start == 2 {
			require.NoError(t, db.RewriteSnapshot(context.Background()))
			db.pruneSnapshots()
			drain()
		}
	}
}

func TestCommitSnapshotWALOffsets(t *testing.T) {
	dir := t.TempDir()
	db := openCommitSnapshotDB(t, dir)
	first := func(want uint64) uint64 {
		t.Helper()
		offset, err := db.GetWAL().FirstOffset()
		require.NoError(t, err)
		require.Equal(t, want, offset)
		return offset
	}
	ctx := context.Background()
	for h := int64(1); h <= 3; h++ {
		commitSnapshotHeight(t, db, h)
	}
	require.NoError(t, db.RewriteSnapshot(ctx))
	commitSnapshotHeight(t, db, 4)
	added := first(1)
	db.pruneSnapshots()
	commitSnapshotHeight(t, db, 5)
	pruned := first(3)
	require.NoError(t, db.RewriteSnapshot(ctx))
	db.pruneSnapshots()
	require.NoError(t, db.Close())

	db = openCommitSnapshotDB(t, dir)
	commitSnapshotHeight(t, db, 6)
	restart := first(5)
	t.Logf("WAL_OFFSETS added=%d pruned=%d restart=%d", added, pruned, restart)

	// A delayed writer publishes snapshot 6 after pruning leaves only 7.
	older := db.Copy()
	defer func() { require.NoError(t, older.ReleaseSnapshotRefs()) }()
	commitSnapshotHeight(t, db, 7)
	require.NoError(t, db.RewriteSnapshot(ctx))
	db.pruneSnapshots()
	require.NoError(t, older.RewriteSnapshot(ctx))
	commitSnapshotHeight(t, db, 8)
	first(6)
}
