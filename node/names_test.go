package app

import (
	"encoding/json"
	"math/big"
	"slices"
	"strings"
	"testing"
	"time"

	gigaprecompiles "github.com/Sidiora-Labs/Paxeer-X-Network/engine/executor/precompiles"
	evm "github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm"
	evmkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/keeper"
	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/state"
	evmtypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/precompiles"
	"github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/names"
	"github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/perps"
	"github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/pmmmath"
	"github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/pricefeed"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/crypto/keys/secp256k1"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types/module"
	upgradetypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/upgrade/types"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core"
	"github.com/ethereum/go-ethereum/core/vm"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/holiman/uint256"
	"github.com/stretchr/testify/require"
)

func namesApp(t *testing.T) (*App, sdk.Context) {
	t.Helper()
	w := NewTestWrapperWithSc(t, time.Unix(1800000000, 0).UTC(), secp256k1.GenPrivKey().PubKey(), true)
	t.Cleanup(func() { require.NoError(t, w.App.Close()) })
	return w.App, w.Ctx.WithBlockHeight(20)
}

func beforeNames(a *App, ctx sdk.Context) sdk.Context {
	ctx, _ = ctx.CacheContext()
	ctx.KVStore(a.GetKey(upgradetypes.StoreKey)).Delete(append([]byte{upgradetypes.VersionMapByte}, names.ModuleName...))
	a.EvmKeeper.SetCode(ctx, names.Contract, nil)
	names.Defaults().Write(func(k, _ common.Hash) { a.EvmKeeper.SetState(ctx, names.Contract, k, common.Hash{}) })
	return ctx
}
func TestNamesActivation(t *testing.T) {
	a, ctx := namesApp(t)
	ctx = beforeNames(a, ctx)
	k := &a.EvmKeeper
	gates := []evmkeeper.CustomPrecompileActivation{activationPrecompileGate(), v6120PrecompileGate(), mergePrecompileGate()}
	for i, g := range gates {
		a.UpgradeKeeper.SetDone(ctx.WithBlockHeight(int64(i+1)*10), g.Upgrade)
	}
	a.UpgradeKeeper.SetDone(ctx.WithBlockHeight(40), NamesUpgrade)
	for _, h := range []int64{9, 10, 11, 19, 20, 21, 29, 30, 31, 39, 40, 41} {
		for _, tracing := range []bool{false, true} {
			block := ctx.WithBlockHeight(h).WithIsTracing(tracing)
			a.RefreshPrecompiles(block)
			k.SetCustomPrecompileActivation(gates)
			old := k.CustomPrecompiles(block)
			k.SetCustomPrecompileActivation(append(gates, namesGate()))
			now := k.CustomPrecompiles(block)
			for _, g := range gates {
				for address := range g.Modules {
					require.Equal(t, old[address], now[address], "%s %s at %d", g.Upgrade, address, h)
				}
			}
			require.Equal(t, h >= 40, now[names.Contract] != nil, "height %d tracing %t", h, tracing)
		}
	}
}

func TestNamesBeforeVenueAndPricefeedUpgrades(t *testing.T) {
	for _, later := range [][]string{{PerpsV2Upgrade, GOAL2_PLAN_NAME}, {GOAL2_PLAN_NAME, PerpsV2Upgrade}} {
		t.Run(later[0]+"-first", func(t *testing.T) {
			a, base := namesApp(t)
			ctx := beforeNames(a, base.WithBlockHeight(2000))
			recordV6120TestHeights(a, ctx)
			for i, name := range []string{MergeUpgrade, CallerPaymentUpgrade, MakerProtectionUpgrade} {
				a.UpgradeKeeper.SetDone(ctx.WithBlockHeight(1100+int64(i)), name)
			}
			mathAddr := common.HexToAddress(pmmmath.PmmMathAddress)
			feed := common.HexToAddress(pricefeed.PriceFeedAddress)
			check := func(live, venue, goal2 bool) {
				t.Helper()
				a.RefreshPrecompiles(ctx)
				require.Equal(t, live, a.UpgradeKeeper.HasModuleVersion(ctx, names.ModuleName))
				require.Equal(t, venue, a.PerpsKeeper.PullEnabled(ctx))
				require.Equal(t, venue, a.PerpsKeeper.QuoteRules(ctx))
				require.Equal(t, goal2, a.PricefeedKeeper.IsV2Live(ctx))
				require.Equal(t, goal2, a.IsOpenAggregationLive(ctx))
				for _, tracing := range []bool{false, true} {
					at := ctx.WithIsTracing(tracing)
					set, fast := a.EvmKeeper.CustomPrecompiles(at), a.gigaCustomPrecompiles(at)
					_, v2 := set[v6120TestExchange].(*perps.V2)
					_, views := set[feed].(precompiles.IPrecompile).GetABI().Methods["getRound"]
					require.Equal(t, venue, v2)
					require.Equal(t, goal2, views)
					require.Equal(t, goal2, set[mathAddr] != nil)
					require.Equal(t, goal2, fast[mathAddr] != nil)
					require.Equal(t, live, set[names.Contract] != nil)
					require.Equal(t, live, fast[names.Contract] != nil)
					if live {
						require.Same(t, gigaprecompiles.FailFastSingleton, fast[names.Contract])
						grace := namesCall(t, a, at, true, "GRACE_PERIOD")
						require.Equal(t, names.Defaults().Grace, new(big.Int).SetBytes(grace).Uint64())
					}
				}
			}
			check(false, false, false)
			for i, name := range []string{NamesUpgrade, later[0], later[1]} {
				ctx = ctx.WithBlockHeight(ctx.BlockHeight() + 1)
				plan := upgradetypes.Plan{Name: name, Height: ctx.BlockHeight()}
				switch name {
				case NamesUpgrade:
					plan.Info = `{"upgradeType":"minor"}`
				case GOAL2_PLAN_NAME:
					plan.Info = `{"first_in_block":true}`
				}
				require.NoError(t, a.UpgradeKeeper.ScheduleUpgrade(ctx, plan))
				a.UpgradeKeeper.ApplyUpgrade(ctx, plan)
				check(true, slices.Contains(later[:i], PerpsV2Upgrade), slices.Contains(later[:i], GOAL2_PLAN_NAME))
			}
		})
	}
}

