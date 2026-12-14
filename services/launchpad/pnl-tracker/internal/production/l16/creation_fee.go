package l16

import (
	"bytes"
	"strconv"
	"strings"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	"github.com/Sidiora-Technologies/KindleLaunch/shared/config/deployment"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/crypto"
)

var (
	depositTopic        = crypto.Keccak256Hash([]byte("Deposited(address,address,uint256)"))
	routerCreationTopic = crypto.Keccak256Hash([]byte("MarketCreated(address,address,address,uint256)"))
)

// Native creation and a first buy both debit the creator into custody.
// Exclude only a proven creation debit, before both matching and netting.
// Any incomplete proof leaves the original ambiguity checks in force.
func tradeLogs(f accounting.FillV1, logs []*types.Log) []*types.Log {
	if f.ActualEmitter != nativeExecutionAddress || f.Side != sideBuy || len(logs) < 7 || logs[0] == nil || logs[0].Address != common.HexToAddress(f.Settlement.Address) {
		return logs
	}
	token := common.HexToAddress(f.Token.Address)
	if logs[1] == nil || logs[2] == nil || logs[3] == nil ||
		logs[1].Address != token || logs[2].Address != token {
		return logs
	}
	mint, err := decodeTransfer(*logs[1])
	if err != nil || mint.From != zeroAddress {
		return logs
	}
	seed, err := decodeTransfer(*logs[2])
	if err != nil {
		return logs
	}
	fee, err := decodeTransfer(*logs[0])
	if err != nil || fee.From == zeroAddress || fee.To != launchpadModuleAddress || fee.Amount == "0" ||
		fee.TransactionHash != f.Position.TransactionHash || fee.BlockHash != f.Position.BlockHash ||
		strconv.FormatInt(fee.Height, 10) != f.Position.Height ||
		strconv.FormatUint(uint64(fee.TransactionIndex), 10) != f.Position.TransactionIndex {
		return logs
	}
	roles := deployment.Current().Roles
	factory := strings.ToLower(roles["SidioraFactory"].Address)
	if _, err := factoryCreationSupply([]movement{mint, seed}, fee.TransactionHash, factory, f.PoolAddress); err != nil {
		return logs
	}

	// createMarket emits Treasury.Deposited(quote, router, fee) after seeding.
	router := common.HexToAddress(roles["Router"].Address)
	deposit := logs[3]
	if deposit.Address != common.HexToAddress(roles["Treasury"].Address) ||
		len(deposit.Topics) != 3 || deposit.Topics[0] != depositTopic ||
		deposit.Topics[1] != common.HexToHash(f.Settlement.Address) ||
		deposit.Topics[2] != common.BytesToHash(router.Bytes()) || !bytes.Equal(deposit.Data, logs[0].Data) {
		return logs
	}

	// Bind the router's creation to this market and creator. Require just
	// one subsequent payment, immediately followed by the filled transfer.
	var created, paid bool
	for i, l := range logs {
		if l == nil || l.Removed || l.TxHash != logs[0].TxHash || l.BlockHash != logs[0].BlockHash ||
			l.BlockNumber != logs[0].BlockNumber || l.TxIndex != logs[0].TxIndex ||
			i > 0 && l.Index <= logs[i-1].Index {
			return logs
		}
		if i <= 3 || len(l.Topics) == 0 {
			continue
		}
		switch {
		case l.Address == router && l.Topics[0] == routerCreationTopic:
			if created || len(l.Topics) != 4 || len(l.Data) != 32 ||
				l.Topics[1] != common.HexToHash(f.Token.Address) || l.Topics[2] != common.HexToHash(f.PoolAddress) ||
				l.Topics[3] != common.HexToHash(fee.From) {
				return logs
			}
			created = true
		case l.Address == logs[0].Address && l.Topics[0] == transferTopic:
			if !created || paid || i+1 >= len(logs) || logs[i+1] == nil ||
				!firstBuyPair(f, fee, l, logs[i+1]) {
				return logs
			}
			paid = true
		}
	}
	if !paid {
		return logs
	}
	return logs[1:]
}

func firstBuyPair(f accounting.FillV1, fee movement, debit, credit *types.Log) bool {
	payment, err := decodeTransfer(*debit)
	if err != nil || payment.From != fee.From || payment.To != fee.To || payment.Amount != f.USDLAmountRaw {
		return false
	}
	coins, err := decodeTransfer(*credit)
	if err != nil || credit.Address != common.HexToAddress(f.Token.Address) ||
		coins.From != f.PoolAddress || coins.To != fee.From || coins.Amount != f.TokenAmountRaw {
		return false
	}
	end, err := strconv.ParseUint(f.Position.LogIndex, 10, 32)
	return err == nil && credit.Index == debit.Index+1 && uint64(credit.Index) < end
}
