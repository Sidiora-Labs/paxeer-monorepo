package quoter

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"math/big"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/config"
	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/stretchr/testify/require"
)

type localCrossedQuoteEvidence struct {
	Price         string `json:"price"`
	Refusals      uint64 `json:"refusals"`
	NonceBefore   uint64 `json:"nonceBefore"`
	NonceAtCheck  uint64 `json:"nonceAtCheck"`
	QuoterCancels int    `json:"quoterCancels"`
}

func newCrossedLocalAccount(t *testing.T, ctx context.Context, cfg *config.Config) (*RPC, *config.Config) {
	t.Helper()
	key, err := crypto.GenerateKey()
	require.NoError(t, err)
	keyFile := filepath.Join(t.TempDir(), "quoter.hex")
	require.NoError(t, os.WriteFile(keyFile, []byte(common.Bytes2Hex(crypto.FromECDSA(key))), 0600))
	q := *cfg.Quoting
	q.KeyFile = keyFile
	accountCfg := *cfg
	accountCfg.Quoting = &q
	client, err := NewRPC(ctx, &accountCfg)
	require.NoError(t, err)
	t.Cleanup(client.Close)
	t.Cleanup(func() {
		cleanup, done := context.WithTimeout(context.Background(), 2*time.Minute)
		defer done()
		engine, err := New(client, q, slog.Default())
		require.NoError(t, err)
		result, err := engine.Stop(cleanup)
		require.NoError(t, err)
		require.Zero(t, result.OrdersLeft)
	})
	return client, &accountCfg
}

func fundCrossedLocalAccount(t *testing.T, ctx context.Context, owner, account *RPC) {
	t.Helper()
	nonce, err := owner.client.NonceAt(ctx, owner.account, nil)
	require.NoError(t, err)
	gasPrice, err := owner.client.SuggestGasPrice(ctx)
	require.NoError(t, err)
	fundLocalAccount(t, ctx, owner, account.account, nonce, gasPrice)
	tokenABI, err := abi.JSON(strings.NewReader(`[{"type":"function","name":"approve","inputs":[{"name":"spender","type":"address"},{"name":"amount","type":"uint256"}],"outputs":[{"type":"bool"}]},{"type":"function","name":"transfer","inputs":[{"name":"to","type":"address"},{"name":"amount","type":"uint256"}],"outputs":[{"type":"bool"}]}]`))
	require.NoError(t, err)
	transfer, err := tokenABI.Pack("transfer", account.account, big.NewInt(1_000_000_000))
	require.NoError(t, err)
	require.NoError(t, owner.send(ctx, collateralAddress, transfer, "owner:fund:"+account.account.Hex()))
	approval, err := tokenABI.Pack("approve", venueAddress, big.NewInt(1_000_000_000))
	require.NoError(t, err)
	require.NoError(t, account.send(ctx, collateralAddress, approval, "account:approve"))
	deposit, err := venueABI.Pack("deposit", collateralAddress, big.NewInt(1_000_000_000))
	require.NoError(t, err)
	require.NoError(t, account.send(ctx, venueAddress, deposit, "account:deposit"))
}

func waitCrossedLocalHealth(t *testing.T, ctx context.Context, p *localQuoterProcess, refusals uint64) MarketHealth {
	t.Helper()
	deadline, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	ticker := time.NewTicker(250 * time.Millisecond)
	defer ticker.Stop()
	client := &http.Client{Timeout: time.Second}
	for {
		select {
		case err := <-p.done:
			p.stopped = true
			t.Fatalf("quoter exited before reporting price refusals: %v; %s", err, p.logs())
		default:
		}
		request, err := http.NewRequestWithContext(deadline, http.MethodGet, p.healthURL, nil)
		require.NoError(t, err)
		response, err := client.Do(request)
		if err == nil {
			var health Health
			decodeErr := json.NewDecoder(io.LimitReader(response.Body, 1<<20)).Decode(&health)
			_ = response.Body.Close()
			require.NoError(t, decodeErr)
			require.Equal(t, http.StatusOK, response.StatusCode)
			require.Equal(t, "live", health.Mode)
			require.False(t, health.Stopped)
			for _, market := range health.Markets {
				if market.Market == 0 && market.Refusals >= refusals {
					require.False(t, health.LastRound.IsZero())
					return market
				}
			}
		}
		select {
		case <-deadline.Done():
			t.Fatalf("quoter did not report %d price refusals: %s", refusals, p.logs())
		case <-ticker.C:
		}
	}
}

func waitCrossedLocalOrders(t *testing.T, ctx context.Context, account *RPC, count int) []Order {
	t.Helper()
	deadline, cancel := context.WithTimeout(ctx, 2*time.Minute)
	defer cancel()
	ticker := time.NewTicker(250 * time.Millisecond)
	defer ticker.Stop()
	for {
		open, err := account.Orders(deadline)
		require.NoError(t, err)
		if len(open) == count {
			return open
		}
		select {
		case <-deadline.Done():
			t.Fatalf("account has %d resting orders, want %d", len(open), count)
		case <-ticker.C:
		}
	}
}