func TestNamesUpgrade(t *testing.T) {
	a, ctx := namesApp(t)
	ctx = beforeNames(a, ctx)
	k := &a.EvmKeeper
	require.NotContains(t, k.CustomPrecompiles(ctx), names.Contract)
	old := a.UpgradeKeeper.GetModuleVersionMap(ctx)
	vmAfter, err := a.mm.RunMigrations(ctx, a.configurator, old)
	require.NoError(t, err)
	require.NotContains(t, vmAfter, names.ModuleName)
	require.Empty(t, k.GetCode(ctx, names.Contract))
	plan := upgradetypes.Plan{Name: NamesUpgrade, Height: ctx.BlockHeight()}
	for _, bad := range []upgradetypes.Plan{
		{Name: "other", Height: 20}, {Name: NamesUpgrade, Height: 19}, {Name: NamesUpgrade, Height: 21},
		{Name: NamesUpgrade, Height: 20, Info: "{"}, {Name: NamesUpgrade, Height: 20, Info: `{"names":{}}`},
		{Name: NamesUpgrade, Height: 20, Info: `{"names":null}`},
	} {
		_, err := a.runNamesUpgrade(ctx, bad, old)
		require.Error(t, err)
		require.Empty(t, k.GetCode(ctx, names.Contract))
	}
	for _, key := range []string{"param.governance", "param.paused", "param.grace", "param.pendingGovernance"} {
		dirty, _ := ctx.CacheContext()
		k.SetState(dirty, names.Contract, names.Slot(key), common.HexToHash("0x01"))
		_, err := a.runNamesUpgrade(dirty, plan, old)
		require.Error(t, err)
		require.Empty(t, k.GetCode(dirty, names.Contract))
	}
	code, _ := ctx.CacheContext()
	k.SetCode(code, names.Contract, []byte{1})
	_, err = a.runNamesUpgrade(code, plan, old)
	require.Error(t, err)

	p := names.Defaults()
	p.MinAge = 1
	p.Governance = common.HexToAddress("0x1234")
	raw, err := json.Marshal(p)
	require.NoError(t, err)
	for _, info := range []string{"", `{"upgradeType":"minor"}`, `{"upgradeType":"minor","names":` + string(raw) + "}"} {
		test, _ := ctx.CacheContext()
		amount := sdk.NewCoins(sdk.NewInt64Coin(k.GetBaseDenom(test), 7))
		require.NoError(t, a.BankKeeper.MintCoins(test, evmtypes.ModuleName, amount))
		account := k.GetPaxAddressOrDefault(test, names.Contract)
		require.NoError(t, a.BankKeeper.SendCoinsFromModuleToAccount(test, evmtypes.ModuleName, account, amount))
		before := k.GetBalance(test, account)
		plan.Info = info
		after, err := a.runNamesUpgrade(test, plan, old)
		require.NoError(t, err)
		require.Equal(t, uint64(1), after[names.ModuleName])
		migrated, err := a.mm.RunMigrations(test, a.configurator, after)
		require.NoError(t, err)
		require.Equal(t, after, migrated)
		delete(after, names.ModuleName)
		require.Equal(t, old, after)
		require.Equal(t, before, k.GetBalance(test, account))
		require.Equal(t, []byte{0xfe}, k.GetCode(test, names.Contract))
		expected := names.Defaults()
		if strings.Contains(info, "names") {
			expected = p
		}
		expected.Write(func(key, v common.Hash) { require.Equal(t, v, k.GetState(test, names.Contract, key)) })
		_, err = a.runNamesUpgrade(test, plan, old)
		require.Error(t, err)
	}
	labels := strings.Fields("paxeer pax paxscan sidiora sidioralabs layerx hyperpax incipio foundation official admin support help security wallet explorer governance treasury validator bridge paxport xtrades tixscan developers paxeerxtrades usdl evoswap hyperpaxeer paxspot launchpad perps swap docs api rpc node team ops staff moderator system root airdrop rewards faucet exchange names registry")
	slices.Sort(labels)
	require.Equal(t, labels, names.Defaults().Reserved)
	a.UpgradeKeeper.ApplyUpgrade(ctx, plan)
	require.Contains(t, k.CustomPrecompiles(ctx), names.Contract)
	require.NotContains(t, k.CustomPrecompiles(ctx.WithBlockHeight(19).WithIsTracing(true)), names.Contract)
}

