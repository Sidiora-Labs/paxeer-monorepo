package localnode

import (
	"context"
	"fmt"
	"math/big"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/consensus/rpc/coretypes"
	perpsabi "github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/perps/abi"
	"github.com/ethereum/go-ethereum"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/ethereum/go-ethereum/ethclient"
	"github.com/stretchr/testify/require"
)

// Run on v6120-node.sh --sequencer --follower after scheduling the lease plan.
func TestLocalQuoteLease(t *testing.T) {
	if os.Getenv("LOCAL_QUOTE_LEASE") != "1" {
		t.Skip("requires a disposable lease network")
	}
	for _, v := range []string{"LOCAL_NODE_SEQUENCER_RPC", "LOCAL_NODE_FOLLOWER_RPC", "PERPS_DATA_TEST_COMET", "LOCAL_NODE_FOLLOWER_COMET"} {
		require.True(t, strings.HasPrefix(os.Getenv(v), "http://127.0.0.1:"))
	}
	n := newFollowerNetwork(t)
	a, err := perpsabi.V2()
	require.NoError(t, err)
	key, err := crypto.HexToECDSA(strings.TrimPrefix(os.Getenv("LOCAL_NODE_KEY"), "0x"))
	require.NoError(t, err)
	owner := crypto.PubkeyToAddress(key.PublicKey)
	venue := common.HexToAddress("0x1015")
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	defer cancel()
	head := func() *types.Header { b, err := n.primary.HeaderByNumber(ctx, nil); require.NoError(t, err); return b }
	read := func(client *ethclient.Client, h *big.Int, name string, args ...any) []any {
		data, err := a.Pack(name, args...)
		require.NoError(t, err)
		b, err := client.CallContract(ctx, ethereum.CallMsg{To: &venue, Data: data}, h)
		require.NoError(t, err)
		out, err := a.Unpack(name, b)
		require.NoError(t, err)
		return out
	}
	send := func(name string, args ...any) *types.Receipt {
		data, err := a.Pack(name, args...)
		require.NoError(t, err)
		tx := n.sign(t, key, venue, new(big.Int), data)
		require.NoError(t, n.send(ctx, tx))
		for {
			require.NoError(t, ctx.Err())
			r, err := n.primary.TransactionReceipt(ctx, tx.Hash())
			if err == nil {
				t.Logf("%s block=%s gas=%d logs=%d status=%d", name, r.BlockNumber, r.GasUsed, len(r.Logs), r.Status)
				require.EqualValues(t, 1, r.Status)
				return r
			}
			time.Sleep(50 * time.Millisecond)
		}
	}
	last := read(n.primary, nil, "getQuoteLease", owner)
	require.False(t, last[4].(bool))
	var epoch, end, unix uint64
	epoch = last[0].(uint64)
	beat := func() {
		b := head()
		h := b.Number.Uint64()
		r := send("setQuoteLease", epoch, end, h, h+10, b.Time+5)
		if end == 0 {
			epoch++
		}
		end, unix = h+10, b.Time+5
		require.Equal(t, a.Events["QuoteLeaseSet"].ID, r.Logs[0].Topics[0])
		require.Equal(t, epoch, r.Logs[0].Topics[2].Big().Uint64())
		t.Logf("anchor=%d epoch=%d heightEnd=%d unixEnd=%d", h, epoch, end, unix)
	}
	var tagged, plain []*big.Int
	order := func(i int, leased bool) {
		p := (&followerPerpsJourney{}).order(0, true, []int64{59000, 2900, 145, 29}[i], byte(i+1))
		p.TimeInForce = 3
		p.MarketId = big.NewInt(int64(i))
		p.CollateralAmount = new(big.Int)
		p.SizeUsd = followerPerpsUSD(100)
		p.Leverage = followerPerpsUSD(10)
		binaryID := head().Number.Bytes()
		copy(p.Cloid[:], binaryID)
		if !leased {
			p.Deadline = 0
			r := send("placeOrder", p)
			plain = append(plain, r.Logs[0].Topics[1].Big())
			return
		}
		p.Deadline = head().Time + 30
		r := send("placeLeasedOrder", p, epoch)
		require.Len(t, r.Logs, 3)
		require.Equal(t, a.Events["QuoteTagged"].ID, r.Logs[2].Topics[0])
		tagged = append(tagged, r.Logs[2].Topics[1].Big())
	}
	for i := 0; i < 4; i++ {
		order(i, false)
	}
	for i := 0; i < 4; i++ {
		beat()
		order(i, true)
	}
	beat()
	beat()
	b := head()
	nonce, err := n.primary.NonceAt(ctx, owner, b.Number)
	require.NoError(t, err)
	t.Logf("silent after %d tagged=%v plain=%v", b.Number, tagged, plain)
	for b.Number.Uint64() < end && b.Time < unix {
		require.NoError(t, ctx.Err())
		time.Sleep(60 * time.Millisecond)
		b = head()
	}
	h := b.Number
	prev := new(big.Int).Sub(h, big.NewInt(1))
	after := new(big.Int).Add(h, big.NewInt(1))
	require.Eventually(t, func() bool { num, err := n.follower.BlockNumber(ctx); return err == nil && num >= after.Uint64() }, 20*time.Second, 100*time.Millisecond)
	var hash string
	for i, c := range []*ethclient.Client{n.primary, n.follower} {
		got, err := c.NonceAt(ctx, owner, h)
		require.NoError(t, err)
		require.Equal(t, nonce, got)
		require.EqualValues(t, 4, read(c, prev, "getQuoteLease", owner)[3])
		require.False(t, read(c, h, "getQuoteLease", owner)[4].(bool))
		ids := read(c, h, "getUserOrderIds", owner)[0].([]*big.Int)
		t.Logf("node=%d expired at %s unix=%d resting=%v nonce=%d", i, h, b.Time, ids, got)
		for _, id := range plain {
			require.Contains(t, ids, id)
		}
		for _, id := range tagged {
			require.NotContains(t, ids, id)
			require.Equal(t, epoch, read(c, prev, "getQuoteEpoch", id)[0])
			require.EqualValues(t, 0, read(c, h, "getQuoteEpoch", id)[0])
		}
		logs, err := c.FilterLogs(ctx, ethereum.FilterQuery{Addresses: []common.Address{venue}, FromBlock: h, ToBlock: h})
		require.NoError(t, err)
		require.GreaterOrEqual(t, len(logs), 6)
		require.Equal(t, a.Events["QuoteExpiryPass"].ID, logs[0].Topics[0])
		require.EqualValues(t, 5, new(big.Int).SetBytes(logs[0].Data).Uint64())
		for j, id := range tagged {
			require.Equal(t, a.Events["OrderExpired"].ID, logs[j+1].Topics[0])
			require.Equal(t, id, logs[j+1].Topics[1].Big())
		}
		require.Equal(t, a.Events["QuoteLeaseEnded"].ID, logs[5].Topics[0])
		t.Logf("QuoteExpiryPass following=5 OrderExpired x4 QuoteLeaseEnded reason=%d removed=%d", logs[5].Data[31], logs[5].Data[63])
		var block coretypes.ResultBlock
		require.NoError(t, followerCometRead(ctx, []string{n.comet, n.followerComet}[i], "/block?height="+after.String(), &block))
		root := fmt.Sprintf("%X", []byte(block.Block.AppHash))
		require.NotEmpty(t, root)
		if i == 0 {
			hash = root
		}
		require.Equal(t, hash, root)
		t.Logf("node=%d post-expiry appHash=%s", i, root)
	}
	n.layout(t, h)

	// A separate epoch exercises a dead signer with a missing nonce.
	// Hold a signed placement, submit a heartbeat one nonce beyond it,
	// then wait without filling the gap. Neither can extend the lease.
	end = 0
	beat()
	order(0, true)
	b = head()
	h0 := b.Number.Uint64()
	p := (&followerPerpsJourney{}).order(0, true, 59000, 99)
	p.TimeInForce, p.Deadline = 3, b.Time+30
	p.CollateralAmount = new(big.Int)
	p.SizeUsd, p.Leverage = followerPerpsUSD(100), followerPerpsUSD(10)
	data, err := a.Pack("placeLeasedOrder", p, epoch)
	require.NoError(t, err)
	held := n.sign(t, key, venue, new(big.Int), data)
	renew, err := a.Pack("setQuoteLease", epoch, end, h0, h0+10, b.Time+5)
	require.NoError(t, err)
	gap, err := types.SignTx(types.NewTx(&types.LegacyTx{
		Nonce: held.Nonce() + 1, GasPrice: held.GasPrice(), Gas: held.Gas(), To: &venue, Data: renew,
	}), types.LatestSignerForChainID(big.NewInt(125)), key)
	require.NoError(t, err)
	err = n.send(ctx, gap)
	t.Logf("held nonce=%d heartbeat nonce=%d accepted=%t", held.Nonce(), gap.Nonce(), err == nil)
	for b.Number.Uint64() < end && b.Time < unix {
		require.NoError(t, ctx.Err())
		time.Sleep(60 * time.Millisecond)
		b = head()
	}
	got, err := n.primary.NonceAt(ctx, owner, b.Number)
	require.NoError(t, err)
	require.Equal(t, held.Nonce(), got)
	require.False(t, read(n.primary, b.Number, "getQuoteLease", owner)[4].(bool))
	require.EqualValues(t, 0, read(n.primary, b.Number, "getQuoteEpoch", tagged[4])[0])
	t.Logf("nonce gap expiry=%s nonce=%d", b.Number, got)
}
