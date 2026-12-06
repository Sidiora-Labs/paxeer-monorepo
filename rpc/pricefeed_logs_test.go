package evmrpc_test

import (
	"context"
	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/keeper"
	pf "github.com/Sidiora-Labs/Paxeer-X-Network/modules/pricefeed/types"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	"github.com/ethereum/go-ethereum/common"
	ethtypes "github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/ethereum/go-ethereum/rpc"
	"github.com/stretchr/testify/require"
	"math/big"
	"testing"
	"time"
)

func TestPricefeedLogsEthGetLogs(t *testing.T) {
	f := buildSyntheticReceiptFixture(t, nil)
	ctx := f.ctxProvider(parityTestHeight)
	f.k.EmitAggregateLogs(ctx, []pf.AggregateLog{
		{MarketID: 9, IndexPrice: sdk.NewInt(100), MarkPrice: sdk.NewInt(101), TimestampMs: 12, Sources: 3, DispersionBps: 4, RoundSeq: 5},
		{MarketID: 1, IndexPrice: sdk.NewInt(200), MarkPrice: sdk.NewInt(201), TimestampMs: 13, Sources: 4, DispersionBps: 5, RoundSeq: 6},
	})
	require.NoError(t, f.k.FlushTransientReceipts(ctx))
	hash := keeper.SyntheticReceiptHash(keeper.SyntheticReceiptPricefeedAggregate, parityTestHeight)
	require.Eventually(t, func() bool { _, err := f.k.GetReceipt(ctx, hash); return err == nil }, 5*time.Second, 10*time.Millisecond)
	f.k.EndBlock(ctx, 0, 0)
	server := rpc.NewServer()
	t.Cleanup(server.Stop)
	require.NoError(t, server.RegisterName("eth", f.filterAPI(t, "eth")))
	client := rpc.DialInProc(server)
	t.Cleanup(client.Close)
	topic := crypto.Keccak256Hash([]byte("PriceAggregated(uint256,uint256,uint256,uint64,uint32,uint32,uint64)"))
	for _, query := range []map[string]interface{}{
		{"blockHash": common.BytesToHash(f.block.BlockID.Hash)},
		{"fromBlock": "0x" + big.NewInt(parityTestHeight).Text(16), "toBlock": "0x" + big.NewInt(parityTestHeight).Text(16), "address": common.HexToAddress("0x1020"), "topics": []common.Hash{topic}},
	} {
		var logs []*ethtypes.Log
		require.NoError(t, client.CallContext(context.Background(), &logs, "eth_getLogs", query))
		require.Len(t, logs, 2)
		for i, id := range []int64{1, 9} {
			l := logs[i]
			require.Equal(t, hash, l.TxHash)
			require.Equal(t, uint(3), l.TxIndex)
			require.Equal(t, uint(i), l.Index)
			require.Equal(t, common.HexToAddress("0x1020"), l.Address)
			require.Equal(t, []common.Hash{topic, common.BigToHash(big.NewInt(id))}, l.Topics)
			require.Equal(t, common.BytesToHash(f.block.BlockID.Hash), l.BlockHash)
			require.Equal(t, uint64(parityTestHeight), l.BlockNumber)
			require.Len(t, l.Data, 192)
		}
	}
}
