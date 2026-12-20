package store

import (
	"errors"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	dbm "github.com/tendermint/tm-db"

	"github.com/Sidiora-Labs/Paxeer-X-Network/consensus/internal/state/test/factory"
	"github.com/Sidiora-Labs/Paxeer-X-Network/consensus/types"
)

// Compare both ends against independent snapshots of the original key range.
func checkBounds(t *testing.T, db dbm.DB, bs *BlockStore) {
	t.Helper()
	for _, edge := range []struct {
		iterator func([]byte, []byte) (dbm.Iterator, error)
		read     func() int64
	}{{db.Iterator, bs.Base}, {db.ReverseIterator, bs.Height}} {
		it, err := edge.iterator(blockMetaKey(1), blockMetaKey(1<<63-1))
		require.NoError(t, err)
		var want int64
		if it.Valid() {
			want, err = decodeBlockMetaKey(it.Key())
			require.NoError(t, err)
		}
		require.NoError(t, it.Error())
		require.NoError(t, it.Close())
		require.Equal(t, want, edge.read())
	}
}

type failingDB struct {
	dbm.DB
	writesUntilFailure int
	committed          chan struct{}
	resume             chan struct{}
}

type failingBatch struct {
	dbm.Batch
	db *failingDB
}

func (db *failingDB) NewBatch() dbm.Batch { return &failingBatch{db.DB.NewBatch(), db} }

var errInjected = errors.New("injected batch failure")

func (b *failingBatch) Write() error {
	if err := b.Batch.Write(); err != nil {
		return err
	}
	if b.db.committed != nil {
		close(b.db.committed)
		<-b.db.resume
	}
	return nil
}

func (b *failingBatch) WriteSync() error {
	if b.db.writesUntilFailure > 0 {
		b.db.writesUntilFailure--
		if b.db.writesUntilFailure == 0 {
			return errInjected
		}
	}
	return b.Batch.WriteSync()
}

func TestBlockStoreBounds(t *testing.T) {
	state, _, cleanup, err := makeStateAndBlockStore(t.TempDir())
	require.NoError(t, err)
	defer cleanup()
	dir := t.TempDir()
	open := func() *failingDB {
		db, err := dbm.NewGoLevelDB("blocks", dir)
		require.NoError(t, err)
		return &failingDB{DB: db}
	}
	db := open()
	bs := NewBlockStore(db)
	check := func() { t.Helper(); checkBounds(t, db, bs) }
	check()
	save := func(h int64) {
		block := factory.MakeBlock(state, h, new(types.Commit))
		bs.SaveBlock(block, makeValidMultiPartSet(t, block), makeTestCommit(h, time.Now()))
	}
	db.writesUntilFailure = 1
	require.Panics(t, func() { save(9) })
	check()
	for h := int64(9); h <= 1012; h++ {
		save(h)
		check()
	}
	// The first 1000 deletes use Write. Fail the final metadata WriteSync.
	db.writesUntilFailure = 1
	db.committed = make(chan struct{})
	db.resume = make(chan struct{})
	done := make(chan error, 1)
	go func() {
		n, err := bs.PruneBlocks(1011)
		if n != 1000 {
			t.Errorf("pruned %d blocks, want 1000", n)
		}
		done <- err
	}()
	select {
	case <-db.committed:
	case err := <-done:
		t.Fatalf("first metadata batch never committed: %v", err)
	}
	// The DB applied the first batch but Write has not yet returned.
	observed := make(chan int64, 1)
	go func() { observed <- bs.Base() }()
	close(db.resume)
	require.ErrorIs(t, <-done, errInjected)
	require.EqualValues(t, 1009, <-observed)
	check()
	require.NoError(t, bs.Close())
	db = open()
	bs = NewBlockStore(db)
	defer bs.Close()
	check()
	// Metadata commits even if deleting the parts subsequently fails.
	db.writesUntilFailure = 2
	_, err = bs.PruneBlocks(1011)
	require.ErrorIs(t, err, errInjected)
	check()
	for _, h := range []int64{1011, 1012} {
		_, err = bs.PruneBlocks(h)
		require.NoError(t, err)
		check()
	}
	require.NoError(t, bs.DeleteLatestBlock())
	check()
	// State sync may backfill in descending order with gaps.
	for _, h := range []int64{70, 40, 10} {
		block := factory.MakeBlock(state, h, new(types.Commit))
		commit := makeTestCommit(h, time.Now())
		id := commit.BlockID
		id.Hash = block.Hash()
		require.NoError(t, bs.SaveSignedHeader(&types.SignedHeader{Header: &block.Header, Commit: commit}, id))
		check()
	}
	_, err = bs.PruneBlocks(20)
	require.NoError(t, err)
	check()
	require.NoError(t, bs.DeleteLatestBlock())
	check()
}
