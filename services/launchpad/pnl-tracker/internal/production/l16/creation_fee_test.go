package l16

import (
	"errors"
	"math/big"
	"strconv"
	"testing"
	"time"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/config/deployment"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/crypto"
)

func nativeCreationBuy(t *testing.T, buy int64) (accounting.FillV1, []*types.Log) {
	t.Helper()
	f, _ := inventoryWireFixture(t, 18, sideBuy)
	f.ActualEmitter = nativeExecutionAddress
	f.TokenAmountRaw = "96990591912"
	f.USDLAmountRaw = strconv.FormatInt(buy, 10)
	f.PaidInputRaw = f.USDLAmountRaw
	roles := deployment.Current().Roles
	factory, router := roles["SidioraFactory"].Address, roles["Router"].Address
	wallet, token, pool, quote := f.Attribution.TransactionSender, f.Token.Address, f.PoolAddress, f.Settlement.Address
	nft, registry, fees := "0x61", "0x62", "0x63"
	logs := make([]*types.Log, 21)
	event := func(i int, addr, sig string, topics ...string) {
		l := &types.Log{Index: uint(i), BlockNumber: 100, BlockHash: common.HexToHash(f.Position.BlockHash), TxHash: common.HexToHash(f.Position.TransactionHash), Address: common.HexToAddress(addr), Topics: []common.Hash{crypto.Keccak256Hash([]byte(sig))}}
		for _, v := range topics {
			l.Topics = append(l.Topics, common.HexToHash(v))
		}
		logs[i] = l
	}
	word := func(n int64) []byte { return big.NewInt(n).FillBytes(make([]byte, 32)) }
	transfer := func(i int, asset, from, to string, n int64) {
		event(i, asset, "Transfer(address,address,uint256)", from, to)
		logs[i].Data = word(n)
	}
	transfer(0, quote, wallet, launchpadModuleAddress, 1000000)
	transfer(1, token, zeroAddress, factory, 1000000000000000)
	transfer(2, token, factory, pool, 1000000000000000)
	event(3, roles["Treasury"].Address, "Deposited(address,address,uint256)", quote, router)
	logs[3].Data = word(1000000)
	event(4, pool, "Initialized(uint64)")
	event(5, nft, "Transfer(address,address,uint256)", zeroAddress, wallet, "0x36")
	event(6, nft, "PoolNFTMinted(uint256,address,address)", "0x36", wallet, pool)
	event(7, nativeExecutionAddress, "NftMint(uint256,address,address,uint8,uint256,uint256)", "0x36", wallet, pool)
	event(8, registry, "PoolRegistered(address,address,address,address,uint256,uint256)", pool, token, wallet)
	event(9, nativeExecutionAddress, "PoolRegistered(address,address,address,address,uint256,uint256,uint256)", pool, token, wallet)
	event(10, nativeExecutionAddress, "TokenDeployed(address,address,address,bytes32,string,string,uint8,uint256,uint256,uint256)", token, pool, wallet)
	event(11, nativeExecutionAddress, "MarketCreated(bytes32,address,address,address,address,uint256,uint256)", pool, token, wallet)
	event(12, factory, "MarketCreated(address,address,address,uint256,address)", token, pool, wallet)
	event(13, router, "MarketCreated(address,address,address,uint256)", token, pool, wallet)
	logs[13].Data = word(54)
	transfer(14, quote, wallet, launchpadModuleAddress, buy)
	transfer(15, token, pool, wallet, 96990591912)
	event(16, roles["Treasury"].Address, "Deposited(address,address,uint256)", quote, pool)
	event(17, fees, "FeeRecorded(address,uint256,uint256,uint256)", pool)
	event(18, nativeExecutionAddress, "Swap(bytes32,address,bool,uint256,uint256,uint256,uint256,uint256,uint256)", pool, wallet)
	event(19, nativeExecutionAddress, "RouterTrade(uint8,address,address,address,address,uint256,uint256,uint256,uint256,uint256)", "0x00", pool, wallet)
	event(20, router, "Buy(address,address,uint256,uint256)", pool, wallet)
	return f, logs
}

func TestNativeCreationBuy(t *testing.T) {
	for _, buy := range []int64{1000000, 500000, 1500000} {
		f, logs := nativeCreationBuy(t, buy)
		s, err := settlementFromLogs(f, []accounting.FillV1{f}, logs, "1", false)
		if err != nil {
			t.Errorf("buy %d: %v", buy, err)
			continue
		}
		if s.tokenMovement.LogIndex != 15 || s.payer != f.Attribution.TransactionSender || s.recipient != s.payer {
			t.Fatal(s)
		}
		fromReceipt, err := singleFillSettlement(f, &types.Receipt{Logs: logs, EffectiveGasPrice: big.NewInt(1), GasUsed: 1})
		if err != nil || fromReceipt.tokenMovement != s.tokenMovement || fromReceipt.payer != s.payer || fromReceipt.recipient != s.recipient {
			t.Fatal("receipt settlement", err, fromReceipt)
		}
		record, ok, err := normalizeMovement(s.payer, f.Token.Address, s.tokenMovement, &s, time.Unix(1700000000, 0), s.digest)
		if err != nil || !ok || record.Leg.ActualUSDL == nil || *record.Leg.ActualUSDL != f.USDLAmountRaw {
			t.Fatal(record, err)
		}
	}
}

func TestNativeCreationBuyRefusesAmbiguity(t *testing.T) {
	for name, change := range map[string]func([]*types.Log){
		"two payments after creation": func(l []*types.Log) { l[0], l[12] = l[12], l[0]; l[0].Index, l[12].Index = 0, 12 },
		"extra payment":               func(l []*types.Log) { extra := *l[14]; extra.Index = 12; l[12] = &extra },
		"wrong deposit":               func(l []*types.Log) { l[3].Data[31]++ },
		"wrong treasury":              func(l []*types.Log) { l[3].Address = l[4].Address },
		"wrong router":                func(l []*types.Log) { l[3].Topics[2] = l[3].Topics[1] },
		"different creator":           func(l []*types.Log) { l[13].Topics[3] = l[13].Topics[1] },
		"bad seed":                    func(l []*types.Log) { l[2].Data[31]++ },
		"separated payment":           func(l []*types.Log) { l[15], l[16] = l[16], l[15]; l[15].Index, l[16].Index = 15, 16 },
	} {
		t.Run(name, func(t *testing.T) {
			f, logs := nativeCreationBuy(t, 1000000)
			change(logs)
			if _, err := singleFillSettlement(f, &types.Receipt{Logs: logs, EffectiveGasPrice: big.NewInt(1)}); !errors.Is(err, ErrCostAllocationUnavailable) {
				t.Fatal("receipt settlement", err)
			}
			if _, err := settlementFromLogs(f, []accounting.FillV1{f}, logs, "", false); !errors.Is(err, ErrCostAllocationUnavailable) {
				t.Fatal(err)
			}
		})
	}
}
