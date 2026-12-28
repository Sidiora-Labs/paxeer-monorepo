package quoter

import (
	"bytes"
	"context"
	"fmt"
	"log/slog"
	"math/big"
	"os"
	"testing"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/config"
	"github.com/ethereum/go-ethereum/ethclient"
	"github.com/stretchr/testify/require"
)

// Use the real loss reader and persistent engine with a simulated book.
// No signing key or transaction transport is involved.
type historyBook struct {
	*guardBook
	rpc *RPC
}

func (b historyBook) recordResult(ctx context.Context, state *guardState, maxAge time.Duration) (accountPoint, *big.Int, error) {
	return b.rpc.recordResult(ctx, state, maxAge)
}

type historyRig struct {
	t *testing.T
	historyBook
	live, old *prunedNode
	archive   *RPC
	q         config.QuoterConfig
	e         *Engine
	log       bytes.Buffer
}

func newHistoryRig(t *testing.T) *historyRig {
	b, q := guardFixture(t)
	q.Guard.MaxLoss = dollarsGuard(300)
	q.Guard.MoveBPS = 0
	r, live := simRPC(t, 100000)
	a, old := simRPC(t, 28000000)
	r.history.clients = []*ethclient.Client{a.client}
	rig := &historyRig{t: t, historyBook: historyBook{b, r}, live: live, old: old, archive: a, q: q}
	rig.restart()
	return rig
}
func (x *historyRig) restart() {
	var err error
	x.e, err = New(x.historyBook, x.q, slog.New(slog.NewJSONHandler(&x.log, nil)))
	require.NoError(x.t, err)
}
func (x *historyRig) round(delta uint64, wantErr bool) *GuardHealth {
	x.t.Helper()
	x.live.head += delta
	x.old.head = x.live.head
	x.now = time.Unix(int64(simTime(x.live.head)), 0).UTC()
	_, err := x.e.Round(context.Background(), x.now)
	if wantErr {
		require.Error(x.t, err)
	} else {
		require.NoError(x.t, err)
	}
	return x.e.Health().Guard
}

func TestHistoryOrderRestartAndHandover(t *testing.T) {
	for _, shortFirst := range []bool{false, true} {
		t.Run(fmt.Sprint(shortFirst), func(t *testing.T) {
			x := newHistoryRig(t)
			if shortFirst {
				x.rpc.history.clients = []*ethclient.Client{x.rpc.client, x.archive.client}
			} else {
				x.rpc.history.clients = append(x.rpc.history.clients, x.rpc.client)
			}
			for _, s := range []*prunedNode{x.live, x.old} {
				s.deposit = simHead - 100000
				s.loss = simHead - 20000
			}
			started := time.Now()
			h := x.round(0, false)
			elapsed := time.Since(started)
			require.False(t, h.HistoryShort)
			require.Equal(t, "-200", h.Result)
			require.NotEmpty(t, x.orders)
			require.Equal(t, 228, x.old.pages)
			require.Zero(t, x.live.pages)
			require.Zero(t, x.old.nonces)
			headers := x.old.headers + x.live.headers
			require.LessOrEqual(t, headers, 30)
			t.Logf("first elapsed=%v headers=%d logs=%d state=%d chainID=%d nonce=%d", elapsed, headers, x.old.pages, x.old.calls+x.live.calls, x.old.ids, x.live.nonces)
			require.NoError(t, x.e.handover(context.Background()))
			x.restart()
			started = time.Now()
			h = x.round(11, false)
			elapsed = time.Since(started)
			require.Equal(t, "-200", h.Result)
			require.Equal(t, uint64(simHead+1), x.live.firstLog)
			require.Equal(t, x.live.head, x.live.lastLog)
			require.Equal(t, 1, x.live.pages)
			require.Equal(t, 228, x.old.pages)
			require.LessOrEqual(t, x.old.headers+x.live.headers-headers, 4)
			t.Logf("restart elapsed=%v headers=%d logs=%d state=%d chainID=%d nonce=%d", elapsed, x.old.headers+x.live.headers-headers, x.live.pages, 2, x.old.ids-1, x.live.nonces-2)
			x.q.Guard.MaxLoss = dollarsGuard(200)
			x.restart()
			h = x.round(11, false)
			require.Equal(t, "loss", h.Reason)
			require.Empty(t, x.orders)
			require.NotNil(t, h.LossSince)
		})
	}
}

