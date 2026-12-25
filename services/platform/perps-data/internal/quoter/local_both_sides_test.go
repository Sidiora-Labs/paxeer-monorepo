package quoter

import (
	"context"
	"encoding/json"
	"math/big"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"syscall"
	"testing"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/services/platform/perps-data/internal/config"
	"github.com/ethereum/go-ethereum/accounts/abi"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/stretchr/testify/require"
)

const bothSidesDurationEnv = "PERPS_QUOTER_BOTH_SIDES_SECONDS"

// steadyMarket is quoted beside the moving one and its price stands still.
const steadyMarket = 11

type bothSidesEvidence struct {
	Samples             int
	BothSides           int
	OneSide             int
	NoSides             int
	FirstComplete       bool
	LongestEmptySeconds int
	LongestEmptyBlocks  int
	BlockSamples        int
	Renewals            int
	Within40Samples     int
	OutOfBandSamples    int
	MaxLongExposure     string
	MaxShortExposure    string
	EmptySample         int
}

type shellEnvironment map[string]string

func TestLocalChainBothSides(t *testing.T) {
	endpoint, ownerKey := os.Getenv("PERPS_DATA_TEST_RPC"), os.Getenv("LOCAL_NODE_KEY")
	if endpoint == "" || ownerKey == "" {
		t.Skip("PERPS_DATA_TEST_RPC and LOCAL_NODE_KEY select a funded local chain")
	}
	u, err := url.Parse(endpoint)
	require.NoError(t, err)
	require.Contains(t, []string{"127.0.0.1", "::1", "localhost"}, u.Hostname())
	require.Equal(t, "http", u.Scheme)
	seconds := 10 * 60
	if raw := os.Getenv(bothSidesDurationEnv); raw != "" {
		seconds, err = strconv.Atoi(raw)
		require.NoError(t, err)
		require.Greater(t, seconds, 0)
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Duration(seconds+300)*time.Second)
	defer cancel()

	key, err := crypto.GenerateKey()
	require.NoError(t, err)
	keyFile := filepath.Join(t.TempDir(), "quoter.hex")
	require.NoError(t, os.WriteFile(keyFile, []byte(common.Bytes2Hex(crypto.FromECDSA(key))), 0600))
	q := config.DefaultQuoterConfig()
	q.KeyFile, q.Mode, q.Markets = keyFile, "live", []uint64{0, steadyMarket}
	q.Levels, q.SpreadBPS, q.StepBPS, q.RefreshBPS = 1, 25, 20, 12
	q.LevelUSD, _ = config.ParseUSD("1000")
	q.MaxPositionUSD, _ = config.ParseUSD("3000")
	q.MaxQuoteAge, q.MaxPriceAge, q.MaxOpenReads, q.MaxTransactionsPerRound = 3600*time.Second, 30*time.Second, 5, 72
	q.Handover = true
	cfg := &config.Config{Service: config.Quoter, ChainID: 125, RPCURLs: []string{endpoint}, Port: 8081, Quoting: &q}

	ownerFile := filepath.Join(t.TempDir(), "owner.hex")
	require.NoError(t, os.WriteFile(ownerFile, []byte(ownerKey), 0600))
	ownerQ := q
	ownerQ.KeyFile = ownerFile
	ownerCfg := *cfg
	ownerCfg.Quoting = &ownerQ
	owner, err := NewRPC(ctx, &ownerCfg)
	require.NoError(t, err)
	defer owner.Close()
	maker, err := NewRPC(ctx, cfg)
	require.NoError(t, err)
	defer maker.Close()

	nonce, err := owner.client.NonceAt(ctx, owner.account, nil)
	require.NoError(t, err)
	gasPrice, err := owner.client.SuggestGasPrice(ctx)
	require.NoError(t, err)
	fundLocalAccount(t, ctx, owner, maker.account, nonce, gasPrice)
	tokenABI, err := abi.JSON(strings.NewReader(`[{"type":"function","name":"transfer","inputs":[{"name":"to","type":"address"},{"name":"amount","type":"uint256"}],"outputs":[{"type":"bool"}]},{"type":"function","name":"approve","inputs":[{"name":"spender","type":"address"},{"name":"amount","type":"uint256"}],"outputs":[{"type":"bool"}]}]`))
	require.NoError(t, err)
	collateral := big.NewInt(10_000_000_000)
	transfer, err := tokenABI.Pack("transfer", maker.account, collateral)
	require.NoError(t, err)
	require.NoError(t, owner.send(ctx, collateralAddress, transfer, "owner:fund-both-sides"))
	approval, err := tokenABI.Pack("approve", venueAddress, collateral)
	require.NoError(t, err)
	require.NoError(t, maker.send(ctx, collateralAddress, approval, "maker:approve-both-sides"))
	deposit, err := venueABI.Pack("deposit", collateralAddress, collateral)
	require.NoError(t, err)
	require.NoError(t, maker.send(ctx, venueAddress, deposit, "maker:deposit-both-sides"))

	fixtureEnv := readShellEnvironment(t, filepath.Join(os.Getenv("LOCAL_NODE_HOME"), "process.env"))
	stopFixtureFeeder(t, filepath.Join(os.Getenv("LOCAL_NODE_HOME"), "feeder.pid"))
	steady, err := maker.Snapshot(ctx, steadyMarket)
	require.NoError(t, err)
	setPrice := func(price *big.Int) {
		submitFixturePrice(t, ctx, fixtureEnv, maker, price, Order{Market: steadyMarket, Price: steady.Price.Mark})
	}
	initial, err := maker.Snapshot(ctx, 0)
	require.NoError(t, err)
	basePrice := clone(initial.Price.Mark)
	setPrice(basePrice)

	moveDeltas := []int64{10, -10, 15, -15, 80, -80, 8, -8}
	// The venue takes a price for stale after 15 seconds, so the feed repeats it
	// between two moves.
	ticks, current := 0, basePrice
	moveTicker := time.NewTicker(3 * time.Second)
	defer moveTicker.Stop()
	moveStop, moveDone := make(chan struct{}), make(chan struct{})
	var hold atomic.Bool
	go func() {
		defer close(moveDone)
		for {
			select {
			case <-ctx.Done():
				return
			case <-moveStop:
				return
			case <-moveTicker.C:
				if ticks%3 == 2 && !hold.Load() {
					delta := moveDeltas[ticks/3%len(moveDeltas)]
					current = new(big.Int).Mul(basePrice, big.NewInt(10000+delta))
					current.Quo(current, big.NewInt(10000))
				}
				ticks++
				setPrice(current)
			}
		}
	}()

	markets := "PERPS_QUOTER_MARKETS=0," + strconv.Itoa(steadyMarket)
	process := startLocalQuoter(t, ctx, cfg, markets,
		"PERPS_QUOTER_LEVELS=1", "PERPS_QUOTER_SPREAD_BPS=25", "PERPS_QUOTER_STEP_BPS=20",
		"PERPS_QUOTER_LEVEL_USD=1000", "PERPS_QUOTER_REFRESH_BPS=12", "PERPS_QUOTER_MAX_POSITION_USD=3000",
		"PERPS_QUOTER_MAX_QUOTE_AGE_SECONDS=3600", "PERPS_QUOTER_MAX_PRICE_AGE_SECONDS=30",
		"PERPS_QUOTER_MAX_OPEN_READS=5", "PERPS_QUOTER_MAX_TRANSACTIONS_PER_ROUND=72",
		"PERPS_QUOTER_HANDOVER=true")
	process.ordersLeftOnStop = 4
	waitLocalBothSidesOrders(t, ctx, process, maker)

	evidence := sampleBothSides(t, ctx, maker, process, time.Duration(seconds)*time.Second)
	// Stop between two renewals: within one a side holds two orders.
	hold.Store(true)
	time.Sleep(3 * time.Second)
	rounds := strings.Count(process.logs(), `"quiet":2`)
	require.Eventually(t, func() bool { return strings.Count(process.logs(), `"quiet":2`) > rounds }, time.Minute, 100*time.Millisecond, "the quoter never came to rest: %s", process.logs())
	process.stop(t)
	close(moveStop)
	<-moveDone
	cleanup := startLocalQuoter(t, ctx, cfg, markets, "PERPS_QUOTER_STOP=true", "PERPS_QUOTER_HANDOVER=true")
	select {
	case err := <-cleanup.done:
		cleanup.stopped = true
		require.NoError(t, err, "quoter cleanup: %s", cleanup.logs())
	case <-ctx.Done():
		t.Fatal("quoter cleanup timed out")
	}
	evidence.Renewals = countLocalRenewals(process.logs())
	require.Contains(t, process.logs(), `"quiet":1`, "the market that stands still is not read on its own")
	t.Logf("both-sides evidence: samples=%d both=%d one=%d none=%d blocks=%d longest_empty_seconds=%d longest_empty_blocks=%d renewals=%d max_long_base=%s max_short_base=%s", evidence.Samples, evidence.BothSides, evidence.OneSide, evidence.NoSides, evidence.BlockSamples, evidence.LongestEmptySeconds, evidence.LongestEmptyBlocks, evidence.Renewals, evidence.MaxLongExposure, evidence.MaxShortExposure)
	require.True(t, evidence.FirstComplete, "the quoter never established a complete two-sided book")
	require.Zero(t, evidence.EmptySample, "a one-second sample lost a side after the first complete book")
}

