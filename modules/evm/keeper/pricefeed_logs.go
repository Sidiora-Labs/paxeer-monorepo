package keeper

import (
	"encoding/binary"
	"errors"
	"sort"

	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/types"
	pricefeedtypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/pricefeed/types"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	receiptstore "github.com/Sidiora-Labs/Paxeer-X-Network/storage/ledger_db/receipt"
	"github.com/ethereum/go-ethereum/common"
	ethtypes "github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/crypto"
)

var _ pricefeedtypes.AggregateLogSink = (*Keeper)(nil)

var priceAggregatedTopic = crypto.Keccak256Hash([]byte("PriceAggregated(uint256,uint256,uint256,uint64,uint32,uint32,uint64)"))
var pricefeedLogAddress = common.HexToAddress("0x0000000000000000000000000000000000001020")

func (k *Keeper) EmitAggregateLogs(ctx sdk.Context, logs []pricefeedtypes.AggregateLog) {
	if len(logs) == 0 {
		return
	}
	sctx := SyntheticReceiptContext(ctx, SyntheticReceiptPricefeedAggregate)
	hash := common.Hash(sctx.TxSum())
	r, err := k.GetTransientReceipt(sctx, hash, uint64(sctx.TxIndex()))
	if err != nil {
		if !errors.Is(err, receiptstore.ErrNotFound) {
			panic(err)
		}
		r = &types.Receipt{
			TxType: ethtypes.LegacyTxType, TxHashHex: hash.Hex(),
			BlockNumber: uint64(ctx.BlockHeight()), TransactionIndex: uint32(sctx.TxIndex()), //nolint:gosec
			Status: uint32(ethtypes.ReceiptStatusSuccessful), To: pricefeedLogAddress.Hex(),
		}
	}
	// Open and MidBlock can update the same market: retain its latest round
	// while keeping exactly one log per market in the block's receipt.
	byMarket := make(map[uint64]*types.Log, len(r.Logs)+len(logs))
	for _, log := range r.Logs {
		id := common.HexToHash(log.Topics[1])
		byMarket[binary.BigEndian.Uint64(id[24:])] = log
	}
	for _, log := range logs {
		data := make([]byte, 6*32)
		for i, price := range []sdk.Int{log.IndexPrice, log.MarkPrice} {
			if price.IsNil() || price.IsNegative() {
				panic("invalid aggregate log price")
			}
			price.BigInt().FillBytes(data[i*32 : (i+1)*32])
		}
		for i, value := range []uint64{log.TimestampMs, uint64(log.Sources), uint64(log.DispersionBps), log.RoundSeq} {
			binary.BigEndian.PutUint64(data[(i+2)*32+24:(i+3)*32], value)
		}
		var id common.Hash
		binary.BigEndian.PutUint64(id[24:], log.MarketID)
		byMarket[log.MarketID] = ConvertEthLog(&ethtypes.Log{
			Address: pricefeedLogAddress, Topics: []common.Hash{priceAggregatedTopic, id}, Data: data,
		})
	}
	ids := make([]uint64, 0, len(byMarket))
	for id := range byMarket {
		ids = append(ids, id)
	}
	sort.Slice(ids, func(i, j int) bool { return ids[i] < ids[j] })
	r.Logs = make([]*types.Log, 0, len(ids))
	for i, id := range ids {
		log := byMarket[id]
		log.Index = uint32(i) //nolint:gosec
		r.Logs = append(r.Logs, log)
	}
	bloom := ethtypes.CreateBloom(&ethtypes.Receipt{Logs: GetLogsForTx(r, 0)})
	r.LogsBloom = bloom[:]
	if err := k.SetTransientReceipt(sctx, hash, r); err != nil {
		panic(err)
	}
	k.AppendToEvmTxDeferredInfo(sctx, bloom, hash, sdk.ZeroInt())
}
