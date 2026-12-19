package store

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"
	dbm "github.com/tendermint/tm-db"

	"github.com/Sidiora-Labs/Paxeer-X-Network/consensus/internal/state/test/factory"
	"github.com/Sidiora-Labs/Paxeer-X-Network/consensus/types"
)

func TestFollowerPruneBounds(t *testing.T) {
	state, _, cleanup, err := makeStateAndBlockStore(t.TempDir())
	require.NoError(t, err)
	defer cleanup()
	db := &failingDB{DB: dbm.NewMemDB()}
	defer db.Close()
	bs := NewBlockStore(db)
	for h := int64(9); h <= 11; h++ {
		block := factory.MakeBlock(state, h, new(types.Commit))
		bs.SaveBlock(block, makeValidMultiPartSet(t, block), makeTestCommit(h, time.Now()))
	}
	db.writesUntilFailure = 1
	n, err := bs.PruneFollowerBlocks(10)
	require.NoError(t, err)
	require.Equal(t, uint64(1), n)
	checkBounds(t, db, bs)
	require.Equal(t, int64(10), bs.Base())
	require.Nil(t, bs.LoadBlock(9))
	require.NotNil(t, bs.LoadBlock(10))
	_, err = bs.PruneBlocks(11)
	require.ErrorIs(t, err, errInjected)
	checkBounds(t, db, bs)
}
