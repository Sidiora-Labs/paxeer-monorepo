package launchpad_test

import (
	"math/big"
	"testing"

	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/launchpad/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/launchpad"
	testkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/tests/testutil/keeper"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/vm"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/holiman/uint256"
	"github.com/stretchr/testify/require"
)

func paymentHeight(r *routerHarness, height int64) {
	r.stateDB.WithCtx(r.ctx().WithBlockHeight(height))
	r.evm.Context.BlockNumber = big.NewInt(height)
}

func paymentHarness(t *testing.T) *routerHarness {
	r := newRouterHarness(t)
	paymentHeight(r, 100)
	testkeeper.EVMTestApp.UpgradeKeeper.SetDone(r.ctx(), launchpad.CallerPaymentUpgrade)
	r.erc20(r.holder, r.usdl, "transfer(address,uint256)", addressWord(r.alice), amountWord(routerTraderFunds))
	return r
}

func paymentBuy(r *routerHarness) []byte {
	return r.encode(types.RoleRouter, "buy", r.pools[2], big.NewInt(routerBuyAmount), common.Big1, deadline)
}

func TestCallerPaymentHeightReplay(t *testing.T) {
	r := paymentHarness(t)
	input := paymentBuy(r)
	for _, height := range []int64{1, 50, 98, 99, 100, 101} {
		paymentHeight(r, height)
		before := r.usdlBalance(r.alice)
		logs := len(r.stateDB.GetAllLogs())
		ret, err := r.call(r.alice, precompile, input)
		if height < 100 {
			require.ErrorIs(t, err, vm.ErrExecutionReverted)
			require.Equal(t, selector("TransferFromFailed()"), ret)
			require.Len(t, r.stateDB.GetAllLogs(), logs)
			require.Equal(t, before, r.usdlBalance(r.alice))
			t.Logf("block %d revert %x", height, ret)
		} else {
			require.NoError(t, err, "%x", ret)
			require.Equal(t, before.Sub(before, big.NewInt(routerBuyAmount)), r.usdlBalance(r.alice))
		}
		require.Zero(t, r.usdlAllowance(r.alice).Sign())
	}
}

func TestCallerPaymentFrames(t *testing.T) {
	r := paymentHarness(t)
	input := paymentBuy(r)
	proxy := named("contract buyer")
	r.erc20(r.holder, r.usdl, "transfer(address,uint256)", addressWord(proxy), amountWord(routerBuyAmount))
	for _, op := range []vm.OpCode{vm.DELEGATECALL, vm.CALLCODE, vm.STATICCALL} {
		t.Run(op.String(), func(t *testing.T) {
			var err error
			switch op {
			case vm.DELEGATECALL:
				_, _, err = r.evm.DelegateCall(r.alice, proxy, precompile, input, surfaceGas, uint256.NewInt(0))
			case vm.CALLCODE:
				_, _, err = r.evm.CallCode(proxy, precompile, input, surfaceGas, uint256.NewInt(0))
			case vm.STATICCALL:
				_, err = r.staticCall(proxy, precompile, input)
			}
			require.ErrorIs(t, err, vm.ErrExecutionReverted)
			require.Equal(t, big.NewInt(routerBuyAmount), r.usdlBalance(proxy))
			require.Equal(t, big.NewInt(routerTraderFunds), r.usdlBalance(r.alice))
		})
	}
	// An ordinary EVM CALL forwards the order. A suffix cannot nominate a payer.
	_, err := r.call(proxy, precompile, append(input, r.alice.Bytes()...))
	require.ErrorIs(t, err, vm.ErrExecutionReverted)
	r.stateDB.SetCode(proxy, catchRevertBytecode(precompile))
	_, err = r.call(r.alice, proxy, input)
	require.NoError(t, err)
	require.Zero(t, r.usdlBalance(proxy).Sign())
	require.Positive(t, r.tokenBalance(r.tokens[2], proxy).Sign())
	require.Equal(t, big.NewInt(routerTraderFunds), r.usdlBalance(r.alice))
}