func waitLocalBothSidesOrders(t *testing.T, ctx context.Context, p *localQuoterProcess, chain *RPC) {
	t.Helper()
	require.Eventually(t, func() bool {
		if p.stopped {
			return false
		}
		orders, err := chain.Orders(ctx)
		if err != nil || len(orders) != 4 {
			return false
		}
		var bid, ask bool
		for _, order := range orders {
			if order.Market != 0 {
				continue
			}
			bid, ask = bid || order.Buy, ask || !order.Buy
		}
		return bid && ask
	}, 2*time.Minute, 250*time.Millisecond, "quoter did not rest one bid and one ask on each market: %s", p.logs())
}

func sampleBothSides(t *testing.T, ctx context.Context, chain *RPC, process *localQuoterProcess, duration time.Duration) bothSidesEvidence {
	t.Helper()
	deadline := time.NewTimer(duration)
	defer deadline.Stop()
	second := time.NewTicker(time.Second)
	defer second.Stop()
	block := time.NewTicker(100 * time.Millisecond)
	defer block.Stop()
	var evidence bothSidesEvidence
	evidence.MaxLongExposure, evidence.MaxShortExposure = "0", "0"
	firstBlock := true
	var lastBlock uint64
	emptySeconds, emptyBlocks := 0, 0
	for {
		select {
		case <-deadline.C:
			return evidence
		case <-second.C:
			snapshot, err := chain.Snapshot(ctx, 0)
			require.NoError(t, err)
			bid, ask, bidWithin, askWithin, long, short := bookState(snapshot)
			evidence.Samples++
			switch {
			case bid && ask:
				evidence.BothSides++
			case bid || ask:
				evidence.OneSide++
			default:
				evidence.NoSides++
			}
			if bid && ask && !evidence.FirstComplete {
				evidence.FirstComplete = true
			}
			if evidence.FirstComplete && (!bid || !ask) && evidence.EmptySample == 0 {
				evidence.EmptySample = evidence.Samples
			}
			if evidence.FirstComplete && (!bid || !ask) {
				emptySeconds++
				if emptySeconds > evidence.LongestEmptySeconds {
					evidence.LongestEmptySeconds = emptySeconds
				}
			} else {
				emptySeconds = 0
			}
			if bid && ask && bidWithin && askWithin {
				evidence.Within40Samples++
			} else if bid || ask {
				evidence.OutOfBandSamples++
			}
			updateExposure(&evidence, long, short)
		case <-block.C:
			header, err := chain.client.HeaderByNumber(ctx, nil)
			require.NoError(t, err)
			if firstBlock {
				lastBlock, firstBlock = header.Number.Uint64(), false
				continue
			}
			if header.Number.Uint64() <= lastBlock {
				continue
			}
			lastBlock = header.Number.Uint64()
			evidence.BlockSamples++
			snapshot, err := chain.Snapshot(ctx, 0)
			require.NoError(t, err)
			bid, ask, _, _, long, short := bookState(snapshot)
			if evidence.FirstComplete && (!bid || !ask) {
				emptyBlocks++
				if emptyBlocks > evidence.LongestEmptyBlocks {
					evidence.LongestEmptyBlocks = emptyBlocks
				}
			} else {
				emptyBlocks = 0
			}
			updateExposure(&evidence, long, short)
		}
	}
}

