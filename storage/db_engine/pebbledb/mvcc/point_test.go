package mvcc

import (
	"bytes"
	"fmt"
	"testing"

	"github.com/Sidiora-Labs/Paxeer-X-Network/storage/config"
	"github.com/stretchr/testify/require"
)

func BenchmarkHistoricalPoint(b *testing.B) {
	store, err := OpenHistoricalDB(b.TempDir(), config.DefaultStateStoreConfig())
	require.NoError(b, err)
	db := store.(*Database)
	defer db.Close()
	require.True(b, db.descending)
	value := bytes.Repeat([]byte("compressed-state"), 128)
	for i := 0; i < 40; i++ {
		batch, err := NewBatch(db.storage, 1, true)
		require.NoError(b, err)
		for j := 0; j < 1024; j++ {
			require.NoError(b, batch.Set("params", []byte(fmt.Sprintf("%05d", 1024*i+j)), value))
		}
		require.NoError(b, db.writeBatch(batch))
		require.NoError(b, db.storage.Flush())
	}
	tables, err := db.storage.SSTables()
	require.NoError(b, err)
	count := 0
	for _, l := range tables {
		count += len(l)
	}
	b.Logf("tables %d", count)
	for _, key := range []string{"00001", "00001a"} {
		b.Run(key, func(b *testing.B) {
			for b.Loop() {
				got, err := db.Get("params", 2, []byte(key))
				if err != nil || (key == "00001" && !bytes.Equal(got, value)) || (key != "00001" && got != nil) {
					b.Fatal(err, len(got))
				}
			}
		})
	}
}

// Compare both probes on the same SSTs, including older versions, deleted
// keys and binary keys whose logical prefixes overlap.
func TestHistoricalPointParity(t *testing.T) {
	dir := t.TempDir()
	cfg := config.DefaultStateStoreConfig()
	store, err := OpenDB(dir, cfg)
	require.NoError(t, err)
	db := store.(*Database)
	keys := [][]byte{{0}, {0, 0}, {0, 1}, {0xff}, {0xff, 0xff}, []byte("a"), []byte("a\x00"), []byte("ab")}
	for v := int64(1); v <= 13; v++ {
		batch, err := NewBatch(db.storage, v, true)
		require.NoError(t, err)
		for i, k := range keys {
			switch (int(v) + i) % 4 {
			case 0:
				require.NoError(t, batch.Delete("params", k))
			case 1:
				require.NoError(t, batch.Set("params", k, []byte{byte(v), byte(i)}))
			}
		}
		require.NoError(t, db.writeBatch(batch))
		require.NoError(t, db.storage.Flush())
	}
	require.NoError(t, db.Close())
	store, err = OpenHistoricalDB(dir, cfg)
	require.NoError(t, err)
	db = store.(*Database)
	defer db.Close()
	require.True(t, db.prefixSeek)
	check := func() {
		for _, key := range append(keys, []byte("aba"), []byte{0xff, 0, 1}) {
			for v := int64(1); v <= 14; v++ {
				old, oldErr := getMVCCSliceDescending(db.storage, "params", key, v, false)
				got, err := getMVCCSliceDescending(db.storage, "params", key, v, true)
				require.Equal(t, oldErr, err, "key %x at %d", key, v)
				require.Equal(t, old, got, "key %x at %d", key, v)
			}
		}
	}
	check()
	require.NoError(t, db.Prune(5))
	require.NoError(t, db.storage.Compact(t.Context(), []byte{0}, []byte{255}, false))
	check()
}