func namesCall(t *testing.T, a *App, ctx sdk.Context, ok bool, fn string, args ...any) []byte {
	t.Helper()
	k := &a.EvmKeeper
	db := state.NewDBImpl(ctx, k, false)
	block, err := k.GetVMBlockContext(ctx, core.GasPool(^uint64(0)))
	require.NoError(t, err)
	machine := vm.NewEVM(*block, db, evmtypes.DefaultChainConfig().EthereumConfig(k.ChainID(ctx)), vm.Config{}, k.CustomPrecompiles(ctx))
	input, err := names.NewPrecompile().GetABI().Pack(fn, args...)
	require.NoError(t, err)
	ret, _, err := machine.Call(names.Defaults().Governance, names.Contract, input, 10000000, new(uint256.Int))
	if ok {
		require.NoError(t, err)
	} else {
		require.ErrorIs(t, err, vm.ErrExecutionReverted)
		require.Equal(t, crypto.Keccak256([]byte("InvalidConfiguration()"))[:4], ret)
	}
	_, err = db.Finalize()
	require.NoError(t, err)
	return ret
}
func TestNamesGenesis(t *testing.T) {
	a, ctx := namesApp(t)
	m := namesModule{app: a}
	k := &a.EvmKeeper
	require.Equal(t, uint64(1), a.UpgradeKeeper.GetModuleVersionMap(ctx)[names.ModuleName])
	require.Contains(t, k.CustomPrecompiles(ctx), names.Contract)
	require.Equal(t, []byte{0xfe}, k.GetCode(ctx, names.Contract))
	require.NoError(t, m.ValidateGenesis(nil, nil, m.DefaultGenesis(nil)))
	p := names.Defaults()
	p.MinDuration = p.MaxDuration + 1
	bad, err := json.Marshal(p)
	require.NoError(t, err)
	for _, b := range []json.RawMessage{bad, []byte("{"), []byte(`{"foo":1}`)} {
		require.Error(t, m.ValidateGenesis(nil, nil, b))
		m.InitGenesis(beforeNames(a, ctx), nil, b)
	}
	var fields map[string]json.RawMessage
	require.NoError(t, json.Unmarshal(m.DefaultGenesis(nil), &fields))
	delete(fields, "treasury")
	partial, err := json.Marshal(fields)
	require.NoError(t, err)
	for _, raw := range []json.RawMessage{nil, []byte("{}"), partial} {
		test := beforeNames(a, ctx)
		a.UpgradeKeeper.SetModuleVersionMap(test, module.VersionMap{names.ModuleName: 1})
		if len(raw) > 2 {
			require.Error(t, m.ValidateGenesis(nil, nil, raw))
		} else {
			require.NoError(t, m.ValidateGenesis(nil, nil, raw))
		}
		m.InitGenesis(test, nil, raw)
		require.Len(t, namesCall(t, a, test, true, "paused"), 32)
		namesCall(t, a, test, false, "rentPrice", "longname", big.NewInt(1234))
		namesCall(t, a, test, false, "commit", common.Hash{})
	}
	namesCall(t, a, ctx, true, "setPrice", uint8(5), big.NewInt(200000000))
	namesCall(t, a, ctx, true, "setName0", "example.pax")
	namesCall(t, a, ctx, true, "commit", common.HexToHash("0x55"))
	before := namesCall(t, a, ctx, true, "rentPrice", "example", big.NewInt(31536000))
	export := evm.ExportGenesis(ctx, k)
	raw := m.ExportGenesis(ctx, nil)
	require.NoError(t, m.ValidateGenesis(nil, nil, raw))
	dest, dctx := namesApp(t)
	dctx = beforeNames(dest, dctx)
	dest.UpgradeKeeper.SetModuleVersionMap(dctx, dest.mm.GetVersionMap())
	var toClear []common.Hash
	dest.EvmKeeper.IterateState(dctx, func(addr common.Address, key, v common.Hash) bool {
		if addr == names.Contract {
			toClear = append(toClear, key)
		}
		return false
	})
	require.Empty(t, toClear)
	evm.InitGenesis(dctx, &dest.EvmKeeper, *export)
	namesModule{app: dest}.InitGenesis(dctx, nil, raw)
	require.Equal(t, before, namesCall(t, dest, dctx, true, "rentPrice", "example", big.NewInt(31536000)))
	require.Equal(t, []byte{0xfe}, dest.EvmKeeper.GetCode(dctx, names.Contract))
	read := func(k *evmkeeper.Keeper, ctx sdk.Context) map[common.Hash]common.Hash {
		values := map[common.Hash]common.Hash{}
		k.IterateState(ctx, func(addr common.Address, key, v common.Hash) bool {
			if addr == names.Contract {
				values[key] = v
			}
			return false
		})
		return values
	}
	require.Equal(t, read(k, ctx), read(&dest.EvmKeeper, dctx))
}