func bookState(snapshot Snapshot) (bool, bool, bool, bool, *big.Int, *big.Int) {
	var bid, ask, bidWithin, askWithin bool
	bidWithin, askWithin = true, true
	long, short := new(big.Int).Set(snapshot.PositionBase), new(big.Int).Neg(snapshot.PositionBase)
	if long.Sign() < 0 {
		long.SetInt64(0)
	}
	if short.Sign() < 0 {
		short.SetInt64(0)
	}
	for _, order := range snapshot.Orders {
		if order.Market != snapshot.Market.ID {
			continue
		}
		if order.Buy {
			bid = true
			if !withinPriceBand(order.Price, snapshot.Price.Mark) {
				bidWithin = false
			}
			long.Add(long, order.Base)
		} else {
			ask = true
			if !withinPriceBand(order.Price, snapshot.Price.Mark) {
				askWithin = false
			}
			short.Add(short, order.Base)
		}
	}
	return bid, ask, bidWithin, askWithin, long, short
}

func withinPriceBand(price, mark *big.Int) bool {
	difference := new(big.Int).Sub(price, mark)
	if difference.Sign() < 0 {
		difference.Neg(difference)
	}
	return new(big.Int).Mul(difference, big.NewInt(10000)).Cmp(new(big.Int).Mul(mark, big.NewInt(40))) <= 0
}

