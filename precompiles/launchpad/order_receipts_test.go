package launchpad_test

import (
	"math/big"
	"testing"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/state"
	evmtypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/launchpad/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/launchpad"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	testkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/tests/testutil/keeper"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core"
	eth "github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/core/vm"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/stretchr/testify/require"
)

// Compute the launch calldata before submitting anything. Router.multicall
// has no substitution of outputs from earlier entries.
func firstBuyBatch(r *routerHarness, owner common.Address) ([]byte, common.Address) {
	const name, symbol = "First Order", "FRST"
	params := r.keeper.GetParams(r.ctx())
	nonce := r.keeper.FactoryNonce(r.ctx(), owner)
	salt := crypto.Keccak256Hash(owner.Bytes(), []byte(name), []byte(symbol), common.LeftPadBytes(new(big.Int).SetUint64(nonce).Bytes(), 32))
	initCode := erc20InitCode(r.t, name, symbol, params.VirtualTokenDefault.BigInt(), r.factory)
	token := crypto.CreateAddress2(r.factory, salt, crypto.Keccak256(initCode))
	pool, err := r.keeper.PredictPoolAddress(r.ctx(), token, owner, common.Address{})
	require.NoError(r.t, err)
	create := r.encode(types.RoleRouter, "createMarket", name, symbol, uint8(types.FeeStrategyClaim), common.Address{})
	buy := r.encode(types.RoleRouter, "buy", pool, big.NewInt(routerBuyAmount), common.Big1, deadline)
	return r.encode(types.RoleRouter, "multicall", [][]byte{create, buy}), token
}

// Exercise signed chain-125 envelopes against the real native EVM, bank,
// transient receipt store and launchpad keeper. This measures execution to
// receipt in-process, excluding RPC transport, consensus and block waiting.
func TestCallerPaymentSignedReceipts(t *testing.T) {
	key, err := crypto.GenerateKey()
	require.NoError(t, err)
	owner := crypto.PubkeyToAddress(key.PublicKey)
	for _, mode := range []string{"inactive", "approved", "active"} {
		t.Run(mode, func(t *testing.T) {
			r := newRouterHarness(t)
			app := testkeeper.EVMTestApp
			k := &app.EvmKeeper
			paymentHeight(r, 99)
			if mode == "active" {
				app.UpgradeKeeper.SetDone(r.ctx().WithBlockHeight(100), launchpad.CallerPaymentUpgrade)
			}
			r.erc20(r.holder, r.usdl, "transfer(address,uint256)", addressWord(owner), amountWord(routerTraderFunds))
			funds := sdk.NewCoins(sdk.NewInt64Coin(k.GetBaseDenom(r.ctx()), 1_000_000_000))
			require.NoError(t, app.BankKeeper.MintCoins(r.ctx(), evmtypes.ModuleName, funds))
			require.NoError(t, app.BankKeeper.SendCoinsFromModuleToAccount(r.ctx(), evmtypes.ModuleName, k.GetPaxAddressOrDefault(r.ctx(), owner), funds))
			batch, newToken := firstBuyBatch(r, owner)
			sell := r.encode(types.RoleRouter, "sell", r.pools[2], big.NewInt(100_000_000), common.Big1, deadline)
			if mode == "approved" {
				for _, token := range []common.Address{r.usdl, r.tokens[2]} {
					r.erc20(owner, token, "approve(address,uint256)", addressWord(precompile), amountWord(1_000_000_000))
				}
			}
			cfg := evmtypes.DefaultChainConfig().EthereumConfig(big.NewInt(125))
			signer := eth.LatestSignerForChainID(cfg.ChainID)
			for i, order := range []struct {
				name          string
				input         []byte
				asset, output common.Address
			}{
				{"first-buy", paymentBuy(r), r.usdl, r.tokens[2]},
				{"first-sell", sell, r.tokens[2], r.usdl},
				{"second-buy", paymentBuy(r), r.usdl, r.tokens[2]},
				{"launch-buy", batch, r.usdl, newToken},
			} {
				paymentHeight(r, int64(100+i))
				before := paymentAllowance(r, order.asset, owner)
				spent := r.tokenBalance(order.asset, owner)
				received := new(big.Int)
				if order.output != newToken {
					received = r.tokenBalance(order.output, owner)
				}
				block, err := k.GetVMBlockContext(r.ctx(), core.GasPool(surfaceGas))
				require.NoError(t, err)
				gasPrice := new(big.Int).Add(block.BaseFee, big.NewInt(1_000_000_000))
				tx, err := eth.SignNewTx(key, signer, &eth.LegacyTx{Nonce: uint64(i), To: &precompile, Gas: 5_000_000, GasPrice: gasPrice, Data: order.input})
				require.NoError(t, err)
				base := r.ctx().WithIsEVM(true).WithTxIndex(0).WithEVMTxHash(tx.Hash())
				db := state.NewDBImpl(base, k, false)
				contracts := map[common.Address]vm.PrecompiledContract{}
				for addr, contract := range k.CustomPrecompiles(base) {
					contracts[addr] = contract
				}
				contracts[precompile] = r.contract
				machine := vm.NewEVM(*block, db, cfg, vm.Config{}, contracts)
				start := time.Now()
				msg, err := core.TransactionToMessage(tx, signer, block.BaseFee)
				require.NoError(t, err)
				require.Equal(t, owner, msg.From)
				result, err := core.ApplyMessage(machine, msg, new(core.GasPool).AddGas(surfaceGas))
				require.NoError(t, err)
				failure := ""
				if result.Failed() {
					failure = result.Err.Error()
				}
				_, err = db.Finalize()
				require.NoError(t, err)
				_, err = k.WriteReceipt(base, db, msg, uint32(tx.Type()), tx.Hash(), result.UsedGas, failure)
				require.NoError(t, err)
				receipt, err := k.GetTransientReceipt(base, tx.Hash(), 0)
				elapsed := time.Since(start)
				require.NoError(t, err)
				after := paymentAllowance(r, order.asset, owner)
				t.Logf("%s %s tx=1 allowance=%s/%s gas=%d ms=%.3f status=%d revert=%x", mode, order.name, before, after, receipt.GasUsed, float64(elapsed)/float64(time.Millisecond), receipt.Status, result.Revert())
				if mode != "approved" {
					require.Zero(t, before.Sign())
					require.Zero(t, after.Sign())
				}
				if mode == "inactive" {
					require.Zero(t, receipt.Status)
					require.Empty(t, receipt.Logs)
					require.Equal(t, spent, r.tokenBalance(order.asset, owner))
					if i < 3 {
						require.Equal(t, selector("TransferFromFailed()"), result.Revert())
					}
					continue
				}
				require.Equal(t, uint32(1), receipt.Status)
				require.Greater(t, r.tokenBalance(order.output, owner).Cmp(received), 0)
				amount := int64(routerBuyAmount)
				if i == 1 {
					amount = 100_000_000
				}
				if i == 3 {
					amount += r.keeper.GetParams(base).CreationFee.Int64()
				}
				require.Equal(t, spent.Sub(spent, big.NewInt(amount)), r.tokenBalance(order.asset, owner))
				swaps := 0
				for _, log := range db.GetAllLogs() {
					if log.Address == precompile && log.Topics[0] == r.family("Swap").ID {
						swaps++
					}
				}
				require.Equal(t, 1, swaps)
			}
		})
	}
}