func TestNamesActivationMatchesVersionMap(t *testing.T) {
	a, base := namesApp(t)
	k := &a.EvmKeeper
	for _, other := range []string{"name", "names2"} {
		ctx := beforeNames(a, base)
		a.UpgradeKeeper.SetModuleVersionMap(ctx, module.VersionMap{other: 1})
		require.False(t, a.UpgradeKeeper.HasModuleVersion(ctx, names.ModuleName))
		for _, tracing := range []bool{false, true} {
			require.NotContains(t, k.CustomPrecompiles(ctx.WithIsTracing(tracing)), names.Contract)
		}
	}
	gates := []evmkeeper.CustomPrecompileActivation{activationPrecompileGate(), v6120PrecompileGate(), mergePrecompileGate(), namesGate()}
	for _, present := range []bool{false, true} {
		for _, done := range []int64{0, 19, 20, 21} {
			ctx, _ := base.CacheContext()
			store := ctx.KVStore(a.GetKey(upgradetypes.StoreKey))
			for _, gate := range gates {
				store.Delete(append([]byte{upgradetypes.DoneByte}, gate.Upgrade...))
				if done > 0 {
					a.UpgradeKeeper.SetDone(ctx.WithBlockHeight(done), gate.Upgrade)
				}
				for _, modules := range gate.Modules {
					for _, name := range modules {
						if present {
							a.UpgradeKeeper.SetModuleVersionMap(ctx, module.VersionMap{name: 1})
						} else {
							store.Delete(append([]byte{upgradetypes.VersionMapByte}, name...))
						}
					}
				}
			}
			for _, tracing := range []bool{false, true} {
				test := ctx.WithIsTracing(tracing)
				versions := a.UpgradeKeeper.GetModuleVersionMap(test)
				// Compute the original version-map predicate independently and apply it
				// to the contracts available at this height without the activation table.
				k.SetCustomPrecompileActivation([]evmkeeper.CustomPrecompileActivation{{Upgrade: "unused", Modules: map[common.Address][]string{{}: {"unused"}}}})
				all := k.CustomPrecompiles(test)
				k.SetCustomPrecompileActivation(gates)
				active := k.CustomPrecompiles(test)
				fast := a.gigaCustomPrecompiles(test)
				for _, gate := range gates {
					for addr, modules := range gate.Modules {
						enabled := a.UpgradeKeeper.IsUpgradeActiveAtHeight(test, gate.Upgrade, test.BlockHeight())
						if a.UpgradeKeeper.GetDoneHeight(test, gate.Upgrade) == 0 {
							enabled = true
							for _, name := range modules {
								if _, ok := versions[name]; !ok {
									enabled = false
								}
							}
						}
						require.Equal(t, enabled && all[addr] != nil, active[addr] != nil, "%s %s done=%d present=%t trace=%t", gate.Upgrade, addr, done, present, tracing)
					}
				}
				require.Equal(t, active[names.Contract] != nil, fast[names.Contract] != nil)
				for addr := range active {
					require.Same(t, gigaprecompiles.FailFastSingleton, fast[addr], addr.Hex())
				}
			}
		}
	}
}