func TestLocalChainCrossedSellKeepsTheBuys(t *testing.T) {
	endpoint, ownerKey := os.Getenv("PERPS_DATA_TEST_RPC"), os.Getenv("LOCAL_NODE_KEY")
	if endpoint == "" || ownerKey == "" {
		t.Skip("PERPS_DATA_TEST_RPC and LOCAL_NODE_KEY select a funded local chain")
	}
	u, err := url.Parse(endpoint)
	require.NoError(t, err)
	require.Contains(t, []string{"127.0.0.1", "::1", "localhost"}, u.Hostname())
	require.Equal(t, "http", u.Scheme)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
	defer cancel()
	ownerFile := filepath.Join(t.TempDir(), "owner.hex")
	require.NoError(t, os.WriteFile(ownerFile, []byte(ownerKey), 0600))
	q := config.DefaultQuoterConfig()
	q.KeyFile, q.Mode, q.Markets = ownerFile, "live", []uint64{0}
	q.MaxQuoteAge, q.RefreshBPS = 600*time.Second, 9999
	cfg := &config.Config{Service: config.Quoter, ChainID: 125, RPCURLs: []string{endpoint}, Port: 8081, Quoting: &q}
	owner, err := NewRPC(ctx, cfg)
	require.NoError(t, err)
	defer owner.Close()
	maker, makerCfg := newCrossedLocalAccount(t, ctx, cfg)
	other, _ := newCrossedLocalAccount(t, ctx, cfg)
	fundCrossedLocalAccount(t, ctx, owner, maker)
	fundCrossedLocalAccount(t, ctx, owner, other)
	snapshot, err := maker.Snapshot(ctx, 0)
	require.NoError(t, err)
	require.Empty(t, snapshot.Orders)
	require.Zero(t, snapshot.PositionBase.Sign())
	plan := Ladder(snapshot.Market, snapshot.Price.Mark, q, 1)
	require.Len(t, plan, 4)
	price := ceilDiv(new(big.Int).Mul(snapshot.Price.Mark, big.NewInt(101)), new(big.Int).Mul(big.NewInt(100), snapshot.Market.Tick))
	price.Mul(price, snapshot.Market.Tick)
	require.Positive(t, price.Cmp(plan[3].Price))
	require.Zero(t, new(big.Int).Mod(price, snapshot.Market.Tick).Sign())
	p := params(Order{Market: 0, Buy: true, SizeUSD: q.LevelUSD, Price: price})
	p.TimeInForce = 0
	input, err := venueABI.Pack("placeOrder", p)
	require.NoError(t, err)
	require.NoError(t, other.send(ctx, venueAddress, input, "other:resting-buy"))
	foreign := orders(t, other)
	require.Len(t, foreign, 1, "the other account's buy rests before the quoter starts")
	require.True(t, foreign[0].Buy)
	require.Equal(t, price, foreign[0].Price)
	require.GreaterOrEqual(t, foreign[0].Base.Cmp(snapshot.Market.Lot), 0)
	require.GreaterOrEqual(t, new(big.Int).Quo(new(big.Int).Mul(foreign[0].Base, price), unit).Cmp(snapshot.Market.MinOrderUSD), 0)
	startNonce, err := maker.client.NonceAt(ctx, maker.account, nil)
	require.NoError(t, err)
	process := startLocalQuoter(t, ctx, makerCfg, "PERPS_QUOTER_MAX_QUOTE_AGE_SECONDS=600", "PERPS_QUOTER_REFRESH_BPS=9999")
	waitCrossedLocalHealth(t, ctx, process, 2)
	before := waitCrossedLocalOrders(t, ctx, maker, 2)
	for _, order := range before {
		require.True(t, order.Buy)
	}
	health := waitCrossedLocalHealth(t, ctx, process, 8)
	require.GreaterOrEqual(t, health.Refusals, uint64(8))
	require.Zero(t, health.Consecutive)
	require.True(t, health.RestUntil.IsZero())
	require.Equal(t, postOnlyWouldCrossReason, health.LastRefusal)
	require.Equal(t, postOnlyWouldCrossReason, health.LastError)
	require.Len(t, health.Orders, 2)
	for _, order := range health.Orders {
		require.Equal(t, "buy", order.Side)
	}
	require.Equal(t, before, waitCrossedLocalOrders(t, ctx, maker, 2))
	require.Equal(t, foreign, orders(t, other))
	checkNonce, err := maker.client.NonceAt(ctx, maker.account, nil)
	require.NoError(t, err)
	require.Equal(t, startNonce+2, checkNonce, "price refusals send no transaction")
	cancels := strings.Count(process.logs(), `"msg":"quoter cancel"`)
	require.Zero(t, cancels)
	t.Logf("price=%s refusals=%d nonceBefore=%d nonceAtCheck=%d quoterCancels=%d", price, health.Refusals, startNonce, checkNonce, cancels)
	require.NoError(t, other.Cancel(ctx, foreign[0]))
	require.Empty(t, orders(t, other))
	complete := waitCrossedLocalOrders(t, ctx, maker, 4)
	for _, order := range before {
		require.Contains(t, complete, order)
	}
	process.stop(t)
	require.Empty(t, orders(t, maker))
	evidence, err := json.MarshalIndent(localCrossedQuoteEvidence{Price: price.String(), Refusals: health.Refusals, NonceBefore: startNonce, NonceAtCheck: checkNonce, QuoterCancels: cancels}, "", "  ")
	require.NoError(t, err)
	require.NoError(t, os.WriteFile(filepath.Join(os.TempDir(), "perps-quoter-crossed-proof.json"), evidence, 0600))
}