func updateExposure(evidence *bothSidesEvidence, long, short *big.Int) {
	maxLong, _ := new(big.Int).SetString(evidence.MaxLongExposure, 10)
	maxShort, _ := new(big.Int).SetString(evidence.MaxShortExposure, 10)
	if maxLong.Cmp(long) < 0 {
		evidence.MaxLongExposure = long.String()
	}
	if maxShort.Cmp(short) < 0 {
		evidence.MaxShortExposure = short.String()
	}
}

func countLocalRenewals(logs string) int {
	count := 0
	for _, line := range strings.Split(logs, "\n") {
		var entry struct {
			Message string `json:"msg"`
		}
		if json.Unmarshal([]byte(line), &entry) == nil && entry.Message == "quoter cancel" {
			count++
		}
	}
	return count / 2
}

func readShellEnvironment(t *testing.T, path string) shellEnvironment {
	t.Helper()
	data, err := os.ReadFile(path)
	require.NoError(t, err, "read local node process environment")
	env := shellEnvironment{}
	for _, line := range strings.Split(string(data), "\n") {
		name, value, ok := strings.Cut(line, "=")
		if !ok || name == "" {
			continue
		}
		if unquoted, err := strconv.Unquote(value); err == nil {
			value = unquoted
		}
		env[name] = value
	}
	return env
}

func stopFixtureFeeder(t *testing.T, pidFile string) {
	t.Helper()
	data, err := os.ReadFile(pidFile)
	require.NoError(t, err, "read local feeder pid")
	pid, err := strconv.Atoi(strings.TrimSpace(string(data)))
	require.NoError(t, err)
	process, err := os.FindProcess(pid)
	require.NoError(t, err)
	if err := process.Signal(syscall.SIGTERM); err != nil && !strings.Contains(err.Error(), "process already finished") {
		require.NoError(t, err)
	}
	require.Eventually(t, func() bool { return process.Signal(syscall.Signal(0)) != nil }, 10*time.Second, 100*time.Millisecond)
}

func submitFixturePrice(t *testing.T, ctx context.Context, env shellEnvironment, chain *RPC, price *big.Int, others ...Order) {
	t.Helper()
	header, err := chain.client.HeaderByNumber(ctx, nil)
	require.NoError(t, err)
	sequence := strconv.FormatUint(header.Number.Uint64()+1, 10)
	timestamp := strconv.FormatInt(time.Now().UnixMilli(), 10)
	var observations []any
	for _, o := range append([]Order{{Market: 0, Price: price}}, others...) {
		observations = append(observations, map[string]string{"market_id": strconv.FormatUint(o.Market, 10), "sequence": sequence, "index_price": o.Price.String(), "mark_price": o.Price.String(), "source_timestamp_ms": timestamp})
	}
	observation := map[string]any{
		"body": map[string]any{
			"messages": []any{map[string]any{
				"@type": "/paxprotocol.paxchain.pricefeed.MsgSubmitPrices", "feeder": env["TEST_ACCOUNT"],
				"observations": observations,
			}},
			"memo": "", "timeout_height": "0", "extension_options": []any{}, "non_critical_extension_options": []any{},
		},
		"auth_info":  map[string]any{"signer_infos": []any{}, "fee": map[string]any{"amount": []any{}, "gas_limit": "2000000", "payer": "", "granter": ""}},
		"signatures": []any{},
	}
	raw, err := json.Marshal(observation)
	require.NoError(t, err)
	dir := t.TempDir()
	unsigned, signed := filepath.Join(dir, "observation.json"), filepath.Join(dir, "observation-signed.json")
	require.NoError(t, os.WriteFile(unsigned, raw, 0600))
	nodeArgs := []string{"--home", os.Getenv("LOCAL_NODE_HOME"), "--node", env["NODE"]}
	output, err := exec.CommandContext(ctx, env["PAXD"], append([]string{"tx", "sign", unsigned, "--from", "test", "--output-document", signed,
		"--keyring-backend", "test", "--chain-id", "hyperpax_125-1"}, nodeArgs...)...).CombinedOutput()
	require.NoError(t, err, "sign fixture price: %s", output)
	output, err = exec.CommandContext(ctx, env["PAXD"], append([]string{"tx", "broadcast", signed, "-b", "sync", "-o", "json"}, nodeArgs...)...).Output()
	require.NoError(t, err, "broadcast fixture price")
	var result struct {
		TxHash string `json:"txhash"`
	}
	require.NoError(t, json.Unmarshal(output, &result))
	require.NotEmpty(t, result.TxHash)
	require.Eventually(t, func() bool {
		query := exec.CommandContext(ctx, env["PAXD"], "q", "tx", result.TxHash, "--node", env["NODE"], "-o", "json")
		return query.Run() == nil
	}, 30*time.Second, 100*time.Millisecond, "fixture price transaction did not commit")
}
