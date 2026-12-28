package quoter

import (
	"context"
	"math/big"
	"strings"
	"testing"
	"time"

	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/ethclient"
	"github.com/ethereum/go-ethereum/rpc"
	"github.com/stretchr/testify/require"
)

// Serve the actual ABI across an in-process JSON RPC connection. One block
// per hour, with an unrelated peak between the two ends of the day.
type guardArchive struct {
	t        *testing.T
	account  common.Address
	head     uint64
	badPrice bool
}

func (a *guardArchive) GetBlockByNumber(_ context.Context, n rpc.BlockNumber, _ bool) *types.Header {
	if n == rpc.LatestBlockNumber {
		n = rpc.BlockNumber(a.head)
	}
	return &types.Header{Number: big.NewInt(int64(n)), Difficulty: new(big.Int), Time: uint64(n) * 3600, Extra: []byte{}}
}

func (a *guardArchive) GetLogs(_ context.Context, q struct{ FromBlock, ToBlock hexutil.Uint64 }) []types.Log {
	logs := []types.Log{}
	for i, amount := range []int64{500, -200} {
		h := uint64(10 + i)
		if h < uint64(q.FromBlock) || h > uint64(q.ToBlock) {
			continue
		}
		kind := depositID
		if amount < 0 {
			amount = -amount
			kind = withdrawalID
		}
		data := make([]byte, 64)
		big.NewInt(amount * 1_000_000).FillBytes(data[:32])
		logs = append(logs, types.Log{Address: venueAddress, Topics: []common.Hash{kind, common.BytesToHash(a.account.Bytes())}, BlockNumber: h, Data: data})
	}
	return logs
}

func (a *guardArchive) Call(_ context.Context, msg struct {
	Input, Data hexutil.Bytes
	To          common.Address
}, block rpc.BlockNumber) (hexutil.Bytes, error) {
	raw := msg.Input
	if len(raw) == 0 {
		raw = msg.Data
	}
	contract := venueABI
	if msg.To == feedAddress {
		contract = feedABI
	}
	method, err := contract.MethodById(raw)
	if err != nil {
		return nil, err
	}
	var values []any
	switch method.RawName {
	case "getUserPositionIds":
		values = []any{[]*big.Int{big.NewInt(1)}}
	case "getPositionDetails":
		z := new(big.Int)
		p := positionTuple{PositionId: big.NewInt(1), User: a.account, MarketId: z, IsLong: true, SizeBase: dollarsGuard(2), SizeUsdAtMark: dollarsGuard(240), EntryPrice: dollarsGuard(100), Leverage: unit, UnrealizedPnlUsd: dollarsGuard(40), FundingOwedUsd: z, LiquidationPrice: z, TakeProfitPrice: z, StopLossPrice: z, OpenedAt: z}
		values = []any{p}
	case "getAccount":
		v := pendingTagReadValues(a.t, method)[0].(accountTuple)
		v.PositionCount = big.NewInt(1)
		// +40 mark profit throughout. Two external flows, then a net
		// trading/fee/funding loss of 3000 at the end.
		n := int64(10040)
		if block >= 10 {
			n += 500
		}
		if block >= 11 {
			n -= 200
		}
		if block == 20 {
			n += 5000
		}
		if block >= 30 {
			n -= 3000
		}
		v.EquityUsd = dollarsGuard(n)
		values = []any{v}
	case "getMarkPriceDetails", "getPrice":
		index := dollarsGuard(100)
		if block == 31 {
			index = dollarsGuard(91)
		}
		if method.RawName == "getPrice" {
			values = []any{priceTuple{IndexPrice: index, MarkPrice: dollarsGuard(120), TimestampMs: uint64(block) * 3600000, Fresh: !a.badPrice}}
		} else {
			values = []any{dollarsGuard(120), index, new(big.Int), true}
		}
	default:
		a.t.Errorf("unexpected method %s", method.RawName)
	}
	return method.Outputs.Pack(values...)
}

func TestGuardRollingChainResult(t *testing.T) {
	a := &guardArchive{t: t, account: common.BytesToAddress([]byte{1}), head: 29}
	server := rpc.NewServer()
	require.NoError(t, server.RegisterName("eth", a))
	defer server.Stop()
	r := &RPC{account: a.account, client: ethclient.NewClient(rpc.DialInProc(server)), now: time.Now}
	defer r.Close()
	// settle uses nonce counts; this fixture serves an idle account.
	read := func(reset *accountPoint, want int64) accountPoint {
		p, result, err := r.accountResult(context.Background(), reset, 10*time.Second)
		require.NoError(t, err)
		require.Zero(t, dollarsGuard(want).Cmp(result), "got %s", usdText(result))
		return p
	}
	p := read(nil, 0)
	require.Equal(t, dollarsGuard(10300), p.Equity)
	a.head = 30
	clear := read(nil, -3000)
	a.head = 31
	read(nil, -3018)
	read(&clear, -18)
	a.head = 34
	read(nil, -3000) // deposit is in the baseline, withdrawal still inside
	a.head = 54
	read(&clear, 0)
	a.badPrice = true
	_, _, err := r.accountResult(context.Background(), nil, 10*time.Second)
	require.Error(t, err)
}
func (a *guardArchive) GetTransactionCount(context.Context, common.Address, rpc.BlockNumber) hexutil.Uint64 {
	return 0
}

func TestGuardFalseIndexExposure(t *testing.T) {
	// A short opened at the wrong index, with mark caught up. Cap is
	// measured there. The loss appears only on return to the true price.
	for _, price := range []int64{91, 90} {
		size := new(big.Int).Quo(new(big.Int).Mul(dollarsGuard(500), unit), dollarsGuard(price))
		short := &positionTuple{SizeBase: size}
		require.Zero(t, indexAdjustment(short, dollarsGuard(price), dollarsGuard(price)).Sign())
		loss := new(big.Int).Neg(indexAdjustment(short, dollarsGuard(price), dollarsGuard(100)))
		loss.Mul(loss, big.NewInt(18))
		total := new(big.Int).Add(loss, dollarsGuard(3000))
		t.Logf("fill %d return 100 loss %s total %s", price, usdText(loss), usdText(total))
		require.LessOrEqual(t, total.Cmp(dollarsGuard(4000)), 0)
		if price == 91 {
			require.True(t, strings.HasPrefix(usdText(total), "3890.10989"))
		}
	}
}
