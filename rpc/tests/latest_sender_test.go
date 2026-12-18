package tests

import (
	"context"
	"math/big"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/consensus/rpc/coretypes"
	tmtypes "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/types"
	app "github.com/Sidiora-Labs/Paxeer-X-Network/node"
	evmrpc "github.com/Sidiora-Labs/Paxeer-X-Network/rpc"
	"github.com/Sidiora-Labs/Paxeer-X-Network/rpc/config"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/client"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/tests/occ/utils"
	"github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/ethclient"
	"github.com/stretchr/testify/require"
)

// Queue the actual RPC envelope for the next fixture block.
type senderClient struct {
	*MockClient
	inbox chan tmtypes.Tx
}

func (c *senderClient) BroadcastTx(ctx context.Context, tx tmtypes.Tx) (*coretypes.ResultBroadcastTx, error) {
	select {
	case c.inbox <- tx:
		return &coretypes.ResultBroadcastTx{}, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func TestLatestSenderAfterReceipt(t *testing.T) {
	sender := utils.NewSigner()
	a, blocks := initializeApp(t, "pax-test", func(ctx sdk.Context, a *app.App) {
		a.EvmKeeper.SetAddressMapping(ctx, sender.AccountAddress, sender.EvmAddress)
		coins := sdk.NewCoins(sdk.NewInt64Coin(a.EvmKeeper.GetBaseDenom(ctx), 1000000000000))
		require.NoError(t, a.BankKeeper.MintCoins(ctx, "evm", coins))
		require.NoError(t, a.BankKeeper.SendCoinsFromModuleToAccount(ctx, "evm", sender.AccountAddress, coins))
	})
	t.Cleanup(func() { require.NoError(t, a.Close()) })
	c := &senderClient{blocks, make(chan tmtypes.Tx, 1)}
	cfg := config.DefaultConfig
	cfg.HTTPPort, cfg.WSPort, cfg.IPRateLimitRPS = 0, 0, 0
	cfg.TraceBakeEnabled = false
	service, err := evmrpc.NewEVMHTTPServer(cfg, c, &a.EvmKeeper, a.BeginBlockKeepers, a.BaseApp, a.TracerAnteHandler, a.RPCContextProvider, func(int64) client.TxConfig { return a.GetTxConfig() }, t.TempDir(), a.GetStateStore(), a.SnapshotAwareRPCContextProvider())
	require.NoError(t, err)
	defer service.Stop()
	server := httptest.NewServer(service.(http.Handler))
	defer server.Close()
	ctx := t.Context()
	rpc, err := ethclient.DialContext(ctx, server.URL)
	require.NoError(t, err)
	defer rpc.Close()
	id, err := rpc.ChainID(ctx)
	require.NoError(t, err)
	to := common.HexToAddress("0x204301")
	for n := uint64(0); n < 500; n++ {
		tx, err := types.SignNewTx(sender.EvmPrivateKey, types.LatestSignerForChainID(id), &types.DynamicFeeTx{ChainID: id, Nonce: n, Gas: 100000, GasFeeCap: big.NewInt(1000000000000), To: &to, Value: big.NewInt(123)})
		require.NoError(t, err)
		require.NoError(t, rpc.SendTransaction(ctx, tx))
		res := finalizeFixtureBlock(a, blocks, [][]byte{<-c.inbox})
		require.Len(t, res.TxResults, 1)
		require.Zero(t, res.TxResults[0].Code, res.TxResults[0].Log)
		h := int64(len(blocks.blocks))
		deadline := time.Now().Add(5 * time.Second)
		for {
			receipt, err := rpc.TransactionReceipt(ctx, tx.Hash())
			if err == ethereum.NotFound && time.Now().Before(deadline) {
				time.Sleep(time.Millisecond)
				continue
			}
			require.NoError(t, err)
			require.Equal(t, h, receipt.BlockNumber.Int64())
			require.Equal(t, types.ReceiptStatusSuccessful, receipt.Status)
			break
		}
		// No polling or catch-up delay for either latest read.
		nonce, err := rpc.NonceAt(ctx, sender.EvmAddress, nil)
		require.NoError(t, err)
		balance, err := rpc.BalanceAt(ctx, sender.EvmAddress, nil)
		require.NoError(t, err)
		require.Equal(t, n+1, nonce, "height %d", h)
		committed := a.GetCheckCtx()
		require.Equal(t, h, committed.BlockHeight())
		require.Equal(t, a.EvmKeeper.GetBalance(committed, sender.AccountAddress), balance, "height %d", h)
	}
	t.Log("500 receipts, 500 latest nonces and 500 latest balances matched")
}