func TestCallerPaymentForAndPrepaid(t *testing.T) {
	r := paymentHarness(t)
	before := r.usdlBalance(r.alice)
	created := r.ok(types.RoleFactory, r.factory, r.routerHolder, "createMarketFor", r.alice, "For Token", "FOR", uint8(types.FeeStrategyClaim), common.Address{})
	token, pool := created[0].(common.Address), created[1].(common.Address)
	require.Equal(t, before, r.usdlBalance(r.alice))
	for _, method := range []string{"swap", "swapFor"} {
		from := r.routerHolder
		args := []interface{}{big.NewInt(routerBuyAmount), common.Big1, true}
		if method == "swapFor" {
			args = append(args, r.alice)
		}
		args = append(args, r.bob, deadline)
		r.erc20(r.holder, r.usdl, "transfer(address,uint256)", addressWord(pool), amountWord(routerBuyAmount))
		prev := r.tokenBalance(token, r.bob)
		out := r.ok(types.RolePool, pool, from, method, args...)[0].(*big.Int)
		require.Equal(t, prev.Add(prev, out), r.tokenBalance(token, r.bob))
		require.Equal(t, before, r.usdlBalance(r.alice))
		require.Zero(t, r.usdlBalance(from).Sign())
	}
}

func TestCallerPaymentAllowanceAndPermit(t *testing.T) {
	r := paymentHarness(t)
	amount := big.NewInt(routerBuyAmount)
	bad := routerPermit{Value: amount, Deadline: deadline}
	plain := paymentBuy(r)
	permit := r.encode(types.RoleRouter, "buyWithPermit", r.pools[2], amount, common.Big1, deadline, bad)
	before := r.usdlAllowance(r.trader)
	_, err := r.call(r.trader, r.router, plain)
	require.NoError(t, err)
	require.Equal(t, before, r.usdlAllowance(r.trader))
	_, err = r.call(r.alice, precompile, permit)
	require.ErrorIs(t, err, vm.ErrExecutionReverted)
	r.ok(types.RoleRouter, precompile, r.trader, "multicall", [][]byte{plain, permit})
	require.Equal(t, before.Sub(before, amount), r.usdlAllowance(r.trader))
}

func TestCallerPaymentSignedPermit(t *testing.T) {
	r := paymentHarness(t)
	key, err := crypto.GenerateKey()
	require.NoError(t, err)
	owner := crypto.PubkeyToAddress(key.PublicKey)
	r.erc20(r.holder, r.usdl, "transfer(address,uint256)", addressWord(owner), amountWord(routerTraderFunds))
	domain := r.usdlRead("DOMAIN_SEPARATOR()")
	permit := routerPermit{Value: big.NewInt(routerBuyAmount + 7), Deadline: deadline}
	typeHash := crypto.Keccak256([]byte("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)"))
	structHash := crypto.Keccak256(typeHash, addressWord(owner), addressWord(precompile), amountWord(permit.Value.Int64()),
		amountWord(0), amountWord(deadline.Int64()))
	digest := crypto.Keccak256([]byte{0x19, 0x01}, common.LeftPadBytes(domain.Bytes(), 32), structHash)
	signature, err := crypto.Sign(digest, key)
	require.NoError(t, err)
	permit.V = signature[64] + 27
	copy(permit.R[:], signature[:32])
	copy(permit.S[:], signature[32:64])
	r.ok(types.RoleRouter, precompile, owner, "buyWithPermit", r.pools[2], big.NewInt(routerBuyAmount), common.Big1, deadline, permit)
	require.Equal(t, big.NewInt(7), r.usdlAllowance(owner))
	require.Equal(t, common.Big1, r.usdlRead("nonces(address)", addressWord(owner)))
}

