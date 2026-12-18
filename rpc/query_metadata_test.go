package evmrpc

import (
	"testing"

	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/store/mem"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	upgrade "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/upgrade/types"
	"github.com/stretchr/testify/require"
)

type countedPlans struct {
	sdk.KVStore
	scans int
}

func (c *countedPlans) Iterator(start, end []byte) sdk.Iterator {
	c.scans++
	return c.KVStore.Iterator(start, end)
}

func TestCompletedPlansScopedToRead(t *testing.T) {
	store := &countedPlans{KVStore: mem.NewStore()}
	done := []byte{upgrade.DoneByte, 'a'}
	missing := []byte{upgrade.DoneByte, 'b'}
	module := []byte{upgrade.VersionMapByte, 'a'}
	store.Set(done, []byte{1})
	store.Set(module, []byte{2})
	first := &completedPlans{KVStore: store}
	require.Nil(t, first.Get(missing))
	value := first.Get(done)
	require.Equal(t, []byte{1}, value)
	value[0] = 0
	require.Equal(t, []byte{1}, first.Get(done))
	require.Equal(t, []byte{2}, first.Get(module))
	require.Equal(t, 1, store.scans)
	store.Set(missing, []byte{3})
	store.Delete(done)
	second := &completedPlans{KVStore: store}
	require.Equal(t, []byte{3}, second.Get(missing))
	require.Nil(t, second.Get(done))
	require.Equal(t, 2, store.scans)
}
