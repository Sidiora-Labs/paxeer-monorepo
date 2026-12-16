package keeper_test

import (
	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/keeper"
	pricefeedtypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/pricefeed/types"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	"github.com/ethereum/go-ethereum/common"
	ethtypes "github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/stretchr/testify/require"
	"math/big"
	"testing"
)

func TestPricefeedLogsReceipt(t *testing.T) {
	k, ctx := syntheticReceiptApp(t, 8)
	kind := keeper.SyntheticReceiptPricefeedAggregate
	hash := keeper.SyntheticReceiptHash(kind, 8)
	idx := uint64(keeper.SyntheticReceiptProvisionalIndex(kind))
	k.EmitAggregateLogs(ctx, nil)
	_, err := k.GetTransientReceipt(ctx, hash, idx)
	require.Error(t, err)
	log := pricefeedtypes.AggregateLog{MarketID: 9, IndexPrice: sdk.NewInt(100), MarkPrice: sdk.NewInt(101), TimestampMs: 12, Sources: 3, DispersionBps: 4, RoundSeq: 5}
	k.EmitAggregateLogs(ctx, []pricefeedtypes.AggregateLog{log})
	log.MarketID = 1
	k.EmitAggregateLogs(ctx, []pricefeedtypes.AggregateLog{log})
	log.MarketID = 9
	log.RoundSeq = 6
	k.EmitAggregateLogs(ctx, []pricefeedtypes.AggregateLog{log})
	r, err := k.GetTransientReceipt(ctx, hash, idx)
	require.NoError(t, err)
	require.Len(t, r.Logs, 2)
	require.Equal(t, uint32(1), r.Status)
	require.Zero(t, r.GasUsed)
	topic := crypto.Keccak256Hash([]byte("PriceAggregated(uint256,uint256,uint256,uint64,uint32,uint32,uint64)"))
	for i, id := range []int64{1, 9} {
		l := r.Logs[i]
		require.Equal(t, common.HexToAddress("0x1020").Hex(), l.Address)
		require.Equal(t, []string{topic.Hex(), common.BigToHash(big.NewInt(id)).Hex()}, l.Topics)
		require.False(t, l.Synthetic)
		require.Equal(t, uint32(i), l.Index)
		require.Len(t, l.Data, 192)
		seq := int64(5)
		if id == 9 {
			seq = 6
		}
		for j, n := range []int64{100, 101, 12, 3, 4, seq} {
			require.Equal(t, big.NewInt(n), new(big.Int).SetBytes(l.Data[j*32:(j+1)*32]))
		}
	}
	k.EndBlock(ctx, 0, 0)
	for _, b := range []ethtypes.Bloom{k.GetBlockBloom(ctx), k.GetEvmOnlyBlockBloom(ctx)} {
		require.True(t, ethtypes.BloomLookup(b, topic))
	}
}