func TestCallerPaymentMultihop(t *testing.T) {
	r := paymentHarness(t)
	out := r.ok(types.RoleRouter, r.router, r.alice, "createMarket", "Target Token", "TARG", uint8(types.FeeStrategyClaim), common.Address{})
	dest := out[0].(common.Address)
	bought := r.ok(types.RoleRouter, precompile, r.alice, "buy", r.pools[2], big.NewInt(routerBuyAmount), common.Big1, deadline)[0].(*big.Int)
	amount := new(big.Int).Rsh(bought, 1)
	r.erc20(r.alice, r.tokens[2], "approve(address,uint256)", addressWord(precompile), amountWord(7))
	result := r.ok(types.RoleRouter, precompile, r.alice, "swapTokenForToken", r.tokens[2], dest, amount, common.Big1, deadline)
	require.Equal(t, result[0], r.tokenBalance(dest, r.alice))
	require.Equal(t, bought.Sub(bought, amount), r.tokenBalance(r.tokens[2], r.alice))
	require.Equal(t, big.NewInt(7), paymentAllowance(r, r.tokens[2], r.alice))
}

func paymentAllowance(r *routerHarness, token, owner common.Address) *big.Int {
	input := append(selector("allowance(address,address)"), addressWord(owner)...)
	ret, err := r.staticCall(owner, token, append(input, addressWord(precompile)...))
	require.NoError(r.t, err)
	require.Len(r.t, ret, 32)
	return new(big.Int).SetBytes(ret)
}

func TestCallerPaymentBounds(t *testing.T) {
	r := paymentHarness(t)
	r.refused(selector("ZeroAmount()"), types.RoleRouter, precompile, r.alice, "buy", r.pools[2], common.Big0, common.Big1, deadline)
	r.refused(selector("TransferFromFailed()"), types.RoleRouter, precompile, r.alice, "buy", r.pools[2], big.NewInt(routerTraderFunds+1), common.Big1, deadline)
	r.refused(selector("TransferFromFailed()"), types.RoleRouter, precompile, r.alice, "sell", r.pools[2], common.Big1, common.Big1, deadline)
	require.Equal(t, big.NewInt(routerTraderFunds), r.usdlBalance(r.alice))
}

// Use a token with balances keyed directly by holder. The transfer fixtures
// run on the EVM, so every write must roll back with a failed order.
func TestCallerPaymentBadToken(t *testing.T) {
	for _, tc := range []struct {
		name string
		code []byte
	}{
		{"revert", writingReverterCode},
		{"false", returnWordBytecode(nil)},
		{"empty", writerCode},
		{"short", shortReturnerCode},
		{"fee", append(common.FromHex("60003355600960043555"), returnWordBytecode([]byte{1})...)},
		{"surcharge", append(common.FromHex("60003355600a60043555"), returnWordBytecode([]byte{1})...)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := paymentHarness(t)
			token := r.tokens[2]
			r.stateDB.SetCode(token, dispatchCallbackBytecode(
				callbackBranch{"balanceOf(address)", common.FromHex("6004355460005260206000f3")},
				callbackBranch{"transfer(address,uint256)", tc.code}))
			amount := int64(10)
			if tc.name == "surcharge" {
				amount++
			}
			r.stateDB.SetState(token, addressTopic(r.alice), common.BigToHash(big.NewInt(amount)))
			original := r.stateDB.GetState(token, slot0)
			r.refused(selector("TransferFromFailed()"), types.RoleRouter, precompile, r.alice, "sell", r.pools[2], big.NewInt(10), common.Big0, deadline)
			require.Equal(t, big.NewInt(amount), r.tokenBalance(token, r.alice))
			require.Zero(t, r.tokenBalance(token, r.pools[2]).Sign())
			require.Equal(t, original, r.stateDB.GetState(token, slot0))
		})
	}
}