func TestHistoryGapStaleAndExpired(t *testing.T) {
	x := newHistoryRig(t)
	x.round(0, false)
	x.old.down = true
	h := x.round(3160, false)
	require.True(t, h.HistoryStale)
	require.Equal(t, "historyStale", h.Reason)
	require.Contains(t, x.log.String(), "historyStale")
	require.NotEmpty(t, x.orders)
	x.restart()
	h = x.round(simDay/8, true)
	require.Equal(t, "historyExpired", h.Reason)
	require.Empty(t, x.orders)
	require.Nil(t, h.LossSince)
	x.old.down = false
	h = x.round(11, false)
	require.False(t, h.HistoryStale)
	require.NotEmpty(t, x.orders)
	require.Equal(t, 228, x.old.pages)
}

func TestHistoryColdShortGrows(t *testing.T) {
	x := newHistoryRig(t)
	x.rpc.history.clients = []*ethclient.Client{x.rpc.client}
	x.live.keep = 18000
	h := x.round(0, true)
	require.True(t, h.HistoryShort)
	require.Equal(t, "historyTooShort", h.Reason)
	require.Less(t, h.HistorySeconds, int64(3600))
	require.Empty(t, x.orders)
	first := x.live.head - x.live.keep
	require.Equal(t, first, x.e.guard.state.History.Base.Height)
	x.restart()
	h = x.round(1000, false)
	require.GreaterOrEqual(t, h.HistorySeconds, int64(3600))
	require.True(t, h.HistoryShort)
	require.NotEmpty(t, x.orders)
	x.live.keep = 100000
	for i := 0; i < 5; i++ {
		h = x.round(87000, false)
	}
	require.True(t, h.HistoryShort)
	h = x.round(1000, false)
	require.False(t, h.HistoryShort)
	require.GreaterOrEqual(t, h.HistorySeconds, int64(86400))
	require.Equal(t, first, x.e.guard.state.History.Base.Height)
}

func TestHistoryFullDiskArchiveAway(t *testing.T) {
	x := newHistoryRig(t)
	x.round(0, false)
	state := &x.e.guard.state
	last := *state.LastAccount
	for i := 1; i <= 1440; i++ {
		last.Height = simHead + uint64(i*simDay/1440)
		last.Time = last.Time.Add(time.Minute)
		state.History.sample(last)
	}
	state.LastAccount = &last
	require.NoError(t, x.e.guard.saveForTest())
	x.old.down = true
	ids := x.old.ids
	x.restart()
	h := x.round(simDay+320, false)
	require.False(t, h.HistoryStale)
	require.False(t, h.HistoryShort)
	require.Equal(t, ids, x.old.ids)
	require.Equal(t, state.History.Samples[1].Height, x.e.guard.state.History.Base.Height)
	require.NotEmpty(t, x.orders)
}

func (g *guard) saveForTest() error {
	dir, err := os.Open(g.cfg.StateDir)
	if err != nil {
		return err
	}
	g.dir = dir
	defer g.unlock()
	return g.save()
}

func TestHistoryUnavailableAndWrongChain(t *testing.T) {
	for _, problem := range []string{"wrongID", "fork", "bothDown", "empty", "damaged", "missing", "readonly", "interrupted"} {
		t.Run(problem, func(t *testing.T) {
			x := newHistoryRig(t)
			want := "historyUnavailable"
			switch problem {
			case "wrongID":
				x.old.chain = 1
			case "fork":
				x.old.fork = 1
			case "bothDown":
				x.round(0, false)
				x.old.down = true
				x.live.down = true
			default:
				want = "stateUnavailable"
				switch problem {
				case "missing":
					x.e.guard.cfg.StateDir = t.TempDir()
				case "empty":
					require.NoError(t, os.WriteFile(x.e.guard.path("guard.json"), nil, 0600))
				case "damaged":
					x.round(0, false)
					require.NoError(t, os.WriteFile(x.e.guard.path("guard.json"), []byte("damaged"), 0600))
				case "readonly":
					require.NoError(t, os.Chmod(x.q.Guard.StateDir, 0500))
					defer os.Chmod(x.q.Guard.StateDir, 0700)
				case "interrupted":
					require.NoError(t, os.WriteFile(x.e.guard.path("guard.next"), nil, 0600))
				}
			}
			h := x.round(0, true)
			require.Equal(t, want, h.Reason)
			require.Contains(t, x.log.String(), want)
			require.Empty(t, x.orders)
			require.Nil(t, h.LossSince)
			if want == "historyUnavailable" {
				data, err := os.ReadFile(x.e.guard.path("guard.json"))
				require.NoError(t, err)
				require.Contains(t, string(data), want)
				if problem != "bothDown" {
					require.Zero(t, x.old.calls)
					require.Zero(t, x.old.pages)
				}
			}
		})
	}
}
