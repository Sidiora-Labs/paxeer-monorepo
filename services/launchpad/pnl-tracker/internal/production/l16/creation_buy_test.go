package l16

import (
	"context"
	"errors"
	"math/big"
	"strings"
	"testing"

	"github.com/Sidiora-Technologies/KindleLaunch/shared/accounting"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
)

func TestCreationBuySettlement(t *testing.T) {
	const height = 42
	blockHash := "0x" + strings.Repeat("d", 64)
	quote, treasury := "0x"+strings.Repeat("a", 40), "0x"+strings.Repeat("b", 40)
	var fill accounting.FillV1
	fill.SourceFillID, fill.Side, fill.PoolAddress = "buy", sideBuy, realMarketPool
	fill.Token.Address, fill.Settlement.Address = realMarketToken, quote
	fill.TokenAmountRaw, fill.USDLAmountRaw = "20", "5"
	fill.Position.TransactionHash, fill.Position.BlockHash = realCreationTx, blockHash
	fill.Position.Height, fill.Position.TransactionIndex, fill.Position.LogIndex = "42", "0", "6"
	transfer := func(index uint, token, from, to string, amount int64) *types.Log {
		return &types.Log{Index: index, BlockNumber: height, BlockHash: common.HexToHash(blockHash), TxHash: common.HexToHash(realCreationTx), Address: common.HexToAddress(token), Topics: []common.Hash{transferTopic, common.HexToHash(from), common.HexToHash(to)}, Data: big.NewInt(amount).FillBytes(make([]byte, 32))}
	}
	logs := []*types.Log{
		transfer(0, quote, realMarketCreator, treasury, 1),
		transfer(1, realMarketToken, zeroAddress, realMarketFactory, 100),
		transfer(2, realMarketToken, realMarketFactory, realMarketPool, 100),
		transfer(3, quote, realMarketCreator, realMarketPool, 5),
		transfer(4, realMarketToken, realMarketPool, realMarketCreator, 20),
		transfer(7, quote, treasury, realMarketCreator, 2),
	}
	settled, err := settlementFromLogs(fill, []accounting.FillV1{fill}, logs, "", false)
	if err != nil || settled.fill.USDLAmountRaw != "5" || settled.payer != realMarketCreator {
		t.Fatal(err, settled)
	}
	for _, debit := range []int64{1, 5} {
		extra := transfer(5, quote, realMarketCreator, realMarketPool, debit)
		if _, err = settlementFromLogs(fill, []accounting.FillV1{fill}, append(logs, extra), "", false); !errors.Is(err, ErrCostAllocationUnavailable) {
			t.Fatal("extra pool debit accepted", err)
		}
	}
	facts := creationFacts{height: height, blockHash: blockHash, pool: realMarketPool, creationTx: realCreationTx}
	for _, i := range []int{1, 2, 4} {
		m, err := decodeTransfer(*logs[i])
		if err != nil {
			t.Fatal(err)
		}
		facts.movements = append(facts.movements, m)
	}
	supply, err := verifiedCreationSupply(context.Background(), nil, facts, realMarketToken, realMarketFactory, map[string]receiptSettlement{realCreationTx + ":4": settled})
	if err != nil || supply.Cmp(big.NewInt(100)) != 0 || len(facts.movements) != 3 {
		t.Fatalf("bundled buy changed supply or lost movement: %v %v", supply, err)
	}
	verify := func(s receiptSettlement) error {
		return verifyReplayCreation(context.Background(), nil, facts, realMarketToken, realMarketFactory, map[string]receiptSettlement{realCreationTx + ":4": s})
	}
	if err = verify(settled); err != nil {
		t.Fatal(err)
	}
	for _, change := range []func(*receiptSettlement){
		func(s *receiptSettlement) { *s = receiptSettlement{} },
		func(s *receiptSettlement) { s.fill.PoolAddress = treasury },
		func(s *receiptSettlement) { s.fill.Token.Address = quote },
		func(s *receiptSettlement) { s.fill.Side = sideSell },
		func(s *receiptSettlement) { s.tokenMovement.Amount = "21" },
	} {
		bad := settled
		change(&bad)
		if !errors.Is(verify(bad), ErrBaselineUnavailable) {
			t.Fatal("unproven creation transfer accepted")
		}
	}
	facts.movements[1].Amount = "99"
	if !errors.Is(verify(settled), ErrBaselineUnavailable) {
		t.Fatal("bad seed accepted")
	}
}

func TestRefusalRedaction(t *testing.T) {
	err := unavailable("creation_supply", "", realCreationTx)
	r := diagnostic(err, "replay", realMarketToken, "")
	if !errors.Is(r, ErrBaselineUnavailable) || r.reason != "creation_supply" || r.transaction != realCreationTx[len(realCreationTx)-4:] || r.token != realMarketToken[len(realMarketToken)-4:] || r.Error() != ErrBaselineUnavailable.Error() {
		t.Fatal(r)
	}
	if suffix("unvalidated") != "" || suffix("1234") != "" {
		t.Fatal("invalid identifier exposed")
	}
}