func TestCallerPaymentReentrantToken(t *testing.T) {
	r := paymentHarness(t)
	// An ERC20 transfer calls back into buy, forwarding a complete ABI payload.
	buy := paymentBuy(r)
	var code []byte
	for i := 0; i < len(buy); i += 32 {
		code = append(code, 0x7f)
		code = append(code, common.RightPadBytes(buy[i:min(i+32, len(buy))], 32)...)
		code = append(code, 0x60, byte(i), 0x52)
	}
	code = append(code, common.FromHex("600060006084600060006110175af15060006000fd")...)
	r.stateDB.SetCode(r.usdl, dispatchCallbackBytecode(
		callbackBranch{"balanceOf(address)", returnWordBytecode(amountWord(routerTraderFunds))},
		callbackBranch{"transfer(address,uint256)", code}))
	var callback []byte
	r.evm.Config.Tracer.OnExit = func(depth int, output []byte, gasUsed uint64, err error, reverted bool) {
		if depth == 2 && reverted {
			callback = common.CopyBytes(output)
		}
	}
	ret, err := r.call(r.alice, precompile, buy)
	require.ErrorIs(t, err, vm.ErrExecutionReverted)
	require.Equal(t, selector("TransferFromFailed()"), ret)
	require.Equal(t, selector("ReentrancyGuardReentrantCall()"), callback)
}

// Repeat the e2e diagnostic's 20 desktop and 5 phone order sizes in the
// native EVM. Compare raw log bytes, including order, and the market state.
func TestCallerPaymentEventParity(t *testing.T) {
	var expected []goldenLog
	var market types.Market
	for _, active := range []bool{false, true} {
		r := newRouterHarness(t)
		paymentHeight(r, 100)
		if active {
			testkeeper.EVMTestApp.UpgradeKeeper.SetDone(r.ctx(), launchpad.CallerPaymentUpgrade)
		}
		traders := []common.Address{r.alice, r.bob}
		for _, trader := range traders {
			r.erc20(r.holder, r.usdl, "transfer(address,uint256)", addressWord(trader), amountWord(100_000_000))
			if !active {
				for _, token := range []common.Address{r.usdl, r.tokens[2]} {
					r.erc20(trader, token, "approve(address,uint256)", addressWord(precompile), amountWord(1_000_000_000_000_000))
				}
			}
		}
		start := len(r.stateDB.GetAllLogs())
		height := int64(100)
		for _, count := range []int{20, 5} {
			for i := 0; i < count; i++ {
				paymentHeight(r, height)
				trader := traders[i%2]
				method, amount := "buy", big.NewInt(10_000_000)
				if i%4 >= 2 {
					method, amount = "sell", new(big.Int).Rsh(r.tokenBalance(r.tokens[2], trader), 1)
				}
				r.ok(types.RoleRouter, precompile, trader, method, r.pools[2], amount, common.Big0, deadline)
				height++
			}
		}
		logs := surfaceLogsSince(r.surfaceHarness, start)
		current := r.market(r.pools[2])
		price, err := current.Price()
		require.NoError(t, err)
		t.Logf("active=%t orders=25 logs=%d price=%s volume=%s realQuote=%s tokenReserve=%s", active, len(logs), price, current.CumulativeVolume, current.RealQuoteBalance, current.TokenReserve)
		if !active {
			expected, market = logs, current
		} else {
			require.Equal(t, market, current)
			require.Equal(t, expected, logs)
		}
	}
}

func TestCallerPaymentLaunchChain(t *testing.T) {
	h, value := chainHarness(t)
	testkeeper.EVMTestApp.UpgradeKeeper.SetDone(h.ctx(), launchpad.CallerPaymentUpgrade)
	h.approve(h.usdl, h.caller, big.NewInt(0))
	before := h.balanceOf(h.usdl, h.caller)
	launchThroughABI(t, h, value, "direct-payment")
	require.Equal(t, before.Sub(before, h.creationFee()), h.balanceOf(h.usdl, h.caller))
}

func TestCallerPaymentCreationFee(t *testing.T) {
	r := paymentHarness(t)
	params := r.keeper.GetParams(r.ctx())
	params.CreationFee = params.CreationFee.AddRaw(1)
	require.NoError(t, r.keeper.UpdateParams(r.ctx(), r.keeper.Authority(), params))
	_, err := r.call(r.alice, r.factory, r.encode(types.RoleFactory, "createMarket", "Fixed Fee", "FIX", uint8(types.FeeStrategyClaim), common.Address{}))
	require.ErrorIs(t, err, vm.ErrExecutionReverted)
	require.Equal(t, big.NewInt(routerTraderFunds), r.usdlBalance(r.alice))
}
