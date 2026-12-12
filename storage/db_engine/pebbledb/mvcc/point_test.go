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
