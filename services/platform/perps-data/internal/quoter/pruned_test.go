package quoter

import (
	"context"
	"errors"
	"fmt"
	"math/big"
	"sync"
	"testing"
	"time"

	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/ethclient"
	"github.com/ethereum/go-ethereum/rpc"
	"github.com/stretchr/testify/require"
)

const simDay = 455000
const simHead = 30_000_000

type prunedNode struct {
	mu                                 sync.Mutex
	t                                  *testing.T
	head, keep, chain, fork            uint64
	down                               bool
	pruneAt                            int
	headers, calls, pages, nonces, ids int
	firstLog, lastLog, oldest          uint64
	deposit, loss                      uint64
}

func simTime(n uint64) uint64 { return 1_790_000_000 + n*86400/simDay }
func (s *prunedNode) check(n uint64) error {
	if s.down || n > s.head {
		return errors.New("offline")
	}
	if n < s.head-s.keep {
		return fmt.Errorf("requested height %d has been pruned; earliest available is %d", n, s.head-s.keep)
	}
	return nil
}
func (s *prunedNode) ChainId() (hexutil.Uint64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.ids++
	return hexutil.Uint64(s.chain), s.check(s.head)
}
func (s *prunedNode) GetBlockByNumber(_ context.Context, n rpc.BlockNumber, _ bool) (*types.Header, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if n == rpc.LatestBlockNumber {
		n = rpc.BlockNumber(s.head)
	}
	h := uint64(n)
	s.headers++
	if s.pruneAt == s.headers {
		s.keep = 100000
	}
	if s.oldest == 0 || h < s.oldest {
		s.oldest = h
	}
	if err := s.check(h); err != nil {
		return nil, err
	}
	return &types.Header{Number: big.NewInt(int64(h)), Difficulty: new(big.Int), Time: simTime(h), Extra: []byte{byte(s.fork)}}, nil
}
func (s *prunedNode) GetTransactionCount(context.Context, common.Address, rpc.BlockNumber) (hexutil.Uint64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.nonces++
	return 0, s.check(s.head)
}
func (s *prunedNode) GetLogs(_ context.Context, q struct{ FromBlock, ToBlock hexutil.Uint64 }) ([]types.Log, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	a, b := uint64(q.FromBlock), uint64(q.ToBlock)
	if err := s.check(a); err != nil {
		return nil, err
	}
	if b < a || b-a >= 2000 || s.check(b) != nil {
		return nil, errors.New("invalid range")
	}
	if s.pages == 0 {
		s.firstLog = a
	}
	s.pages++
	s.lastLog = b
	logs := []types.Log{}
	if a <= s.deposit && s.deposit <= b {
		data := make([]byte, 64)
		big.NewInt(500_000_000).FillBytes(data[:32])
		logs = append(logs, types.Log{Address: venueAddress, BlockNumber: s.deposit, Topics: []common.Hash{depositID, {}}, Data: data})
	}
	return logs, nil
}
func (s *prunedNode) Call(_ context.Context, msg struct{ Input, Data hexutil.Bytes }, block rpc.BlockNumber) (hexutil.Bytes, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	h := uint64(block)
	if err := s.check(h); err != nil {
		return nil, err
	}
	s.calls++
	raw := msg.Input
	if len(raw) == 0 {
		raw = msg.Data
	}
	m, err := venueABI.MethodById(raw)
	if err != nil {
		return nil, err
	}
	switch m.RawName {
	case "getUserPositionIds":
		return m.Outputs.Pack([]*big.Int{})
	case "getAccount":
		a := pendingTagReadValues(s.t, m)[0].(accountTuple)
		if s.deposit != 0 && h >= s.deposit {
			a.EquityUsd.Add(a.EquityUsd, dollarsGuard(500))
		}
		if s.loss != 0 && h >= s.loss {
			a.EquityUsd.Sub(a.EquityUsd, dollarsGuard(200))
		}
		return m.Outputs.Pack(a)
	}
	return nil, errors.New("unexpected method")
}
func simRPC(t *testing.T, keep uint64) (*RPC, *prunedNode) {
	s := &prunedNode{t: t, chain: 125, head: simHead, keep: keep}
	server := rpc.NewServer()
	require.NoError(t, server.RegisterName("eth", s))
	t.Cleanup(server.Stop)
	r := &RPC{chain: big.NewInt(125), client: ethclient.NewClient(rpc.DialInProc(server)), now: time.Now}
	t.Cleanup(r.Close)
	return r, s
}
func TestPrunedFirstResult(t *testing.T) {
	for _, keep := range []uint64{100000, 28_000_000} {
		t.Run(fmt.Sprint(keep), func(t *testing.T) {
			r, s := simRPC(t, keep)
			s.deposit, s.loss = s.head-90000, s.head-50000
			_, v, err := r.accountResult(context.Background(), nil, 10*time.Second)
			require.NoError(t, err)
			require.Equal(t, "-200", usdText(v))
			require.LessOrEqual(t, s.headers, 30)
			require.Greater(t, s.oldest, uint64(simHead-2*simDay))
			if keep == 100000 {
				require.Equal(t, s.head-keep+1, s.firstLog)
			}
		})
	}
}
func TestPrunedFloorAndMidSearch(t *testing.T) {
	for _, mid := range []bool{false, true} {
		r, s := simRPC(t, 28_000_000)
		if mid {
			s.pruneAt = 3
		} else {
			r.history.floor = s.head - 1000000
			s.keep = 100000
		}
		head, err := s.GetBlockByNumber(context.Background(), rpc.LatestBlockNumber, false)
		require.NoError(t, err)
		base, err := r.historyBlock(context.Background(), head, head.Time-86400)
		require.NoError(t, err)
		require.Equal(t, s.head-100000, base.Number.Uint64())
		require.LessOrEqual(t, s.headers, 30)
	}
}
